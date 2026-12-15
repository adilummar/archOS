/**
 * ARCH OS - Work Session Classification Engine
 *
 * Authoritative taxonomy:
 * - ACTIVE: Valid live session started on today's local date, where attendance (if tracked) is active/working/idle,
 *           the underlying task is open, and no conflicting duplicate sessions exist.
 * - STALE: Open session (endedAt IS NULL) from a previous calendar day, or where the daily attendance session
 *          has already been checked out, finalized, or abandoned.
 * - AMBIGUOUS: Conflicting or contradictory session state (multiple open sessions for the user, task is
 *              completed/cancelled/archived while session remains open, or unresolvable temporal overlap).
 * - CLOSED: Ended session with valid endedAt timestamp.
 */

import { getDateInTimezone, getTodayInTimezone } from "./timezone";

export type WorkSessionClassification = "active" | "stale" | "ambiguous" | "closed";

export interface SessionClassificationContext {
  firmTimezone?: string;
  now?: Date;
  userOpenSessionsCount?: number;
  attendanceStatus?: string | null; // 'working' | 'on_break' | 'idle' | 'checked_out' | 'missed_checkout' | null
  attendanceDate?: string | null;
  taskStatus?: string | null;
  taskIsArchived?: boolean;
  projectStatus?: string | null;
}

export interface ClassificationResult {
  classification: WorkSessionClassification;
  reasons: string[];
  isActionableByAdmin: boolean;
  isDeclarableByStaff: boolean; // For No-Attendance workflow
}

const TERMINAL_TASK_STATUSES = ["completed", "approved", "done", "cancelled"];

export function classifyWorkSession(
  session: {
    id: string;
    startedAt: Date | string;
    endedAt: Date | string | null;
    taskId: string;
    userId: string;
    firmId: string;
    clientRevisionId?: string | null;
  },
  ctx: SessionClassificationContext = {}
): ClassificationResult {
  if (session.endedAt !== null && session.endedAt !== undefined) {
    return {
      classification: "closed",
      reasons: ["Session is closed with endedAt timestamp."],
      isActionableByAdmin: false,
      isDeclarableByStaff: false,
    };
  }

  const reasons: string[] = [];
  const tz = ctx.firmTimezone || "Asia/Kolkata";
  const now = ctx.now || new Date();
  const sessionStarted = typeof session.startedAt === "string" ? new Date(session.startedAt) : session.startedAt;
  const sessionDate = getDateInTimezone(sessionStarted, tz);
  const todayDate = getTodayInTimezone(tz);

  // 1. Check for Ambiguous indicators
  let isAmbiguous = false;

  // A. Multiple open sessions for this user
  if (ctx.userOpenSessionsCount !== undefined && ctx.userOpenSessionsCount > 1) {
    isAmbiguous = true;
    reasons.push(`User has ${ctx.userOpenSessionsCount} conflicting open work sessions.`);
  }

  // B. Underlying Task is terminal or archived while work session is still open
  if (ctx.taskIsArchived) {
    isAmbiguous = true;
    reasons.push("Task has been archived while work session is open.");
  }
  // A Client Revision session legitimately runs on a COMPLETED task (post-completion revision), so a completed/approved
  // task is only contradictory for an original-task session. A cancelled task contradicts both.
  const isRevisionSession = !!session.clientRevisionId;
  const terminalForThis = isRevisionSession ? ["cancelled"] : TERMINAL_TASK_STATUSES;
  if (ctx.taskStatus && terminalForThis.includes(ctx.taskStatus.toLowerCase())) {
    isAmbiguous = true;
    reasons.push(`Task status is '${ctx.taskStatus}' while work session is open.`);
  }
  if (ctx.projectStatus === "cancelled") {
    isAmbiguous = true;
    reasons.push("Parent project is cancelled while work session is open.");
  }

  if (isAmbiguous) {
    return {
      classification: "ambiguous",
      reasons,
      isActionableByAdmin: true,
      isDeclarableByStaff: false, // Ambiguous sessions require Admin resolution
    };
  }

  // 2. Check for Stale indicators
  let isStale = false;

  // A. Date is prior to today
  if (sessionDate < todayDate) {
    isStale = true;
    reasons.push(`Session was opened on prior local day (${sessionDate} < ${todayDate}).`);
  }

  // B. Attendance finalized or missed checkout
  // Only the attendance record of the session's OWN local day is relevant: an older finalized record says nothing
  // about a session that began on a later day.
  if (ctx.attendanceStatus && (!ctx.attendanceDate || ctx.attendanceDate === sessionDate)) {
    if (["checked_out", "missed_checkout", "abandoned", "quarantined"].includes(ctx.attendanceStatus)) {
      isStale = true;
      reasons.push(`Daily attendance has finalized with status '${ctx.attendanceStatus}'.`);
    }
  }

  // No duration/office-hours cutoff is applied (explicitly withdrawn): only the calendar-day boundary and finalized
  // attendance make a session stale, so same-day long work is never reclassified.
  void now;

  if (isStale) {
    return {
      classification: "stale",
      reasons,
      isActionableByAdmin: true,
      isDeclarableByStaff: true, // Can submit No-Attendance end-time declaration
    };
  }

  // 3. Otherwise Active
  return {
    classification: "active",
    reasons: ["Session is running on current local day with active attendance/task."],
    isActionableByAdmin: false,
    isDeclarableByStaff: false,
  };
}
