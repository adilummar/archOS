/**
 * Meetings redesign step 5 (docs/MEETINGS_PLAN.md, migration 20261215_meeting_follow_up): the next meeting date creates,
 * moves or unlinks the follow-up meeting. (Reminders are computed by the Alert Centre: test_alerts_engine [meeting reminder].)
 * WRITES test rows: run only on a disposable DB (test_ws_kit refuses anything but archos_remed* / archos_cr_test) and with the owner's OK.
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, mkProject, asRole } from "./test_ws_kit";
import * as M from "./src/services/meeting.service";
import { followUpTitle, setNextMeeting } from "./src/services/meeting-follow-up.service";
import { getTodayInTimezone } from "./src/lib/timezone";

const addDays = (date: string, n: number) => new Date(new Date(date + "T00:00:00Z").getTime() + n * 86_400_000).toISOString().slice(0, 10);
const TODAY = getTodayInTimezone("Asia/Kolkata");
const PAST = addDays(TODAY, -3), NEXT = addDays(TODAY, 7), LATER = addDays(TODAY, 10);

async function main() {
  const F = await mkFirm();
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ["DASHBOARD", "PROJECTS", "TASKS", "STAFF", "MEETINGS"], timezone: "Asia/Kolkata" } });
  const admin = await mkUser(F.id, "admin");
  const tl = await mkUser(F.id, "team_lead", "Lead One");
  const s1 = await mkUser(F.id, "staff", "Fathima Staff");
  const s2 = await mkUser(F.id, "staff", "Rashid Staff");
  const s3 = await mkUser(F.id, "staff", "Leaving Staff");
  const sOut = await mkUser(F.id, "staff", "Other Staff");
  const accounts = await mkUser(F.id, "accounts");
  const { project: P1 } = await mkProject(F.id, tl.id, [s1.id, s2.id, s3.id]);
  const { project: P2 } = await mkProject(F.id, null, [sOut.id]);
  const F2 = await mkFirm();
  await prisma.firm.update({ where: { id: F2.id }, data: { enabledFeatures: ["DASHBOARD", "PROJECTS", "MEETINGS"] } });
  const admin2 = await mkUser(F2.id, "admin");
  const type = await prisma.meetingType.create({ data: { firmId: F.id, name: `Design ${Date.now()}`, nameKey: `design ${Date.now()}` } });
  const base = { title: "Design review", mode: "google_meet", time: "10:30", durationMinutes: 45, meetingLink: "https://meet.example.test/abc", location: "Studio",
    meetingTypeId: type.id, consultants: ["Structural: Anil"] };

  check(followUpTitle("Design review") === "Follow-up: Design review" && followUpTitle("Follow-up: Follow-up: Design review") === "Follow-up: Design review", "follow-up title never stacks the prefix");

  // s1 organises; s2, s3 and the TL are invited. The meeting is held.
  const src = await M.createMeeting(ctxOf(s1), P1.id, { ...base, date: PAST, attendeeIds: [s1.id, s2.id, s3.id, tl.id] });
  await M.markMeetingHeld(ctxOf(s1), src.id, { attendedUserIds: [s1.id, s2.id] });
  await prisma.projectStaff.updateMany({ where: { projectId: P1.id, userId: s3.id }, data: { status: "inactive" } }); // s3 left the project

  console.log("\n[1] A date creates the follow-up (also on a held meeting)");
  const before = await prisma.meeting.count({ where: { projectId: P1.id } });
  const r1 = await setNextMeeting(ctxOf(s2), src.id, { date: NEXT });
  const fu = await prisma.meeting.findUniqueOrThrow({ where: { id: r1.nextMeetingId }, include: { attendees: true } });
  check(await prisma.meeting.count({ where: { projectId: P1.id } }) === before + 1 && r1.nextMeetingDate === NEXT, "invited staff set the next meeting date on a held meeting: one new meeting");
  check(fu.title === "Follow-up: Design review" && fu.status === "scheduled" && fu.date === NEXT && fu.time === "10:30" && fu.durationMinutes === 45, "title, date, same time and length");
  check(fu.mode === "google_meet" && fu.meetingLink === base.meetingLink && fu.location === "Studio" && fu.meetingTypeId === type.id && fu.consultants.join() === base.consultants.join(), "same mode, link, place, type and consultants");
  check(fu.organiserId === s1.id && /^MT-\d{4}-\d{3}$/.test(fu.code ?? "") && fu.agenda === null && fu.createdById === s2.id, "same organiser, its own number, empty agenda, created by whoever set the date");
  check(fu.attendees.map((a) => a.userId).sort().join() === [s1.id, s2.id, tl.id].sort().join(), "same team, minus someone who left the project");
  check(r1.nextMeeting?.id === fu.id && r1.nextMeeting?.code === fu.code && r1.nextMeeting?.status === "scheduled", "the meeting shows its next meeting");
  check((await M.getMeeting(ctxOf(s1), fu.id)).followUpOf?.id === src.id, "the follow-up shows which meeting it follows");
  check(await prisma.activityLog.count({ where: { entityId: fu.id, action: "scheduled" } }) === 1, "scheduling the follow-up is logged");
  await setNextMeeting(ctxOf(s2), src.id, { date: NEXT });
  check(await prisma.meeting.count({ where: { projectId: P1.id } }) === before + 1, "the same date again changes nothing");

  console.log("\n[2] Changing the date or time moves the follow-up");
  const r2 = await setNextMeeting(ctxOf(s1), src.id, { date: LATER });
  const fu2 = await prisma.meeting.findUniqueOrThrow({ where: { id: fu.id } });
  check(r2.nextMeetingId === fu.id && fu2.date === LATER && r2.nextMeetingDate === LATER, "a new date reschedules the same follow-up");
  const ch = await prisma.meetingScheduleChange.findMany({ where: { meetingId: fu.id } });
  check(ch.length === 1 && ch[0].fromDate === NEXT && ch[0].toDate === LATER, "...kept in its schedule history");
  await setNextMeeting(ctxOf(s1), src.id, { date: LATER, time: "15:00" });
  const fu3 = await prisma.meeting.findUniqueOrThrow({ where: { id: fu.id } });
  check(fu3.time === "15:00" && fu3.startsAt.toISOString() === new Date(`${LATER}T15:00:00+05:30`).toISOString(), "a new time moves it too (start instant in the firm's time zone)");

  console.log("\n[3] Checks");
  await expectError(() => setNextMeeting(ctxOf(s1), src.id, { date: addDays(TODAY, -1) }), (e) => e.statusCode === 422, "a past date: 422");
  await expectError(() => setNextMeeting(ctxOf(s1), src.id, { date: "next week" }), (e) => e.statusCode === 422, "not a date: 422");
  await expectError(() => setNextMeeting(ctxOf(s1), src.id, { date: LATER, time: "25:00" }), (e) => e.statusCode === 422, "not a time: 422");
  const future = await M.createMeeting(ctxOf(s1), P1.id, { ...base, date: NEXT });
  await expectError(() => setNextMeeting(ctxOf(s1), future.id, { date: NEXT }), (e) => e.statusCode === 422, "not after this meeting's date: 422");
  await expectError(() => setNextMeeting(ctxOf(sOut), src.id, { date: LATER }), (e) => e.statusCode === 404, "staff of another project: 404");
  await expectError(() => setNextMeeting(ctxOf(accounts), src.id, { date: LATER }), (e) => e.statusCode === 403 || e.statusCode === 404, "accounts: refused");
  await expectError(() => setNextMeeting(ctxOf(admin2), src.id, { date: LATER }), (e) => e.statusCode === 404, "another firm: 404");

  console.log("\n[4] Clearing the date");
  const r4 = await setNextMeeting(ctxOf(s2), src.id, { date: null });
  check(r4.nextMeetingDate === null && r4.nextMeetingId === null && (await prisma.meeting.findUniqueOrThrow({ where: { id: fu.id } })).status === "scheduled", "cleared without cancelling: unlinked, the follow-up stays scheduled");
  const r5 = await setNextMeeting(ctxOf(s2), src.id, { date: NEXT });
  check(r5.nextMeetingId !== fu.id && await prisma.meeting.count({ where: { projectId: P1.id, title: "Follow-up: Design review" } }) === 2, "a date after unlinking creates a new follow-up");
  await expectError(() => setNextMeeting(ctxOf(s2), src.id, { date: null, cancelExisting: true }), (e) => e.statusCode === 403, "cancelling it needs its organiser, the Team Lead or an Admin: 403 for invited staff");
  const r6 = await setNextMeeting(ctxOf(s1), src.id, { date: null, cancelExisting: true });
  const fu5 = await prisma.meeting.findUniqueOrThrow({ where: { id: r5.nextMeetingId } });
  check(r6.nextMeetingId === null && fu5.status === "cancelled" && fu5.cancelledById === s1.id && !!fu5.cancelReason, "the organiser clears the date and cancels the follow-up");
  const r7 = await setNextMeeting(ctxOf(tl), src.id, { date: NEXT });
  await prisma.meeting.update({ where: { id: r7.nextMeetingId }, data: { status: "held", heldAt: new Date(), heldById: tl.id } });
  const r8 = await setNextMeeting(ctxOf(tl), src.id, { date: LATER });
  check(r8.nextMeetingId !== r7.nextMeetingId && (await prisma.meeting.findUniqueOrThrow({ where: { id: r7.nextMeetingId } })).date === NEXT, "a follow-up already held is left alone; a new date creates a new one");

  console.log("\n[5] Chains, archived types, cancelled meetings and projects");
  const chain = await setNextMeeting(ctxOf(s1), r8.nextMeetingId, { date: addDays(LATER, 7) });
  check((await prisma.meeting.findUniqueOrThrow({ where: { id: chain.nextMeetingId } })).title === "Follow-up: Design review", "a follow-up of a follow-up keeps one prefix");
  await prisma.meetingType.update({ where: { id: type.id }, data: { archivedAt: new Date() } });
  const t1 = await M.createMeeting(ctxOf(s1), P1.id, { ...base, meetingTypeId: undefined, date: TODAY });
  await prisma.meeting.update({ where: { id: t1.id }, data: { meetingTypeId: type.id } });
  const t2 = await setNextMeeting(ctxOf(s1), t1.id, { date: NEXT });
  check((await prisma.meeting.findUniqueOrThrow({ where: { id: t2.nextMeetingId } })).meetingTypeId === null, "an archived meeting type is not copied");
  const c1 = await M.createMeeting(ctxOf(s1), P1.id, { ...base, meetingTypeId: undefined, date: TODAY });
  const c2 = await setNextMeeting(ctxOf(s1), c1.id, { date: NEXT });
  await M.cancelMeeting(ctxOf(s1), c1.id, { reason: "Client away" });
  await expectError(() => setNextMeeting(ctxOf(s1), c1.id, { date: LATER }), (e) => e.statusCode === 409, "a cancelled meeting: 409");
  await M.deleteMeeting(ctxOf(admin), c2.nextMeetingId);
  check((await prisma.meeting.findUniqueOrThrow({ where: { id: c1.id } })).nextMeetingId === null, "deleting a follow-up unlinks it, even from a cancelled meeting");
  const del = await setNextMeeting(ctxOf(s1), t1.id, { date: LATER });
  await M.deleteMeeting(ctxOf(admin), del.nextMeetingId).catch(() => undefined); // rescheduled ones cannot be deleted; ignore
  const p1 = await M.createMeeting(ctxOf(s1), P1.id, { ...base, meetingTypeId: undefined, date: TODAY });
  await prisma.project.update({ where: { id: P1.id }, data: { status: "cancelled" } });
  await expectError(() => setNextMeeting(ctxOf(s1), p1.id, { date: NEXT }), (e) => e.statusCode === 409 && e.code === "PROJECT_CANCELLED", "a cancelled project: 409");
  await prisma.project.update({ where: { id: P1.id }, data: { status: "active" } });

  console.log("\n[6] Database guards");
  const other = await M.createMeeting(ctxOf(sOut), P2.id, { ...base, meetingTypeId: undefined, date: NEXT });
  const bad = await asRole("archos_app_role", F.id, (tx) => tx.$executeRawUnsafe(`UPDATE "Meeting" SET "nextMeetingId" = '${other.id}' WHERE "id" = '${p1.id}'`).then(() => "updated", (e: Error) => String(e.message)));
  check(/MEETING_NEXT_PROJECT/.test(String(bad)), "a follow-up in another project is refused");
  const self = await asRole("archos_app_role", F.id, (tx) => tx.$executeRawUnsafe(`UPDATE "Meeting" SET "nextMeetingId" = "id" WHERE "id" = '${p1.id}'`).then(() => "updated", (e: Error) => String(e.message)));
  check(/Meeting_next_meeting_check/.test(String(self)), "a meeting cannot follow itself");
  const held = await asRole("archos_app_role", F.id, (tx) => tx.$executeRawUnsafe(`UPDATE "Meeting" SET "title" = 'x' WHERE "id" = '${src.id}'`).then(() => "updated", (e: Error) => String(e.message)));
  check(/EVENT_FINALIZED/.test(String(held)), "a held meeting is still locked apart from notes, minutes, times and the next meeting");
  const cx = await asRole("archos_app_role", F.id, (tx) => tx.$executeRawUnsafe(`UPDATE "Meeting" SET "nextMeetingDate" = '${LATER}' WHERE "id" = '${c1.id}'`).then(() => "updated", (e: Error) => String(e.message)));
  check(/EVENT_FINALIZED/.test(String(cx)), "a cancelled meeting cannot get a next meeting date directly");
  const sv = await asRole("archos_app_role", F.id, (tx) => tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "SiteVisit"`).then(() => "ok", (e: Error) => String(e.message)));
  check(sv === "ok", "site visits still readable (shared guard unchanged for them)");

  if (summary("meeting follow-up")) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
