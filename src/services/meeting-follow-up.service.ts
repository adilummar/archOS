/**
 * Next meeting (meetings redesign step 5, docs/MEETINGS_PLAN.md; migration 20261215_meeting_follow_up).
 *
 * Setting a meeting's next meeting date creates the follow-up meeting, the same way a site report's next visit date creates
 * the follow-up visit (sitereport.service syncNextVisit):
 *  - date set, no follow-up yet (or the last one was held / cancelled) -> a scheduled meeting "Follow-up: <title>" with this
 *    meeting's type, mode, place / link, length, organiser, team and consultants, on that date (time: as given, else the same)
 *  - date or time changed, follow-up still scheduled -> the follow-up is rescheduled (kept in its schedule history)
 *  - date cleared, follow-up still scheduled -> cancelled when cancelExisting is true (organiser, Team Lead or Admin),
 *    otherwise kept and unlinked
 * Open action items carry forward on their own (step 3), so the follow-up's agenda starts empty.
 * Who: anyone who can change the project's meetings, on a scheduled or held meeting (not a cancelled one). The date must be
 * today or later and after this meeting's date. Reminders come from the Alert Centre (rule meeting_reminder), not from here.
 */
import type { AuthContext } from "./auth.service";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { localTimeToUtc } from "@/lib/timezone";
import { translateWorkSessionDbError } from "@/lib/work-session-coordinator";
import { allocateMeetingCodeTx, firmTodayTx, httpError, logMeetingActivityTx, meetingContextTx, presentMeetingsTx } from "./event.service";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const FOLLOW = "Follow-up: ";

async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e: unknown) { throw translateWorkSessionDbError(e as Error); }
}

/** The follow-up's title: "Follow-up: <title>" without stacking the prefix on a chain of follow-ups. */
export function followUpTitle(title: string): string {
  let t = title.trim();
  while (t.toLowerCase().startsWith(FOLLOW.toLowerCase())) t = t.slice(FOLLOW.length).trim();
  return (FOLLOW + t).slice(0, 200);
}

async function eligibleIds(tx: AuthTx, ctx: AuthContext, projectId: string, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const project = await tx.project.findFirst({ where: { id: projectId, firmId: ctx.firmId }, select: { teamLeadId: true, staffMembers: { where: { status: "active" }, select: { userId: true } } } });
  const members = new Set([...(project?.teamLeadId ? [project.teamLeadId] : []), ...(project?.staffMembers ?? []).map((m) => m.userId)]);
  const users = await tx.user.findMany({ where: { id: { in: ids }, firmId: ctx.firmId, status: "active" }, select: { id: true, role: true } });
  return new Set(users.filter((u) => members.has(u.id) || u.role === "admin").map((u) => u.id));
}

export async function setNextMeeting(ctx: AuthContext, id: string, input: Record<string, unknown>) {
  return guarded(() => withAuthTx(ctx, async (tx) => {
    const { row, scope, canManage } = await meetingContextTx(tx, ctx, id, true);
    if (!canManage) throw httpError("You cannot change this project's meetings", 403);
    if (row.status === "cancelled") throw httpError("This meeting is cancelled", 409, "EVENT_FINALIZED");
    if (input.date !== null && input.date !== "" && (typeof input.date !== "string" || !DATE_RE.test(input.date) || isNaN(new Date(`${input.date}T00:00:00Z`).getTime()))) {
      throw httpError("Invalid next meeting date (expected YYYY-MM-DD)", 422);
    }
    const date = typeof input.date === "string" && input.date ? input.date : null;
    if (input.time !== undefined && input.time !== null && (typeof input.time !== "string" || !TIME_RE.test(input.time))) throw httpError("Invalid time (expected HH:MM)", 422);
    const timeIn = typeof input.time === "string" ? input.time : null;
    const cancelExisting = input.cancelExisting === true;

    const firm = await tx.firm.findUnique({ where: { id: ctx.firmId }, select: { timezone: true } });
    const tz = firm?.timezone || "Asia/Kolkata";
    const today = await firmTodayTx(tx, ctx.firmId);
    if (date && date < today) throw httpError("The next meeting date cannot be in the past", 422);
    if (date && date <= row.date) throw httpError("The next meeting must be after this meeting's date", 422);

    const linked = row.nextMeetingId ? await tx.meeting.findFirst({ where: { id: row.nextMeetingId, firmId: ctx.firmId } }) : null;
    const setSource = (data: { nextMeetingDate: string | null; nextMeetingId?: string | null }) => tx.meeting.update({ where: { id }, data });

    let updated;
    if (linked && linked.status === "scheduled") {
      if (!date) {
        if (cancelExisting) {
          const mayCancel = scope.all || scope.leadIds.has(linked.projectId) || linked.organiserId === ctx.userId;
          if (!mayCancel) throw httpError("Only the follow-up's organiser, the Team Lead or an Admin can cancel it. Clear the date without cancelling it instead.", 403);
          const reason = "Next meeting date removed from the meeting it followed";
          await tx.meeting.update({ where: { id: linked.id }, data: { status: "cancelled", cancelledAt: new Date(), cancelledById: ctx.userId, cancelReason: reason } });
          await logMeetingActivityTx(tx, ctx, linked.projectId, linked.id, "cancelled", `Meeting cancelled: ${linked.title}`, { reason, fromMeetingId: id });
        }
        updated = await setSource({ nextMeetingDate: null, nextMeetingId: null });
      } else {
        const time = timeIn ?? linked.time;
        if (date !== linked.date || time !== linked.time) {
          await tx.meetingScheduleChange.create({ data: { firmId: ctx.firmId, meetingId: linked.id, fromDate: linked.date, fromTime: linked.time, fromDuration: linked.durationMinutes, toDate: date, toTime: time, toDuration: linked.durationMinutes, reason: "Next meeting date changed in the meeting it follows", changedById: ctx.userId } });
          await tx.meeting.update({ where: { id: linked.id }, data: { date, time, startsAt: localTimeToUtc(date, time, tz) } });
          await logMeetingActivityTx(tx, ctx, linked.projectId, linked.id, "rescheduled", `Meeting rescheduled from ${linked.date} ${linked.time} to ${date} ${time} (next meeting date)`, { fromMeetingId: id });
        }
        updated = await setSource({ nextMeetingDate: date });
      }
    } else if (!date) {
      updated = (row.nextMeetingDate || row.nextMeetingId) ? await setSource({ nextMeetingDate: null, nextMeetingId: null }) : row;
    } else {
      const project = await tx.project.findFirst({ where: { id: row.projectId, firmId: ctx.firmId }, select: { status: true } });
      if (!project || project.status === "cancelled") throw httpError("Cannot schedule a follow-up meeting on a cancelled project", 409, "PROJECT_CANCELLED");
      const time = timeIn ?? row.time;
      const attendees = (await tx.meetingAttendee.findMany({ where: { meetingId: id }, select: { userId: true } })).map((a) => a.userId);
      const ok = await eligibleIds(tx, ctx, row.projectId, [...attendees, ...(row.organiserId ? [row.organiserId] : [])]);
      const type = row.meetingTypeId ? await tx.meetingType.findFirst({ where: { id: row.meetingTypeId, firmId: ctx.firmId, archivedAt: null }, select: { id: true } }) : null;
      const title = followUpTitle(row.title);
      const next = await tx.meeting.create({
        data: {
          firmId: ctx.firmId, projectId: row.projectId, title, date, time, startsAt: localTimeToUtc(date, time, tz), durationMinutes: row.durationMinutes,
          mode: row.mode, location: row.location, meetingLink: row.meetingLink, clientAttending: row.clientAttending, agenda: null,
          meetingTypeId: type?.id ?? null, organiserId: row.organiserId && ok.has(row.organiserId) ? row.organiserId : ctx.userId,
          consultants: row.consultants ?? [], createdById: ctx.userId, code: await allocateMeetingCodeTx(tx, ctx.firmId),
        },
      });
      const keep = attendees.filter((u) => ok.has(u));
      if (keep.length) await tx.meetingAttendee.createMany({ data: keep.map((userId) => ({ meetingId: next.id, userId })) });
      await logMeetingActivityTx(tx, ctx, row.projectId, next.id, "scheduled", `Meeting scheduled: ${title} on ${date} ${time} (next meeting date)`, { date, time, attendees: keep.length, fromMeetingId: id });
      updated = await setSource({ nextMeetingDate: date, nextMeetingId: next.id });
    }
    return (await presentMeetingsTx(tx, ctx, [updated], scope))[0];
  }));
}
