process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Staff dashboard: THEIR meetings and site visits (summary.myEvents), through the REAL route GET /api/v1/dashboard/summary.
 * Same definition as the staff profile: scheduled = still scheduled and the person is invited (overdue included); held = held AND the
 * organiser confirmed they attended; cancelled never counted. Only projects the person is an ACTIVE member of. Per-kind feature flags
 * (MEETINGS / SITE_REPORTS): a kind that is off is null. Null for every other role. Disposable-DB only.
 * Run: scratchpad run_ts.cjs test_staff_dashboard_events.ts
 */
import { prisma, check, summary, ctxOf, mkFirm, mkUser, mkProject } from "./test_ws_kit";
import * as M from "./src/services/meeting.service";
import * as V from "./src/services/sitevisit.service";
import { GET as summaryGet } from "./src/app/api/v1/dashboard/summary/route";
import { getTodayInTimezone } from "./src/lib/timezone";

const addDays = (d: string, n: number) => new Date(new Date(d + "T00:00:00Z").getTime() + n * 86_400_000).toISOString().slice(0, 10);
const TODAY = getTodayInTimezone("Asia/Kolkata");
const PAST = addDays(TODAY, -3), FUTURE = addDays(TODAY, 7);
const REASON = "Client asked to postpone to next month";

async function main() {
  const F = await mkFirm();
  const ALL = ["DASHBOARD", "PROJECTS", "TASKS", "STAFF", "ATTENDANCE", "MEETINGS", "SITE_REPORTS"];
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ALL } });
  const admin = await mkUser(F.id, "admin");
  const acc = await mkUser(F.id, "accounts");
  const tl = await mkUser(F.id, "team_lead");
  const s1 = await mkUser(F.id, "staff");
  const s2 = await mkUser(F.id, "staff");
  const { project: P1 } = await mkProject(F.id, tl.id, [s1.id, s2.id]);
  const { project: P2 } = await mkProject(F.id, tl.id, [s1.id]); // s1 will be removed from it: its events must not count
  const { project: P3 } = await mkProject(F.id, tl.id, [s2.id]); // s1 is not on it at all

  const mk = (create: any, project: any, over: any) => create(ctxOf(admin), project.id, { date: FUTURE, time: "10:30", ...over });
  const mTitle = { title: "Meeting", mode: "in_person" }, vTitle = { purpose: "Visit" };
  const kinds: Array<[any, any, any, any]> = [[M.createMeeting, M.markMeetingHeld, M.cancelMeeting, mTitle], [V.createSiteVisit, V.markSiteVisitHeld, V.cancelSiteVisit, vTitle]];
  for (const [create, held, cancel, extra] of kinds) {
    for (let i = 0; i < 2; i++) { const r = await mk(create, P1, { ...extra, date: PAST, attendeeIds: [s1.id] }); await held(ctxOf(admin), r.id, { attendedUserIds: [s1.id] }); } // 2 held + attended
    const absent = await mk(create, P1, { ...extra, date: PAST, attendeeIds: [s1.id, s2.id] });
    await held(ctxOf(admin), absent.id, { attendedUserIds: [s2.id] });                  // held, s1 NOT confirmed present
    await mk(create, P1, { ...extra, attendeeIds: [s1.id] });                           // scheduled, future
    await mk(create, P1, { ...extra, date: PAST, attendeeIds: [s1.id] });               // scheduled, overdue (counts as scheduled)
    const c = await mk(create, P1, { ...extra, attendeeIds: [s1.id] });                // cancelled
    await cancel(ctxOf(admin), c.id, { reason: REASON });
    await mk(create, P1, { ...extra });                                                 // nobody invited
    await mk(create, P2, { ...extra, attendeeIds: [s1.id] });                           // on P2, counted until s1 leaves it
    await mk(create, P3, { ...extra, attendeeIds: [s2.id] });                           // s2 only
  }

  const call = async (userId: string) => {
    const res = await summaryGet(new Request("http://x/api/v1/dashboard/summary", { headers: { "x-test-user-id": userId } }));
    return { status: res.status, body: (await res.json()) as any };
  };

  console.log("\n[1] Staff: their own numbers (P1 + P2 while they are a member)");
  let r = await call(s1.id);
  check(r.status === 200 && !!r.body.myEvents, "200 and myEvents present for Staff");
  check(r.body.myEvents.meetings.scheduled === 3 && r.body.myEvents.meetings.held === 2, `meetings: 3 scheduled (future + overdue on P1, 1 on P2) · 2 attended (got ${JSON.stringify(r.body.myEvents.meetings)})`);
  check(r.body.myEvents.siteVisits.scheduled === 3 && r.body.myEvents.siteVisits.held === 2, `site visits: same (got ${JSON.stringify(r.body.myEvents.siteVisits)})`);
  const r2 = await call(s2.id);
  check(r2.body.myEvents.meetings.scheduled === 1 && r2.body.myEvents.meetings.held === 1, `the other staff member has their own numbers: 1 scheduled (P3) · 1 attended (got ${JSON.stringify(r2.body.myEvents.meetings)})`);

  console.log("\n[2] An inactive membership stops counting");
  await prisma.projectStaff.update({ where: { projectId_userId: { projectId: P2.id, userId: s1.id } }, data: { status: "inactive", deactivatedAt: new Date() } });
  r = await call(s1.id);
  check(r.body.myEvents.meetings.scheduled === 2 && r.body.myEvents.siteVisits.scheduled === 2, "after being removed from P2 only P1 counts (2 scheduled each)");
  check(r.body.myEvents.meetings.held === 2 && r.body.myEvents.siteVisits.held === 2, "attended numbers on P1 unchanged");

  console.log("\n[3] Other roles get null");
  for (const [name, u] of [["admin", admin], ["team lead", tl], ["accounts", acc]] as const) {
    const x = await call(u.id);
    check(x.status === 200 && x.body.myEvents === null, `${name}: myEvents is null`);
  }

  console.log("\n[4] Feature flags: a kind that is off is null, never a fake zero");
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ALL.filter((f) => f !== "MEETINGS") } });
  await new Promise((res) => setTimeout(res, 100));
  r = await call(s1.id);
  check(r.body.myEvents.meetings === null && r.body.myEvents.siteVisits.scheduled === 2, "MEETINGS off: meetings null, site visits still counted");
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ALL.filter((f) => f !== "MEETINGS" && f !== "SITE_REPORTS") } });
  r = await call(s1.id);
  check(r.body.myEvents.meetings === null && r.body.myEvents.siteVisits === null, "both off: both null (the dashboard then shows no event line or counts)");

  console.log("\n[5] Empty states and tenant isolation");
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ALL } });
  const sNone = await mkUser(F.id, "staff");
  const { project: P4 } = await mkProject(F.id, tl.id, [sNone.id]);
  void P4;
  r = await call(sNone.id);
  check(r.body.myEvents.meetings.scheduled === 0 && r.body.myEvents.meetings.held === 0 && r.body.myEvents.siteVisits.scheduled === 0, "a staff member with no events: real zeros (features are on)");
  const F2 = await mkFirm();
  await prisma.firm.update({ where: { id: F2.id }, data: { enabledFeatures: ALL } });
  const sOther = await mkUser(F2.id, "staff");
  r = await call(sOther.id);
  check(r.body.myEvents.meetings.scheduled === 0 && r.body.myEvents.siteVisits.scheduled === 0, "a staff member of another firm sees nothing of this firm");
}

main().then(async () => { const f = summary("staff dashboard events"); await prisma.$disconnect(); process.exit(f ? 1 : 0); }).catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
