/**
 * Meeting minutes, timer and attendance (meetings redesign step 4, docs/MEETINGS_PLAN.md; migration 20261214_meeting_minutes_timer).
 *
 * Minutes = Discussion (minutesNotes) + Decisions (the existing outcome column). Anyone who can change the project's meetings
 * writes the draft, before or after the meeting is marked held (not once cancelled). The organiser or an Admin finalises them
 * (held meetings only). Final minutes are locked: only the organiser or an Admin may amend them, and every amendment stores the
 * previous text in MeetingMinutesRevision (the database refuses an amendment without it, and final never goes back to draft).
 *
 * Timer: Start (from the meeting's day onwards, scheduled meetings) and Stop save actualStartAt / actualEndAt on the server, so a
 * refresh or another device shows the same clock. Times can be corrected: by anyone on the project while the meeting is
 * scheduled, by the organiser or an Admin once it is held. Attendance: present / absent / not marked per invited person while the
 * meeting is scheduled; marking it held keeps everyone not marked absent (attendees lock once held, as before).
 */
import type { AuthContext } from "./auth.service";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { translateWorkSessionDbError } from "@/lib/work-session-coordinator";
import { firmTodayTx, httpError, logMeetingActivityTx, meetingContextTx, presentMeetingsTx } from "./event.service";

type Input = Record<string, unknown>;
const NOTES_MAX = 20000;
const DECISIONS_MAX = 4000;
const SKEW_MS = 5 * 60_000; // a corrected time may be up to 5 minutes ahead of the server clock
const DAY_MS = 24 * 60 * 60_000;

async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e: unknown) { throw translateWorkSessionDbError(e as Error); }
}
function text(v: unknown, label: string, max: number): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string") throw httpError(`${label} must be text`, 422);
  const t = v.replace(/\r\n/g, "\n").trim();
  if (t.length > max) throw httpError(`${label} is too long (${max} characters at most)`, 422);
  return t === "" ? null : t;
}
function instant(v: unknown, label: string): Date | null {
  if (v === null || v === "" || v === undefined) return null;
  const d = typeof v === "string" ? new Date(v) : null;
  if (!d || isNaN(d.getTime())) throw httpError(`${label} is not a valid time`, 422);
  return d;
}
async function out(tx: AuthTx, ctx: AuthContext, id: string, scope: Awaited<ReturnType<typeof meetingContextTx>>["scope"]) {
  return (await presentMeetingsTx(tx, ctx, [await tx.meeting.findUniqueOrThrow({ where: { id } })], scope))[0];
}
const mayFinalise = (m: { isAdmin: boolean; isOrganiser: boolean }) => m.isAdmin || m.isOrganiser;

// ─── Minutes ───────────────────────────────────────────────────────────────────────────────────────────────────────
/** Save the minutes ({ notes?, outcome? }). Final minutes: organiser / Admin only, with an optional { reason }, kept in the history. */
export async function saveMinutes(ctx: AuthContext, id: string, input: Input) {
  return guarded(() => withAuthTx(ctx, async (tx) => {
    const m = await meetingContextTx(tx, ctx, id, true);
    const { row } = m;
    if (!m.canManage) throw httpError("Forbidden: you cannot change this meeting", 403);
    if (row.status === "cancelled") throw httpError("This meeting is cancelled", 409, "MEETING_CANCELLED");
    const notes = text(input.notes, "Discussion", NOTES_MAX);
    const outcome = text(input.outcome, "Decisions", DECISIONS_MAX);
    const data: { minutesNotes?: string | null; outcome?: string | null } = {};
    if (notes !== undefined && notes !== row.minutesNotes) data.minutesNotes = notes;
    if (outcome !== undefined && outcome !== row.outcome) data.outcome = outcome;
    if (!Object.keys(data).length) return out(tx, ctx, id, m.scope);
    if (row.minutesStatus === "final") {
      if (!mayFinalise(m)) throw httpError("These minutes are final: only the organiser or an Admin can amend them", 403);
      const reason = text(input.reason, "Reason", 500) ?? null;
      await tx.meetingMinutesRevision.create({ data: { firmId: ctx.firmId, meetingId: id, notes: row.minutesNotes, outcome: row.outcome, reason, editedById: ctx.userId } });
      await tx.meeting.update({ where: { id }, data });
      await logMeetingActivityTx(tx, ctx, row.projectId, id, "minutes_amended", `Final minutes amended: ${row.title}`, { fields: Object.keys(data), reason });
    } else {
      await tx.meeting.update({ where: { id }, data });
      await logMeetingActivityTx(tx, ctx, row.projectId, id, "minutes_saved", `Minutes saved: ${row.title}`, { fields: Object.keys(data) });
    }
    return out(tx, ctx, id, m.scope);
  }));
}

/** Lock the minutes. Organiser or Admin; held meetings only; something must be written. */
export async function finaliseMinutes(ctx: AuthContext, id: string) {
  return guarded(() => withAuthTx(ctx, async (tx) => {
    const m = await meetingContextTx(tx, ctx, id, true);
    const { row } = m;
    if (!mayFinalise(m)) throw httpError("Only the organiser or an Admin can finalise the minutes", 403);
    if (row.status !== "held") throw httpError("Mark the meeting held before finalising its minutes", 409, "NOT_HELD");
    if (row.minutesStatus === "final") throw httpError("These minutes are already final", 409, "ALREADY_FINAL");
    if (!row.minutesNotes && !row.outcome) throw httpError("Write the discussion or the decisions before finalising", 422);
    await tx.meeting.update({ where: { id }, data: { minutesStatus: "final", minutesFinalisedAt: new Date(), minutesFinalisedById: ctx.userId } });
    await logMeetingActivityTx(tx, ctx, row.projectId, id, "minutes_finalised", `Minutes finalised: ${row.title}`);
    return out(tx, ctx, id, m.scope);
  }));
}

/** Earlier versions of final minutes, newest first. Anyone who can see the meeting. */
export async function minutesHistory(ctx: AuthContext, id: string) {
  return withAuthTx(ctx, async (tx) => {
    await meetingContextTx(tx, ctx, id);
    const rows = await tx.meetingMinutesRevision.findMany({ where: { meetingId: id, firmId: ctx.firmId }, orderBy: { editedAt: "desc" }, take: 200 });
    const users = await tx.user.findMany({ where: { id: { in: Array.from(new Set(rows.map((r) => r.editedById))) }, firmId: ctx.firmId }, select: { id: true, name: true } });
    const un = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => ({ id: r.id, notes: r.notes, outcome: r.outcome, reason: r.reason, editedById: r.editedById, editedByName: un.get(r.editedById) ?? null, editedAt: r.editedAt.toISOString() }));
  });
}

// ─── Timer ─────────────────────────────────────────────────────────────────────────────────────────────────────────
/** { action: "start" | "stop" } or { action: "set", actualStartAt, actualEndAt } (ISO; both null clears them). */
export async function meetingTimer(ctx: AuthContext, id: string, input: Input) {
  return guarded(() => withAuthTx(ctx, async (tx) => {
    const m = await meetingContextTx(tx, ctx, id, true);
    const { row } = m;
    if (!m.canManage) throw httpError("Forbidden: you cannot change this meeting", 403);
    if (row.status === "cancelled") throw httpError("This meeting is cancelled", 409, "MEETING_CANCELLED");
    const now = new Date();
    const action = input.action;
    if (action === "start") {
      if (row.status !== "scheduled") throw httpError("This meeting is already held: correct its times instead", 409, "NOT_SCHEDULED");
      if (row.date > await firmTodayTx(tx, ctx.firmId)) throw httpError("This meeting is on a later day: it cannot be started yet", 409, "NOT_YET");
      if (row.actualStartAt && !row.actualEndAt) throw httpError("The timer is already running", 409, "RUNNING");
      if (row.actualEndAt) throw httpError("The timer was already stopped: correct the times instead", 409, "ALREADY_TIMED");
      await tx.meeting.update({ where: { id }, data: { actualStartAt: now } });
      await logMeetingActivityTx(tx, ctx, row.projectId, id, "timer_started", `Meeting started: ${row.title}`);
    } else if (action === "stop") {
      if (!row.actualStartAt || row.actualEndAt) throw httpError("The timer is not running", 409, "NOT_RUNNING");
      if (now.getTime() - row.actualStartAt.getTime() > DAY_MS) throw httpError("The timer ran for more than 24 hours: correct the times instead", 409, "TOO_LONG");
      const end = now.getTime() > row.actualStartAt.getTime() ? now : new Date(row.actualStartAt.getTime() + 1000);
      await tx.meeting.update({ where: { id }, data: { actualEndAt: end } });
      await logMeetingActivityTx(tx, ctx, row.projectId, id, "timer_stopped", `Meeting ended: ${row.title}`, { minutes: Math.round((end.getTime() - row.actualStartAt.getTime()) / 60000) });
    } else if (action === "set") {
      if (row.status === "held" && !mayFinalise(m)) throw httpError("Only the organiser or an Admin can correct the times of a held meeting", 403);
      const start = instant(input.actualStartAt, "Start time");
      const end = instant(input.actualEndAt, "End time");
      if (end && !start) throw httpError("An end time needs a start time", 422);
      for (const t of [start, end]) if (t && t.getTime() > now.getTime() + SKEW_MS) throw httpError("Times cannot be in the future", 422);
      if (start && end && end.getTime() <= start.getTime()) throw httpError("The end must be after the start", 422);
      if (start && end && end.getTime() - start.getTime() > DAY_MS) throw httpError("A meeting can last 24 hours at most", 422);
      if (start && !end && row.status === "held") throw httpError("A held meeting needs both a start and an end time", 422);
      await tx.meeting.update({ where: { id }, data: { actualStartAt: start, actualEndAt: end } });
      await logMeetingActivityTx(tx, ctx, row.projectId, id, "times_corrected", `Meeting times corrected: ${row.title}`,
        { before: { start: row.actualStartAt, end: row.actualEndAt }, after: { start, end } });
    } else throw httpError("Action must be start, stop or set", 422);
    return out(tx, ctx, id, m.scope);
  }));
}

// ─── Attendance ────────────────────────────────────────────────────────────────────────────────────────────────────
/** { userId, attended: true | false | null } for an invited person, while the meeting is scheduled. */
export async function setAttendance(ctx: AuthContext, id: string, input: Input) {
  return guarded(() => withAuthTx(ctx, async (tx) => {
    const m = await meetingContextTx(tx, ctx, id, true);
    const { row } = m;
    if (!m.canManage) throw httpError("Forbidden: you cannot change this meeting", 403);
    if (row.status !== "scheduled") throw httpError(`Attendance is fixed once a meeting is ${row.status}`, 409, "NOT_SCHEDULED");
    if (input.attended !== true && input.attended !== false && input.attended !== null) throw httpError("attended must be true, false or null", 422);
    const userId = typeof input.userId === "string" ? input.userId : "";
    const a = userId ? await tx.meetingAttendee.findUnique({ where: { meetingId_userId: { meetingId: id, userId } }, include: { user: { select: { name: true } } } }) : null;
    if (!a) throw httpError("That person is not invited to this meeting", 422);
    if (a.attended !== input.attended) {
      await tx.meetingAttendee.update({ where: { meetingId_userId: { meetingId: id, userId } }, data: { attended: input.attended } });
      const label = input.attended === true ? "present" : input.attended === false ? "absent" : "not marked";
      await logMeetingActivityTx(tx, ctx, row.projectId, id, "attendance", `${a.user.name} marked ${label}: ${row.title}`, { userId, attended: input.attended });
    }
    return out(tx, ctx, id, m.scope);
  }));
}
