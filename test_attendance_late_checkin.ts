process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Lateness is decided ONCE at the first check-in of the day and persisted on the AttendanceSession (migration
 * 20261125_attendance_late_status): on_time / late (+minutes) / not_applicable (weekend | holiday | approved_leave).
 * Also: Settings Late grace (admin only, validated), the DB CHECK constraint, RLS, legacy rows, firms WITHOUT Attendance.
 *
 * Disposable-DB only (see test_ws_kit.ts). The service reads the REAL clock, so scenarios derive the firm's office start
 * time from "now" (the boundary maths itself is covered exhaustively by test_late_check_in.ts and test_lateness.ts).
 * Run (scratchpad runner, loads .env.local without printing it): node run_db_test.cjs test_attendance_late_checkin.ts
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, asRole, uid } from "./test_ws_kit";
import * as Attendance from "./src/services/attendance.service";
import * as Settings from "./src/services/settings.service";
import * as Staff from "./src/services/staff.service";
import { POST as checkInPost } from "./src/app/api/v1/attendance/check-in/route";

const TZ = "Asia/Kolkata";
function localSeconds(d: Date) {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(d);
  const n = (t: string) => parseInt(p.find((x) => x.type === t)!.value, 10);
  return n("hour") * 3600 + n("minute") * 60 + n("second");
}
const hhmm = (secs: number) => `${String(Math.floor(secs / 3600)).padStart(2, "0")}:${String(Math.floor((secs % 3600) / 60)).padStart(2, "0")}`;
const todayStr = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const isoDay = (dateStr: string) => { const d = new Date(dateStr + "T12:00:00Z").getUTCDay(); return d === 0 ? 7 : d; };

/** Every day a working day, so a scenario is never accidentally a weekend. */
const ALL_WORKING = { workweekDays: [1, 2, 3, 4, 5, 6, 7], saturdayPolicy: "all_working" };
const setFirm = (firmId: string, data: Record<string, unknown>) => prisma.firm.update({ where: { id: firmId }, data: data as any });
const sessionOf = (userId: string) => prisma.attendanceSession.findFirst({ where: { userId } });

async function main() {
  const today = todayStr();
  const secs = localSeconds(new Date());
  console.log(`(local ${TZ} time now ${hhmm(secs)}, date ${today}, ISO weekday ${isoDay(today)})`);

  const F = await mkFirm();
  const admin = await mkUser(F.id, "admin");
  const tl = await mkUser(F.id, "team_lead");
  await setFirm(F.id, { timezone: TZ, ...ALL_WORKING });

  console.log("\n[1] On time: first check-in before start + grace is stored as on_time with a snapshot");
  if (secs < 23 * 3600 + 58 * 60) {
    await setFirm(F.id, { officeStartTime: "23:59", lateGraceMinutes: 0 });
    const s1 = await mkUser(F.id, "staff");
    const r = await Attendance.checkIn(ctxOf(s1), {});
    check(r?.lateStatus === "on_time" && r?.lateMinutes === 0 && r?.lateReason === null, "check-in response (staff confirmation) carries on_time / 0 minutes");
    check(r?.lateOfficeStartTime === "23:59" && r?.lateGraceMinutesApplied === 0, "snapshot of start time and grace stored");
    const row = await sessionOf(s1.id);
    check(row?.lateStatus === "on_time" && row?.date === today, "persisted on the AttendanceSession row");
  } else console.log("  SKIP (too close to midnight)");

  console.log("\n[2] Late: minutes counted from office start, rounded up");
  await setFirm(F.id, { officeStartTime: "00:00", lateGraceMinutes: 0 });
  const s2 = await mkUser(F.id, "staff");
  const r2 = await Attendance.checkIn(ctxOf(s2), {});
  const exp2 = Math.ceil(localSeconds(new Date(r2!.checkInTime)) / 60);
  check(r2?.lateStatus === "late" && r2?.lateReason === null, "lateStatus = late");
  check(r2?.lateMinutes === exp2 && exp2 >= 1, `lateMinutes = ceil(local seconds / 60) = ${exp2}`);

  console.log("\n[3] Grace: measured from office start, late only after start + grace");
  if (secs >= 35 * 60) {
    const start = hhmm(secs - 30 * 60); // about 30 minutes ago
    await setFirm(F.id, { officeStartTime: start, lateGraceMinutes: 10 });
    const s3a = await mkUser(F.id, "staff");
    const r3a = await Attendance.checkIn(ctxOf(s3a), {});
    check(r3a?.lateStatus === "late" && r3a!.lateMinutes! >= 30 && r3a!.lateMinutes! <= 32, `grace 10, start ${start}: late, ${r3a?.lateMinutes} min counted from START (not from grace end)`);
    check(r3a?.lateGraceMinutesApplied === 10, "grace snapshot = 10");
    await setFirm(F.id, { officeStartTime: start, lateGraceMinutes: 45 });
    const s3b = await mkUser(F.id, "staff");
    const r3b = await Attendance.checkIn(ctxOf(s3b), {});
    check(r3b?.lateStatus === "on_time" && r3b?.lateMinutes === 0, "grace 45 covers the same arrival: on_time");
  } else console.log("  SKIP (before 00:35 local)");

  console.log("\n[4] Weekend / weekly off => not_applicable (a 00:00 start would otherwise be late)");
  await setFirm(F.id, { officeStartTime: "00:00", lateGraceMinutes: 0, workweekDays: [1, 2, 3, 4, 5, 6, 7].filter((d) => d !== isoDay(today)), saturdayPolicy: "all_working" });
  const s4 = await mkUser(F.id, "staff");
  const r4 = await Attendance.checkIn(ctxOf(s4), {});
  check(r4?.lateStatus === "not_applicable" && r4?.lateReason === "weekend" && r4?.lateMinutes === 0, "today is a weekly off => not_applicable / weekend; check-in itself still succeeds");

  console.log("\n[5] Firm holiday => not_applicable / holiday");
  await setFirm(F.id, { ...ALL_WORKING, officeStartTime: "00:00" });
  await prisma.firmHoliday.create({ data: { id: uid("hol"), firmId: F.id, name: "Test Holiday", date: today } });
  const s5 = await mkUser(F.id, "staff");
  const r5 = await Attendance.checkIn(ctxOf(s5), {});
  check(r5?.lateStatus === "not_applicable" && r5?.lateReason === "holiday", "holiday today => not_applicable / holiday");
  await prisma.firmHoliday.deleteMany({ where: { firmId: F.id } });

  console.log("\n[6] Approved leave => not_applicable; pending / rejected / cancelled / other-day leave does not exempt");
  const mkLeave = (userId: string, status: string, startDate: string, endDate: string) =>
    prisma.leaveRequest.create({ data: { id: uid("lv"), firmId: F.id, userId, type: "annual", startDate, endDate, days: 1, status } });
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const lvUsers: Record<string, any> = {};
  for (const [label, status, a, b] of [["approved", "approved", today, today], ["pending", "pending", today, today], ["rejected", "rejected", today, today], ["cancelled", "cancelled", today, today], ["ended yesterday", "approved", yesterday, yesterday], ["starts tomorrow", "approved", tomorrow, tomorrow], ["multi-day spanning today", "approved", yesterday, tomorrow]] as const) {
    const u = await mkUser(F.id, "staff");
    await mkLeave(u.id, status, a, b);
    lvUsers[label] = (await Attendance.checkIn(ctxOf(u), {}))!;
  }
  check(lvUsers["approved"].lateReason === "approved_leave" && lvUsers["approved"].lateStatus === "not_applicable", "approved leave today => approved_leave");
  check(lvUsers["multi-day spanning today"].lateReason === "approved_leave", "approved multi-day leave covering today => approved_leave");
  for (const k of ["pending", "rejected", "cancelled", "ended yesterday", "starts tomorrow"]) check(lvUsers[k].lateStatus === "late", `${k} leave does not exempt => late`);
  // Another person's leave must not exempt me.
  const other = await mkUser(F.id, "staff");
  await mkLeave((await mkUser(F.id, "staff")).id, "approved", today, today);
  check((await Attendance.checkIn(ctxOf(other), {}))!.lateStatus === "late", "someone else's approved leave does not exempt me");

  console.log("\n[7] Same-day return never recomputes: late stays late, even if the firm settings change");
  const s7 = await mkUser(F.id, "staff");
  const first = (await Attendance.checkIn(ctxOf(s7), {}))!;
  check(first.lateStatus === "late", "first check-in is late");
  await Attendance.interimDeparture(ctxOf(s7), first.id, "errand");
  await setFirm(F.id, { officeStartTime: "23:59", lateGraceMinutes: 240 }); // would now be on time
  const again = (await Attendance.checkIn(ctxOf(s7), {}))!;
  check(again.id === first.id && again.workIntervals.length === 2, "same session reopened as shift #2");
  check(again.lateStatus === "late" && again.lateMinutes === first.lateMinutes && again.lateOfficeStartTime === "00:00" && again.lateGraceMinutesApplied === 0, "late fields untouched by the same-day return (snapshot kept)");
  await setFirm(F.id, { ...ALL_WORKING, officeStartTime: "00:00", lateGraceMinutes: 0 });

  console.log("\n[8] A firm WITHOUT the Attendance feature: check-in unchanged, no lateness recorded");
  const NF = await mkFirm({ attendance: false });
  await setFirm(NF.id, { timezone: TZ, officeStartTime: "00:00" });
  const ns = await mkUser(NF.id, "staff");
  const nr = await Attendance.checkIn(ctxOf(ns), {});
  check(nr?.status === "working" && nr?.lateStatus === null && nr?.lateMinutes === null && nr?.lateReason === null && nr?.lateOfficeStartTime === null, "no-Attendance firm: check-in works and every late column stays null");

  console.log("\n[9] Legacy rows (no late data) read back as null; nothing is inferred");
  const legacyUser = await mkUser(F.id, "staff");
  const legacy = await prisma.attendanceSession.create({ data: { id: uid("att"), firmId: F.id, userId: legacyUser.id, date: "2026-01-05", status: "checked_out", checkInTime: new Date("2026-01-05T06:00:00Z") } });
  const fa = await Attendance.getFirmAttendance(ctxOf(admin), F.id, "2026-01-05");
  const lrow = fa.find((x: any) => x.id === legacy.id);
  check(lrow && lrow.lateStatus === null && lrow.lateMinutes === null, "legacy row: lateStatus/lateMinutes null");

  console.log("\n[10] Visibility: Admin and Team Lead see the stored late fields; staff see only their own row");
  const firmToday = await Attendance.getFirmAttendance(ctxOf(admin), F.id);
  const tlView = await Attendance.getFirmAttendance(ctxOf(tl), F.id);
  const a2 = firmToday.find((x: any) => x.userId === s2.id);
  check(a2?.lateStatus === "late" && a2?.lateMinutes === exp2, "admin sees s2's late status and minutes");
  check(tlView.some((x: any) => x.userId === s2.id && x.lateStatus === "late"), "team lead sees it too");
  const staffView = await Attendance.getFirmAttendance(ctxOf(s2), F.id);
  check(staffView.length === 1 && staffView[0].userId === s2.id && staffView[0].lateStatus === "late", "staff sees only their own row (with their own late status)");

  console.log("\n[10b] The directory rows behind the Attendance / Staff views carry the stored late fields (Admin); colleagues get nothing");
  if (todayStr() === new Date().toISOString().slice(0, 10)) { // getStaffWithAttendance keys "today" by the UTC date
    const dirAdmin = await Staff.getStaffWithAttendance(ctxOf(admin), F.id);
    const rowA: any = dirAdmin.find((x: any) => x.id === s2.id);
    check(rowA?.attendanceSessions?.[0]?.lateStatus === "late" && rowA.attendanceSessions[0].lateMinutes === exp2, "admin directory row has lateStatus / lateMinutes for s2");
    const colleague = await mkUser(F.id, "staff");
    const dirColleague: any[] = await Staff.getStaffWithAttendance(ctxOf(colleague), F.id);
    const rowC: any = dirColleague.find((x: any) => x.id === s2.id);
    check(!!rowC && rowC.attendanceSessions.length === 0 && !JSON.stringify(rowC).includes("lateStatus"), "a colleague's directory row has no attendance and no late data");
    const dirSelf: any[] = await Staff.getStaffWithAttendance(ctxOf(s2), F.id);
    check((dirSelf.find((x: any) => x.id === s2.id) as any)?.attendanceSessions?.[0]?.lateStatus === "late", "the person's own row keeps their late data");
  } else console.log("  SKIP (UTC date differs from the firm-local date right now)");

  console.log("\n[11] DB CHECK constraint rejects inconsistent late data");
  const raw = (sql: string) => prisma.$executeRawUnsafe(sql);
  const sid = (await sessionOf(s2.id))!.id;
  await expectError(() => raw(`UPDATE "AttendanceSession" SET "lateStatus"='late', "lateMinutes"=0 WHERE id='${sid}'`), (e) => /AttendanceSession_late_check/.test(String(e?.message)), "late with 0 minutes rejected");
  await expectError(() => raw(`UPDATE "AttendanceSession" SET "lateStatus"='not_applicable', "lateMinutes"=0, "lateReason"=NULL WHERE id='${sid}'`), (e) => /AttendanceSession_late_check/.test(String(e?.message)), "not_applicable without a reason rejected");
  await expectError(() => raw(`UPDATE "AttendanceSession" SET "lateStatus"='on_time', "lateMinutes"=3, "lateReason"=NULL WHERE id='${sid}'`), (e) => /AttendanceSession_late_check/.test(String(e?.message)), "on_time with minutes rejected");
  await expectError(() => raw(`UPDATE "AttendanceSession" SET "lateStatus"='sleepy', "lateMinutes"=1 WHERE id='${sid}'`), (e) => /AttendanceSession_late_check/.test(String(e?.message)), "unknown status rejected");
  await expectError(() => raw(`UPDATE "AttendanceSession" SET "lateStatus"='late', "lateMinutes"=5, "lateReason"='holiday' WHERE id='${sid}'`), (e) => /AttendanceSession_late_check/.test(String(e?.message)), "late with an exemption reason rejected");
  // NULL holes: comparisons with NULL are NULL and a CHECK passes on NULL, so each branch must test IS NOT NULL explicitly.
  await expectError(() => raw(`UPDATE "AttendanceSession" SET "lateStatus"='late', "lateMinutes"=NULL, "lateReason"=NULL WHERE id='${sid}'`), (e) => /AttendanceSession_late_check/.test(String(e?.message)), "late with NULL minutes rejected");
  await expectError(() => raw(`UPDATE "AttendanceSession" SET "lateStatus"='on_time', "lateMinutes"=NULL, "lateReason"=NULL WHERE id='${sid}'`), (e) => /AttendanceSession_late_check/.test(String(e?.message)), "on_time with NULL minutes rejected");
  await expectError(() => raw(`UPDATE "AttendanceSession" SET "lateStatus"='not_applicable', "lateMinutes"=NULL, "lateReason"='holiday' WHERE id='${sid}'`), (e) => /AttendanceSession_late_check/.test(String(e?.message)), "not_applicable with NULL minutes rejected");
  await expectError(() => raw(`UPDATE "AttendanceSession" SET "lateStatus"=NULL, "lateMinutes"=4, "lateReason"=NULL WHERE id='${sid}'`), (e) => /AttendanceSession_late_check/.test(String(e?.message)), "minutes without a status rejected");
  check((await sessionOf(s2.id))?.lateStatus === "late" && (await sessionOf(s2.id))?.lateMinutes === exp2, "all rejected updates left the stored row untouched");
  await expectError(() => raw(`UPDATE "Firm" SET "lateGraceMinutes"=241 WHERE id='${F.id}'`), (e) => /Firm_lateGraceMinutes_check/.test(String(e?.message)), "grace 241 rejected by the Firm CHECK");
  await expectError(() => raw(`UPDATE "Firm" SET "lateGraceMinutes"=-1 WHERE id='${F.id}'`), (e) => /Firm_lateGraceMinutes_check/.test(String(e?.message)), "grace -1 rejected by the Firm CHECK");

  console.log("\n[12] RLS: another firm cannot see this firm's late data (runtime role)");
  const otherFirm = await mkFirm();
  const visibleToOther = await asRole<any[]>("archos_app_role", otherFirm.id, (tx) => tx.attendanceSession.findMany({ where: { id: sid }, select: { id: true, lateStatus: true } }));
  check(visibleToOther.length === 0, "attendance row invisible from another firm");
  const visibleToOwn = await asRole<any[]>("archos_app_role", F.id, (tx) => tx.attendanceSession.findMany({ where: { id: sid }, select: { id: true, lateStatus: true } }));
  check(visibleToOwn.length === 1 && visibleToOwn[0].lateStatus === "late", "visible from its own firm through the runtime role");
  const firmRows = await asRole<any[]>("archos_app_role", otherFirm.id, (tx) => tx.firm.findMany({ where: { id: F.id }, select: { id: true, lateGraceMinutes: true } }));
  check(firmRows.length === 0, "the Firm row (and its grace setting) is invisible from another firm");

  console.log("\n[13] Settings: Late grace is admin-only and validated");
  const up = await Settings.updateFirmSettings(ctxOf(admin), { lateGraceMinutes: 15 });
  check(up.lateGraceMinutes === 15, "admin can set grace 15 and the response returns it");
  check((await Settings.getFirmSettings(ctxOf(tl))).lateGraceMinutes === 15, "getFirmSettings exposes lateGraceMinutes");
  check((await prisma.firm.findUnique({ where: { id: F.id } }))!.lateGraceMinutes === 15, "persisted in the Firm row");
  await expectError(() => Settings.updateFirmSettings(ctxOf(tl), { lateGraceMinutes: 5 }), (e) => /Only Admin/.test(String(e?.message)), "team lead cannot change it");
  const staffU = await mkUser(F.id, "staff");
  const acctU = await mkUser(F.id, "accounts");
  await expectError(() => Settings.updateFirmSettings(ctxOf(staffU), { lateGraceMinutes: 5 }), (e) => /Only Admin/.test(String(e?.message)), "staff cannot change it");
  await expectError(() => Settings.updateFirmSettings(ctxOf(acctU), { lateGraceMinutes: 5 }), (e) => /Only Admin/.test(String(e?.message)), "accounts cannot change it");
  check((await prisma.firm.findUnique({ where: { id: F.id } }))!.lateGraceMinutes === 15, "rejected attempts left grace at 15");
  for (const bad of [-1, 241, 1.5, NaN, "abc" as any, "10" as any, "" as any, true as any, null as any]) {
    await expectError(() => Settings.updateFirmSettings(ctxOf(admin), { lateGraceMinutes: bad }), (e) => /whole number of minutes between 0 and 240/.test(String(e?.message)), `rejects ${String(bad)}`);
  }
  check((await Settings.updateFirmSettings(ctxOf(admin), { lateGraceMinutes: 0 })).lateGraceMinutes === 0, "0 accepted");
  check((await Settings.updateFirmSettings(ctxOf(admin), { lateGraceMinutes: 240 })).lateGraceMinutes === 240, "240 accepted");
  const otherAdmin = await mkUser(otherFirm.id, "admin");
  await Settings.updateFirmSettings(ctxOf(otherAdmin), { lateGraceMinutes: 7 });
  check((await prisma.firm.findUnique({ where: { id: F.id } }))!.lateGraceMinutes === 240 && (await prisma.firm.findUnique({ where: { id: otherFirm.id } }))!.lateGraceMinutes === 7, "another firm's admin only changes their own firm");
  await Settings.updateFirmSettings(ctxOf(admin), { lateGraceMinutes: 0 });

  console.log("\n[14] Double-click safety at the HTTP route: two concurrent check-ins => one session, one winner");
  await setFirm(F.id, { officeStartTime: "00:00", lateGraceMinutes: 0 });
  const s14 = await mkUser(F.id, "staff");
  const post = () => checkInPost(new Request("http://localhost/api/v1/attendance/check-in", { method: "POST", headers: { "content-type": "application/json", "x-test-user-id": s14.id }, body: "{}" }), { params: Promise.resolve({}) } as any);
  const [ra, rb] = await Promise.all([post(), post()]);
  const codes = [ra.status, rb.status].sort();
  check(codes[0] === 200 && codes[1] === 409, `exactly one 200 and one 409 (got ${codes.join(",")})`);
  check((await prisma.attendanceSession.count({ where: { userId: s14.id } })) === 1 && (await prisma.attendanceWorkInterval.count({ where: { session: { userId: s14.id } } })) === 1, "one AttendanceSession and one work interval");
  check((await sessionOf(s14.id))?.lateStatus === "late", "the stored late status is intact");

  const failed = summary("attendance late check-in");
  await prisma.$disconnect();
  process.exit(failed ? 1 : 0);
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
