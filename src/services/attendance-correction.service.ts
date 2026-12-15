/**
 * Attendance correction requests: missed checkout and accidental checkout (see AttendanceCorrectionRequest in schema.prisma).
 *
 * Rules (approved decisions):
 *  - The employee declares the actual end time + a reason (>= 10 non-whitespace characters); nothing is credited until approval.
 *  - Staff submit / withdraw / read ONLY their own requests. Admin / Team Lead may also file their own.
 *  - Admin reviews firm-wide. A Team Lead reviews only staff of projects they LEAD. Admin self-review is allowed and flagged
 *    (isSelfReview); a Team Lead can never review their own request (an Admin must).
 *  - accidental_checkout: the original checkout (time, status, totals) is NEVER edited. Approval records approvedMinutes on the
 *    request (ledger only; effective minutes = stored minutes + approved ledger minutes). The workday is NOT reopened and no
 *    task timer is resumed.
 *  - missed_checkout: approval fills the session's EMPTY checkout using the same mechanics as the Admin missed-checkout
 *    resolution (intervals / segments closed at the declared end, session flagged resolved). Original NULL state is snapshotted.
 *  - TaskWorkSession handling (stale / ambiguous sessions) is deliberately NOT touched here.
 *  - Duplicate pending requests are impossible (service check + partial unique index); finalized rows are immutable (trigger);
 *    a resubmission is a NEW row linked via supersedesId, so approved / rejected / withdrawn / superseded history is kept.
 */
import { AuthContext } from "./auth.service";
import { withAuthTx } from "@/lib/db-tx";
import { getDateInTimezone, localTimeToUtc } from "@/lib/timezone";
import {
  WorkSessionConflictError,
  getFirmTimezone,
  lockUsersForWorkTx,
  translateWorkSessionDbError,
} from "@/lib/work-session-coordinator";

export const MAX_CORRECTION_MINUTES = 16 * 60; // cap on the claimed time per request (decision 3)
export const ACCIDENTAL_WINDOW_HOURS = 48; // after the end of the attendance day's local date (decision 2)
const OPEN_STATUSES = ["working", "on_break", "idle"];

export interface SubmitCorrectionPayload {
  sessionId: string;
  declaredEndTime: Date | string;
  reason: string;
}
export interface ReviewCorrectionPayload {
  decision: "approved" | "rejected";
  reviewReason?: string;
}

const nonWs = (v?: string | null) => (v || "").replace(/\s/g, "").length;
const minutesBetween = (a: Date, b: Date) => Math.max(0, Math.round((b.getTime() - a.getTime()) / 60000));
const err = (m: string, code: string, status = 409) => new WorkSessionConflictError(m, code, status);

function nextDate(dateStr: string): string {
  const d = new Date(`${dateStr.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Minutes of recorded breaks inside [start, end] (an open break counts until `end`). */
function breakMinutesWithin(breaks: { startTime: Date; endTime: Date | null }[], end: Date): number {
  let total = 0;
  for (const b of breaks) {
    const s = new Date(b.startTime);
    if (s >= end) continue;
    const e = b.endTime ? new Date(Math.min(new Date(b.endTime).getTime(), end.getTime())) : end;
    total += minutesBetween(s, e);
  }
  return total;
}

/** Sum of APPROVED ledger-only correction minutes per attendance session (accidental checkout). */
export async function getApprovedCorrectionMinutesTx(tx: any, firmId: string, sessionIds: string[]): Promise<Record<string, number>> {
  if (sessionIds.length === 0) return {};
  const rows = await tx.attendanceCorrectionRequest.findMany({
    where: { firmId, sessionId: { in: sessionIds }, status: "approved", appliedToSession: false },
    select: { sessionId: true, approvedMinutes: true },
  });
  const out: Record<string, number> = {};
  for (const r of rows) out[r.sessionId] = (out[r.sessionId] ?? 0) + (r.approvedMinutes ?? 0);
  return out;
}

/** Adds approvedCorrectionMinutes / effectiveWorkMinutes to attendance rows without touching the stored values. */
export async function withEffectiveMinutesTx<T extends { id: string; totalWorkMinutes: number }>(tx: any, firmId: string, rows: T[]) {
  const map = await getApprovedCorrectionMinutesTx(tx, firmId, rows.map((r) => r.id));
  return rows.map((r) => {
    const extra = map[r.id] ?? 0;
    return { ...r, approvedCorrectionMinutes: extra, effectiveWorkMinutes: r.totalWorkMinutes + extra };
  });
}

function classify(session: any, today: string): "accidental_checkout" | "missed_checkout" | null {
  if (session.status === "checked_out" && session.checkOutTime && !session.resolvedById) return "accidental_checkout";
  if (session.status === "missed_checkout" || (OPEN_STATUSES.includes(session.status) && session.date < today)) return "missed_checkout";
  return null;
}

/** Another attendance day of the same user that starts inside the claimed span would make the claim overlap. */
async function assertNoOverlapTx(tx: any, session: any, from: Date, declaredEnd: Date) {
  const clash = await tx.attendanceSession.findFirst({
    where: { firmId: session.firmId, userId: session.userId, id: { not: session.id }, checkInTime: { gt: from, lt: declaredEnd } },
    select: { id: true },
  });
  if (clash) throw err("The declared end time overlaps another attendance day of yours.", "OVERLAP_DETECTED", 409);
}

export async function submitCorrection(ctx: AuthContext, payload: SubmitCorrectionPayload) {
  if (!ctx.userId || (ctx.role !== "staff" && ctx.role !== "team_lead" && ctx.role !== "admin")) {
    throw err("You cannot file attendance corrections.", "FORBIDDEN", 403);
  }
  const reason = (payload.reason || "").trim();
  if (nonWs(reason) < 10) throw err("Reason must contain at least 10 non-whitespace characters.", "INVALID_REASON", 400);
  const declaredEnd = new Date(payload.declaredEndTime);
  if (!payload.sessionId || isNaN(declaredEnd.getTime())) throw err("A valid session and declared end time are required.", "INVALID_INPUT", 400);

  try {
    return await withAuthTx(ctx, async (tx) => {
      await lockUsersForWorkTx(tx, [ctx.userId]);
      const session = await tx.attendanceSession.findFirst({ where: { id: payload.sessionId, firmId: ctx.firmId, userId: ctx.userId } });
      if (!session) throw err("Attendance record not found.", "NOT_FOUND", 404); // ownership + firm scope
      const now = new Date();
      if (declaredEnd.getTime() > now.getTime()) throw err("The end time cannot be in the future.", "FUTURE_END_TIME", 422);

      const tz = await getFirmTimezone(tx, ctx.firmId);
      const type = classify(session, getDateInTimezone(now, tz));
      if (!type) throw err("This attendance day is not eligible for a correction (still open today, or already resolved by an Admin). Use normal check-out.", "NOT_ELIGIBLE", 409);

      const from: Date = type === "accidental_checkout" ? new Date(session.checkOutTime as Date) : new Date(session.checkInTime);
      if (declaredEnd.getTime() <= from.getTime()) {
        throw err(type === "accidental_checkout" ? "The end time must be after your recorded checkout." : "The end time must be after your check-in.", "INVALID_END_TIME", 422);
      }
      if (getDateInTimezone(declaredEnd, tz) !== session.date.slice(0, 10)) {
        throw err("The end time must fall on the same (firm-local) day as the attendance record.", "INVALID_END_TIME", 422);
      }
      if (type === "accidental_checkout") {
        const windowEnd = new Date(localTimeToUtc(nextDate(session.date), "00:00", tz).getTime() + ACCIDENTAL_WINDOW_HOURS * 3600_000);
        if (now.getTime() > windowEnd.getTime()) throw err(`Accidental checkouts can only be corrected within ${ACCIDENTAL_WINDOW_HOURS} hours after the end of that day.`, "WINDOW_EXPIRED", 422);
      }
      if (minutesBetween(from, declaredEnd) > MAX_CORRECTION_MINUTES) {
        throw err(`A correction can claim at most ${MAX_CORRECTION_MINUTES / 60} hours.`, "CORRECTION_TOO_LARGE", 422);
      }
      await assertNoOverlapTx(tx, session, from, declaredEnd);

      const pending = await tx.attendanceCorrectionRequest.findFirst({ where: { sessionId: session.id, status: "pending" }, select: { id: true } });
      if (pending) throw err("You already have a pending correction request for this day.", "DUPLICATE_PENDING", 409);
      const latest = await tx.attendanceCorrectionRequest.findFirst({ where: { sessionId: session.id }, orderBy: { createdAt: "desc" } });
      if (latest?.status === "approved") throw err("This attendance day already has an approved correction.", "ALREADY_CORRECTED", 409);

      const created = await tx.attendanceCorrectionRequest.create({
        data: {
          firmId: ctx.firmId, sessionId: session.id, userId: ctx.userId, type, declaredEndTime: declaredEnd, reason,
          supersedesId: latest ? latest.id : null,
          originalStatus: session.status, originalCheckInTime: session.checkInTime, originalCheckOutTime: session.checkOutTime ?? null,
          originalTotalWorkMinutes: session.totalWorkMinutes, originalTotalElapsedMinutes: session.totalElapsedMinutes,
        },
      });
      await tx.activityLog.create({
        data: { firmId: ctx.firmId, userId: ctx.userId, entity: "attendance", entityId: session.id, action: "correction_requested", description: `${type} correction requested (declared end ${declaredEnd.toISOString()})` },
      });
      return created;
    });
  } catch (e) {
    throw translateWorkSessionDbError(e);
  }
}

export async function withdrawCorrection(ctx: AuthContext, requestId: string, note?: string) {
  try {
    return await withAuthTx(ctx, async (tx) => {
      const req = await tx.attendanceCorrectionRequest.findFirst({ where: { id: requestId, firmId: ctx.firmId, userId: ctx.userId } });
      if (!req) throw err("Request not found.", "NOT_FOUND", 404);
      await tx.$queryRaw`SELECT id FROM "AttendanceCorrectionRequest" WHERE id = ${requestId} FOR UPDATE`;
      const fresh = await tx.attendanceCorrectionRequest.findUnique({ where: { id: requestId } });
      if (!fresh || fresh.status !== "pending") throw err(`Request is no longer pending (status '${fresh?.status}').`, "ALREADY_FINALIZED", 409);
      return tx.attendanceCorrectionRequest.update({
        where: { id: requestId },
        data: { status: "withdrawn", reviewedById: ctx.userId, reviewedAt: new Date(), reviewReason: (note || "").trim() || null, isSelfReview: true },
      });
    });
  } catch (e) {
    throw translateWorkSessionDbError(e);
  }
}

const REQUEST_INCLUDE = {
  user: { select: { id: true, name: true, avatarInitials: true, avatarColor: true } },
  reviewer: { select: { id: true, name: true } },
  session: { select: { id: true, date: true, status: true, checkInTime: true, checkOutTime: true, totalWorkMinutes: true } },
} as const;

/** Own history (every status, newest first). */
export async function listMyCorrections(ctx: AuthContext) {
  return withAuthTx(ctx, async (tx) =>
    tx.attendanceCorrectionRequest.findMany({ where: { firmId: ctx.firmId, userId: ctx.userId }, include: REQUEST_INCLUDE, orderBy: { createdAt: "desc" }, take: 100 })
  );
}

/** Staff of projects the Team Lead LEADS (review authority). */
async function ledStaffIdsTx(tx: any, firmId: string, teamLeadId: string): Promise<Set<string>> {
  const rows = await tx.projectStaff.findMany({ where: { project: { firmId, teamLeadId } }, select: { userId: true } });
  return new Set<string>(rows.map((r: any) => r.userId));
}

/** Review queue: Admin = whole firm; Team Lead = requests of staff on projects they lead. `canReview` is authoritative. */
export async function listReviewQueue(ctx: AuthContext, options: { status?: string } = {}) {
  if (ctx.role !== "admin" && ctx.role !== "team_lead") throw err("Only Administrators and Team Leads can review corrections.", "FORBIDDEN", 403);
  return withAuthTx(ctx, async (tx) => {
    const where: any = { firmId: ctx.firmId };
    if (options.status && options.status !== "all") where.status = options.status;
    let led: Set<string> | null = null;
    if (ctx.role === "team_lead") {
      led = await ledStaffIdsTx(tx, ctx.firmId, ctx.userId);
      where.userId = { in: Array.from(led) };
    }
    const rows = await tx.attendanceCorrectionRequest.findMany({ where, include: REQUEST_INCLUDE, orderBy: { createdAt: "desc" }, take: 200 });
    return rows.map((r: any) => ({
      ...r,
      isOwn: r.userId === ctx.userId,
      canReview: r.status === "pending" && (ctx.role === "admin" || (led!.has(r.userId) && r.userId !== ctx.userId)),
    }));
  });
}

export async function reviewCorrection(ctx: AuthContext, requestId: string, payload: ReviewCorrectionPayload) {
  if (ctx.role !== "admin" && ctx.role !== "team_lead") throw err("Only Administrators and Team Leads can review corrections.", "FORBIDDEN", 403);
  if (payload.decision !== "approved" && payload.decision !== "rejected") throw err("decision must be 'approved' or 'rejected'.", "INVALID_DECISION", 400);
  const note = (payload.reviewReason || "").trim();
  if (payload.decision === "rejected" && nonWs(note) < 10) throw err("A rejection needs a reason of at least 10 non-whitespace characters.", "INVALID_REASON", 400);

  try {
    return await withAuthTx(ctx, async (tx) => {
      const req = await tx.attendanceCorrectionRequest.findFirst({ where: { id: requestId, firmId: ctx.firmId } });
      if (!req) throw err("Request not found.", "NOT_FOUND", 404);
      if (ctx.role === "team_lead") {
        const led = await ledStaffIdsTx(tx, ctx.firmId, ctx.userId);
        if (!led.has(req.userId)) throw err("Team Leads can only review requests of staff on projects they lead.", "FORBIDDEN", 403);
      }
      const isSelfReview = req.userId === ctx.userId;
      if (isSelfReview && ctx.role !== "admin") throw err("You cannot review your own request.", "FORBIDDEN", 403);

      await lockUsersForWorkTx(tx, [req.userId]);
      await tx.$queryRaw`SELECT id FROM "AttendanceCorrectionRequest" WHERE id = ${requestId} FOR UPDATE`;
      const fresh = await tx.attendanceCorrectionRequest.findUnique({ where: { id: requestId } });
      if (!fresh || fresh.status !== "pending") throw err(`Request is no longer pending (status '${fresh?.status}').`, "ALREADY_FINALIZED", 409);
      const now = new Date();

      if (payload.decision === "rejected") {
        const request = await tx.attendanceCorrectionRequest.update({
          where: { id: requestId }, data: { status: "rejected", reviewedById: ctx.userId, reviewedAt: now, reviewReason: note, isSelfReview },
        });
        await tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, entity: "attendance", entityId: fresh.sessionId, action: "correction_rejected", description: `Attendance correction rejected${isSelfReview ? " (self-review)" : ""}: ${note}` } });
        return { request };
      }

      // ── approval: re-validate against the CURRENT record (it may have changed since filing) ──
      const [session] = await tx.$queryRaw<any[]>`SELECT * FROM "AttendanceSession" WHERE id = ${fresh.sessionId} FOR UPDATE`;
      if (!session || session.firmId !== ctx.firmId) throw err("Attendance record not found.", "NOT_FOUND", 404);
      const declaredEnd = new Date(fresh.declaredEndTime);
      if (declaredEnd.getTime() > now.getTime()) throw err("The declared end time is in the future.", "FUTURE_END_TIME", 422);

      let approvedMinutes: number;
      let appliedToSession = false;
      if (fresh.type === "accidental_checkout") {
        const sameCheckout = session.status === "checked_out" && session.checkOutTime && fresh.originalCheckOutTime
          && new Date(session.checkOutTime).getTime() === new Date(fresh.originalCheckOutTime).getTime();
        if (!sameCheckout) throw err("The attendance record changed after the request was filed. Ask the employee to resubmit.", "STALE_REQUEST", 409);
        await assertNoOverlapTx(tx, session, new Date(session.checkOutTime), declaredEnd);
        approvedMinutes = minutesBetween(new Date(session.checkOutTime), declaredEnd);
        // Ledger only: the AttendanceSession row (checkout time, status, totals) is intentionally NOT modified.
      } else {
        const stillMissed = session.checkOutTime == null && (session.status === "missed_checkout" || OPEN_STATUSES.includes(session.status));
        if (!stillMissed) throw err("This attendance day is no longer a missed checkout. Ask the employee to resubmit.", "STALE_REQUEST", 409);
        await assertNoOverlapTx(tx, session, new Date(session.checkInTime), declaredEnd);
        const breaks = await tx.breakRecord.findMany({ where: { sessionId: session.id }, select: { startTime: true, endTime: true } });
        const elapsed = minutesBetween(new Date(session.checkInTime), declaredEnd);
        const totalWorkMinutes = Math.max(0, elapsed - breakMinutesWithin(breaks, declaredEnd));
        // Same mechanics as the Admin missed-checkout resolution, applied to an EMPTY checkout only.
        await tx.attendanceWorkInterval.updateMany({
          where: { sessionId: session.id, checkOutTime: null },
          data: { checkOutTime: declaredEnd, durationMinutes: minutesBetween(new Date(session.checkInTime), declaredEnd), status: "admin_resolved", isAdjusted: true },
        });
        await tx.taskTimeSegment.updateMany({
          where: { sessionId: session.id, endTime: null },
          data: { endTime: declaredEnd, durationMinutes: minutesBetween(new Date(session.checkInTime), declaredEnd), status: "admin_resolved" },
        });
        await tx.attendanceSession.update({
          where: { id: session.id },
          data: {
            status: "checked_out", checkOutTime: declaredEnd, isFlagged: false, currentTaskId: null, currentProjectId: null,
            resolvedById: ctx.userId, resolutionType: "CUSTOM", resolvedAt: now,
            resolutionNote: `Employee-declared missed checkout approved${isSelfReview ? " (self-review)" : ""}: ${fresh.reason}${note ? ` (Reviewer note: ${note})` : ""}`,
            totalWorkMinutes, totalElapsedMinutes: elapsed,
          },
        });
        approvedMinutes = totalWorkMinutes;
        appliedToSession = true;
      }
      const request = await tx.attendanceCorrectionRequest.update({
        where: { id: requestId },
        data: { status: "approved", reviewedById: ctx.userId, reviewedAt: now, reviewReason: note || null, isSelfReview, approvedMinutes, appliedToSession },
      });
      await tx.activityLog.create({
        data: { firmId: ctx.firmId, userId: ctx.userId, entity: "attendance", entityId: fresh.sessionId, action: "correction_approved", description: `Attendance ${fresh.type} correction approved${isSelfReview ? " (self-review)" : ""}: +${approvedMinutes}m` },
      });
      return { request };
    });
  } catch (e) {
    throw translateWorkSessionDbError(e);
  }
}
