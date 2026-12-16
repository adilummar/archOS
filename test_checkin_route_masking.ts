process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Forces a genuinely UNEXPECTED error through the real check-in route (a test-only failing trigger on a scratch firm) and proves the
 * response is masked while the detail stays in the server log; known business errors keep their message through the same route.
 * Disposable-DB only. Run: node run_db_test.cjs test_checkin_route_masking.ts
 */
import { prisma, check, summary, ctxOf, mkFirm, mkUser } from "./test_ws_kit";
import * as AttendanceService from "./src/services/attendance.service";
import { POST as checkInPost } from "./src/app/api/v1/attendance/check-in/route";

const DETAIL = 'masking test failure: relation "AttendanceSession" column "secretCol" value u_123456 SELECT';

async function main() {
  const F = await mkFirm();
  const staff = await mkUser(F.id, "staff");
  const other = await mkUser(F.id, "staff");
  const post = async (userId: string, body: unknown) => {
    const logged: string[] = [];
    const orig = console.error;
    console.error = (...a: unknown[]) => { logged.push(a.map((x) => (x instanceof Error ? `${x.message}` : String(x))).join(" ")); };
    try {
      const res = await checkInPost(new Request("http://x/api/v1/attendance/check-in", { method: "POST", headers: { "content-type": "application/json", "x-test-user-id": userId }, body: JSON.stringify(body) }));
      return { status: res.status, text: await res.text(), logged: logged.join("\n") };
    } finally { console.error = orig; }
  };

  // test-only trigger: any attendance session insert for THIS firm fails with a detail-rich message
  await prisma.$executeRawUnsafe(
    "CREATE OR REPLACE FUNCTION ci_test_boom() RETURNS trigger AS $$ BEGIN IF NEW.\"firmId\" = '" + F.id + "' THEN RAISE EXCEPTION '" + DETAIL.replace(/'/g, "''") + "'; END IF; RETURN NEW; END; $$ LANGUAGE plpgsql",
  );
  await prisma.$executeRawUnsafe('CREATE TRIGGER ci_test_boom BEFORE INSERT ON "AttendanceSession" FOR EACH ROW EXECUTE FUNCTION ci_test_boom()');
  try {
    console.log("\n[1] the unexpected failure: what the service itself throws, and what the route answers");
    let raw = "";
    try { await AttendanceService.checkIn(ctxOf(staff), {}); } catch (e: any) { raw = String(e?.message ?? e); }
    check(/masking test failure|secretCol|AttendanceSession/.test(raw), "(setup) the raw error really carries internal detail (table, column, value)");

    const r = await post(staff.id, {});
    check(r.status === 500, `the route answers 500 (got ${r.status})`);
    const body = JSON.parse(r.text);
    check(body.error === "An unexpected error occurred. Please try again.", `the body is the generic message (got: ${body.error})`);
    check(!/masking test failure|secretCol|AttendanceSession|u_123456|SELECT|prisma|relation|column|invocation/i.test(r.text), "the response body contains none of the internal detail");
    check(!("code" in body) || body.code === undefined, "no internal error code is echoed");
    check(/masking test failure/.test(r.logged), "the detail is still written to the server log for debugging");
    check((await prisma.attendanceSession.count({ where: { firmId: F.id } })) === 0, "nothing was written (the transaction failed as a whole)");

    console.log("\n[2] with a task id the failure is masked the same way");
    const r2 = await post(staff.id, { taskId: "does-not-matter" });
    check(r2.status === 500 || r2.status === 404 || r2.status === 422, `status is a mapped one or 500 (got ${r2.status})`);
    check(!/masking test failure|secretCol|AttendanceSession|u_123456/.test(r2.text), "no internal detail in the body either way");
  } finally {
    await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS ci_test_boom ON "AttendanceSession"');
    await prisma.$executeRawUnsafe("DROP FUNCTION IF EXISTS ci_test_boom()");
  }

  console.log("\n[3] known business errors keep their specific message through the same route");
  const ok = await post(staff.id, {});
  check(ok.status === 200, `with the trigger gone the check-in succeeds (got ${ok.status})`);
  const dup = await post(staff.id, {});
  const dupBody = JSON.parse(dup.text);
  check(dup.status === 409 && dupBody.code === "ALREADY_CHECKED_IN" && /already has an active attendance session/.test(dupBody.error), `double check-in: 409 ALREADY_CHECKED_IN with its message (got ${dup.status}: ${dupBody.error})`);
  const bad = await post(other.id, { taskId: 12345 });
  const badBody = JSON.parse(bad.text);
  check(bad.status === 422 && /taskId must be a non-empty string/.test(badBody.error), `bad taskId: 422 with its message (got ${bad.status}: ${badBody.error})`);
  const missing = await post(other.id, { taskId: "00000000-0000-0000-0000-000000000000" });
  const missingBody = JSON.parse(missing.text);
  check([403, 404, 422].includes(missing.status) && typeof missingBody.error === "string" && missingBody.error.length > 5 && missingBody.error !== "An unexpected error occurred. Please try again.", `unknown task: a specific ${missing.status} message (got: ${missingBody.error})`);
  check((await prisma.attendanceSession.count({ where: { userId: other.id } })) === 0, "the failed check-in with a bad task left no attendance behind");

  summary("check-in route masking");
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error(e); try { await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS ci_test_boom ON "AttendanceSession"'); await prisma.$executeRawUnsafe("DROP FUNCTION IF EXISTS ci_test_boom()"); } catch { /* best effort */ } await prisma.$disconnect(); process.exit(1); });
