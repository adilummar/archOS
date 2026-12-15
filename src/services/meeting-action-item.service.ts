/**
 * Meeting action items (meetings redesign step 3, docs/MEETINGS_PLAN.md; migration 20261213_meeting_action_items).
 *
 * Who: everyone who can see the project's meetings may add, edit, tick done / reopen and tick "reviewed": Admin (all projects),
 * Team Lead (projects they lead or belong to), Staff (projects they belong to). Accounts: no access. Deleting: the item's
 * creator, a Team Lead of the project or an Admin, and only while it has not been converted.
 * Owner (owner decision 2026-12-10): a staff member (an active project member or an Admin), the client, or a consultant (name
 * optional). Converting: to a Task (Admin / Team Lead only, like every task; staff-owned items only; needs a stage) or to a Site
 * issue (anyone here; needs SITE_REPORTS). Converting marks the item done and links it; a converted item cannot be reopened.
 * Carry forward: open items show in later meetings of the project; "reviewed" is a tick per meeting (MeetingActionItemReview).
 * A cancelled project is read-only; items cannot be added to, or reviewed in, a cancelled meeting.
 */
import type { AuthContext } from "./auth.service";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { translateWorkSessionDbError } from "@/lib/work-session-coordinator";
import { leadProjectScope } from "@/lib/lead-scope";
import { httpError } from "./event.service";
import { validateWorkingDueDate } from "./task.service";
import type { MeetingActionItem } from "@prisma/client";

type Input = Record<string, unknown>;
type OwnerKind = "staff" | "client" | "consultant";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const OWNER_KINDS: readonly OwnerKind[] = ["staff", "client", "consultant"];
const isAdmin = (ctx: AuthContext) => ctx.role === "admin" || ctx.role === "super_admin";
async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e: unknown) { throw translateWorkSessionDbError(e as Error); }
}

export interface ActionItemRecord {
  id: string; projectId: string; title: string;
  meetingId: string | null; meetingTitle: string | null; meetingCode: string | null; meetingDate: string | null; meetingStartsAt: string | null;
  ownerKind: OwnerKind; ownerId: string | null; ownerName: string | null; ownerLabel: string;
  dueDate: string | null; status: "open" | "done"; doneAt: string | null; doneById: string | null; doneByName: string | null;
  taskId: string | null; taskTitle: string | null; taskStatus: string | null;
  siteIssueId: string | null; siteIssueTitle: string | null; siteIssueStatus: string | null;
  createdById: string; createdByName: string | null; createdAt: string;
  reviews: Array<{ meetingId: string; reviewedById: string; reviewedByName: string | null; reviewedAt: string }>;
  canDelete: boolean;
}

type ProjectAccess = { id: string; status: string; teamLeadId: string | null; staffMembers: { userId: string }[]; leads: boolean };

async function projectFor(tx: AuthTx, ctx: AuthContext, projectId: string): Promise<ProjectAccess> {
  const p = await tx.project.findFirst({
    where: { id: projectId, firmId: ctx.firmId },
    select: { id: true, status: true, teamLeadId: true, staffMembers: { where: { status: "active" }, select: { userId: true } } },
  });
  if (!p) throw httpError("Project not found", 404);
  if (isAdmin(ctx)) return { ...p, leads: true };
  if (ctx.role !== "team_lead" && ctx.role !== "staff") throw httpError("Forbidden", 403);
  const member = p.staffMembers.some((m) => m.userId === ctx.userId);
  if (ctx.role === "team_lead") {
    // Same rule as lib/lead-scope.ts leadProjectScope: leads it, or an active member.
    const ok = !!(await tx.project.findFirst({ where: { id: projectId, firmId: ctx.firmId, ...leadProjectScope(ctx.userId) }, select: { id: true } }));
    if (!ok) throw httpError("Project not found", 404);
    return { ...p, leads: true };
  }
  if (!member) throw httpError("Project not found", 404);
  return { ...p, leads: false };
}
const writable = (p: { status: string }) => { if (p.status === "cancelled") throw httpError("This project is cancelled: its action items are read-only", 409, "PROJECT_CANCELLED"); };

async function owner(tx: AuthTx, ctx: AuthContext, p: ProjectAccess, input: Input, current?: MeetingActionItem) {
  const kind = (input.ownerKind ?? current?.ownerKind ?? "staff") as OwnerKind;
  if (!OWNER_KINDS.includes(kind)) throw httpError("The owner must be a staff member, the client or a consultant", 422);
  if (kind === "client") return { ownerKind: kind, ownerId: null, ownerName: null };
  if (kind === "consultant") {
    const raw = input.ownerName !== undefined ? input.ownerName : current?.ownerKind === "consultant" ? current.ownerName : null;
    if (raw !== null && raw !== undefined && typeof raw !== "string") throw httpError("The consultant's name must be text", 422);
    const name = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
    if (name.length > 80) throw httpError("The consultant's name is too long (80 characters at most)", 422);
    return { ownerKind: kind, ownerId: null, ownerName: name || null };
  }
  const id = input.ownerId !== undefined ? input.ownerId : current?.ownerKind === "staff" ? current.ownerId : undefined;
  if (typeof id !== "string" || !id) throw httpError("Choose who will do this", 422);
  const ok = id === p.teamLeadId || p.staffMembers.some((m) => m.userId === id)
    || !!(await tx.user.findFirst({ where: { id, firmId: ctx.firmId, role: "admin", status: "active" }, select: { id: true } }));
  if (!ok) throw httpError("The owner must be an active member of the project (or an Admin)", 422);
  return { ownerKind: kind, ownerId: id, ownerName: null };
}
function title(v: unknown): string {
  const t = typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "";
  if (!t || t.length > 300) throw httpError("Describe the action in 1 to 300 characters", 422);
  return t;
}
function dueDate(v: unknown): string | null {
  if (v === null || v === "") return null;
  if (typeof v !== "string" || !DATE_RE.test(v) || isNaN(new Date(v + "T00:00:00Z").getTime())) throw httpError("Invalid due date (expected YYYY-MM-DD)", 422);
  return v;
}

async function present(tx: AuthTx, ctx: AuthContext, p: ProjectAccess, rows: MeetingActionItem[]): Promise<ActionItemRecord[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const reviews = await tx.meetingActionItemReview.findMany({ where: { itemId: { in: ids } }, orderBy: { reviewedAt: "asc" } });
  const userIds = new Set<string>();
  for (const r of rows) for (const u of [r.ownerId, r.doneById, r.createdById]) if (u) userIds.add(u);
  for (const v of reviews) userIds.add(v.reviewedById);
  const uniq = (xs: Array<string | null>) => Array.from(new Set(xs.filter((x): x is string => !!x)));
  const meetingIds = uniq(rows.map((r) => r.meetingId)), taskIds = uniq(rows.map((r) => r.taskId)), issueIds = uniq(rows.map((r) => r.siteIssueId));
  const [users, meetings, tasks, issues] = await Promise.all([
    tx.user.findMany({ where: { id: { in: Array.from(userIds) }, firmId: ctx.firmId }, select: { id: true, name: true } }),
    meetingIds.length ? tx.meeting.findMany({ where: { id: { in: meetingIds } }, select: { id: true, title: true, code: true, date: true, startsAt: true } }) : Promise.resolve([]),
    taskIds.length ? tx.task.findMany({ where: { id: { in: taskIds } }, select: { id: true, title: true, status: true } }) : Promise.resolve([]),
    issueIds.length ? tx.siteIssue.findMany({ where: { id: { in: issueIds } }, select: { id: true, title: true, status: true } }) : Promise.resolve([]),
  ]);
  const un = new Map(users.map((u) => [u.id, u.name]));
  const mt = new Map(meetings.map((m) => [m.id, m]));
  const tk = new Map(tasks.map((t) => [t.id, t]));
  const is = new Map(issues.map((i) => [i.id, i]));
  return rows.map((r) => {
    const m = r.meetingId ? mt.get(r.meetingId) : undefined;
    const kind = r.ownerKind as OwnerKind;
    const ownerLabel = kind === "staff" ? (r.ownerId ? un.get(r.ownerId) ?? "Staff member" : "Staff member") : kind === "client" ? "Client" : r.ownerName ? `Consultant: ${r.ownerName}` : "Consultant";
    return {
      id: r.id, projectId: r.projectId, title: r.title,
      meetingId: r.meetingId, meetingTitle: m?.title ?? null, meetingCode: m?.code ?? null, meetingDate: m?.date ?? null, meetingStartsAt: m ? m.startsAt.toISOString() : null,
      ownerKind: kind, ownerId: r.ownerId, ownerName: r.ownerName, ownerLabel,
      dueDate: r.dueDate, status: r.status as ActionItemRecord["status"], doneAt: r.doneAt ? r.doneAt.toISOString() : null,
      doneById: r.doneById, doneByName: r.doneById ? un.get(r.doneById) ?? null : null,
      taskId: r.taskId, taskTitle: r.taskId ? tk.get(r.taskId)?.title ?? null : null, taskStatus: r.taskId ? tk.get(r.taskId)?.status ?? null : null,
      siteIssueId: r.siteIssueId, siteIssueTitle: r.siteIssueId ? is.get(r.siteIssueId)?.title ?? null : null, siteIssueStatus: r.siteIssueId ? is.get(r.siteIssueId)?.status ?? null : null,
      createdById: r.createdById, createdByName: un.get(r.createdById) ?? null, createdAt: r.createdAt.toISOString(),
      reviews: reviews.filter((v) => v.itemId === r.id).map((v) => ({ meetingId: v.meetingId, reviewedById: v.reviewedById, reviewedByName: un.get(v.reviewedById) ?? null, reviewedAt: v.reviewedAt.toISOString() })),
      canDelete: !r.taskId && !r.siteIssueId && (p.leads || r.createdById === ctx.userId),
    };
  });
}
function log(tx: AuthTx, ctx: AuthContext, projectId: string, id: string, action: string, description: string, metadata: Record<string, unknown> = {}) {
  return tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, projectId, entity: "meeting_action_item", entityId: id, action, description, metadata: JSON.parse(JSON.stringify(metadata)) } });
}
async function loadItem(tx: AuthTx, ctx: AuthContext, id: string) {
  const row = await tx.meetingActionItem.findFirst({ where: { id, firmId: ctx.firmId } });
  if (!row) throw httpError("Action item not found", 404);
  const p = await projectFor(tx, ctx, row.projectId).catch((e: { statusCode?: number }) => { if (e.statusCode === 404) throw httpError("Action item not found", 404); throw e; });
  return { row, p };
}
async function meetingOf(tx: AuthTx, ctx: AuthContext, projectId: string, meetingId: unknown) {
  const m = typeof meetingId === "string" && meetingId
    ? await tx.meeting.findFirst({ where: { id: meetingId, firmId: ctx.firmId, projectId }, select: { id: true, status: true, title: true } })
    : null;
  if (!m) throw httpError("The meeting must belong to the same project", 422);
  if (m.status === "cancelled") throw httpError("This meeting is cancelled", 409, "MEETING_CANCELLED");
  return m;
}
async function one(tx: AuthTx, ctx: AuthContext, p: ProjectAccess, id: string) {
  return (await present(tx, ctx, p, [await tx.meetingActionItem.findUniqueOrThrow({ where: { id } })]))[0];
}

export async function listActionItems(ctx: AuthContext, projectId: string) {
  return withAuthTx(ctx, async (tx) => {
    const p = await projectFor(tx, ctx, projectId);
    const rows = await tx.meetingActionItem.findMany({ where: { firmId: ctx.firmId, projectId }, orderBy: [{ status: "asc" }, { createdAt: "asc" }], take: 2000 });
    return present(tx, ctx, p, rows);
  });
}

export async function addActionItem(ctx: AuthContext, projectId: string, input: Input) {
  return guarded(() => withAuthTx(ctx, async (tx) => {
    const p = await projectFor(tx, ctx, projectId);
    writable(p);
    const m = await meetingOf(tx, ctx, projectId, input.meetingId);
    const data = { title: title(input.title), dueDate: input.dueDate === undefined ? null : dueDate(input.dueDate), ...(await owner(tx, ctx, p, input)) };
    const row = await tx.meetingActionItem.create({ data: { ...data, firmId: ctx.firmId, projectId, meetingId: m.id, createdById: ctx.userId } });
    await log(tx, ctx, projectId, row.id, "created", `Action item added (${m.title}): ${row.title}`, { meetingId: m.id, ownerKind: row.ownerKind, ownerId: row.ownerId, dueDate: row.dueDate });
    return one(tx, ctx, p, row.id);
  }));
}

/** Edit title / owner / due date, or set status "done" / "open". */
export async function updateActionItem(ctx: AuthContext, id: string, input: Input) {
  return guarded(() => withAuthTx(ctx, async (tx) => {
    const { row, p } = await loadItem(tx, ctx, id);
    writable(p);
    const data: Record<string, unknown> = {};
    if (input.title !== undefined) data.title = title(input.title);
    if (input.dueDate !== undefined) data.dueDate = dueDate(input.dueDate);
    if (input.ownerKind !== undefined || input.ownerId !== undefined || input.ownerName !== undefined) Object.assign(data, await owner(tx, ctx, p, input, row));
    let action = "updated";
    if (input.status !== undefined) {
      if (input.status === "done") {
        if (row.status !== "done") { Object.assign(data, { status: "done", doneAt: new Date(), doneById: ctx.userId }); action = "done"; }
      } else if (input.status === "open") {
        if (row.taskId || row.siteIssueId) throw httpError(`This item became a ${row.taskId ? "task" : "site issue"}: follow it up there`, 409, "CONVERTED");
        if (row.status !== "open") { Object.assign(data, { status: "open", doneAt: null, doneById: null }); action = "reopened"; }
      } else throw httpError("Status must be open or done", 422);
    }
    if ((row.taskId || row.siteIssueId) && Object.keys(data).some((k) => k !== "status" && k !== "doneAt" && k !== "doneById")) {
      throw httpError("A converted item cannot be edited: change the task or site issue instead", 409, "CONVERTED");
    }
    if (!Object.keys(data).length) return one(tx, ctx, p, id);
    await tx.meetingActionItem.update({ where: { id }, data });
    const label = action === "done" ? "Action item done" : action === "reopened" ? "Action item reopened" : "Action item updated";
    await log(tx, ctx, row.projectId, id, action, `${label}: ${(data.title as string) ?? row.title}`, { fields: Object.keys(data) });
    return one(tx, ctx, p, id);
  }));
}

export async function deleteActionItem(ctx: AuthContext, id: string) {
  return guarded(() => withAuthTx(ctx, async (tx) => {
    const { row, p } = await loadItem(tx, ctx, id);
    writable(p);
    if (row.taskId || row.siteIssueId) throw httpError("A converted item cannot be deleted", 409, "CONVERTED");
    if (!p.leads && row.createdById !== ctx.userId) throw httpError("Only the person who added it, a Team Lead or an Admin can delete this item", 403);
    await tx.meetingActionItem.delete({ where: { id } });
    await log(tx, ctx, row.projectId, id, "deleted", `Action item deleted: ${row.title}`, { meetingId: row.meetingId, ownerKind: row.ownerKind, ownerId: row.ownerId, dueDate: row.dueDate, status: row.status });
    return { id, deleted: true };
  }));
}

/** Tick (reviewed = true) or untick an item as reviewed in a meeting of the same project (not cancelled). */
export async function setActionItemReview(ctx: AuthContext, id: string, input: Input) {
  return guarded(() => withAuthTx(ctx, async (tx) => {
    const { row, p } = await loadItem(tx, ctx, id);
    writable(p);
    const m = await meetingOf(tx, ctx, row.projectId, input.meetingId);
    if (m.id === row.meetingId) throw httpError("An item is reviewed in a later meeting, not the one it was agreed in", 422);
    if (input.reviewed === false) {
      const n = await tx.meetingActionItemReview.deleteMany({ where: { itemId: id, meetingId: m.id } });
      if (n.count) await log(tx, ctx, row.projectId, id, "review_removed", `Review removed: ${row.title} (${m.title})`, { meetingId: m.id });
    } else if (!(await tx.meetingActionItemReview.findUnique({ where: { itemId_meetingId: { itemId: id, meetingId: m.id } } }))) {
      await tx.meetingActionItemReview.create({ data: { itemId: id, meetingId: m.id, firmId: ctx.firmId, reviewedById: ctx.userId } });
      await log(tx, ctx, row.projectId, id, "reviewed", `Action item reviewed: ${row.title} (${m.title})`, { meetingId: m.id });
    }
    return one(tx, ctx, p, id);
  }));
}

/**
 * Convert an open item into a Task ({ to: "task", stageId, priority? }) or a Site issue ({ to: "issue", priority? }).
 * The new record takes the item's title, owner (staff only) and due date; the item is marked done and linked to it.
 * Needs TASKS for a task and SITE_REPORTS for a site issue.
 */
export async function convertActionItem(ctx: AuthContext, id: string, input: Input) {
  return guarded(() => withAuthTx(ctx, async (tx) => {
    const { row, p } = await loadItem(tx, ctx, id);
    writable(p);
    if (row.status !== "open") throw httpError("Only an open item can be converted", 409, "NOT_OPEN");
    const to = input.to;
    const features = (await tx.firm.findUnique({ where: { id: ctx.firmId }, select: { enabledFeatures: true } }))?.enabledFeatures ?? [];
    let link: { taskId?: string; siteIssueId?: string };
    let summary: string;
    if (to === "task") {
      if (!features.includes("TASKS")) throw httpError("Tasks are not enabled for this firm", 403, "FEATURE_DISABLED");
      if (!p.leads) throw httpError("Only a Team Lead or an Admin can create tasks", 403);
      if (row.ownerKind !== "staff" || !row.ownerId) throw httpError("Only an item owned by a staff member can become a task", 422);
      const assignee = row.ownerId === p.teamLeadId || p.staffMembers.some((m) => m.userId === row.ownerId);
      if (!assignee) throw httpError("The owner is not an active member of this project, so the task cannot be assigned to them", 422);
      const owner = await tx.user.findFirst({ where: { id: row.ownerId, firmId: ctx.firmId }, select: { status: true } });
      if (owner?.status !== "active") throw httpError("Cannot assign a task to an inactive staff member", 422);
      const stage = typeof input.stageId === "string" && input.stageId
        ? await tx.projectStage.findFirst({ where: { id: input.stageId, projectId: row.projectId, isArchived: false }, select: { id: true, name: true } })
        : null;
      if (!stage) throw httpError("Choose a stage of this project for the task", 422);
      const priority = input.priority === undefined ? "normal" : input.priority;
      if (!["low", "normal", "high"].includes(String(priority))) throw httpError("Priority must be low, normal or high", 422);
      if (row.dueDate) await validateWorkingDueDate(tx, ctx.firmId, row.dueDate);
      const task = await tx.task.create({
        data: {
          firmId: ctx.firmId, projectId: row.projectId, stageId: stage.id, title: row.title.slice(0, 300), assigneeId: row.ownerId, assignerId: ctx.userId,
          priority: String(priority), dueDate: row.dueDate ? new Date(`${row.dueDate}T00:00:00.000Z`) : null,
          description: "From a meeting action item.",
        },
      });
      await tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, projectId: row.projectId, entity: "task", entityId: task.id, action: "created", description: "Task created from a meeting action item", metadata: { actionItemId: id } } });
      link = { taskId: task.id };
      summary = `task in ${stage.name}`;
    } else if (to === "issue") {
      if (!features.includes("SITE_REPORTS")) throw httpError("Site issues are not enabled for this firm", 403, "FEATURE_DISABLED");
      const priority = input.priority === undefined ? "medium" : input.priority;
      if (!["low", "medium", "high"].includes(String(priority))) throw httpError("Priority must be low, medium or high", 422);
      const issue = await tx.siteIssue.create({
        data: { firmId: ctx.firmId, projectId: row.projectId, title: row.title.slice(0, 200), priority: String(priority), assigneeId: row.ownerKind === "staff" ? row.ownerId : null, dueDate: row.dueDate, raisedById: ctx.userId, description: "From a meeting action item." },
      });
      await tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, projectId: row.projectId, entity: "site_issue", entityId: issue.id, action: "raised", description: `Site issue raised from a meeting action item: ${issue.title}`, metadata: { actionItemId: id } } });
      link = { siteIssueId: issue.id };
      summary = "site issue";
    } else throw httpError("Convert to a task or a site issue", 422);
    await tx.meetingActionItem.update({ where: { id }, data: { ...link, status: "done", doneAt: new Date(), doneById: ctx.userId } });
    await log(tx, ctx, row.projectId, id, "converted", `Action item became a ${summary}: ${row.title}`, link);
    return one(tx, ctx, p, id);
  }));
}
