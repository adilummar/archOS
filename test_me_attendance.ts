/**
 * My Attendance (Me page, docs/ME_TAB_PLAN.md step 5): the shared day rule src/lib/attendance-day.ts and
 * GET /api/v1/me/attendance (src/services/me-attendance.service.ts).
 * WRITES test rows: test_ws_kit refuses anything but archos_remed* / archos_cr_test.
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser } from "./test_ws_kit";
import { attendanceMonth, dayStateOf, isMonthStr, monthDates } from "./src/lib/attendance-day";
import { getMyAttendanceMonth } from "./src/services/me-attendance.service";
import type { FirmCalendar } from "./src/lib/working-days";

const says = (text: string, code?: number) => (e: { statusCode?: number; status?: number; message?: string }) =>
  (code === undefined || (e?.statusCode ?? e?.status) === code) && String(e?.message).includes(text);

async function main() {
  console.log("[1] Pure day rule");
  const cal: FirmCalendar = { workweekDays: [1, 2, 3, 4, 5, 6], saturdayPolicy: "second_fourth_off", holidays: [{ date: "2020-01-26", name: "Republic Day", isRecurring: true }], timezone: "Asia/Kolkata" };
  const st = (date: string, extra: object = {}) => dayStateOf(date, { today: "2026-03-15", calendar: cal, joinedOn: "2026-01-05", ...extra }).state;
  check(monthDates("2028-02").length === 29 && monthDates("2026-04").length === 30, "month lengths (leap year)");
  check(isMonthStr("2026-03") && !isMonthStr("2026-13") && !isMonthStr("2026-3") && !isMonthStr(null), "month strings checked");
  check(st("2026-01-26") === "holiday", "recurring holiday repeats every year");
  check(st("2026-03-14") === "off", "2nd Saturday off under second_fourth_off");
  check(st("2026-03-07") === "absent", "1st Saturday is a working day under that policy");
  check(st("2026-03-08") === "off", "Sunday off");
  check(st("2026-01-02") === "not_joined", "before joining: not absent");
  check(st("2026-03-15") === "off" && st("2026-03-13") === "absent", "Sunday today is off; a past working day without check-in is absent");
  check(dayStateOf("2026-03-16", { today: "2026-03-16", calendar: cal, joinedOn: null }).state === "today", "today without a check-in is not absent yet");
  check(st("2026-03-20") === "upcoming", "a later working day is upcoming");
  check(st("2026-03-20", { leave: { startDate: "2026-03-20", endDate: "2026-03-20", type: "Annual", halfDay: null } }) === "leave", "approved leave ahead shows");
  const sess = { date: "2026-01-26", checkIn: "09:00", checkOut: "13:00", lateStatus: "late", lateMinutes: 5, effectiveWorkMinutes: 240 };
  const worked = dayStateOf("2026-01-26", { today: "2026-03-15", calendar: cal, joinedOn: null, session: sess });
  check(worked.state === "late" && worked.workedMinutes === 240 && worked.lateMinutes === 5, "recorded work wins over a holiday (late, 240 min)");

  console.log("[2] Service: own month");
  const firm = await mkFirm();
  const me = ctxOf(await mkUser(firm.id, "staff")), other = ctxOf(await mkUser(firm.id, "staff")), admin = ctxOf(await mkUser(firm.id, "admin"));
  await prisma.user.update({ where: { id: me.userId }, data: { joinedAt: new Date("2026-01-01T00:00:00Z") } });
  await prisma.firmHoliday.create({ data: { firmId: firm.id, name: "Holi", date: "2026-03-04" } });
  const mkSession = (userId: string, date: string, inUtc: string, outUtc: string | null, minutes: number, late = false) =>
    prisma.attendanceSession.create({
      data: { firmId: firm.id, userId, date, checkInTime: new Date(inUtc), checkOutTime: outUtc ? new Date(outUtc) : null, status: outUtc ? "checked_out" : "working",
        totalWorkMinutes: minutes, lateStatus: late ? "late" : "on_time", lateMinutes: late ? 20 : 0 },
    });
  // IST = UTC+5:30
  await mkSession(me.userId, "2026-03-02", "2026-03-02T03:30:00Z", "2026-03-02T12:30:00Z", 480);
  const s3 = await mkSession(me.userId, "2026-03-03", "2026-03-03T03:50:00Z", "2026-03-03T11:50:00Z", 420, true);
  await mkSession(me.userId, "2026-03-11", "2026-03-11T04:40:00Z", "2026-03-11T08:40:00Z", 240);
  await mkSession(other.userId, "2026-03-10", "2026-03-10T03:30:00Z", "2026-03-10T12:30:00Z", 480);
  const leave = (userId: string, startDate: string, endDate: string, status: string, halfDay: string | null = null) =>
    prisma.leaveRequest.create({ data: { firmId: firm.id, userId, type: "annual", startDate, endDate, days: 1, halfDay, status } });
  await leave(me.userId, "2026-03-05", "2026-03-06", "approved");
  await leave(me.userId, "2026-03-09", "2026-03-09", "approved", "first");
  await leave(me.userId, "2026-03-11", "2026-03-11", "approved");
  await leave(me.userId, "2026-03-12", "2026-03-12", "pending");
  await leave(me.userId, "2026-03-13", "2026-03-13", "rejected");
  await leave(other.userId, "2026-03-16", "2026-03-16", "approved");
  // A March day is outside the 48-hour filing window, so the row is set up directly: created pending (the database refuses
  // anything else), then approved the way reviewCorrection does it.
  const filed = await prisma.attendanceCorrectionRequest.create({
    data: { firmId: firm.id, sessionId: s3.id, userId: me.userId, type: "accidental_checkout", declaredEndTime: new Date("2026-03-03T12:20:00Z"), reason: "Clicked check-out by mistake",
      originalStatus: "checked_out", originalCheckInTime: s3.checkInTime, originalCheckOutTime: s3.checkOutTime, originalTotalWorkMinutes: 420, originalTotalElapsedMinutes: 480 },
  });
  await prisma.attendanceCorrectionRequest.update({ where: { id: filed.id }, data: { status: "approved", reviewedById: admin.userId, reviewedAt: new Date("2026-03-04T05:00:00Z"), reviewReason: "OK", approvedMinutes: 30 } });

  const r = await getMyAttendanceMonth(me, { month: "2026-03" });
  const day = (d: string) => r.days.find((x) => x.date === d)!;
  check(r.days.length === 31 && r.joinedOn === "2026-01-01", "31 days; joined date in firm time");
  check(day("2026-03-02").state === "present" && day("2026-03-02").checkIn === "09:00" && day("2026-03-02").checkOut === "18:00", "present, check-in / out in firm time");
  check(day("2026-03-03").state === "late" && day("2026-03-03").workedMinutes === 450, "late; hours include the approved correction (420 + 30)");
  check(day("2026-03-04").state === "holiday" && day("2026-03-04").label === "Holi", "firm holiday");
  check(day("2026-03-05").state === "leave" && day("2026-03-06").state === "leave" && day("2026-03-05").label === "Annual", "approved leave over two days, type name");
  check(day("2026-03-07").state === "off" && day("2026-03-08").state === "off", "weekend off (firm default: all Saturdays off)");
  check(day("2026-03-09").state === "leave" && day("2026-03-09").halfDay === "first", "half-day leave");
  check(day("2026-03-10").state === "absent", "absent (a colleague's check-in that day does not count)");
  check(day("2026-03-11").state === "present" && day("2026-03-11").label === "Annual", "worked on a leave day: present (work wins), leave noted");
  check(day("2026-03-12").state === "absent" && day("2026-03-13").state === "absent", "pending and rejected leave do not excuse a day");
  check(day("2026-03-16").state === "absent", "a colleague's leave is not mine");
  const t = r.totals;
  check(t.workingDaysSoFar === 21, `21 working days in March 2026 after the holiday (got ${t.workingDaysSoFar})`);
  check(t.daysPresent === 3 && t.lateCount === 1, "3 present, 1 late");
  check(t.leaveDays === 2.5, `leave 2 + 0.5 = 2.5 (got ${t.leaveDays})`);
  check(t.absent === 15, `absent 21 − 3 present − 3 leave days = 15 (got ${t.absent})`);
  check(t.workedMinutes === 480 + 450 + 240, `hours 1170 min (got ${t.workedMinutes})`);
  check(t.averageCheckIn === "09:30", `average check-in (09:00, 09:20, 10:10) = 09:30 (got ${t.averageCheckIn})`);
  check(r.corrections.length === 1 && r.corrections[0].date === "2026-03-03" && r.corrections[0].status === "approved" && r.corrections[0].declaredEnd === "17:50"
    && r.corrections[0].approvedMinutes === 30 && !!r.corrections[0].reviewerName, "my correction for the month: date, status, declared end in firm time, reviewer");

  const o = await getMyAttendanceMonth(other, { month: "2026-03" });
  check(o.corrections.length === 0 && o.days.find((x) => x.date === "2026-03-10")!.state === "present" && o.days.find((x) => x.date === "2026-03-02")!.state !== "present", "a colleague sees only their own days and corrections");
  const feb = await getMyAttendanceMonth(me, { month: "2026-02" });
  check(feb.corrections.length === 0 && feb.totals.daysPresent === 0, "another month: nothing from March");
  const cur = await getMyAttendanceMonth(me, {});
  check(cur.month === cur.today.slice(0, 7), "no month = this month (firm time)");
  check(attendanceMonth({ month: "2026-03", today: "2026-03-10", calendar: cal, joinedOn: null, sessions: [], leaves: [{ startDate: "2026-03-20", endDate: "2026-03-20", type: "A", halfDay: null }] }).totals.leaveDays === 1,
    "approved leave later in the month is counted in leave days");
  const tm = attendanceMonth({ month: "2026-03", today: "2026-03-10", calendar: cal, joinedOn: null, sessions: [], leaves: [] }).totals;
  check(tm.workingDaysSoFar === 7 && tm.absent === 7, `today not counted before check-in: 2-9 Mar = 7 working days (got ${tm.workingDaysSoFar}/${tm.absent})`);
  await expectError(() => getMyAttendanceMonth(me, { month: "2026-13" }), says("YYYY-MM", 422), "bad month refused");

  summary("me attendance");
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
