process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Weekly attendance table (GET /api/v1/attendance/weekly): one row per active team member with real hours per day, and
 * D2: Staff are refused server-side (403) while Admin / Team Lead / Accounts get the table. Leave follows the leave list's
 * own visibility rule. Disposable-DB only (see test_ws_kit.ts). Uses a fixed week, so it also passes on weekends.
 */
import { check, summary, ctxOf, mkFirm, mkUser, mkProject, prisma } from "./test_ws_kit";
import * as Att from "./src/services/attendance.service";
import { GET as weeklyGet } from "./src/app/api/v1/attendance/weekly/route";

const call = async (userId: string) => {
  const res = await weeklyGet(new Request("http://localhost/api", { headers: { "x-test-user-id": userId } }), {} as any);
  return { status: res.status, body: await res.json().catch(() => null) };
};
const WEEK = ["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20"]; // Monday to Friday
const TODAY = WEEK[3];

async function main() {
  const F = await mkFirm();
  const other = await mkFirm();
  const admin = await mkUser(F.id, "admin", "Admin A");
  const tl = await mkUser(F.id, "team_lead", "Lead L");
  const staff = await mkUser(F.id, "staff", "Staff S");
  const colleague = await mkUser(F.id, "staff", "Worker W");
  const acc = await mkUser(F.id, "accounts", "Accounts C");
  const gone = await mkUser(F.id, "staff", "Gone G");
  await prisma.user.update({ where: { id: gone.id }, data: { status: "discontinued" } });
  const foreign = await mkUser(other.id, "staff", "Foreign");
  await mkProject(F.id, tl.id, [colleague.id]);

  const day = (firmId: string, userId: string, date: string, totalWorkMinutes: number, o: { late?: boolean; open?: boolean } = {}) =>
    prisma.attendanceSession.create({ data: {
      firmId, userId, date, totalWorkMinutes, status: o.open ? "working" : "checked_out", lateStatus: o.late ? "late" : "on_time", lateMinutes: o.late ? 20 : 0, lateOfficeStartTime: "09:15", lateGraceMinutesApplied: 15,
      checkInTime: new Date(`${date}T04:00:00Z`), checkOutTime: o.open ? null : new Date(`${date}T12:00:00Z`),
    } });
  await day(F.id, colleague.id, "2026-11-13", 300); // last week: never counted
  await day(F.id, colleague.id, WEEK[0], 450);
  await day(F.id, colleague.id, WEEK[1], 400, { late: true });
  await day(F.id, colleague.id, WEEK[3], 0, { open: true });
  await day(F.id, staff.id, WEEK[2], 0, { open: true }); // past day never checked out
  await day(F.id, gone.id, WEEK[0], 100);
  await day(other.id, foreign.id, WEEK[0], 100);
  const leave = (userId: string, startDate: string, endDate: string, status = "approved") =>
    prisma.leaveRequest.create({ data: { firmId: F.id, userId, startDate, endDate, days: 1, status } });
  await leave(colleague.id, WEEK[1], WEEK[2]); // Tuesday was worked as well, so only Wednesday reads as leave
  await leave(staff.id, WEEK[0], WEEK[0]);
  await leave(staff.id, WEEK[1], WEEK[1], "pending");

  console.log("\n[1] Staff are refused server-side");
  const s = await call(staff.id);
  check(s.status === 403, "GET /api/v1/attendance/weekly as staff -> 403");
  check(!JSON.stringify(s.body ?? {}).match(/userName|totalHours|days/), "the staff response carries no names or hours");
  try { await Att.getWeeklyAttendance(ctxOf(staff)); check(false, "service refuses staff"); }
  catch (e: any) { check(e.statusCode === 403, "service-level call as staff throws a 403 error"); }

  console.log("\n[2] Admin, Team Lead and Accounts get one row per active team member");
  for (const u of [admin, tl, acc]) {
    const r = await call(u.id);
    check(r.status === 200 && r.body.length === 5 && r.body.every((w: any) => w.userId && w.userName && w.days.length === 5 && typeof w.totalHours === "number"), `${u.role}: 200 with 5 named rows of 5 days`);
  }

  console.log("\n[3] The numbers");
  const rows = await Att.getWeeklyAttendance(ctxOf(admin), { today: TODAY });
  const of = (list: typeof rows, id: string) => list.find((r) => r.userId === id)!;
  check(rows.map((r) => r.userName).join() === "Accounts C,Admin A,Lead L,Staff S,Worker W", "sorted by name; discontinued and other-firm people are not listed");
  const w = of(rows, colleague.id);
  check(w.days.map((d) => d.date).join() === WEEK.join(), "the five dates are Monday to Friday of the firm's week");
  check(w.days.map((d) => `${d.status}:${d.hours}`).join() === "present:7.5,late:6.7,on_leave:null,present:null,upcoming:null", "present, late, leave, working now, upcoming");
  check(w.totalHours === 14.2, "weekly total = 850 minutes = 14.2 h, last week excluded");
  check(of(rows, staff.id).days.map((d) => `${d.status}:${d.hours}`).join() === "on_leave:null,absent:null,present:null,absent:null,upcoming:null", "pending leave is not leave; a missed check-out has no hours");
  const sunday = await Att.getWeeklyAttendance(ctxOf(admin), { today: "2026-11-22" });
  check(sunday[0].days[0].date === WEEK[0], "on Sunday it still shows the week that just ended");

  console.log("\n[4] Leave follows the leave list's visibility");
  const asTl = await Att.getWeeklyAttendance(ctxOf(tl), { today: TODAY });
  check(of(asTl, colleague.id).days[2].status === "on_leave", "Team Lead sees leave of someone on their project");
  check(of(asTl, staff.id).days[0].status === "absent", "Team Lead does not see leave of someone outside their projects");
  const asAcc = await Att.getWeeklyAttendance(ctxOf(acc), { today: TODAY });
  check(of(asAcc, colleague.id).days[2].status === "absent" && of(asAcc, colleague.id).totalHours === 14.2, "Accounts see hours, not colleagues' leave");

  const failed = summary("weekly attendance");
  await prisma.$disconnect();
  if (failed) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
