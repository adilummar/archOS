/**
 * Post-completion CLIENT REVISIONS (service layer).
 *
 * A client revision is requested against an already COMPLETED task. This module NEVER writes to Task, ProjectStage or
 * Project (no status, completedAt, approval, assignee or milestone change, no activateNextTask): the original completion
 * is preserved by construction. Work time reuses TaskWorkSession (rows carry `clientRevisionId`; NULL = original work).
 *
 * Every transition: withAuthTx (RLS) → lock the Task row, then the revision row (same order everywhere, so no new
 * deadlock cycle with approve/submit) → re-check status → status-guarded UPDATE (must hit exactly one row, else 409)
 * → append an event + an ActivityLog row, all in ONE transaction.
 */
import type { AuthContext } from "./auth.service";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { openWorkSessionTx, closeRevisionSessionsTx } from "@/lib/work-session-coordinator";
import {
  CLIENT_REVISION_SOURCES, CLIENT_REVISION_OPEN_STATUSES,
  actionOwnerForStatus, bucketForStatus, canTransition, checkTaskEligibleForClientRevision, computeRevisionCapabilities,
  getClientRevisionActionState, isClientRevisionOpen, isRevisionManager, splitWorkTime, statusAfter,
  type ClientRevisionAction, type ClientRevisionBucket, type ClientRevisionStatus, type RevisionCapabilities,
} from "@/lib/client-revision-utils";

function httpError(message: string, statusCode: number) {
  return Object.assign(new Error(message), { statusCode });
}

const MAX_TEXT = 5000;
const OPEN = CLIENT_REVISION_OPEN_STATUSES as unknown as string[];

function cleanText(v: unknown, label: string, required: boolean): string | null {
  if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) {
    if (required) throw httpError(`${label} is required`, 422);
    return null;
  }
  if (typeof v !== "string") throw httpError(`${label} must be text`, 422);
  const t = v.trim();
  if (t.length > MAX_TEXT) throw httpError(`${label} is too long (max ${MAX_TEXT} characters)`, 422);
  return t;
}

function parseOptionalDate(v: unknown, label: string): Date | null {
  if (v === undefined || v === null || v === "") return null;
  const d = new Date(v as string);
  if (Number.isNaN(d.getTime())) throw httpError(`${label} is not a valid date`, 422);
  return d;
}

// ─── Shared helpers ──────────────────────────────────────────────────────────

/** Used by the existing task flows to refuse actions that would orphan an open revision. */
export async function hasOpenClientRevisionTx(tx: AuthTx, taskId: string): Promise<boolean> {
  const open = await tx.taskClientRevision.findFirst({ where: { taskId, status: { in: OPEN } }, select: { id: true } });
  return !!open;
}

async function lockTask(tx: AuthTx, ctx: AuthContext, taskId: string) {
  await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${taskId} FOR UPDATE`;
  const task = await tx.task.findFirst({
    where: { id: taskId, firmId: ctx.firmId },
    include: { project: { select: { id: true, name: true, status: true, teamLeadId: true } } },
  });
  if (!task) throw httpError("Task not found", 404);
  return task;
}

/** Task row lock first, then the revision row lock (re-read after locking). */
async function loadForTransition(tx: AuthTx, ctx: AuthContext, revisionId: string) {
  const pre = await tx.taskClientRevision.findFirst({ where: { id: revisionId, firmId: ctx.firmId }, select: { taskId: true } });
  if (!pre) throw httpError("Client revision not found", 404);
  const task = await lockTask(tx, ctx, pre.taskId);
  await tx.$queryRaw`SELECT id FROM "TaskClientRevision" WHERE id = ${revisionId} FOR UPDATE`;
  const rev = await tx.taskClientRevision.findFirst({ where: { id: revisionId, firmId: ctx.firmId } });
  if (!rev) throw httpError("Client revision not found", 404);
  return { task, rev };
}

type LockedTask = Awaited<ReturnType<typeof lockTask>>;
type RevisionRow = NonNullable<Awaited<ReturnType<AuthTx["taskClientRevision"]["findFirst"]>>>;

function assertManager(ctx: AuthContext, task: LockedTask) {
  if (!isRevisionManager({ userId: ctx.userId, role: ctx.role }, task.project.teamLeadId)) {
    throw httpError("Unauthorized: only an Admin or the project's Team Lead can do this", 403);
  }
}

function assertAssignee(ctx: AuthContext, rev: RevisionRow) {
  if (!rev.assigneeId || rev.assigneeId !== ctx.userId) {
    throw httpError("Unauthorized: this revision is not assigned to you", 403);
  }
}

function assertTransition(rev: RevisionRow, action: ClientRevisionAction) {
  if (!canTransition(rev.status, action)) {
    throw httpError(`This action is not possible while the revision is "${getClientRevisionActionState(rev.status).statusLabel}" (it may already have been decided)`, 409);
  }
}

/** The original task must still be the completed, un-archived task the revision was requested against. */
function assertTaskStillCompleted(task: LockedTask) {
  if (task.status !== "completed" || task.isArchived) {
    throw httpError("The original task is no longer in the completed state", 409);
  }
}

async function guardedUpdate(tx: AuthTx, rev: RevisionRow, data: Record<string, unknown>) {
  const res = await tx.taskClientRevision.updateMany({ where: { id: rev.id, status: rev.status }, data });
  if (res.count !== 1) throw httpError("The revision was changed by someone else. Reload and try again.", 409);
  return tx.taskClientRevision.findFirstOrThrow({ where: { id: rev.id } });
}

async function recordEvent(
  tx: AuthTx, ctx: AuthContext, task: { id: string; firmId: string; projectId: string },
  rev: { id: string; revisionNumber: number },
  e: { type: string; description: string; assigneeId?: string | null; fromStatus?: string | null; toStatus?: string | null; feedback?: string | null; workSessionId?: string | null; at?: Date; extra?: Record<string, unknown> }
) {
  const at = e.at ?? new Date();
  await tx.taskClientRevisionEvent.create({
    data: {
      firmId: task.firmId, revisionId: rev.id, taskId: task.id, type: e.type, actorId: ctx.userId,
      assigneeId: e.assigneeId ?? null, fromStatus: e.fromStatus ?? null, toStatus: e.toStatus ?? null,
      feedback: e.feedback ?? null, workSessionId: e.workSessionId ?? null, createdAt: at,
    },
  });
  // Same pattern as the pre-completion flow: the shared task timeline / project activity feed shows it too.
  await tx.activityLog.create({
    data: {
      firmId: task.firmId, userId: ctx.userId, projectId: task.projectId, entity: "task", entityId: task.id,
      action: `client_revision_${e.type}`, description: e.description, createdAt: at,
      metadata: {
        clientRevisionId: rev.id, clientRevisionNumber: rev.revisionNumber, fromStatus: e.fromStatus ?? null,
        toStatus: e.toStatus ?? null, actorRole: ctx.role, assigneeId: e.assigneeId ?? null,
        ...(e.feedback ? { feedback: e.feedback } : {}), ...(e.extra ?? {}),
      },
    },
  });
}

/** Closes the open work sessions of ONE revision through the coordinator (the only session closer). Only sessions tagged with THIS revision are affected; a stale/ambiguous one blocks (409). */
async function endRevisionSessionsTx(tx: AuthTx, ctx: AuthContext, revisionId: string, reason: string, toStatus: string, now: Date) {
  return closeRevisionSessionsTx(tx, ctx, revisionId, reason, toStatus, now);
}

async function assertEligibleAssignee(tx: AuthTx, ctx: AuthContext, task: LockedTask, assigneeId: unknown) {
  if (typeof assigneeId !== "string" || !assigneeId.trim()) throw httpError("Assignee is required", 422);
  const assignee = await tx.user.findFirst({ where: { id: assigneeId, firmId: ctx.firmId }, select: { id: true, name: true, role: true, status: true } });
  if (!assignee) throw httpError("Assignee not found in this firm", 404);
  if (assignee.status !== "active") throw httpError("Assignee must be an active user", 422);
  if (assignee.role !== "staff") throw httpError("Assignee must be a staff member", 422);
  const membership = await tx.projectStaff.findFirst({ where: { projectId: task.projectId, userId: assigneeId, status: "active" }, select: { userId: true } });
  if (!membership) throw httpError("Assignee is not an active member of this project", 422);
  return assignee;
}

async function nameOf(tx: AuthTx, ctx: AuthContext, id: string | null | undefined) {
  if (!id) return null;
  const u = await tx.user.findFirst({ where: { id, firmId: ctx.firmId }, select: { name: true } });
  return u?.name ?? null;
}

// ─── Transitions ─────────────────────────────────────────────────────────────

export interface CreateClientRevisionInput {
  source?: string;
  requestDescription: string;
  clientFeedback?: string | null;
  clientRequestedAt?: string | Date | null;
  dueDate?: string | Date | null;
  assigneeId?: string | null;
}

/** Admin / the project's team lead records a client's revision request against a COMPLETED task. Writes nothing to Task. */
export async function createClientRevision(ctx: AuthContext, taskId: string, input: CreateClientRevisionInput) {
  const description = cleanText(input?.requestDescription, "The client's requested changes", true)!;
  const clientFeedback = cleanText(input?.clientFeedback, "Client feedback", false);
  const source = input?.source ?? "other";
  if (!(CLIENT_REVISION_SOURCES as readonly string[]).includes(source)) throw httpError("Invalid source", 422);
  const clientRequestedAt = parseOptionalDate(input?.clientRequestedAt, "Client request date");
  const dueDate = parseOptionalDate(input?.dueDate, "Due date");

  return withAuthTx(ctx, async (tx) => {
    const task = await lockTask(tx, ctx, taskId);
    assertManager(ctx, task);
    const eligible = checkTaskEligibleForClientRevision({ status: task.status, isArchived: task.isArchived, projectStatus: task.project.status });
    if (!eligible.ok) throw httpError(eligible.reason, 422);

    const open = await tx.taskClientRevision.findFirst({ where: { taskId, status: { in: OPEN } }, select: { revisionNumber: true } });
    if (open) throw httpError(`This task already has an open client revision (CR${open.revisionNumber}). Close or cancel it first.`, 409);

    // Sequential per-task number, allocated under the Task row lock; rows are never deleted so numbers are never reused.
    const agg = await tx.taskClientRevision.aggregate({ where: { taskId }, _max: { revisionNumber: true } });
    const revisionNumber = (agg._max.revisionNumber ?? 0) + 1;
    const now = new Date();

    const created = await tx.taskClientRevision.create({
      data: {
        firmId: ctx.firmId, taskId, revisionNumber, source, requestDescription: description, clientFeedback,
        clientRequestedAt, requestedAt: now, requestedById: ctx.userId, dueDate,
        status: "requested", actionOwner: actionOwnerForStatus("requested"),
        taskCompletedAtSnapshot: task.completedAt, taskApprovedAtSnapshot: task.approvedAt, taskApprovedByIdSnapshot: task.approvedById,
      },
    });
    await recordEvent(tx, ctx, task, created, { type: "requested", description: `Client revision CR${revisionNumber} requested`, toStatus: "requested", at: now });

    if (input?.assigneeId) await assignInTx(tx, ctx, task, created, input.assigneeId, new Date(now.getTime() + 1));
    return { id: created.id, revisionNumber };
  });
}

async function assignInTx(tx: AuthTx, ctx: AuthContext, task: LockedTask, rev: RevisionRow, assigneeId: unknown, at: Date) {
  assertManager(ctx, task);
  assertTransition(rev, "assign");
  assertTaskStillCompleted(task);
  if (task.project.status === "cancelled") throw httpError("Tasks of a cancelled project cannot be assigned", 422);
  const assignee = await assertEligibleAssignee(tx, ctx, task, assigneeId);
  // Idempotent: same assignee again changes nothing (no duplicate event).
  if (rev.assigneeId === assignee.id && rev.status !== "requested") return rev;

  const previousId = rev.assigneeId;
  if (previousId) {
    // The coordinator classifies first: a stale/ambiguous revision session blocks the reassignment (409), live ones close at server time.
    await endRevisionSessionsTx(tx, ctx, rev.id, "reassigned", rev.status, at);
  }
  const next = statusAfter(rev.status as ClientRevisionStatus, "assign");
  const updated = await guardedUpdate(tx, rev, {
    status: next, actionOwner: actionOwnerForStatus(next), assigneeId: assignee.id, assignedById: ctx.userId, assignedAt: at,
  });
  const prevName = await nameOf(tx, ctx, previousId);
  await recordEvent(tx, ctx, task, rev, {
    type: previousId ? "reassigned" : "assigned", assigneeId: assignee.id, fromStatus: rev.status, toStatus: next, at,
    description: previousId ? `CR${rev.revisionNumber} reassigned from ${prevName ?? "previous assignee"} to ${assignee.name}` : `CR${rev.revisionNumber} assigned to ${assignee.name}`,
  });
  return updated;
}

/** Assign / reassign. Assigning never starts timing. Does not change Task.assigneeId. */
export async function assignClientRevision(ctx: AuthContext, revisionId: string, assigneeId: string) {
  return withAuthTx(ctx, async (tx) => {
    const { task, rev } = await loadForTransition(tx, ctx, revisionId);
    const updated = await assignInTx(tx, ctx, task, rev, assigneeId, new Date());
    return { id: updated.id, status: updated.status };
  });
}

/** Staff explicitly starts / resumes: opens a TaskWorkSession tagged with this revision. Never touches the Task. */
export async function startClientRevision(ctx: AuthContext, revisionId: string) {
  return withAuthTx(ctx, async (tx) => {
    const { task, rev } = await loadForTransition(tx, ctx, revisionId);
    assertAssignee(ctx, rev);
    assertTransition(rev, "start");
    assertTaskStillCompleted(task);
    if (task.project.status === "cancelled") throw httpError("Cannot start a revision of a cancelled project", 422);

    const now = new Date();

    // Single active session: the coordinator locks the user, auto-switches only away from a LIVE session (a stale/ambiguous
    // one blocks with 409) and opens a session explicitly tagged with this revision.
    const opened = await openWorkSessionTx(tx, ctx, { taskId: task.id, firmId: task.firmId, fromStatus: rev.status, clientRevisionId: rev.id, autoSwitch: true, now });
    if (!opened.created) return { id: rev.id, status: rev.status, sessionId: opened.sessionId, created: false };
    const event = opened.event;
    const sessionId = opened.sessionId;

    const updated = await guardedUpdate(tx, rev, {
      status: "in_progress", actionOwner: actionOwnerForStatus("in_progress"),
      firstStartedAt: rev.firstStartedAt ?? now, lastStartedAt: now,
    });
    await recordEvent(tx, ctx, task, rev, {
      type: event === "resume" ? "resumed" : "started", assigneeId: ctx.userId, fromStatus: rev.status, toStatus: "in_progress",
      workSessionId: sessionId, at: now, description: event === "resume" ? `CR${rev.revisionNumber} resumed` : `CR${rev.revisionNumber} started`,
    });
    return { id: updated.id, status: updated.status, sessionId, created: true };
  });
}

/** Staff submits to the TL: ends the active session; waiting for review is not work. Original submission fields untouched. */
export async function submitClientRevision(ctx: AuthContext, revisionId: string) {
  return withAuthTx(ctx, async (tx) => {
    const { task, rev } = await loadForTransition(tx, ctx, revisionId);
    assertAssignee(ctx, rev);
    assertTransition(rev, "submit");
    assertTaskStillCompleted(task);
    const open = await tx.taskWorkSession.findFirst({ where: { clientRevisionId: rev.id, userId: ctx.userId, endedAt: null }, select: { id: true } });
    const priorCount = await tx.taskWorkSession.count({ where: { clientRevisionId: rev.id, userId: ctx.userId } });
    if (!open && priorCount === 0 && !rev.firstStartedAt) {
      throw httpError("Untouched client revisions cannot be submitted. Start or log work on the revision first.", 409);
    }

    const now = new Date();
    const ended = await endRevisionSessionsTx(tx, ctx, rev.id, "submitted", "submitted", now);
    const updated = await guardedUpdate(tx, rev, {
      status: "submitted", actionOwner: actionOwnerForStatus("submitted"),
      submissionCount: { increment: 1 }, firstSubmittedAt: rev.firstSubmittedAt ?? now, lastSubmittedAt: now,
    });
    await recordEvent(tx, ctx, task, rev, {
      type: "submitted", assigneeId: rev.assigneeId, fromStatus: rev.status, toStatus: "submitted", at: now,
      description: updated.submissionCount > 1 ? `CR${rev.revisionNumber} resubmitted for TL review` : `CR${rev.revisionNumber} submitted for TL review`,
      extra: { sessionIds: ended.closedIds, sessionSeconds: ended.closedSeconds, submissionCount: updated.submissionCount },
    });
    return { id: updated.id, status: updated.status };
  });
}

/** Pauses active work on a client revision (closes active session with reason 'paused'). */
export async function pauseClientRevision(ctx: AuthContext, revisionId: string) {
  return withAuthTx(ctx, async (tx) => {
    const { task, rev } = await loadForTransition(tx, ctx, revisionId);
    assertAssignee(ctx, rev);
    assertTaskStillCompleted(task);
    const now = new Date();
    const ended = await endRevisionSessionsTx(tx, ctx, rev.id, "paused", rev.status, now);
    return { id: rev.id, status: rev.status, closedSeconds: ended.closedSeconds };
  });
}

function assertReviewerNotAssignee(ctx: AuthContext, rev: RevisionRow) {
  if (rev.assigneeId === ctx.userId && ctx.role !== "admin" && ctx.role !== "super_admin") {
    throw httpError("Unauthorized: you cannot review your own work", 403);
  }
}

/** Optional soft claim: submitted → reviewing (records who is reviewing). */
export async function beginClientRevisionReview(ctx: AuthContext, revisionId: string) {
  return withAuthTx(ctx, async (tx) => {
    const { task, rev } = await loadForTransition(tx, ctx, revisionId);
    assertManager(ctx, task);
    assertReviewerNotAssignee(ctx, rev);
    assertTransition(rev, "begin_review");
    const now = new Date();
    const updated = await guardedUpdate(tx, rev, {
      status: "reviewing", actionOwner: actionOwnerForStatus("reviewing"), reviewerId: ctx.userId, reviewStartedAt: now,
    });
    await recordEvent(tx, ctx, task, rev, { type: "review_started", assigneeId: rev.assigneeId, fromStatus: rev.status, toStatus: "reviewing", at: now, description: `CR${rev.revisionNumber} review started` });
    return { id: updated.id, status: updated.status };
  });
}

/** TL returns for corrections: SAME revision and number, feedback recorded, staff must explicitly resume (new session). */
export async function returnClientRevision(ctx: AuthContext, revisionId: string, feedback: string) {
  const text = cleanText(feedback, "Feedback", true)!;
  return withAuthTx(ctx, async (tx) => {
    const { task, rev } = await loadForTransition(tx, ctx, revisionId);
    assertManager(ctx, task);
    assertReviewerNotAssignee(ctx, rev);
    assertTransition(rev, "return");
    const now = new Date();
    const updated = await guardedUpdate(tx, rev, {
      status: "rework_required", actionOwner: actionOwnerForStatus("rework_required"), returnCount: { increment: 1 }, reviewerId: ctx.userId,
    });
    await recordEvent(tx, ctx, task, rev, {
      type: "returned", assigneeId: rev.assigneeId, fromStatus: rev.status, toStatus: "rework_required", feedback: text, at: now,
      description: `CR${rev.revisionNumber} returned for corrections (round ${updated.returnCount})`, extra: { returnCount: updated.returnCount },
    });
    return { id: updated.id, status: updated.status };
  });
}

/** TL approves: approved + closed in one step. Does NOT touch the Task, its milestone, or the project sequence. */
export async function approveClientRevision(ctx: AuthContext, revisionId: string) {
  return withAuthTx(ctx, async (tx) => {
    const { task, rev } = await loadForTransition(tx, ctx, revisionId);
    assertManager(ctx, task);
    assertReviewerNotAssignee(ctx, rev);
    assertTransition(rev, "approve");
    const now = new Date();
    const closedAt = new Date(now.getTime() + 1);
    const updated = await guardedUpdate(tx, rev, {
      status: "closed", actionOwner: actionOwnerForStatus("closed"), reviewerId: ctx.userId,
      approvedAt: now, approvedById: ctx.userId, closedAt, closedById: ctx.userId,
    });
    await recordEvent(tx, ctx, task, rev, { type: "approved", assigneeId: rev.assigneeId, fromStatus: rev.status, toStatus: "approved", at: now, description: `CR${rev.revisionNumber} approved` });
    await recordEvent(tx, ctx, task, rev, { type: "closed", assigneeId: rev.assigneeId, fromStatus: "approved", toStatus: "closed", at: closedAt, description: `CR${rev.revisionNumber} closed` });
    return { id: updated.id, status: updated.status };
  });
}

/** Admin / project TL withdraws a revision (mistaken or withdrawn request). Reason required. History is kept. */
export async function cancelClientRevision(ctx: AuthContext, revisionId: string, reason: string) {
  const text = cleanText(reason, "Cancellation reason", true)!;
  if (text.length < 10) throw httpError("Cancellation reason must be at least 10 characters long.", 422);

  return withAuthTx(ctx, async (tx) => {
    const { task, rev } = await loadForTransition(tx, ctx, revisionId);
    assertManager(ctx, task);
    assertTransition(rev, "cancel");
    const now = new Date();

    // The coordinator classifies first: stale/ambiguous revision sessions block the cancellation (409).
    await endRevisionSessionsTx(tx, ctx, rev.id, "closed", "cancelled", now);
    const updated = await guardedUpdate(tx, rev, {
      status: "cancelled", actionOwner: actionOwnerForStatus("cancelled"), cancelledAt: now, cancelledById: ctx.userId, cancelReason: text,
    });
    await recordEvent(tx, ctx, task, rev, { type: "cancelled", assigneeId: rev.assigneeId, fromStatus: rev.status, toStatus: "cancelled", feedback: text, at: now, description: `CR${rev.revisionNumber} cancelled: ${text}` });
    return { id: updated.id, status: updated.status };
  });
}

// ─── Reads ───────────────────────────────────────────────────────────────────

export interface ClientRevisionDto {
  id: string;
  taskId: string;
  revisionNumber: number;
  chip: string;
  source: string;
  requestDescription: string;
  clientFeedback: string | null;
  clientRequestedAt: Date | null;
  requestedAt: Date;
  requestedById: string;
  requestedByName: string | null;
  status: ClientRevisionStatus;
  statusLabel: string;
  actionOwner: string;
  actionOwnerLabel: string;
  pendingAction: string;
  isOpen: boolean;
  bucket: ClientRevisionBucket | null;
  assigneeId: string | null;
  assigneeName: string | null;
  assignedAt: Date | null;
  dueDate: Date | null;
  firstStartedAt: Date | null;
  lastStartedAt: Date | null;
  firstSubmittedAt: Date | null;
  lastSubmittedAt: Date | null;
  submissionCount: number;
  returnCount: number;
  reviewerId: string | null;
  reviewerName: string | null;
  approvedAt: Date | null;
  approvedByName: string | null;
  closedAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  latestReturnFeedback: string | null;
  workSeconds: number;
  sessionCount: number;
  hasOpenSession: boolean;
  waitingSeconds: number | null;
  turnaroundSeconds: number | null;
  completionSnapshot: { completedAt: Date | null; approvedAt: Date | null; approvedById: string | null };
  task?: { id: string; title: string; status: string };
  project?: { id: string; name: string };
  stage?: { id: string; name: string } | null;
  capabilities: RevisionCapabilities;
  events?: { id: string; type: string; actorId: string; actorName: string | null; assigneeId: string | null; assigneeName: string | null; fromStatus: string | null; toStatus: string | null; feedback: string | null; at: Date }[];
  sessions?: { id: string; userId: string; userName: string | null; startedAt: Date; endedAt: Date | null; durationSeconds: number | null; startEvent: string; endReason: string | null; open: boolean }[];
}

type RevWithTask = RevisionRow & {
  task: { id: string; title: string; status: string; stage: { id: string; name: string } | null; project: { id: string; name: string; teamLeadId: string | null } };
};

const REV_TASK_INCLUDE = {
  task: { select: { id: true, title: true, status: true, stage: { select: { id: true, name: true } }, project: { select: { id: true, name: true, teamLeadId: true } } } },
} as const;

async function hydrate(tx: AuthTx, ctx: AuthContext, revs: RevWithTask[], detail: boolean, serverNow: Date): Promise<ClientRevisionDto[]> {
  if (revs.length === 0) return [];
  const ids = revs.map((r) => r.id);
  const [sessions, events] = await Promise.all([
    tx.taskWorkSession.findMany({ where: { firmId: ctx.firmId, clientRevisionId: { in: ids } }, orderBy: { startedAt: "asc" } }),
    tx.taskClientRevisionEvent.findMany({
      where: { firmId: ctx.firmId, revisionId: { in: ids }, ...(detail ? {} : { type: "returned" }) },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
  ]);
  const userIds = Array.from(new Set([
    ...revs.flatMap((r) => [r.requestedById, r.assigneeId, r.reviewerId, r.approvedById]),
    ...(detail ? events.flatMap((e) => [e.actorId, e.assigneeId]) : []),
    ...(detail ? sessions.map((s) => s.userId) : []),
  ].filter((v): v is string => !!v)));
  const users = userIds.length ? await tx.user.findMany({ where: { id: { in: userIds }, firmId: ctx.firmId }, select: { id: true, name: true } }) : [];
  const nm = new Map(users.map((u) => [u.id, u.name]));
  const split = splitWorkTime(sessions, serverNow);

  return revs.map((r) => {
    const st = getClientRevisionActionState(r.status);
    const mySessions = sessions.filter((s) => s.clientRevisionId === r.id);
    const hasOpenSession = mySessions.some((s) => !s.endedAt);
    const returned = events.filter((e) => e.revisionId === r.id && e.type === "returned");
    const w = split.byRevision[r.id];
    const isOpen = isClientRevisionOpen(r.status);
    const waitingFrom = r.status === "submitted" || r.status === "reviewing" ? r.lastSubmittedAt : null;
    return {
      id: r.id, taskId: r.taskId, revisionNumber: r.revisionNumber, chip: `CR${r.revisionNumber}`, source: r.source,
      requestDescription: r.requestDescription, clientFeedback: r.clientFeedback, clientRequestedAt: r.clientRequestedAt,
      requestedAt: r.requestedAt, requestedById: r.requestedById, requestedByName: nm.get(r.requestedById) ?? null,
      status: st.status, statusLabel: st.statusLabel, actionOwner: r.actionOwner, actionOwnerLabel: st.ownerLabel, pendingAction: st.action,
      isOpen, bucket: bucketForStatus(r.status),
      assigneeId: r.assigneeId, assigneeName: r.assigneeId ? nm.get(r.assigneeId) ?? null : null, assignedAt: r.assignedAt, dueDate: r.dueDate,
      firstStartedAt: r.firstStartedAt, lastStartedAt: r.lastStartedAt, firstSubmittedAt: r.firstSubmittedAt, lastSubmittedAt: r.lastSubmittedAt,
      submissionCount: r.submissionCount, returnCount: r.returnCount,
      reviewerId: r.reviewerId, reviewerName: r.reviewerId ? nm.get(r.reviewerId) ?? null : null,
      approvedAt: r.approvedAt, approvedByName: r.approvedById ? nm.get(r.approvedById) ?? null : null, closedAt: r.closedAt,
      cancelledAt: r.cancelledAt, cancelReason: r.cancelReason,
      latestReturnFeedback: returned.length ? returned[returned.length - 1].feedback : null,
      workSeconds: w?.seconds ?? 0, sessionCount: w?.sessionCount ?? 0, hasOpenSession,
      waitingSeconds: waitingFrom ? Math.max(0, Math.round((serverNow.getTime() - waitingFrom.getTime()) / 1000)) : null,
      turnaroundSeconds: r.closedAt ? Math.max(0, Math.round((r.closedAt.getTime() - r.requestedAt.getTime()) / 1000)) : null,
      completionSnapshot: { completedAt: r.taskCompletedAtSnapshot, approvedAt: r.taskApprovedAtSnapshot, approvedById: r.taskApprovedByIdSnapshot },
      task: { id: r.task.id, title: r.task.title, status: r.task.status },
      project: { id: r.task.project.id, name: r.task.project.name },
      stage: r.task.stage,
      capabilities: computeRevisionCapabilities(
        { userId: ctx.userId, role: ctx.role },
        { status: r.status, assigneeId: r.assigneeId, projectTeamLeadId: r.task.project.teamLeadId, assigneeHasOpenSession: r.assigneeId ? mySessions.some((s) => !s.endedAt && s.userId === r.assigneeId) : false }
      ),
      ...(detail ? {
        events: events.filter((e) => e.revisionId === r.id).map((e) => ({
          id: e.id, type: e.type, actorId: e.actorId, actorName: nm.get(e.actorId) ?? null, assigneeId: e.assigneeId,
          assigneeName: e.assigneeId ? nm.get(e.assigneeId) ?? null : null, fromStatus: e.fromStatus, toStatus: e.toStatus, feedback: e.feedback, at: e.createdAt,
        })),
        sessions: mySessions.map((s) => ({
          id: s.id, userId: s.userId, userName: nm.get(s.userId) ?? null, startedAt: s.startedAt, endedAt: s.endedAt,
          durationSeconds: s.durationSeconds, startEvent: s.startEvent, endReason: s.endReason, open: s.endedAt === null,
        })),
      } : {}),
    };
  });
}

const READ_ALL_ROLES = ["admin", "super_admin", "accounts"];

/** All client revisions of one task, role-scoped, with the split original/revision work time. */
export async function getTaskClientRevisions(ctx: AuthContext, taskId: string) {
  return withAuthTx(ctx, async (tx) => {
    const task = await tx.task.findFirst({
      where: { id: taskId, firmId: ctx.firmId },
      include: { project: { select: { id: true, status: true, teamLeadId: true, staffMembers: { select: { userId: true } } } } },
    });
    const all = !!task && (READ_ALL_ROLES.includes(ctx.role) ||
      (ctx.role === "team_lead" && (task.project.teamLeadId === ctx.userId || task.project.staffMembers.some((m) => m.userId === ctx.userId))));
    if (!task || (!all && ctx.role !== "staff")) throw httpError("Task not found", 404);

    const serverNow = new Date();
    const where = all
      ? { taskId, firmId: ctx.firmId }
      : { taskId, firmId: ctx.firmId, OR: [{ assigneeId: ctx.userId }, { events: { some: { assigneeId: ctx.userId } } }] };
    const revs = await tx.taskClientRevision.findMany({ where, include: REV_TASK_INCLUDE, orderBy: { revisionNumber: "asc" } });
    if (!all && revs.length === 0) throw httpError("Task not found", 404);

    const revisions = await hydrate(tx, ctx, revs as RevWithTask[], true, serverNow);
    const taskSessions = await tx.taskWorkSession.findMany({ where: { firmId: ctx.firmId, taskId }, select: { clientRevisionId: true, startedAt: true, endedAt: true, durationSeconds: true } });
    const split = splitWorkTime(taskSessions, serverNow);
    const totalCount = all ? revisions.length : await tx.taskClientRevision.count({ where: { taskId, firmId: ctx.firmId } });
    const approver = task.approvedById ? await nameOf(tx, ctx, task.approvedById) : null;
    const open = revisions.find((r) => r.isOpen) ?? null;
    const manager = isRevisionManager({ userId: ctx.userId, role: ctx.role }, task.project.teamLeadId);
    const eligible = checkTaskEligibleForClientRevision({ status: task.status, isArchived: task.isArchived, projectStatus: task.project.status });
    return {
      taskId, serverNow, taskStatus: task.status,
      // Original completion record, read straight from the Task (never from the revision).
      completion: { completedAt: task.completedAt, approvedAt: task.approvedAt, approvedByName: approver },
      clientRevisionCount: totalCount,
      underRevision: open !== null,
      openRevision: open,
      canCreate: manager && eligible.ok && !(all ? open : await hasOpenClientRevisionTx(tx, taskId)),
      createBlockedReason: !manager ? null : !eligible.ok ? eligible.reason : open ? `Open client revision ${open.chip} exists` : null,
      workTime: { originalSeconds: split.originalSeconds, originalSessionCount: split.originalSessionCount, revisionSeconds: split.revisionSeconds, revisionSessionCount: split.revisionSessionCount },
      revisions,
    };
  });
}

function managerScope(ctx: AuthContext) {
  return ctx.role === "team_lead" ? { project: { teamLeadId: ctx.userId } } : {};
}
function assertQueueRole(ctx: AuthContext) {
  if (![...READ_ALL_ROLES, "team_lead"].includes(ctx.role)) throw httpError("Unauthorized", 403);
}

const CLOSED_WINDOW_DAYS = 30;

/** Admin / TL view: revisions needing assignment, being worked, awaiting review, returned, recently closed. */
export async function getClientRevisionQueue(ctx: AuthContext) {
  assertQueueRole(ctx);
  return withAuthTx(ctx, async (tx) => {
    const serverNow = new Date();
    const since = new Date(serverNow.getTime() - CLOSED_WINDOW_DAYS * 86400000);
    const revs = await tx.taskClientRevision.findMany({
      where: {
        firmId: ctx.firmId, task: { isArchived: false, ...managerScope(ctx) },
        OR: [{ status: { in: OPEN } }, { status: { in: ["approved", "closed"] }, closedAt: { gte: since } }],
      },
      include: REV_TASK_INCLUDE, orderBy: { requestedAt: "asc" },
    });
    const items = await hydrate(tx, ctx, revs as RevWithTask[], false, serverNow);
    const counts: Record<ClientRevisionBucket, number> = { needs_assignment: 0, with_staff: 0, awaiting_review: 0, returned: 0, closed: 0 };
    for (const i of items) if (i.bucket) counts[i.bucket]++;
    return { serverNow, closedWindowDays: CLOSED_WINDOW_DAYS, counts, items };
  });
}

/** Staff view: revisions assigned to the caller (open first), plus their own past revisions. */
export async function getMyClientRevisions(ctx: AuthContext) {
  return withAuthTx(ctx, async (tx) => {
    const serverNow = new Date();
    const revs = await tx.taskClientRevision.findMany({
      where: { firmId: ctx.firmId, OR: [{ assigneeId: ctx.userId }, { events: { some: { assigneeId: ctx.userId } } }] },
      include: REV_TASK_INCLUDE, orderBy: { requestedAt: "desc" },
    });
    // A revision reassigned away from the caller is no longer theirs to act on, but stays visible as history.
    const items = await hydrate(tx, ctx, revs as RevWithTask[], false, serverNow);
    return {
      serverNow,
      current: items.filter((i) => i.isOpen && i.assigneeId === ctx.userId),
      previous: items.filter((i) => !(i.isOpen && i.assigneeId === ctx.userId)),
    };
  });
}

/** Light overlay for lists / timeline / overview: open revisions the caller may see (taskId, number, status, owner). */
export async function getClientRevisionOverlay(ctx: AuthContext) {
  return withAuthTx(ctx, async (tx) => {
    let scope: Record<string, unknown> = {};
    if (ctx.role === "team_lead") scope = { task: { project: { OR: [{ teamLeadId: ctx.userId }, { staffMembers: { some: { userId: ctx.userId } } }] } } };
    else if (!READ_ALL_ROLES.includes(ctx.role)) scope = { assigneeId: ctx.userId };
    const revs = await tx.taskClientRevision.findMany({
      where: { firmId: ctx.firmId, status: { in: OPEN }, ...scope },
      select: { id: true, taskId: true, revisionNumber: true, status: true, actionOwner: true, assigneeId: true },
    });
    return {
      items: revs.map((r) => {
        const st = getClientRevisionActionState(r.status);
        return { id: r.id, taskId: r.taskId, revisionNumber: r.revisionNumber, chip: `CR${r.revisionNumber}`, status: r.status, statusLabel: st.statusLabel, actionOwner: r.actionOwner, actionOwnerLabel: st.ownerLabel, assigneeId: r.assigneeId };
      }),
    };
  });
}

/** Client-revision metrics from persisted rows only. Never mixed with the pre-completion rework metrics. */
export async function getClientRevisionMetrics(ctx: AuthContext) {
  assertQueueRole(ctx);
  return withAuthTx(ctx, async (tx) => {
    const serverNow = new Date();
    const taskScope = { isArchived: false, ...managerScope(ctx) };
    const revs = await tx.taskClientRevision.findMany({
      where: { firmId: ctx.firmId, task: taskScope },
      select: { id: true, taskId: true, status: true, requestedAt: true, closedAt: true },
    });
    const sessions = await tx.taskWorkSession.findMany({
      where: { firmId: ctx.firmId, clientRevisionId: { not: null }, clientRevision: { task: taskScope } },
      select: { clientRevisionId: true, startedAt: true, endedAt: true, durationSeconds: true },
    });
    const split = splitWorkTime(sessions, serverNow);
    const count = (...s: string[]) => revs.filter((r) => s.includes(r.status)).length;
    const closed = revs.filter((r) => (r.status === "closed" || r.status === "approved") && r.closedAt);
    const turnaround = closed.map((r) => (r.closedAt!.getTime() - r.requestedAt.getTime()) / 1000);
    const closedWork = closed.map((r) => split.byRevision[r.id]?.seconds ?? 0);
    const perTask = new Map<string, number>();
    for (const r of revs) perTask.set(r.taskId, (perTask.get(r.taskId) ?? 0) + 1);
    const topIds = [...perTask.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    const topTasks = topIds.length
      ? await tx.task.findMany({ where: { id: { in: topIds.map(([id]) => id) }, firmId: ctx.firmId }, select: { id: true, title: true, project: { select: { id: true, name: true } } } })
      : [];
    const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
    return {
      serverNow,
      totalRequests: revs.length,
      ongoing: revs.filter((r) => isClientRevisionOpen(r.status)).length,
      awaitingAssignment: count("requested"),
      awaitingStaff: count("assigned", "rework_required"),
      inProgress: count("in_progress"),
      awaitingTlReview: count("submitted", "reviewing"),
      returnedForCorrections: count("rework_required"),
      approvedAndClosed: closed.length,
      cancelled: count("cancelled"),
      // Calendar time from request to closure (NOT working time), cancelled excluded.
      avgTurnaroundSeconds: avg(turnaround),
      avgWorkSecondsPerClosed: avg(closedWork),
      totalRevisionWorkSeconds: split.revisionSeconds,
      topTasks: topIds.map(([id, n]) => ({ taskId: id, count: n, title: topTasks.find((t) => t.id === id)?.title ?? "", project: topTasks.find((t) => t.id === id)?.project ?? null })),
    };
  });
}
