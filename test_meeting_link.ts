process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Meeting link validation on the server: only absolute http:// / https:// links are stored (create and edit); javascript:, data: and
 * friends are refused with 422. Disposable-DB only. Run: node run_db_test.cjs test_meeting_link.ts
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, mkProject } from "./test_ws_kit";
import * as M from "./src/services/meeting.service";
import { POST as meetingsPost } from "./src/app/api/v1/projects/[projectId]/meetings/route";

const FUTURE = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);

async function main() {
  const F = await mkFirm();
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ["DASHBOARD", "PROJECTS", "TASKS", "STAFF", "ATTENDANCE", "MEETINGS", "SITE_REPORTS"] } });
  const admin = await mkUser(F.id, "admin");
  const { project: P } = await mkProject(F.id, admin.id, []);
  const mk = (meetingLink: unknown) => M.createMeeting(ctxOf(admin), P.id, { title: "Link test", mode: "google_meet", date: FUTURE, time: "10:00", meetingLink });

  console.log("\n[1] create");
  check((await mk("https://meet.google.com/abc-defg-hij")).meetingLink === "https://meet.google.com/abc-defg-hij", "https link stored");
  check((await mk("  http://example.com/room  ")).meetingLink === "http://example.com/room", "http link stored trimmed");
  check((await mk(undefined)).meetingLink === null && (await mk(null)).meetingLink === null && (await mk("   ")).meetingLink === null, "no link / blank: stored as null");
  for (const bad of ["javascript:alert(1)", "JAVASCRIPT:alert(document.cookie)", "data:text/html,<script>alert(1)</script>", "vbscript:x", "file:///etc/passwd", "ftp://example.com", "//example.com", "example.com/room", "https://exa mple.com", "https://example.com/\nX: 1"]) {
    await expectError(() => mk(bad), (e) => e.statusCode === 422 && /http:\/\/ or https:\/\//.test(e.message), `refused (422): ${JSON.stringify(bad).slice(0, 50)}`);
  }
  await expectError(() => mk(42), (e) => e.statusCode === 422, "a number is refused");
  await expectError(() => mk("https://" + "a".repeat(1100) + ".com"), (e) => e.statusCode === 422, "over 1000 characters refused");

  console.log("\n[2] edit");
  const m = await mk("https://example.com/one");
  check((await M.updateMeeting(ctxOf(admin), m.id, { meetingLink: "https://example.com/two" })).meetingLink === "https://example.com/two", "valid edit stored");
  await expectError(() => M.updateMeeting(ctxOf(admin), m.id, { meetingLink: "javascript:alert(1)" }), (e) => e.statusCode === 422, "javascript: on edit refused");
  await expectError(() => M.updateMeeting(ctxOf(admin), m.id, { meetingLink: "data:text/plain,hi" }), (e) => e.statusCode === 422, "data: on edit refused");
  check((await M.getMeeting(ctxOf(admin), m.id)).meetingLink === "https://example.com/two", "the stored link is unchanged after a refused edit");
  check((await M.updateMeeting(ctxOf(admin), m.id, { meetingLink: null })).meetingLink === null, "null clears the link");
  check((await M.updateMeeting(ctxOf(admin), m.id, { title: "Renamed" })).meetingLink === null, "an edit that does not mention the link leaves it alone");

  console.log("\n[3] through the API route");
  const res = await meetingsPost(new Request("http://x/api", { method: "POST", headers: { "content-type": "application/json", "x-test-user-id": admin.id }, body: JSON.stringify({ title: "Route", mode: "teams", date: FUTURE, time: "10:00", meetingLink: "javascript:alert(1)" }) }), { params: Promise.resolve({ projectId: P.id }) });
  const body: any = await res.json();
  check(res.status === 422 && /http:\/\/ or https:\/\//.test(body.error), `route answers 422 with the reason (got ${res.status}: ${body.error})`);
  check((await prisma.meeting.count({ where: { firmId: F.id, title: "Route" } })) === 0, "nothing was stored");
  check((await prisma.meeting.count({ where: { firmId: F.id, meetingLink: { not: null, notIn: ["https://meet.google.com/abc-defg-hij", "http://example.com/room", "https://example.com/two"] } } })) === 0, "no stored link outside the accepted ones");

  summary("meeting link");
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
