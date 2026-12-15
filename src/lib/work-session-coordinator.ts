/**
 * ARCH OS - Work Session Lifecycle Coordinator (single owner of every TaskWorkSession write except Option A resolution)
 *
 * Every create / close of a TaskWorkSession goes through this module:
 *  - openWorkSessionTx / beginTaskWorkSessionTx : start, resume, switch (original task or Client Revision)
 *  - closeOpenSessionsTx (+ thin wrappers)       : pause, break, interim departure, checkout, submit, reassign,
 *                                                  cancel, archive, status change, deactivation, project cancel
 *  - assertNoStaleOrAmbiguousSessionsTx          : read-only block check for history-affecting operations
 * The only other writer is work-session-resolution.service.ts (admin Option A closure of a STALE/AMBIGUOUS session),
 * which is audited in TaskWorkSessionAdjustment and protected by database triggers.
 *
 * Rules enforced here:
 *  - A stale / ambiguous session is NEVER closed at "now". Strict closers throw 409 STALE_SESSION_BLOCKED before any
 *    row is changed; "skip" closers (break / interim departure / checkout) close only live ACTIVE sessions and leave
 *    unsafe ones open and untouched for Admin resolution.
 *  - One open session per user per firm: per-user advisory lock (taken in ascending user-id order, with a lock
 *    timeout), row locks, guarded updates (WHERE endedAt IS NULL) and the partial unique index as the final guard.
 *  - Client Revision sessions and original-task sessions are separated by an explicit clientRevisionId filter.
 */

import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { AuthTx } from "@/lib/db-tx";
import type { AuthContext } from "@/services/auth.service";
import { classifyWorkSession, type ClassificationResult } from "./work-session-classifier";
import { getDateInTimezone } from "./timezone";
import { projectCompletedError } from "./project-completed-error";
import { heldStageIdsTx, PAYMENT_HOLD_MESSAGE } from "@/services/payment.service";

export type WorkSessionEvent = "start" | "resume" | "checkin" | "switch";

export interface CoordinatorSessionResult {
  created: boolean;
  sessionId: string | null;
  previousClosedSessionId?: string | null;
  task: any;
}

export class WorkSessionConflictError extends Error {
  statusCode: number;
  code: string;
  affectedSessions?: any[];

  constructor(message: string, code = "WORK_SESSION_CONFLICT", statusCode = 409, affectedSessions?: any[]) {
    super(message);
    this.name = "WorkSessionConflictError";
    this.statusCode = statusCode;
    this.code = code;
    this.affectedSessions = affectedSessions;
  }
}

/**
 * Maps the stable markers raised by the database guard triggers (message prefix `ARCHOS_ERR:<CODE>`, SQLSTATE class AW)
 * and the lock timeout (55P03) to safe application errors. Anything else is returned unchanged.
 */
export function translateWorkSessionDbError(err: any): any {
  if (err instanceof WorkSessionConflictError) return err;
  const completed = projectCompletedError(err);
  if (completed) return new WorkSessionConflictError(completed.message, completed.code, completed.statusCode);
  const text = `${err?.message ?? ""} ${JSON.stringify(err?.meta ?? {})}`;
  const m = /ARCHOS_ERR:([A-Z_]+)/.exec(text);
  if (m) {
    const code = m[1];
    const status = code === "INVALID_ADJUSTMENT" ? 422 : 409;
    return new WorkSessionConflictError("This record is protected by the audit rules and cannot be changed that way.", code, status);
  }
  if (/55P03|lock timeout|could not obtain lock/i.test(text)) {
    return new WorkSessionConflictError("The request could not obtain the work lock in time. Please retry.", "LOCK_TIMEOUT", 409);
  }
  if (/40P01|deadlock detected/i.test(text)) {
    return new WorkSessionConflictError("The request conflicted with a concurrent change. Please retry.", "CONCURRENT_CONFLICT", 409);
  }
  return err;
}

/** Returns firm timezone or default 'Asia/Kolkata'. */
export async function getFirmTimezone(tx: AuthTx, firmId: string): Promise<string> {
  const firm = await tx.firm.findUnique({ where: { id: firmId }, select: { timezone: true } });
  return firm?.timezone || "Asia/Kolkata";
}

/**
 * L0 lock: serialises every work-session mutation of the given users for the rest of the transaction.
 * Always acquired in ascending user-id order (no lock-order inversion between multi-user operations) and bounded by
 * lock_timeout so a stuck holder produces a retryable 409 instead of an indefinite wait.
 */
export async function lockUsersForWorkTx(tx: AuthTx, userIds: string[]) {
  const ids = Array.from(new Set(userIds.filter(Boolean))).sort();
  if (ids.length === 0) return;
  await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '10s'`);
  for (const id of ids) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"user-work:" + id}, 0))`;
  }
}

/** Retrieves the currently open WorkSession for a user across the firm, if any. */
export async function getActiveUserSessionTx(tx: AuthTx, firmId: string, userId: string) {
  return tx.taskWorkSession.findFirst({
    where: { firmId, userId, endedAt: null },
    include: {
      task: {
        select: {
          id: true, title: true, status: true, projectId: true,
          project: { select: { id: true, name: true, status: true } },
          stageId: true, stage: { select: { id: true, name: true } },
        },
      },
      clientRevision: { select: { id: true, revisionNumber: true, status: true } },
    },
    orderBy: { startedAt: "desc" },
  });
}

// ─── Scope + classification ──────────────────────────────────────────────────

export interface SessionScope {
  taskId?: string;
  projectId?: string;
  userId?: string;
  /** undefined = any session; null = original-task sessions only; string = that Client Revision only. */
  clientRevisionId?: string | null;
}

function scopeWhere(ctx: AuthContext, scope: SessionScope): Prisma.TaskWorkSessionWhereInput {
  const where: Prisma.TaskWorkSessionWhereInput = { firmId: ctx.firmId, endedAt: null };
  if (scope.taskId) where.taskId = scope.taskId;
  if (scope.userId) where.userId = scope.userId;
  if (scope.projectId) where.task = { projectId: scope.projectId };
  if (scope.clientRevisionId !== undefined) where.clientRevisionId = scope.clientRevisionId;
  return where;
}

const SESSION_INCLUDE = {
  task: { select: { id: true, title: true, status: true, isArchived: true, projectId: true, project: { select: { status: true } } } },
} as const;

export interface ClassifiedSession {
  session: any;
  result: ClassificationResult;
}

/** Classifies already-loaded open sessions (read-only; never writes). */
export async function classifySessionsTx(tx: AuthTx, ctx: AuthContext, sessions: any[], now = new Date()): Promise<ClassifiedSession[]> {
  if (sessions.length === 0) return [];
  const tz = await getFirmTimezone(tx, ctx.firmId);
  const userIds = Array.from(new Set(sessions.map((s) => s.userId)));
  const counts = await tx.taskWorkSession.groupBy({
    by: ["userId"],
    where: { firmId: ctx.firmId, userId: { in: userIds }, endedAt: null },
    _count: { _all: true },
  });
  const countMap = new Map(counts.map((c) => [c.userId, c._count._all]));
  const out: ClassifiedSession[] = [];
  for (const s of sessions) {
    const sessionDate = getDateInTimezone(new Date(s.startedAt), tz);
    const att = await tx.attendanceSession.findFirst({
      where: { firmId: ctx.firmId, userId: s.userId, date: sessionDate },
      select: { status: true, date: true },
    });
    const result = classifyWorkSession(s, {
      firmTimezone: tz,
      now,
      userOpenSessionsCount: countMap.get(s.userId) ?? 1,
      attendanceStatus: att?.status ?? null,
      attendanceDate: att?.date ?? null,
      taskStatus: s.task?.status,
      taskIsArchived: s.task?.isArchived,
      projectStatus: s.task?.project?.status,
    });
    out.push({ session: s, result });
  }
  return out;
}

function blockedError(unsafe: ClassifiedSession[]) {
  const details = unsafe.map((s) => ({
    sessionId: s.session.id,
    taskId: s.session.taskId,
    clientRevisionId: s.session.clientRevisionId ?? null,
    taskTitle: s.session.task?.title,
    userId: s.session.userId,
    startedAt: s.session.startedAt,
    classification: s.result.classification,
    reasons: s.result.reasons,
  }));
  return new WorkSessionConflictError(
    `Operation blocked: ${unsafe.length} open work session(s) are stale or ambiguous. Admin resolution is required before proceeding.`,
    "STALE_SESSION_BLOCKED",
    409,
    details
  );
}

/**
 * Read-only block check used by history-affecting operations. Throws 409 STALE_SESSION_BLOCKED if ANY open session in
 * scope is stale or ambiguous; otherwise returns the live ACTIVE sessions (callers close them with closeOpenSessionsTx).
 */
export async function assertNoStaleOrAmbiguousSessionsTx(
  tx: AuthTx,
  ctx: AuthContext,
  scope: SessionScope
): Promise<{ activeSessions: any[] }> {
  const open = await tx.taskWorkSession.findMany({ where: scopeWhere(ctx, scope), include: SESSION_INCLUDE });
  const classified = await classifySessionsTx(tx, ctx, open);
  const unsafe = classified.filter((c) => c.result.classification === "stale" || c.result.classification === "ambiguous");
  if (unsafe.length > 0) throw blockedError(unsafe);
  return { activeSessions: classified.map((c) => c.session) };
}

/**
 * D1 (Option B): removing a staff member from a project is BLOCKED while they have ANY open work session on a task of
 * that project (live or stale). Nothing is closed, nothing is altered: the member must stop their own timer first
 * (pause / submit / switch), then the removal is allowed. Race-safe: the per-user work lock is the same one every
 * session start/close takes, so a concurrent Start cannot slip in between this check and the membership update (the
 * caller's transaction holds the lock until commit).
 */
export async function assertNoOpenSessionsBlockingRemovalTx(
  tx: AuthTx,
  ctx: AuthContext,
  scope: { projectId: string; userId: string }
): Promise<void> {
  await lockUsersForWorkTx(tx, [scope.userId]);
  const open = await tx.taskWorkSession.findMany({
    where: scopeWhere(ctx, { projectId: scope.projectId, userId: scope.userId }),
    select: { id: true, taskId: true, startedAt: true, task: { select: { title: true } } },
    orderBy: { startedAt: "asc" },
  });
  if (open.length === 0) return;
  throw new WorkSessionConflictError(
    "This staff member has an active task timer on this project. Ask them to stop the timer (pause the task, submit it for review or switch away) before removing them from the project. Nothing was changed.",
    "ACTIVE_TIMER_BLOCKS_REMOVAL",
    409,
    open.map((s) => ({ sessionId: s.id, taskId: s.taskId, taskTitle: s.task?.title, startedAt: s.startedAt }))
  );
}

// ─── Closers ─────────────────────────────────────────────────────────────────

export interface CloseOptions {
  endReason: string;
  toStatus?: string | null;
  now?: Date;
  /** 'block' (default): any stale/ambiguous session in scope aborts with 409 before changes. 'skip': leave them open. */
  unsafe?: "block" | "skip";
}

export interface CloseResult {
  closedIds: string[];
  closedSeconds: number;
  skippedUnsafe: { sessionId: string; classification: string }[];
}

/**
 * Closes the live ACTIVE open sessions in scope at server time. The single closer for every lifecycle transition.
 * Race-safe: user advisory locks (ascending), row locks, guarded UPDATE ... WHERE endedAt IS NULL.
 */
export async function closeOpenSessionsTx(tx: AuthTx, ctx: AuthContext, scope: SessionScope, options: CloseOptions): Promise<CloseResult> {
  const now = options.now ?? new Date();
  const mode = options.unsafe ?? "block";

  // 1. Find the affected users (unlocked read), lock them, then re-read under the lock.
  const preview = await tx.taskWorkSession.findMany({ where: scopeWhere(ctx, scope), select: { userId: true } });
  if (preview.length === 0) return { closedIds: [], closedSeconds: 0, skippedUnsafe: [] };
  await lockUsersForWorkTx(tx, preview.map((p) => p.userId));

  const open = await tx.taskWorkSession.findMany({ where: scopeWhere(ctx, scope), include: SESSION_INCLUDE });
  if (open.length === 0) return { closedIds: [], closedSeconds: 0, skippedUnsafe: [] };
  const ids = open.map((s) => s.id);
  await tx.$queryRaw`SELECT id FROM "TaskWorkSession" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;

  // 2. Classify BEFORE any closure.
  const classified = await classifySessionsTx(tx, ctx, open, now);
  const unsafe = classified.filter((c) => c.result.classification === "stale" || c.result.classification === "ambiguous");
  if (unsafe.length > 0 && mode === "block") throw blockedError(unsafe);

  // 3. Close only live active sessions, using the server timestamp.
  const closedIds: string[] = [];
  let closedSeconds = 0;
  for (const c of classified) {
    if (c.result.classification !== "active") continue;
    const s = c.session;
    // A session that was opened by a concurrent request after this request took its timestamp must not end before it
    // started: clamp to the session start (duration 0) instead of violating the database guard.
    const startedMs = new Date(s.startedAt).getTime();
    const endAt = now.getTime() < startedMs ? new Date(startedMs) : now;
    const durationSeconds = Math.max(0, Math.round((endAt.getTime() - startedMs) / 1000));
    const res = await tx.taskWorkSession.updateMany({
      where: { id: s.id, endedAt: null },
      data: { endedAt: endAt, durationSeconds, endedById: ctx.userId, endReason: options.endReason, toStatus: options.toStatus ?? null },
    });
    if (res.count === 1) {
      closedIds.push(s.id);
      closedSeconds += durationSeconds;
    }
  }
  return {
    closedIds,
    closedSeconds,
    skippedUnsafe: unsafe.map((u) => ({ sessionId: u.session.id, classification: u.result.classification })),
  };
}

/** Closes one specific open session (strict: a stale/ambiguous session is never closed here). */
export async function closeSpecificWorkSessionTx(
  tx: AuthTx,
  ctx: AuthContext,
  sessionId: string,
  options: { endReason: string; toStatus?: string | null; now?: Date }
) {
  const s = await tx.taskWorkSession.findUnique({ where: { id: sessionId }, select: { id: true, firmId: true, userId: true, endedAt: true, taskId: true, clientRevisionId: true } });
  if (!s || s.firmId !== ctx.firmId) throw new WorkSessionConflictError("Work session not found", "NOT_FOUND", 404);
  if (s.endedAt !== null) return { alreadyClosed: true, sessionId: s.id, durationSeconds: 0 };
  const r = await closeOpenSessionsTx(tx, ctx, { userId: s.userId, taskId: s.taskId, clientRevisionId: s.clientRevisionId ?? null }, { ...options, unsafe: "block" });
  return { alreadyClosed: r.closedIds.length === 0, sessionId: s.id, durationSeconds: r.closedSeconds };
}

/** Original-task closer (submit, pause, reassign, cancel...). Client Revision sessions are NOT touched unless asked. */
export async function closeTaskSessionsTx(
  tx: AuthTx,
  ctx: AuthContext,
  taskId: string,
  reason: string,
  toStatus: string | null,
  now: Date = new Date(),
  opts: { includeRevisions?: boolean } = {}
) {
  return closeOpenSessionsTx(tx, ctx, { taskId, clientRevisionId: opts.includeRevisions ? undefined : null }, { endReason: reason, toStatus, now, unsafe: "block" });
}

/** Client Revision closer: only sessions tagged with that revision. */
export async function closeRevisionSessionsTx(tx: AuthTx, ctx: AuthContext, revisionId: string, reason: string, toStatus: string, now: Date = new Date()) {
  return closeOpenSessionsTx(tx, ctx, { clientRevisionId: revisionId }, { endReason: reason, toStatus, now, unsafe: "block" });
}

/**
 * Break / interim departure / checkout: closes the user's live ACTIVE sessions; stale or ambiguous sessions are left
 * open and untouched (never credited) so the workday action itself can still complete.
 */
export async function closeUserWorkSessionsTx(
  tx: AuthTx,
  ctx: AuthContext,
  userId: string,
  options: { endReason: string; toStatus?: string | null; now?: Date }
) {
  const r = await closeOpenSessionsTx(tx, ctx, { userId }, { ...options, unsafe: "skip" });
  return { closedCount: r.closedIds.length, closedIds: r.closedIds, totalClosedSeconds: r.closedSeconds, skippedUnsafe: r.skippedUnsafe };
}

// ─── Opening ─────────────────────────────────────────────────────────────────

/**
 * Opens (or resumes / switches to) a work session for the actor. Used for original tasks and Client Revisions.
 * - Idempotent when the same task/revision is already open.
 * - A different open session is closed first ONLY with autoSwitch and ONLY if it is a live active session; a stale or
 *   ambiguous one blocks (409 STALE_SESSION_BLOCKED) so forgotten time is never silently credited.
 */
export async function openWorkSessionTx(
  tx: AuthTx,
  ctx: AuthContext,
  input: {
    taskId: string;
    firmId: string;
    fromStatus: string;
    clientRevisionId?: string | null;
    event?: WorkSessionEvent;
    autoSwitch?: boolean;
    now?: Date;
  }
): Promise<{ created: boolean; sessionId: string; previousClosedSessionId: string | null; event: WorkSessionEvent; startedAt: Date }> {
  const workerId = ctx.userId;
  const revisionId = input.clientRevisionId ?? null;
  await lockUsersForWorkTx(tx, [workerId]);
  // Server time is read AFTER the user lock is held, so timestamps are monotonic across serialised requests.
  const now = new Date(Math.max((input.now ?? new Date(0)).getTime(), Date.now()));

  // Workday guard (every start path: dashboard, workspace, switch, Client Revision, direct API): no task timer may be
  // started during a break (a break closes the session and ending it never resumes work: the employee must end the
  // break and then start a task explicitly) nor after the day was checked out. Firms/users without an attendance
  // record for today (e.g. attendance not tracked) are unaffected.
  const tzForStart = await getFirmTimezone(tx, ctx.firmId);
  const todayAtt = await tx.attendanceSession.findFirst({
    where: { firmId: ctx.firmId, userId: workerId, date: getDateInTimezone(now, tzForStart) },
    select: { status: true },
  });
  if (todayAtt?.status === "on_break") {
    throw new WorkSessionConflictError("You are on a break. End your break, then start a task.", "ON_BREAK", 409);
  }
  if (todayAtt?.status === "checked_out") {
    throw new WorkSessionConflictError("Your workday is already checked out, so a task cannot be started today.", "WORKDAY_CHECKED_OUT", 409);
  }

  const existing = await tx.taskWorkSession.findFirst({
    where: { firmId: ctx.firmId, userId: workerId, endedAt: null },
    include: SESSION_INCLUDE,
  });
  let previousClosedSessionId: string | null = null;
  if (existing) {
    if (existing.taskId === input.taskId && existing.clientRevisionId === revisionId) {
      // Idempotent resume is ONLY for a live ACTIVE session. A stale / ambiguous open session on this very task is not a
      // running timer: starting "again" must not report it as resumed (the UI would show a timer that never runs and the
      // forgotten time would look legitimate). Nothing is closed, modified or credited: Admin resolution / the owner's
      // declaration remains the only way out (same 409 as every other history-affecting operation).
      const [classified] = await classifySessionsTx(tx, ctx, [existing], now);
      if (classified && (classified.result.classification === "stale" || classified.result.classification === "ambiguous")) {
        throw blockedError([classified]);
      }
      return { created: false, sessionId: existing.id, previousClosedSessionId: null, event: "resume", startedAt: now };
    }
    if (!input.autoSwitch) {
      throw new WorkSessionConflictError(
        "You already have an active timer running on another task. Please switch or pause your current task first.",
        "ALREADY_WORKING_ON_ANOTHER_TASK",
        409,
        [{ id: existing.id, taskId: existing.taskId }]
      );
    }
    const closed = await closeOpenSessionsTx(tx, ctx, { userId: workerId }, { endReason: "switch", toStatus: null, now, unsafe: "block" });
    previousClosedSessionId = closed.closedIds[0] ?? null;
  }

  // Payment hold (owner, 2026-12-15): a stage held back by an unpaid payment cannot be worked on, on any start path (start, resume, switch,
  // check-in, Client Revision, direct API). A timer that is already running is not stopped (the idempotent resume above returns first).
  const held = await tx.task.findFirst({ where: { id: input.taskId, firmId: ctx.firmId }, select: { stageId: true } });
  if (held?.stageId && (await heldStageIdsTx(tx, ctx.firmId, { stageIds: [held.stageId] })).has(held.stageId)) {
    throw new WorkSessionConflictError(PAYMENT_HOLD_MESSAGE, "PAYMENT_HOLD", 409);
  }

  const priorCount = await tx.taskWorkSession.count({
    where: revisionId ? { clientRevisionId: revisionId } : { taskId: input.taskId, firmId: ctx.firmId, clientRevisionId: null },
  });
  const event: WorkSessionEvent = input.event ?? (priorCount > 0 ? "resume" : "start");
  const sessionId = randomUUID();

  await tx.$executeRaw`SAVEPOINT work_session_open`;
  try {
    await tx.taskWorkSession.create({
      data: {
        id: sessionId, firmId: input.firmId, taskId: input.taskId, userId: workerId, startedAt: now, startedById: ctx.userId,
        startEvent: event, fromStatus: input.fromStatus, clientRevisionId: revisionId,
      },
    });
    await tx.$executeRaw`RELEASE SAVEPOINT work_session_open`;
  } catch (err: any) {
    if (err?.code === "P2002") {
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT work_session_open`;
      const fallback = await tx.taskWorkSession.findFirst({
        where: { firmId: ctx.firmId, userId: workerId, endedAt: null },
        select: { id: true, taskId: true, clientRevisionId: true },
      });
      if (fallback && fallback.taskId === input.taskId && fallback.clientRevisionId === revisionId) {
        return { created: false, sessionId: fallback.id, previousClosedSessionId: null, event, startedAt: now };
      }
      throw new WorkSessionConflictError("You already have an open work session. Switch or pause it first.", "ALREADY_WORKING_ON_ANOTHER_TASK", 409);
    }
    throw err;
  }
  return { created: true, sessionId, previousClosedSessionId, event, startedAt: now };
}

/**
 * Original-task start / resume / switch. Validates the task, opens the session via the core, and applies the task
 * transition (status in_progress, startedAt first time only, rework cycle stamp). Never used for Client Revisions.
 */
export async function beginTaskWorkSessionTx(
  tx: AuthTx,
  ctx: AuthContext,
  taskId: string,
  options: { forcedEvent?: WorkSessionEvent; autoSwitch?: boolean; now?: Date } = {}
): Promise<CoordinatorSessionResult> {
  const now = options.now || new Date();
  const workerId = ctx.userId;

  // Lock order everywhere: user work lock (L0) BEFORE the task row, so start/submit/cancel on the same user cannot deadlock.
  await lockUsersForWorkTx(tx, [workerId]);
  await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${taskId} FOR UPDATE`;
  const task = await tx.task.findUnique({
    where: { id: taskId },
    include: { project: { select: { id: true, status: true, teamLeadId: true } } },
  });

  if (!task) throw new WorkSessionConflictError("Task not found", "NOT_FOUND", 404);
  if (task.firmId !== ctx.firmId) throw new WorkSessionConflictError("Task does not belong to this firm", "FORBIDDEN", 403);
  // Admin start-on-behalf is prohibited: only the assignee can start their own timer.
  if (task.assigneeId !== workerId) {
    throw new WorkSessionConflictError("Unauthorized: task is not assigned to you", "FORBIDDEN", 403);
  }
  if (task.isArchived) throw new WorkSessionConflictError("Cannot start work on an archived task", "TASK_ARCHIVED", 422);
  if (task.project?.status === "cancelled") {
    throw new WorkSessionConflictError("Cannot start a task belonging to a cancelled project", "PROJECT_CANCELLED", 422);
  }
  const STARTABLE_STATES = ["todo", "assigned", "active", "in_progress", "revision_requested"];
  if (!STARTABLE_STATES.includes(task.status)) {
    throw new WorkSessionConflictError(`Task cannot be started from state: ${task.status}`, "INVALID_TASK_STATUS", 422);
  }

  const opened = await openWorkSessionTx(tx, ctx, {
    taskId, firmId: task.firmId, fromStatus: task.status, clientRevisionId: null,
    event: options.forcedEvent, autoSwitch: options.autoSwitch, now,
  });
  if (!opened.created) return { created: false, sessionId: opened.sessionId, task };

  // The session, the task start time and the rework stamp share ONE server timestamp (taken under the user lock).
  const stamp = opened.startedAt;
  // A check-in start is a first start only when the task has no earlier session (it carries no start/resume distinction itself).
  const isResume =
    opened.event === "checkin"
      ? (await tx.taskWorkSession.count({ where: { taskId, firmId: ctx.firmId, clientRevisionId: null, id: { not: opened.sessionId } } })) > 0
      : opened.event !== "start";
  if (task.status !== "in_progress" || !task.startedAt) {
    await tx.task.update({ where: { id: task.id }, data: { status: "in_progress", startedAt: task.startedAt ?? stamp } });
  }

  let revisionNumber: number | null = null;
  if (task.status === "revision_requested") {
    const rev = await tx.taskRevision.findFirst({
      where: { taskId: task.id, outcome: "pending", resumedAt: null },
      orderBy: { revisionNumber: "desc" },
      select: { id: true, revisionNumber: true },
    });
    if (rev) {
      await tx.taskRevision.update({ where: { id: rev.id }, data: { resumedAt: stamp } });
      revisionNumber = rev.revisionNumber;
    }
  }

  await tx.activityLog.create({
    data: {
      firmId: ctx.firmId, userId: ctx.userId, projectId: task.projectId, entity: "task", entityId: task.id,
      action: revisionNumber ? "rework_started" : isResume ? "resumed" : "started",
      description: revisionNumber ? `Rework started (revision ${revisionNumber})` : isResume ? "Work resumed on task" : "Task started by staff",
      metadata: {
        fromStatus: task.status, toStatus: "in_progress", sessionId: opened.sessionId, event: opened.event, workerId,
        actorRole: ctx.role, ...(revisionNumber ? { revisionNumber } : {}),
      },
    },
  });

  const updatedTask = await tx.task.findUnique({ where: { id: taskId } });
  return { created: true, sessionId: opened.sessionId, previousClosedSessionId: opened.previousClosedSessionId, task: updatedTask };
}
