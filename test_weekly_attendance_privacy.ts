/**
 * D2 regression: GET /api/v1/attendance/weekly returns firm-wide presence counts. Staff must be refused server-side (403),
 * while Admin / Team Lead / Accounts keep the view unchanged. Disposable-DB only (see test_ws_kit.ts).
 */
import { check, summary, ctxOf, mkFirm, mkUser, prisma } from "./test_ws_kit";
import * as Att from "./src/services/attendance.service";
import { GET as weeklyGet } from "./src/app/api/v1/attendance/weekly/route";

const call = async (userId: string) => {
  const res = await weeklyGet(new Request("http://localhost/api", { headers: { "x-test-user-id": userId } }), {} as any);
  return { status: res.status, body: await res.json().catch(() => null) };
};

async function main() {
  const F = await mkFirm();
  const admin = await mkUser(F.id, "admin");
  const tl = await mkUser(F.id, "team_lead");
  const staff = await mkUser(F.id, "staff");
  const colleague = await mkUser(F.id, "staff");
  const acc = await mkUser(F.id, "accounts");
  await Att.checkIn(ctxOf(colleague), {});

  console.log("\n[1] Staff are refused server-side");
  const s = await call(staff.id);
  check(s.status === 403, "GET /api/v1/attendance/weekly as staff -> 403");
  check(!JSON.stringify(s.body ?? {}).match(/presentCount|activeStaff|rate/), "the staff response carries no counts, rates or headcount");
  try { await Att.getWeeklyAttendanceRates(ctxOf(staff), F.id); check(false, "service refuses staff"); }
  catch (e: any) { check(e.statusCode === 403, "service-level call as staff throws a 403 error"); }

  console.log("\n[2] Privileged views are unchanged");
  for (const u of [admin, tl, acc]) {
    const r = await call(u.id);
    check(r.status === 200 && Array.isArray(r.body) && r.body.length === 5 && r.body.every((d: any) => "presentCount" in d && "activeStaff" in d && "rate" in d), `${u.role}: 200 with 5 weekday rows incl. presentCount / activeStaff / rate`);
  }
  const a = await call(admin.id);
  check(a.body.some((d: any) => d.presentCount >= 1), "admin sees the colleague's check-in reflected in the counts");

  summary("weekly attendance privacy (D2)");
  await prisma.$disconnect();
}
main().catch((e) => { console.error(e); process.exit(1); });
