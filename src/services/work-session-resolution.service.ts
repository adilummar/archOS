/**
 * ARCH OS - Stale Work-Session Resolution (Option A) and No-Attendance Declarations
 *
 * Option A: a STALE or AMBIGUOUS open session is closed ONCE by filling its previously-NULL endedAt/durationSeconds.
 * Before that, an append-only TaskWorkSessionAdjustment row snapshots everything about the original session
 * (explicit NULLs included), the actor, the source, the reason and the evidence - in the SAME transaction.
 *
 * Safety properties (all enforced twice: here and by database triggers/constraints, see migration 20261118):
 *  - never closes an ACTIVE session; never closes in the future; never touches a closed session;
 *  - optimistic concurrency (expectedStartedAt), per-user advisory lock + row lock + guarded UPDATE;
 *  - no TaskTimeSegment / AttendanceWorkInterval / BreakRecord / attendance state is created or modified: no historical
 *    attendance or compatibility-ledger time is ever invented by a resolution;
 *  - Admin resolution and declaration approval are distinguishable (source + endReason);
 *  - a pending declaration is never overwritten by a resolution: it becomes 'superseded' (new status, history kept);
 *  - D1/D2: Admin self-resolution / self-review is permitted and ALWAYS flagged (isSelfResolution / isSelfReview).
 */

import { leadProjectScope } from "@/lib/lead-scope";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import type { AuthContext } from "@/services/auth.service";
import {
  WorkSessionConflictError,
  classifySessionsTx,
  getFirmTimezone,
  lockUsersForWorkTx,
  translateWorkSessionDbError,
} from "@/lib/work-session-coordinator";
import { getDateInTimezone } from "@/lib/timezone";
import { Prisma } from "@prisma/client";

export interface StaleSessionListOptions {
  userId?: string;
  taskId?: string;
  projectId?: string;
}

export interface ResolveOptionAPayload {
  adjustedEndedAt: Date | string;
  reason: string;
  acknowledgedOverlap?: boolean;
  /** Optimistic-concurrency token: the startedAt the Admin saw. Required. */
  expectedStartedAt: Date | string;
}

export interface SubmitDeclarationPayload {
  declaredEndedAt: Date | string;
  reason: string;
}

export interface ReviewDeclarationPayload {
  decision: "approved" | "rejected";
  reviewReason?: string;
  acknowledgedOverlap?: boolean;
}

function nonWhitespaceCount(value: string | undefined | null): number {
  return (value || "").replace(/\s/g, "").length;
}

function requireReason(value: string | undefined, label: string): string {
  const trimmed = (value || "").trim();
  if (nonWhitespaceCount(trimmed) < 10) {
    throw new WorkSessionConflictError(`${label} must contain at least 10 non-whitespace characters.`, "INVALID_REASON", 400);
  }
  return trimmed;
}

function parseInstant(value: unknown, label: string): Date {
  const d = new Date(value as any);
  if (value === undefined || value === null || value === "" || isNaN(d.getTime())) {
    throw new WorkSessionConflictError(`Invalid ${label}.`, "INVALID_TIME", 400);
  }
  return d;
}

async function firmHasAttendance(tx: AuthTx, firmId: string): Promise<boolean> {
  const firm = await tx.firm.findUnique({ where: { id: firmId }, select: { enabledFeatures: true } });
  return (firm?.enabledFeatures ?? []).includes("ATTENDANCE");
}

/** Visibility predicate shared with project/task visibility: lead OR member. Review authority is stricter (lead only). */
function teamLeadViewScope(userId: string): Prisma.ProjectWhereInput {
  return { OR: leadProjectScope(userId).OR };
}

// ─── LIST (read-only) ────────────────────────────────────────────────────────

/**
 * Open work sessions with their classification.
 *  - staff: only their own;  accounts: forbidden (no task-level detail);
 *  - team_lead: sessions of projects they lead OR are members of (view only; `canReview` marks led projects);
 *  - admin: whole firm.
 */
export async function listStaleSessions(ctx: AuthContext, options: StaleSessionListOptions = {}) {
  if (ctx.role === "accounts") {
    throw new WorkSessionConflictError("Accounts cannot view task work-session details.", "FORBIDDEN", 403);
  }
  if (ctx.role !== "admin" && ctx.role !== "team_lead" && ctx.role !== "staff") {
    throw new WorkSessionConflictError("Not permitted.", "FORBIDDEN", 403);
  }

  return withAuthTx(ctx, async (tx) => {
    const where: Prisma.TaskWorkSessionWhereInput = { firmId: ctx.firmId, endedAt: null };
    if (options.taskId) where.taskId = options.taskId;

    if (ctx.role === "staff") {
      if (options.userId && options.userId !== ctx.userId) {
        throw new WorkSessionConflictError("Staff can only view their own work sessions.", "FORBIDDEN", 403);
      }
      where.userId = ctx.userId;
    } else if (options.userId) {
      where.userId = options.userId;
    }

    const projectAnd: Prisma.ProjectWhereInput[] = [];
    if (ctx.role === "team_lead") projectAnd.push(teamLeadViewScope(ctx.userId));
    if (options.projectId) projectAnd.push({ id: options.projectId });
    if (projectAnd.length) where.task = { project: { AND: projectAnd } };

    const sessions = await tx.taskWorkSession.findMany({
      where,
      include: {
        task: {
          select: {
            id: true, title: true, status: true, isArchived: true, projectId: true,
            project: { select: { id: true, name: true, status: true, teamLeadId: true } },
          },
        },
        clientRevision: { select: { id: true, revisionNumber: true, status: true } },
        declarations: { orderBy: { createdAt: "desc" }, take: 1 },
      },
      orderBy: { startedAt: "desc" },
    });

    const classified = await classifySessionsTx(tx, ctx, sessions);
    return classified.map(({ session: s, result }) => ({
      id: s.id,
      firmId: s.firmId,
      taskId: s.taskId,
      userId: s.userId,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      durationSeconds: s.durationSeconds,
      startedById: s.startedById,
      startEvent: s.startEvent,
      isAdjusted: s.isAdjusted,
      task: s.task,
      clientRevision: s.clientRevision,
      classification: result.classification,
      reasons: result.reasons,
      isActionableByAdmin: ctx.role === "admin" && result.isActionableByAdmin,
      isDeclarableByStaff: ctx.role === "staff" && result.isDeclarableByStaff,
      // Team Leads may only REVIEW declarations on projects they lead; member-only projects are view-only.
      canReview: ctx.role === "admin" || (ctx.role === "team_lead" && s.task?.project?.teamLeadId === ctx.userId),
      pendingDeclaration: s.declarations[0]?.status === "pending" ? s.declarations[0] : null,
    }));
  });
}

// ─── Option A core (shared by Admin resolution and declaration approval) ─────

interface ClosureInput {
  sessionId: string;
  adjustedEndedAt: Date;
  reason: string;
  acknowledgedOverlap: boolean;
  source: "admin_resolution" | "declaration_approval";
  declarationId?: string;
  expectedStartedAt?: Date;
}

/**
 * Locks, validates, snapshots and closes ONE stale/ambiguous session. Must run inside withAuthTx. Everything below
 * commits or rolls back together; the guarded UPDATE must affect exactly one row or the adjustment is rolled back too.
 */
async function applyOptionAClosureTx(tx: AuthTx, ctx: AuthContext, input: ClosureInput) {
  // 1. Find the owner (unlocked), take the per-user lock, then lock and re-read the session row.
  const probe = await tx.taskWorkSession.findFirst({ where: { id: input.sessionId, firmId: ctx.firmId }, select: { userId: true } });
  if (!probe) throw new WorkSessionConflictError("Work session not found.", "NOT_FOUND", 404);
  await lockUsersForWorkTx(tx, [probe.userId]);
  await tx.$queryRaw`SELECT id FROM "TaskWorkSession" WHERE id = ${input.sessionId} AND "firmId" = ${ctx.firmId} FOR UPDATE`;

  const session = await tx.taskWorkSession.findFirst({
    where: { id: input.sessionId, firmId: ctx.firmId },
    include: {
      task: { select: { id: true, title: true, status: true, isArchived: true, projectId: true, project: { select: { status: true } } } },
    },
  });
  if (!session) throw new WorkSessionConflictError("Work session not found.", "NOT_FOUND", 404);

  // 2. Still open, same version the Admin looked at.
  if (session.endedAt !== null || session.durationSeconds !== null) {
    throw new WorkSessionConflictError("Work session is already closed and immutable.", "SESSION_ALREADY_RESOLVED", 409);
  }
  if (input.expectedStartedAt && input.expectedStartedAt.getTime() !== session.startedAt.getTime()) {
    throw new WorkSessionConflictError("The work session changed since you opened it. Reload and review again.", "STALE_VERSION", 409);
  }

  // 3. Must be STALE or AMBIGUOUS right now - an Active session can never be resolved here.
  const now = new Date();
  const [classified] = await classifySessionsTx(tx, ctx, [session], now);
  if (classified.result.classification !== "stale" && classified.result.classification !== "ambiguous") {
    throw new WorkSessionConflictError(
      "Only stale or ambiguous sessions can be resolved. This session is a live active session.",
      "SESSION_NOT_RESOLVABLE",
      409
    );
  }

  // 4. End time validation (server time is authoritative).
  const end = input.adjustedEndedAt;
  if (end.getTime() <= session.startedAt.getTime()) {
    throw new WorkSessionConflictError("The end time must be after the session start time.", "INVALID_TIME", 400);
  }
  if (end.getTime() > now.getTime()) {
    throw new WorkSessionConflictError("The end time cannot be later than the current server time.", "INVALID_TIME", 400);
  }

  // 5. Overlap detection (D4): other recorded sessions or breaks of this user inside [start, end).
  const overlappingSessions = await tx.taskWorkSession.findMany({
    where: {
      firmId: ctx.firmId, userId: session.userId, id: { not: session.id },
      endedAt: { not: null, gt: session.startedAt }, startedAt: { lt: end },
    },
    select: { id: true, taskId: true, startedAt: true, endedAt: true },
  });
  const overlappingBreaks = await tx.breakRecord.findMany({
    where: {
      session: { firmId: ctx.firmId, userId: session.userId },
      startTime: { lt: end },
      OR: [{ endTime: null }, { endTime: { gt: session.startedAt } }],
    },
    select: { id: true, startTime: true, endTime: true },
  });
  const hasOverlap = overlappingSessions.length > 0 || overlappingBreaks.length > 0;
  if (hasOverlap && !input.acknowledgedOverlap) {
    throw new WorkSessionConflictError(
      "The selected end time overlaps other recorded work sessions or breaks. Explicit overlap acknowledgement is required.",
      "OVERLAP_DETECTED",
      409,
      [...overlappingSessions, ...overlappingBreaks]
    );
  }

  // 6. Original attendance state (read-only reference; attendance data is never modified).
  const tz = await getFirmTimezone(tx, ctx.firmId);
  const sessionDate = getDateInTimezone(session.startedAt, tz);
  let attendanceState = "not_tracked";
  let attendanceEvidence: Record<string, unknown> = {};
  if (await firmHasAttendance(tx, ctx.firmId)) {
    const att = await tx.attendanceSession.findFirst({
      where: { firmId: ctx.firmId, userId: session.userId, date: sessionDate },
      select: { id: true, status: true, date: true, checkInTime: true, checkOutTime: true },
    });
    attendanceState = att ? `${att.status}@${att.date}` : `no_record@${sessionDate}`;
    attendanceEvidence = att ? { attendanceSessionId: att.id, status: att.status, date: att.date, checkInTime: att.checkInTime, checkOutTime: att.checkOutTime } : {};
  }

  const durationSeconds = Math.max(0, Math.round((end.getTime() - session.startedAt.getTime()) / 1000));
  const isSelfResolution = ctx.userId === session.userId;
  const endReason = input.source === "admin_resolution" ? "admin_resolved" : "declaration_approved";

  // 7. Close ONCE (guarded). Zero rows means someone else closed it: abort the whole transaction.
  const closed = await tx.taskWorkSession.updateMany({
    where: { id: session.id, firmId: ctx.firmId, endedAt: null, durationSeconds: null },
    data: { endedAt: end, durationSeconds, endedById: ctx.userId, endReason, isAdjusted: true },
  });
  if (closed.count !== 1) {
    throw new WorkSessionConflictError("Work session is already closed and immutable.", "SESSION_ALREADY_RESOLVED", 409);
  }

  // 8. Immutable adjustment with the full original snapshot (explicit NULLs).
  const adjustment = await tx.taskWorkSessionAdjustment.create({
    data: {
      firmId: ctx.firmId,
      sessionId: session.id,
      declarationId: input.declarationId ?? null,
      source: input.source,
      originalUserId: session.userId,
      originalTaskId: session.taskId,
      originalClientRevisionId: session.clientRevisionId ?? null,
      originalStartedAt: session.startedAt,
      originalEndedAt: null,
      originalDurationSeconds: null,
      originalEndReason: session.endReason ?? null,
      originalFromStatus: session.fromStatus ?? null,
      originalToStatus: session.toStatus ?? null,
      originalStartEvent: session.startEvent,
      originalAttendanceState: attendanceState,
      actorId: ctx.userId,
      actorRole: ctx.role,
      resolvedAt: now,
      reason: input.reason,
      isSelfResolution,
      acknowledgedOverlap: input.acknowledgedOverlap,
      adjustedEndedAt: end,
      adjustedDurationSeconds: durationSeconds,
      evidenceSnapshot: {
        classification: classified.result.classification,
        reasons: classified.result.reasons,
        serverNow: now.toISOString(),
        taskStatus: session.task?.status ?? null,
        attendance: attendanceEvidence as Prisma.InputJsonValue,
        overlappingSessionIds: overlappingSessions.map((s) => s.id),
        overlappingBreakIds: overlappingBreaks.map((b) => b.id),
        isSelfResolution,
      },
    },
  });

  // 9. A pending declaration is never overwritten as "approved" by an Admin resolution: it is marked superseded.
  if (input.source === "admin_resolution") {
    const pending = await tx.taskWorkSessionDeclaration.findFirst({ where: { sessionId: session.id, status: "pending" } });
    if (pending) {
      await tx.taskWorkSessionDeclaration.update({
        where: { id: pending.id },
        data: {
          status: "superseded", reviewedById: ctx.userId, reviewedAt: now,
          reviewReason: input.reason, isSelfReview: pending.userId === ctx.userId,
        },
      });
    }
  }

  await tx.activityLog.create({
    data: {
      firmId: ctx.firmId,
      userId: ctx.userId,
      projectId: session.task?.projectId ?? null,
      entity: "task_work_session",
      entityId: session.id,
      action: input.source === "admin_resolution" ? "resolved" : "declaration_approved",
      description: `${input.source === "admin_resolution" ? "Admin resolved" : "Declaration approved for"} work session (${durationSeconds}s)${isSelfResolution ? " [self-resolution]" : ""}`,
      metadata: { sessionId: session.id, taskId: session.taskId, adjustmentId: adjustment.id, durationSeconds, isSelfResolution, source: input.source },
    },
  });

  const updatedSession = await tx.taskWorkSession.findUnique({ where: { id: session.id } });
  return { session: updatedSession, adjustment, isSelfResolution };
}

// ─── Admin resolution ────────────────────────────────────────────────────────

export async function resolveStaleSessionOptionA(ctx: AuthContext, sessionId: string, payload: ResolveOptionAPayload) {
  if (ctx.role !== "admin") {
    throw new WorkSessionConflictError("Only firm administrators can resolve stale or ambiguous work sessions.", "FORBIDDEN", 403);
  }
  const reason = requireReason(payload.reason, "Resolution reason");
  const adjustedEndedAt = parseInstant(payload.adjustedEndedAt, "end time");
  const expectedStartedAt = parseInstant(payload.expectedStartedAt, "expectedStartedAt");
  try {
    return await withAuthTx(ctx, (tx) =>
      applyOptionAClosureTx(tx, ctx, {
        sessionId, adjustedEndedAt, reason, expectedStartedAt,
        acknowledgedOverlap: Boolean(payload.acknowledgedOverlap), source: "admin_resolution",
      })
    );
  } catch (err) {
    throw translateWorkSessionDbError(err);
  }
}

// ─── Declarations (No-Attendance firms) ──────────────────────────────────────

/**
 * Session owner declares when their stale session really ended. Only for firms WITHOUT the ATTENDANCE feature, only for
 * a STALE session of the declaring user. A declaration is a proposal: the session stays open and nothing is credited.
 */
export async function submitDeclaration(ctx: AuthContext, sessionId: string, payload: SubmitDeclarationPayload) {
  const reason = requireReason(payload.reason, "Declaration reason");
  const declaredEndedAt = parseInstant(payload.declaredEndedAt, "declared end time");
  try {
    return await withAuthTx(ctx, async (tx) => {
      if (await firmHasAttendance(tx, ctx.firmId)) {
        throw new WorkSessionConflictError(
          "End-time declarations are only available for firms without attendance tracking. Ask an Administrator to resolve the session.",
          "DECLARATION_NOT_APPLICABLE", 409
        );
      }
      const probe = await tx.taskWorkSession.findFirst({ where: { id: sessionId, firmId: ctx.firmId }, select: { userId: true } });
      if (!probe) throw new WorkSessionConflictError("Work session not found.", "NOT_FOUND", 404);
      // Owner only: nobody (admin included) declares on someone else's behalf.
      if (probe.userId !== ctx.userId) {
        throw new WorkSessionConflictError("You can only declare an end time for your own work session.", "FORBIDDEN", 403);
      }
      await lockUsersForWorkTx(tx, [ctx.userId]);
      await tx.$queryRaw`SELECT id FROM "TaskWorkSession" WHERE id = ${sessionId} FOR UPDATE`;
      const session = await tx.taskWorkSession.findFirst({
        where: { id: sessionId, firmId: ctx.firmId },
        include: { task: { select: { status: true, isArchived: true, project: { select: { status: true } } } } },
      });
      if (!session || session.endedAt !== null) {
        throw new WorkSessionConflictError("Work session is already closed.", "SESSION_ALREADY_CLOSED", 409);
      }
      const now = new Date();
      const [c] = await classifySessionsTx(tx, ctx, [session], now);
      if (c.result.classification !== "stale" || !c.result.isDeclarableByStaff) {
        throw new WorkSessionConflictError("Only a stale session can receive an end-time declaration.", "SESSION_NOT_DECLARABLE", 409);
      }
      if (declaredEndedAt.getTime() <= session.startedAt.getTime()) {
        throw new WorkSessionConflictError("The declared end time must be after the session start time.", "INVALID_TIME", 400);
      }
      if (declaredEndedAt.getTime() > now.getTime()) {
        throw new WorkSessionConflictError("The declared end time cannot be later than the current server time.", "INVALID_TIME", 400);
      }

      const previous = await tx.taskWorkSessionDeclaration.findFirst({ where: { sessionId }, orderBy: { createdAt: "desc" } });
      if (previous && previous.status === "pending") {
        throw new WorkSessionConflictError("A declaration is already pending review for this work session.", "DECLARATION_ALREADY_PENDING", 409);
      }
      return tx.taskWorkSessionDeclaration.create({
        data: {
          firmId: ctx.firmId, sessionId, userId: session.userId, declaredEndedAt, reason, status: "pending",
          supersedesId: previous ? previous.id : null,
        },
      });
    });
  } catch (err) {
    throw translateWorkSessionDbError(err);
  }
}

/** The declaring user withdraws their own pending declaration. The row stays as history (status 'withdrawn'). */
export async function withdrawDeclaration(ctx: AuthContext, declarationId: string, note?: string) {
  try {
    return await withAuthTx(ctx, async (tx) => {
      const decl = await tx.taskWorkSessionDeclaration.findFirst({ where: { id: declarationId, firmId: ctx.firmId } });
      if (!decl) throw new WorkSessionConflictError("Declaration not found.", "NOT_FOUND", 404);
      if (decl.userId !== ctx.userId) throw new WorkSessionConflictError("You can only withdraw your own declaration.", "FORBIDDEN", 403);
      await lockUsersForWorkTx(tx, [decl.userId]);
      const claimed = await tx.taskWorkSessionDeclaration.updateMany({
        where: { id: declarationId, status: "pending" },
        data: { status: "withdrawn", reviewedById: ctx.userId, reviewedAt: new Date(), reviewReason: (note || "").trim() || null, isSelfReview: true },
      });
      if (claimed.count !== 1) {
        throw new WorkSessionConflictError("The declaration is no longer pending.", "ALREADY_FINALIZED", 409);
      }
      return tx.taskWorkSessionDeclaration.findUnique({ where: { id: declarationId } });
    });
  } catch (err) {
    throw translateWorkSessionDbError(err);
  }
}

/**
 * Review (approve / reject) a pending declaration.
 *  - Admin: firm-wide.  Team Lead: ONLY projects they LEAD (member-only access is view-only).
 *  - Reviewing your own declaration is refused except for an Admin (D2), which is recorded with isSelfReview = true.
 *  - Approval closes the session through the same atomic Option A closure (source 'declaration_approval').
 */
export async function reviewDeclaration(ctx: AuthContext, declarationId: string, payload: ReviewDeclarationPayload) {
  if (ctx.role !== "admin" && ctx.role !== "team_lead") {
    throw new WorkSessionConflictError("Only Administrators and Team Leads can review declarations.", "FORBIDDEN", 403);
  }
  if (payload.decision !== "approved" && payload.decision !== "rejected") {
    throw new WorkSessionConflictError("decision must be 'approved' or 'rejected'.", "INVALID_DECISION", 400);
  }
  const note = (payload.reviewReason || "").trim();
  if (payload.decision === "rejected") requireReason(note, "Rejection reason");

  try {
    return await withAuthTx(ctx, async (tx) => {
      const decl = await tx.taskWorkSessionDeclaration.findFirst({
        where: { id: declarationId, firmId: ctx.firmId },
        include: { session: { include: { task: { select: { project: { select: { teamLeadId: true } } } } } } },
      });
      if (!decl) throw new WorkSessionConflictError("Declaration not found.", "NOT_FOUND", 404);
      if (ctx.role === "team_lead" && decl.session.task.project.teamLeadId !== ctx.userId) {
        throw new WorkSessionConflictError("Team Leads can only review declarations for projects they lead.", "FORBIDDEN", 403);
      }
      const isSelfReview = decl.userId === ctx.userId;
      if (isSelfReview && ctx.role !== "admin") {
        throw new WorkSessionConflictError("You cannot review your own declaration.", "FORBIDDEN", 403);
      }

      await lockUsersForWorkTx(tx, [decl.userId]);
      await tx.$queryRaw`SELECT id FROM "TaskWorkSessionDeclaration" WHERE id = ${declarationId} FOR UPDATE`;
      const fresh = await tx.taskWorkSessionDeclaration.findUnique({ where: { id: declarationId } });
      if (!fresh || fresh.status !== "pending") {
        throw new WorkSessionConflictError(`Declaration is no longer pending (status '${fresh?.status}').`, "ALREADY_FINALIZED", 409);
      }
      const now = new Date();

      if (payload.decision === "rejected") {
        const declaration = await tx.taskWorkSessionDeclaration.update({
          where: { id: declarationId },
          data: { status: "rejected", reviewedById: ctx.userId, reviewedAt: now, reviewReason: note, isSelfReview },
        });
        return { declaration, session: decl.session };
      }

      const reason = `${fresh.reason}${note ? ` (Reviewer note: ${note})` : ""}`;
      const closure = await applyOptionAClosureTx(tx, ctx, {
        sessionId: fresh.sessionId, adjustedEndedAt: fresh.declaredEndedAt, reason,
        acknowledgedOverlap: Boolean(payload.acknowledgedOverlap), source: "declaration_approval", declarationId: fresh.id,
      });
      const declaration = await tx.taskWorkSessionDeclaration.update({
        where: { id: declarationId },
        data: { status: "approved", reviewedById: ctx.userId, reviewedAt: now, reviewReason: note || null, isSelfReview },
      });
      return { declaration, session: closure.session, adjustment: closure.adjustment };
    });
  } catch (err) {
    throw translateWorkSessionDbError(err);
  }
}
