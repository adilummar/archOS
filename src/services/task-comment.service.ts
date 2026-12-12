/**
 * Task comments with @mentions (task panel Timeline).
 *
 * Who may read and post: the same people who may open the task's history: Admin / Accounts, the project's Team Lead
 * (lead or active member), the task's assignee, and staff assigned to one of its client revisions. Anyone else gets 404.
 * Mentions are limited to people who can open the task, so a mention never points someone at a task they cannot see.
 * Delete is a soft delete, by the author or an Admin.
 */
import type { AuthContext } from "./auth.service";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { isLeadOfProject } from "@/lib/lead-scope";

export const COMMENT_MAX_LENGTH = 2000;
const MAX_MENTIONS = 20;

export interface TaskCommentDto {
  id: string;
  body: string;
  createdAt: string;
  author: { id: string; name: string; avatarColor: string | null; avatarInitials: string | null };
  mentions: { id: string; name: string }[];
  deleted: boolean;
  canDelete: boolean;
}

export interface MentionablePerson {
  id: string;
  name: string;
  role: string;
  avatarColor: string | null;
  avatarInitials: string | null;
}

const notFound = () => Object.assign(new Error("Task not found"), { statusCode: 404 });
const badRequest = (message: string) => Object.assign(new Error(message), { statusCode: 400 });

/** Loads the task and checks the caller may open it (same rule as task history). */
async function loadVisibleTaskTx(tx: AuthTx, ctx: AuthContext, taskId: string) {
  const task = await tx.task.findFirst({
    where: { id: taskId, firmId: ctx.firmId },
    select: {
      id: true,
      assigneeId: true,
      project: { select: { teamLeadId: true, staffMembers: { select: { userId: true, status: true } } } },
    },
  });
  if (!task) throw notFound();
  const isAdmin = ctx.role === "admin" || ctx.role === "super_admin" || ctx.role === "accounts";
  const isLead = ctx.role === "team_lead" && isLeadOfProject(task.project, ctx.userId);
  const isAssignee = ctx.role === "staff" && task.assigneeId === ctx.userId;
  let isRevisionStaff = false;
  if (!isAdmin && !isLead && !isAssignee && ctx.role === "staff") {
    isRevisionStaff = !!(await tx.taskClientRevision.findFirst({
      where: { firmId: ctx.firmId, taskId, OR: [{ assigneeId: ctx.userId }, { events: { some: { assigneeId: ctx.userId } } }] },
      select: { id: true },
    }));
  }
  if (!isAdmin && !isLead && !isAssignee && !isRevisionStaff) throw notFound();
  return task;
}

/** Active people who can open this task: Admins and Accounts, the project's lead and active Team Lead members, the assignee. */
async function mentionableTx(tx: AuthTx, ctx: AuthContext, task: Awaited<ReturnType<typeof loadVisibleTaskTx>>): Promise<MentionablePerson[]> {
  const activeLeadMembers = task.project.staffMembers.filter((m) => m.status === "active").map((m) => m.userId);
  const people = await tx.user.findMany({
    where: {
      firmId: ctx.firmId,
      status: "active",
      OR: [
        { role: { in: ["admin", "accounts"] } },
        ...(task.project.teamLeadId ? [{ id: task.project.teamLeadId }] : []),
        { role: "team_lead", id: { in: activeLeadMembers } },
        ...(task.assigneeId ? [{ id: task.assigneeId }] : []),
      ],
    },
    select: { id: true, name: true, role: true, avatarColor: true, avatarInitials: true },
    orderBy: { name: "asc" },
  });
  return people;
}

function toDto(
  c: { id: string; body: string; createdAt: Date; authorId: string; mentionedUserIds: string[]; deletedAt: Date | null },
  users: Map<string, { id: string; name: string; avatarColor: string | null; avatarInitials: string | null }>,
  ctx: AuthContext,
): TaskCommentDto {
  const author = users.get(c.authorId) ?? { id: c.authorId, name: "Former team member", avatarColor: null, avatarInitials: null };
  const deleted = !!c.deletedAt;
  return {
    id: c.id,
    body: deleted ? "" : c.body,
    createdAt: c.createdAt.toISOString(),
    author,
    mentions: deleted ? [] : c.mentionedUserIds.map((id) => ({ id, name: users.get(id)?.name ?? "Former team member" })),
    deleted,
    canDelete: !deleted && (c.authorId === ctx.userId || ctx.role === "admin" || ctx.role === "super_admin"),
  };
}

async function usersById(tx: AuthTx, ctx: AuthContext, ids: string[]) {
  const unique = Array.from(new Set(ids));
  if (unique.length === 0) return new Map();
  const rows = await tx.user.findMany({
    where: { firmId: ctx.firmId, id: { in: unique } },
    select: { id: true, name: true, avatarColor: true, avatarInitials: true },
  });
  return new Map(rows.map((u) => [u.id, u]));
}

export async function listTaskComments(ctx: AuthContext, taskId: string) {
  return withAuthTx(ctx, async (tx) => {
    const task = await loadVisibleTaskTx(tx, ctx, taskId);
    const [rows, mentionable] = await Promise.all([
      tx.taskComment.findMany({ where: { firmId: ctx.firmId, taskId }, orderBy: { createdAt: "asc" } }),
      mentionableTx(tx, ctx, task),
    ]);
    const users = await usersById(tx, ctx, rows.flatMap((r) => [r.authorId, ...r.mentionedUserIds]));
    return { comments: rows.map((r) => toDto(r, users, ctx)), mentionable };
  });
}

export async function addTaskComment(ctx: AuthContext, taskId: string, input: { body: unknown; mentionedUserIds?: unknown }) {
  const body = typeof input.body === "string" ? input.body.trim() : "";
  if (!body) throw badRequest("Write a comment first.");
  if (body.length > COMMENT_MAX_LENGTH) throw badRequest(`A comment can be at most ${COMMENT_MAX_LENGTH} characters.`);
  const requested = Array.isArray(input.mentionedUserIds)
    ? Array.from(new Set(input.mentionedUserIds.filter((x): x is string => typeof x === "string")))
    : [];
  if (requested.length > MAX_MENTIONS) throw badRequest(`A comment can mention at most ${MAX_MENTIONS} people.`);

  return withAuthTx(ctx, async (tx) => {
    const task = await loadVisibleTaskTx(tx, ctx, taskId);
    let mentionedUserIds: string[] = [];
    if (requested.length > 0) {
      const allowed = new Set((await mentionableTx(tx, ctx, task)).map((p) => p.id));
      const invalid = requested.filter((id) => !allowed.has(id));
      if (invalid.length > 0) throw badRequest("You can only mention people who can open this task.");
      mentionedUserIds = requested;
    }
    const row = await tx.taskComment.create({
      data: { firmId: ctx.firmId, taskId, authorId: ctx.userId, body, mentionedUserIds },
    });
    const users = await usersById(tx, ctx, [row.authorId, ...row.mentionedUserIds]);
    return toDto(row, users, ctx);
  });
}

export async function deleteTaskComment(ctx: AuthContext, taskId: string, commentId: string) {
  return withAuthTx(ctx, async (tx) => {
    await loadVisibleTaskTx(tx, ctx, taskId);
    const row = await tx.taskComment.findFirst({ where: { id: commentId, taskId, firmId: ctx.firmId } });
    if (!row || row.deletedAt) throw Object.assign(new Error("Comment not found"), { statusCode: 404 });
    const isAdmin = ctx.role === "admin" || ctx.role === "super_admin";
    if (row.authorId !== ctx.userId && !isAdmin) {
      throw Object.assign(new Error("Only the author or an Admin can delete this comment."), { statusCode: 403 });
    }
    await tx.taskComment.update({ where: { id: row.id }, data: { deletedAt: new Date(), deletedById: ctx.userId } });
    return { ok: true };
  });
}
