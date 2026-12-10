/**
 * Meetings redesign step 4 (docs/MEETINGS_PLAN.md, migration 20261214_meeting_minutes_timer): minutes (draft / final, amend with
 * history), the server-saved timer and attendance.
 * WRITES test rows: run only on a disposable DB (test_ws_kit refuses anything but archos_remed* / archos_cr_test) and with the owner's OK.
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, mkProject, asRole } from "./test_ws_kit";
import * as M from "./src/services/meeting.service";
import * as N from "./src/services/meeting-minutes.service";
import { getTodayInTimezone } from "./src/lib/timezone";

const addDays = (date: string, n: number) => new Date(new Date(date + "T00:00:00Z").getTime() + n * 86_400_000).toISOString().slice(0, 10);
const TODAY = getTodayInTimezone("Asia/Kolkata");
const PAST = addDays(TODAY, -3), FUTURE = addDays(TODAY, 7);
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

async function main() {
  const F = await mkFirm();
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ["DASHBOARD", "PROJECTS", "TASKS", "STAFF", "MEETINGS"], timezone: "Asia/Kolkata" } });
  const admin = await mkUser(F.id, "admin");
  const tl = await mkUser(F.id, "team_lead", "Lead One");
  const s1 = await mkUser(F.id, "staff", "Fathima Staff");
  const s2 = await mkUser(F.id, "staff", "Rashid Staff");
  const sOut = await mkUser(F.id, "staff", "Other Staff");
  const accounts = await mkUser(F.id, "accounts");
  const { project: P1 } = await mkProject(F.id, tl.id, [s1.id, s2.id]);
  await mkProject(F.id, null, [sOut.id]);
  const F2 = await mkFirm();
  await prisma.firm.update({ where: { id: F2.id }, data: { enabledFeatures: ["DASHBOARD", "PROJECTS", "MEETINGS"] } });
  const admin2 = await mkUser(F2.id, "admin");
  const base = { title: "Design review", mode: "in_person", time: "10:00" };
  // s1 organises; s2 is just invited.
  const mt = await M.createMeeting(ctxOf(s1), P1.id, { ...base, date: PAST, attendeeIds: [s1.id, s2.id, tl.id] });
  check(mt.minutesStatus === "draft" && mt.minutesNotes === null && mt.actualStartAt === null && mt.canFinalise === true, "a new meeting has empty draft minutes, no times; its organiser may finalise");
  check((await M.getMeeting(ctxOf(s2), mt.id)).canFinalise === false, "an invited staff member may not finalise");
  check((await M.getMeeting(ctxOf(tl), mt.id)).canFinalise === false, "...nor the project's Team Lead (organiser or Admin only)");
  check((await M.getMeeting(ctxOf(admin), mt.id)).canFinalise === true, "...an Admin may");

  console.log("\n[1] Draft minutes");
  const d1 = await N.saveMinutes(ctxOf(s2), mt.id, { notes: "  Client wants a larger kitchen.\r\nDiscussed skylight.  ", outcome: "Go with option B" });
  check(d1.minutesNotes === "Client wants a larger kitchen.\nDiscussed skylight." && d1.outcome === "Go with option B", "anyone on the project writes the draft (tidied); Decisions = the outcome field");
  check((await N.saveMinutes(ctxOf(s2), mt.id, { notes: d1.minutesNotes })).minutesNotes === d1.minutesNotes, "saving the same text changes nothing");
  await expectError(() => N.saveMinutes(ctxOf(sOut), mt.id, { notes: "x" }), (e) => e.statusCode === 404, "staff of another project: 404");
  await expectError(() => N.saveMinutes(ctxOf(admin2), mt.id, { notes: "x" }), (e) => e.statusCode === 404, "another firm: 404");
  await expectError(() => N.saveMinutes(ctxOf(accounts), mt.id, { notes: "x" }), (e) => e.statusCode === 403, "accounts: 403");
  await expectError(() => N.saveMinutes(ctxOf(s1), mt.id, { notes: "x".repeat(20001) }), (e) => e.statusCode === 422, "discussion over 20,000 characters: 422");
  await expectError(() => N.saveMinutes(ctxOf(s1), mt.id, { outcome: 42 }), (e) => e.statusCode === 422, "decisions must be text: 422");
  await expectError(() => N.finaliseMinutes(ctxOf(s1), mt.id), (e) => e.statusCode === 409 && e.code === "NOT_HELD", "minutes cannot be finalised before the meeting is held: 409");
  check(await prisma.activityLog.count({ where: { entityId: mt.id, action: "minutes_saved" } }) === 1, "saving the draft is logged once (the unchanged save is not)");

  console.log("\n[2] Attendance and timer while scheduled");
  const a1 = await N.setAttendance(ctxOf(s2), mt.id, { userId: s2.id, attended: false });
  check(a1.attendees.find((a: { userId: string }) => a.userId === s2.id)?.attended === false, "staff mark someone absent");
  check((await N.setAttendance(ctxOf(s2), mt.id, { userId: s1.id, attended: true })).attendees.find((a: { userId: string }) => a.userId === s1.id)?.attended === true, "...or present");
  await expectError(() => N.setAttendance(ctxOf(s2), mt.id, { userId: admin.id, attended: true }), (e) => e.statusCode === 422, "someone not invited: 422");
  await expectError(() => N.setAttendance(ctxOf(s2), mt.id, { userId: s1.id, attended: "yes" }), (e) => e.statusCode === 422, "attended must be true / false / null: 422");
  const t1 = await N.meetingTimer(ctxOf(s2), mt.id, { action: "start" });
  check(!!t1.actualStartAt && t1.actualEndAt === null, "Start saves the start time on the server");
  await expectError(() => N.meetingTimer(ctxOf(s1), mt.id, { action: "start" }), (e) => e.statusCode === 409 && e.code === "RUNNING", "starting twice: 409");
  const t2 = await N.meetingTimer(ctxOf(s1), mt.id, { action: "stop" });
  check(!!t2.actualEndAt && new Date(t2.actualEndAt).getTime() > new Date(t2.actualStartAt).getTime(), "Stop saves the end time (after the start)");
  await expectError(() => N.meetingTimer(ctxOf(s1), mt.id, { action: "stop" }), (e) => e.statusCode === 409 && e.code === "NOT_RUNNING", "stopping a stopped timer: 409");
  await expectError(() => N.meetingTimer(ctxOf(s1), mt.id, { action: "start" }), (e) => e.statusCode === 409 && e.code === "ALREADY_TIMED", "restarting a stopped timer: 409 (correct the times instead)");
  const t3 = await N.meetingTimer(ctxOf(s2), mt.id, { action: "set", actualStartAt: ago(75), actualEndAt: ago(10) });
  check(Math.round((new Date(t3.actualEndAt).getTime() - new Date(t3.actualStartAt).getTime()) / 60000) === 65, "staff correct the times of a scheduled meeting (65 min)");
  await expectError(() => N.meetingTimer(ctxOf(s2), mt.id, { action: "set", actualStartAt: ago(10), actualEndAt: ago(20) }), (e) => e.statusCode === 422, "an end before the start: 422");
  await expectError(() => N.meetingTimer(ctxOf(s2), mt.id, { action: "set", actualStartAt: ago(30), actualEndAt: new Date(Date.now() + 3_600_000).toISOString() }), (e) => e.statusCode === 422, "a time in the future: 422");
  await expectError(() => N.meetingTimer(ctxOf(s2), mt.id, { action: "set", actualStartAt: ago(26 * 60), actualEndAt: ago(10) }), (e) => e.statusCode === 422, "longer than 24 hours: 422");
  await expectError(() => N.meetingTimer(ctxOf(s2), mt.id, { action: "set", actualStartAt: null, actualEndAt: ago(10) }), (e) => e.statusCode === 422, "an end without a start: 422");
  await expectError(() => N.meetingTimer(ctxOf(s2), mt.id, { action: "set", actualStartAt: "yesterday" }), (e) => e.statusCode === 422, "an invalid time: 422");
  await expectError(() => N.meetingTimer(ctxOf(s2), mt.id, { action: "pause" }), (e) => e.statusCode === 422, "an unknown action: 422");
  const later = await M.createMeeting(ctxOf(s1), P1.id, { ...base, date: FUTURE });
  await expectError(() => N.meetingTimer(ctxOf(s1), later.id, { action: "start" }), (e) => e.statusCode === 409 && e.code === "NOT_YET", "a meeting on a later day cannot be started: 409");

  console.log("\n[3] Mark held keeps attendance, then finalise");
  const held = await M.markMeetingHeld(ctxOf(s1), mt.id, { attendedUserIds: [s1.id, tl.id] });
  check(held.status === "held" && held.minutesNotes === d1.minutesNotes && new Date(held.actualEndAt).getTime() === new Date(t3.actualEndAt).getTime(), "marking held keeps the minutes and times");
  await expectError(() => N.setAttendance(ctxOf(s1), mt.id, { userId: s2.id, attended: true }), (e) => e.statusCode === 409, "attendance is fixed once held: 409");
  await expectError(() => N.meetingTimer(ctxOf(s2), mt.id, { action: "set", actualStartAt: ago(70), actualEndAt: ago(5) }), (e) => e.statusCode === 403, "staff who are not the organiser cannot correct a held meeting's times: 403");
  check(!!(await N.meetingTimer(ctxOf(s1), mt.id, { action: "set", actualStartAt: ago(70), actualEndAt: ago(5) })).actualStartAt, "...the organiser can");
  await expectError(() => N.meetingTimer(ctxOf(admin), mt.id, { action: "set", actualStartAt: ago(70), actualEndAt: null }), (e) => e.statusCode === 422, "a held meeting needs both times: 422");
  await expectError(() => N.meetingTimer(ctxOf(s1), mt.id, { action: "start" }), (e) => e.statusCode === 409, "a held meeting cannot be started: 409");
  check((await N.saveMinutes(ctxOf(s2), mt.id, { outcome: "Go with option B; skylight approved" })).outcome === "Go with option B; skylight approved", "draft minutes of a held meeting can still be edited by anyone on the project");
  await expectError(() => N.finaliseMinutes(ctxOf(s2), mt.id), (e) => e.statusCode === 403, "an invited staff member cannot finalise: 403");
  await expectError(() => N.finaliseMinutes(ctxOf(tl), mt.id), (e) => e.statusCode === 403, "the Team Lead (not organiser) cannot finalise: 403");
  const fin = await N.finaliseMinutes(ctxOf(s1), mt.id);
  check(fin.minutesStatus === "final" && fin.minutesFinalisedByName === "Fathima Staff" && !!fin.minutesFinalisedAt, "the organiser finalises: who and when are kept");
  await expectError(() => N.finaliseMinutes(ctxOf(admin), mt.id), (e) => e.statusCode === 409, "finalising twice: 409");
  const empty = await M.createMeeting(ctxOf(admin), P1.id, { ...base, date: PAST });
  await M.markMeetingHeld(ctxOf(admin), empty.id, {});
  await expectError(() => N.finaliseMinutes(ctxOf(admin), empty.id), (e) => e.statusCode === 422, "empty minutes cannot be finalised: 422");

  console.log("\n[4] Final minutes: locked, amended with history");
  await expectError(() => N.saveMinutes(ctxOf(s2), mt.id, { notes: "changed" }), (e) => e.statusCode === 403, "staff cannot change final minutes: 403");
  await expectError(() => M.amendMeetingNotes(ctxOf(s1), mt.id, { outcome: "sneaky" }), (e) => e.statusCode === 409 && e.code === "MINUTES_FINAL", "the old notes route cannot change final decisions: 409");
  const am = await N.saveMinutes(ctxOf(admin), mt.id, { outcome: "Go with option B; skylight approved; budget +5%", reason: "Budget note was missing" });
  check(am.outcome.endsWith("+5%") && am.minutesStatus === "final" && am.minutesRevisionCount === 1, "an Admin amends final minutes; they stay final; one history entry");
  const am2 = await N.saveMinutes(ctxOf(s1), mt.id, { notes: "Client wants a larger kitchen. Skylight discussed." });
  check(am2.minutesRevisionCount === 2, "the organiser amends too (no reason needed)");
  const hist = await N.minutesHistory(ctxOf(s2), mt.id);
  check(hist.length === 2 && hist[0].editedByName === "Fathima Staff" && hist[1].reason === "Budget note was missing", "history: newest first, who and why");
  check(hist[1].outcome === "Go with option B; skylight approved" && hist[0].notes === d1.minutesNotes, "history keeps the text as it was before each change");
  await expectError(() => N.minutesHistory(ctxOf(sOut), mt.id), (e) => e.statusCode === 404, "history: staff of another project 404");
  check((await N.saveMinutes(ctxOf(admin), mt.id, { notes: am2.minutesNotes })).minutesRevisionCount === 2, "an unchanged save adds no history");

  console.log("\n[5] Cancelled meetings");
  const gone = await M.createMeeting(ctxOf(s1), P1.id, { ...base, date: FUTURE });
  await M.cancelMeeting(ctxOf(s1), gone.id, { reason: "Client asked to drop it" });
  await expectError(() => N.saveMinutes(ctxOf(s1), gone.id, { notes: "x" }), (e) => e.statusCode === 409, "no minutes for a cancelled meeting: 409");
  await expectError(() => N.meetingTimer(ctxOf(s1), gone.id, { action: "start" }), (e) => e.statusCode === 409, "no timer for a cancelled meeting: 409");

  console.log("\n[6] Database guards");
  await expectError(() => prisma.meeting.update({ where: { id: mt.id }, data: { outcome: "edited directly" } }), (e) => /MINUTES_FINAL/.test(String(e.message)), "the database refuses changing final minutes without a history entry");
  await expectError(() => prisma.meeting.update({ where: { id: mt.id }, data: { minutesStatus: "draft", minutesFinalisedAt: null, minutesFinalisedById: null } }), (e) => /MINUTES_FINAL/.test(String(e.message)), "...and turning final minutes back into a draft");
  await expectError(() => prisma.meeting.update({ where: { id: later.id }, data: { minutesStatus: "final", minutesFinalisedAt: new Date(), minutesFinalisedById: admin.id } }), (e) => /minutes_check/.test(String(e.message)), "...final minutes on a meeting that was not held");
  await expectError(() => prisma.meeting.update({ where: { id: later.id }, data: { actualStartAt: new Date(), actualEndAt: new Date(Date.now() - 60_000) } }), (e) => /actual_time_check/.test(String(e.message)), "...an end before the start");
  await expectError(() => prisma.meeting.update({ where: { id: mt.id }, data: { title: "renamed after held" } }), (e) => /EVENT_FINALIZED/.test(String(e.message)), "a held meeting's other fields are still frozen");
  const rev = await prisma.meetingMinutesRevision.findFirst({ where: { meetingId: mt.id } });
  await expectError(() => prisma.meetingMinutesRevision.update({ where: { id: rev!.id }, data: { reason: "rewritten" } }), (e) => /MINUTES_HISTORY_FIXED|permission denied/.test(String(e.message)), "history entries cannot be rewritten");
  const seen = await asRole("archos_app_role", F2.id, (tx) => tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "MeetingMinutesRevision" WHERE "meetingId" = '${mt.id}'`));
  check((seen as Array<{ n: number }>)[0].n === 0, "row-level security: another firm sees no history");
  const own = await asRole("archos_app_role", F.id, (tx) => tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "MeetingMinutesRevision" WHERE "meetingId" = '${mt.id}'`));
  check((own as Array<{ n: number }>)[0].n === 2, "...the owning firm sees its 2 entries");
  const upd = await asRole("archos_app_role", F.id, (tx) => tx.$executeRawUnsafe(`UPDATE "MeetingMinutesRevision" SET "reason" = 'x' WHERE "meetingId" = '${mt.id}'`).then(() => "updated", (e: Error) => String(e.message)));
  check(/permission denied|MINUTES_HISTORY_FIXED/.test(String(upd)), "the app role has no UPDATE right on the history");

  if (summary("meeting minutes, timer and attendance")) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
