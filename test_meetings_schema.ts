/**
 * Schema-level tests for migration 20261126_meetings_site_visits: CHECK constraints, guard triggers, composite-FK firm pinning,
 * RLS as the runtime role, grants. Disposable-DB only (see test_ws_kit.ts).
 * Run: node run_db_test.cjs test_meetings_schema.ts (scratchpad runner)
 */
import { prisma, check, expectError, summary, mkFirm, mkUser, mkProject, asRole, uid } from "./test_ws_kit";

const has = (re: RegExp) => (e: any) => re.test(String(e?.message ?? "") + " " + JSON.stringify(e?.meta ?? {}));
const startsAt = new Date("2026-12-01T05:00:00Z");

async function main() {
  const F = await mkFirm();
  const F2 = await mkFirm();
  const u = await mkUser(F.id, "team_lead");
  const m1 = await mkUser(F.id, "staff");
  const other = await mkUser(F2.id, "staff");
  const { project: P } = await mkProject(F.id, u.id, [m1.id]);
  const { project: P2 } = await mkProject(F2.id, null, []);

  const meeting = (over: Record<string, unknown> = {}) => prisma.meeting.create({
    data: { id: uid("mtg"), firmId: F.id, projectId: P.id, title: "Design review", date: "2026-12-01", time: "10:30", startsAt, mode: "in_person", createdById: u.id, ...over } as any,
  });
  const visit = (over: Record<string, unknown> = {}) => prisma.siteVisit.create({
    data: { id: uid("sv"), firmId: F.id, projectId: P.id, purpose: "Slab check", date: "2026-12-02", time: "11:00", startsAt, createdById: u.id, ...over } as any,
  });
  const raw = (sql: string) => prisma.$executeRawUnsafe(sql);

  console.log("\n[1] Happy path and defaults");
  const m = await meeting();
  check(m.status === "scheduled" && m.durationMinutes === 60 && m.heldAt === null, "meeting defaults: scheduled, 60 min");
  const v = await visit();
  check(v.status === "scheduled" && v.durationMinutes === 120, "site visit defaults: scheduled, 120 min");

  console.log("\n[2] Format CHECK constraints");
  await expectError(() => meeting({ mode: "site_visit" }), has(/Meeting_mode_check/), "mode 'site_visit' is not a meeting mode (visits are their own record)");
  await expectError(() => meeting({ mode: "fax" }), has(/Meeting_mode_check/), "unknown mode rejected");
  await expectError(() => meeting({ title: "   " }), has(/Meeting_format_check/), "blank title rejected");
  await expectError(() => meeting({ date: "01-12-2026" }), has(/Meeting_format_check/), "bad date format rejected");
  await expectError(() => meeting({ time: "25:00" }), has(/Meeting_format_check/), "bad time rejected");
  await expectError(() => meeting({ time: "9:30" }), has(/Meeting_format_check/), "time must be HH:MM");
  await expectError(() => meeting({ durationMinutes: 4 }), has(/Meeting_format_check/), "duration < 5 rejected");
  await expectError(() => meeting({ durationMinutes: 1441 }), has(/Meeting_format_check/), "duration > 1440 rejected");
  await expectError(() => visit({ purpose: "" }), has(/SiteVisit_format_check/), "blank purpose rejected");
  await expectError(() => visit({ time: "24:00" }), has(/SiteVisit_format_check/), "visit: bad time rejected");
  await expectError(() => meeting({ status: "done" }), has(/Meeting_status_check|Meeting_state_check|check constraint/i), "unknown status rejected (by the status or state check)");

  console.log("\n[3] State machine CHECK (each status carries exactly its own columns)");
  await expectError(() => meeting({ status: "held" }), has(/Meeting_state_check/), "held without heldAt/heldById rejected");
  await expectError(() => meeting({ status: "cancelled", cancelledAt: new Date(), cancelledById: u.id }), has(/Meeting_state_check/), "cancelled without a reason rejected");
  await expectError(() => meeting({ status: "cancelled", cancelledAt: new Date(), cancelledById: u.id, cancelReason: "too short" }), has(/Meeting_state_check/), "cancel reason < 10 non-space characters rejected");
  await expectError(() => meeting({ status: "scheduled", cancelReason: "client asked to cancel the meeting" }), has(/Meeting_state_check/), "scheduled with a cancel reason rejected");
  await expectError(() => meeting({ status: "held", heldAt: new Date(), heldById: u.id, cancelledAt: new Date() }), has(/Meeting_state_check/), "held AND cancelled columns rejected");
  await expectError(() => visit({ status: "cancelled", cancelledAt: new Date(), cancelledById: u.id }), has(/SiteVisit_state_check/), "visit: cancelled without reason rejected");
  const held = await meeting({ status: "held", heldAt: new Date(), heldById: u.id, outcome: "approved" });
  check(held.status === "held", "a valid held row is accepted");
  const canc = await meeting({ status: "cancelled", cancelledAt: new Date(), cancelledById: u.id, cancelReason: "Client postponed to next quarter" });
  check(canc.status === "cancelled", "a valid cancelled row is accepted");

  console.log("\n[4] Guard triggers: update");
  await expectError(() => prisma.meeting.update({ where: { id: canc.id }, data: { title: "renamed" } }), has(/EVENT_FINALIZED|cancelled and cannot/), "a cancelled meeting cannot be changed at all");
  await expectError(() => prisma.meeting.update({ where: { id: held.id }, data: { status: "scheduled", heldAt: null, heldById: null } }), has(/EVENT_FINALIZED|was held/), "a held meeting cannot go back to scheduled");
  await expectError(() => prisma.meeting.update({ where: { id: held.id }, data: { date: "2026-12-09" } }), has(/EVENT_FINALIZED|only its notes/), "a held meeting cannot be rescheduled");
  const amended = await prisma.meeting.update({ where: { id: held.id }, data: { outcome: "approved with minor changes", expenseNote: "taxi 250" } });
  check(amended.outcome === "approved with minor changes", "a held meeting's notes CAN be amended");
  await expectError(() => prisma.meeting.update({ where: { id: m.id }, data: { projectId: P2.id } }), has(/EVENT_IMMUTABLE_FIELD|Meeting_project_firm_fkey/), "a meeting cannot be moved to another project");
  await expectError(() => prisma.meeting.update({ where: { id: m.id }, data: { createdById: m1.id } }), has(/EVENT_IMMUTABLE_FIELD/), "ownership (createdById) is immutable");
  const resched = await prisma.meeting.update({ where: { id: m.id }, data: { date: "2026-12-05", time: "14:00" } });
  check(resched.date === "2026-12-05", "a scheduled meeting can be edited / rescheduled");
  const sv = await visit({ status: "held", heldAt: new Date(), heldById: u.id });
  await expectError(() => prisma.siteVisit.update({ where: { id: sv.id }, data: { purpose: "other" } }), has(/EVENT_FINALIZED|only its notes/), "a held visit cannot change its purpose");
  check((await prisma.siteVisit.update({ where: { id: sv.id }, data: { observations: "all good" } })).observations === "all good", "a held visit's observations can be amended");

  console.log("\n[5] Guard triggers: delete");
  await expectError(() => prisma.meeting.delete({ where: { id: held.id } }), has(/EVENT_DELETE_FORBIDDEN|permanent history/), "a HELD meeting cannot be deleted");
  await expectError(() => prisma.siteVisit.delete({ where: { id: sv.id } }), has(/EVENT_DELETE_FORBIDDEN|permanent history/), "a HELD visit cannot be deleted");
  await prisma.meeting.delete({ where: { id: canc.id } });
  check(!(await prisma.meeting.findUnique({ where: { id: canc.id } })), "a CANCELLED meeting can be deleted (the service restricts this to Admin)");
  await expectError(() => raw(`TRUNCATE "Meeting"`), has(/HISTORY_DELETE_FORBIDDEN|cannot be truncated|cannot truncate a table referenced/), "TRUNCATE is blocked (by the foreign keys; the trigger is the second line of defence)");

  console.log("\n[6] Attendees");
  await prisma.meetingAttendee.create({ data: { meetingId: m.id, userId: m1.id } });
  await expectError(() => prisma.meetingAttendee.create({ data: { meetingId: m.id, userId: other.id } }), has(/EVENT_ATTENDEE_FIRM|same firm/), "an attendee of another firm is rejected");
  await expectError(() => prisma.meetingAttendee.create({ data: { meetingId: held.id, userId: m1.id } }), has(/EVENT_CHILD_LOCKED|cannot change/), "attendees of a held meeting are locked");
  await expectError(() => prisma.meetingAttendee.create({ data: { meetingId: m.id, userId: m1.id } }), has(/Unique|MeetingAttendee_pkey/), "the same person twice is rejected");
  await prisma.siteVisitAttendee.create({ data: { siteVisitId: (await visit()).id, userId: m1.id } });
  await expectError(() => prisma.siteVisitAttendee.create({ data: { siteVisitId: sv.id, userId: m1.id } }), has(/EVENT_CHILD_LOCKED/), "attendees of a held visit are locked");

  console.log("\n[7] Reschedule history is append-only");
  const ch = await prisma.meetingScheduleChange.create({ data: { firmId: F.id, meetingId: m.id, fromDate: "2026-12-01", fromTime: "10:30", fromDuration: 60, toDate: "2026-12-05", toTime: "14:00", toDuration: 60, changedById: u.id } });
  check(!!ch.id, "a history row can be appended");
  await expectError(() => prisma.meetingScheduleChange.create({ data: { firmId: F.id, meetingId: m.id, fromDate: "2026-12-05", fromTime: "14:00", fromDuration: 60, toDate: "2026-12-05", toTime: "14:00", toDuration: 60, changedById: u.id } }), has(/real_change_check/), "a no-op 'change' is rejected");
  await expectError(() => prisma.meetingScheduleChange.update({ where: { id: ch.id }, data: { reason: "edited" } }), has(/EVENT_HISTORY_APPEND_ONLY|immutable/), "history cannot be updated");
  await expectError(() => prisma.meetingScheduleChange.delete({ where: { id: ch.id } }), has(/EVENT_HISTORY_APPEND_ONLY|cannot be deleted/), "history cannot be deleted while the meeting exists");
  const toDelete = await meeting();
  await prisma.meetingScheduleChange.create({ data: { firmId: F.id, meetingId: toDelete.id, fromDate: "2026-12-01", fromTime: "10:30", fromDuration: 60, toDate: "2026-12-03", toTime: "10:30", toDuration: 60, changedById: u.id } });
  await prisma.meeting.delete({ where: { id: toDelete.id } });
  check((await prisma.meetingScheduleChange.count({ where: { meetingId: toDelete.id } })) === 0, "deleting a scheduled meeting removes its history with it (cascade)");

  console.log("\n[8] Composite foreign keys pin the SAME firm");
  await expectError(() => meeting({ firmId: F.id, projectId: P2.id }), has(/Meeting_project_firm_fkey|foreign key/i), "a meeting of firm A cannot point at firm B's project");
  await expectError(() => visit({ firmId: F2.id, projectId: P.id }), has(/SiteVisit_project_firm_fkey|foreign key/i), "a visit of firm B cannot point at firm A's project");
  await expectError(() => prisma.meetingScheduleChange.create({ data: { firmId: F2.id, meetingId: m.id, fromDate: "2026-12-01", fromTime: "10:30", fromDuration: 60, toDate: "2026-12-05", toTime: "14:00", toDuration: 60, changedById: u.id } }), has(/meeting_firm_fkey|foreign key/i), "history of firm B cannot attach to firm A's meeting");

  console.log("\n[9] Site report: separate record, optionally linked to a visit; RESTRICT protects the visit");
  const report = (over: Record<string, unknown> = {}) => prisma.siteReport.create({ data: { id: uid("sr"), firmId: F.id, projectId: P.id, date: "2026-12-02", reportedById: u.id, workCompleted: "Slab shuttering done", ...over } as any });
  const standalone = await report();
  check(standalone.siteVisitId === null, "a report without a visit is fine");
  const linkVisit = await visit();
  const linked = await report({ siteVisitId: linkVisit.id });
  check(linked.siteVisitId === linkVisit.id, "a report can link to a visit of the same project");
  const { project: Pb } = await mkProject(F.id, u.id, []);
  await expectError(() => report({ projectId: Pb.id, siteVisitId: linkVisit.id }), has(/SITE_REPORT_VISIT_PROJECT|same project/), "a report cannot link to a visit of a DIFFERENT project");
  await expectError(() => report({ workCompleted: "  " }), has(/SiteReport_format_check/), "blank report rejected");
  await expectError(() => report({ workersPresent: -1 }), has(/SiteReport_format_check/), "negative workers rejected");
  await expectError(() => prisma.siteVisit.delete({ where: { id: linkVisit.id } }), has(/foreign key|SiteReport_visit_firm_fkey|Restrict/i), "a visit that has reports cannot be deleted");
  await expectError(() => prisma.project.delete({ where: { id: P.id } }), has(/foreign key|Restrict|violat/i), "a project with meetings / visits / reports cannot be hard-deleted");

  console.log("\n[10] sourceRef uniqueness (backfill idempotency), per firm");
  await meeting({ sourceRef: "activitylog:abc" });
  await expectError(() => meeting({ sourceRef: "activitylog:abc" }), has(/sourceRef_key|Unique/i), "the same sourceRef twice in a firm is rejected");
  const pf2 = await prisma.meeting.create({ data: { id: uid("mtg"), firmId: F2.id, projectId: P2.id, title: "x", date: "2026-12-01", time: "10:00", startsAt, mode: "phone", createdById: other.id, sourceRef: "activitylog:abc" } });
  check(!!pf2.id, "the same sourceRef in ANOTHER firm is fine");
  await meeting({ sourceRef: null }); await meeting({ sourceRef: null });
  check(true, "many rows without a sourceRef are fine");

  console.log("\n[11] RLS as the runtime role (archos_app_role)");
  const visibleOther = await asRole<any[]>("archos_app_role", F2.id, (tx) => tx.meeting.findMany({ where: { projectId: P.id } }));
  check(visibleOther.length === 0, "firm B cannot see firm A's meetings");
  const visibleOwn = await asRole<any[]>("archos_app_role", F.id, (tx) => tx.meeting.findMany({ where: { projectId: P.id } }));
  check(visibleOwn.length >= 3, `firm A sees its own meetings (${visibleOwn.length})`);
  for (const [label, fn] of [
    ["site visits", (tx: any) => tx.siteVisit.findMany({ where: { projectId: P.id } })],
    ["site reports", (tx: any) => tx.siteReport.findMany({ where: { projectId: P.id } })],
    ["reschedule history", (tx: any) => tx.meetingScheduleChange.findMany({ where: { meetingId: m.id } })],
    ["meeting attendees", (tx: any) => tx.meetingAttendee.findMany({ where: { meetingId: m.id } })],
    ["visit attendees", (tx: any) => tx.siteVisitAttendee.findMany({ where: { siteVisitId: sv.id } })],
  ] as const) {
    check((await asRole<any[]>("archos_app_role", F2.id, fn as any)).length === 0, `firm B cannot see firm A's ${label}`);
  }
  check((await asRole<any[]>("archos_app_role", F.id, (tx) => tx.meetingAttendee.findMany({ where: { meetingId: m.id } }))).length === 1, "firm A sees its own attendees (parent_isolation)");
  await expectError(() => asRole("archos_app_role", F2.id, (tx) => tx.meeting.create({ data: { id: uid("mtg"), firmId: F.id, projectId: P.id, title: "x", date: "2026-12-01", time: "10:00", startsAt, mode: "phone", createdById: u.id } as any })), has(/row-level security|violates/i), "firm B's session cannot INSERT a meeting for firm A (WITH CHECK)");
  await expectError(() => asRole("archos_app_role", F2.id, (tx) => tx.meetingAttendee.create({ data: { meetingId: m.id, userId: m1.id } })), has(/row-level security|violates|firm/i), "firm B's session cannot add an attendee to firm A's meeting");
  const upd = await asRole<number>("archos_app_role", F2.id, (tx) => tx.$executeRawUnsafe(`UPDATE "Meeting" SET "agenda"='hijack' WHERE id='${m.id}'`));
  check(upd === 0, "firm B's session updates 0 of firm A's rows");
  const del = await asRole<number>("archos_app_role", F2.id, (tx) => tx.$executeRawUnsafe(`DELETE FROM "SiteReport" WHERE id='${standalone.id}'`));
  check(del === 0, "firm B's session deletes 0 of firm A's reports");

  console.log("\n[12] Grants: history tables are insert-only for the runtime role");
  await expectError(() => asRole("archos_app_role", F.id, (tx) => tx.$executeRawUnsafe(`UPDATE "MeetingScheduleChange" SET "reason"='x' WHERE id='${ch.id}'`)), has(/permission denied/i), "runtime role cannot UPDATE reschedule history");
  await expectError(() => asRole("archos_app_role", F.id, (tx) => tx.$executeRawUnsafe(`DELETE FROM "MeetingScheduleChange" WHERE id='${ch.id}'`)), has(/permission denied/i), "runtime role cannot DELETE reschedule history");
  const ins = await asRole<any>("archos_app_role", F.id, (tx) => tx.meetingScheduleChange.create({ data: { firmId: F.id, meetingId: m.id, fromDate: "2026-12-05", fromTime: "14:00", fromDuration: 60, toDate: "2026-12-06", toTime: "14:00", toDuration: 60, changedById: u.id } }));
  check(!!ins.id, "runtime role CAN append history");

  const failed = summary("meetings / site visits schema");
  await prisma.$disconnect();
  process.exit(failed ? 1 : 0);
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
