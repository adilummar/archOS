/**
 * Per-person meeting / site visit counts on the staff profile Projects card (getStaffProjectStats): held = attended, scheduled = invited
 * (overdue included), cancelled never counted, per-kind feature flags, role scoping, tenant isolation.
 * Disposable-DB only. Run: node run_db_test.cjs test_event_person_counts.ts (scratchpad runner)
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, mkProject } from "./test_ws_kit";
import * as M from "./src/services/meeting.service";
import * as V from "./src/services/sitevisit.service";
import { getStaffProjectStats } from "./src/services/work-time.service";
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
  const accounts = await mkUser(F.id, "accounts");
  const tl = await mkUser(F.id, "team_lead");
  const tlOther = await mkUser(F.id, "team_lead");
  const s1 = await mkUser(F.id, "staff");
  const s2 = await mkUser(F.id, "staff");
  const { project: P1 } = await mkProject(F.id, tl.id, [s1.id, s2.id]);
  const { project: P2 } = await mkProject(F.id, tlOther.id, [s1.id]); // s1 is also on the other team's project
  const F2 = await mkFirm();
  await prisma.firm.update({ where: { id: F2.id }, data: { enabledFeatures: ALL } });
  const admin2 = await mkUser(F2.id, "admin");

  const mk = (create: any, who: any, project: any, over: any) => create(ctxOf(who), project.id, { date: FUTURE, time: "10:30", ...over });
  const mTitle = { title: "Meeting", mode: "in_person" }, vTitle = { purpose: "Visit" };

  console.log("\n[1] Build for s1 on P1, per kind: 2 held (attended), 1 held but NOT confirmed present, 1 scheduled, 1 overdue, 1 cancelled, 1 not invited");
  const kinds: Array<[any, any, any, any]> = [[M.createMeeting, M.markMeetingHeld, M.cancelMeeting, mTitle], [V.createSiteVisit, V.markSiteVisitHeld, V.cancelSiteVisit, vTitle]];
  for (const [create, held, cancel, extra] of kinds) {
    for (let i = 0; i < 2; i++) { const r = await mk(create, admin, P1, { ...extra, date: PAST, attendeeIds: [s1.id] }); await held(ctxOf(admin), r.id, { attendedUserIds: [s1.id] }); }
    const absent = await mk(create, admin, P1, { ...extra, date: PAST, attendeeIds: [s1.id, s2.id] });
    await held(ctxOf(admin), absent.id, { attendedUserIds: [s2.id] });
    await mk(create, admin, P1, { ...extra, attendeeIds: [s1.id] });                // scheduled, future
    await mk(create, admin, P1, { ...extra, date: PAST, attendeeIds: [s1.id] });    // scheduled, overdue (counts as scheduled)
    const c = await mk(create, admin, P1, { ...extra, attendeeIds: [s1.id] });      // cancelled
    await cancel(ctxOf(admin), c.id, { reason: REASON });
    await mk(create, admin, P1, { ...extra });                                      // nobody invited
    await mk(create, admin, P2, { ...extra, attendeeIds: [s1.id] });                // other team's project, s1 invited
  }

  const stats = async (who: any, target: any) => (await getStaffProjectStats(ctxOf(who), target.id)).projects as any[];
  const find = (rows: any[], p: any) => rows.find((r) => r.projectId === p.id);

  console.log("\n[2] Admin sees s1's numbers per project");
  let rows = await stats(admin, s1);
  const a1 = find(rows, P1), a2 = find(rows, P2);
  check(a1.meetings.held === 2 && a1.meetings.scheduled === 2, `P1 meetings: 2 held (attended) · 2 scheduled (future + overdue) (got ${JSON.stringify(a1.meetings)})`);
  check(a1.siteVisits.held === 2 && a1.siteVisits.scheduled === 2, `P1 site visits: 2 held · 2 scheduled (got ${JSON.stringify(a1.siteVisits)})`);
  check(a2.meetings.held === 0 && a2.meetings.scheduled === 1 && a2.siteVisits.held === 0 && a2.siteVisits.scheduled === 1, "P2: 1 scheduled each, nothing held");
  const s2rows = await stats(admin, s2);
  check(find(s2rows, P1).meetings.held === 1 && find(s2rows, P1).meetings.scheduled === 0, "s2: confirmed present at 1 held meeting, nothing scheduled");
  check(find(s2rows, P2) === undefined, "s2 has nothing on P2: the project is not listed");

  console.log("\n[3] Role scoping");
  rows = await stats(tl, s1);
  check(!!find(rows, P1) && !find(rows, P2), "team lead of P1 sees s1 on P1 only, nothing from the other team's project");
  check(find(rows, P1).meetings.held === 2 && find(rows, P1).siteVisits.scheduled === 2, "...with the same numbers");
  rows = await stats(tlOther, s1);
  check(!!find(rows, P2) && !find(rows, P1) && find(rows, P2).meetings.scheduled === 1, "the other lead sees s1 on P2 only");
  await expectError(() => stats(tlOther, s2), (e) => e.statusCode === 404, "a lead who shares no project with s2: 404");
  rows = await stats(s1, s1);
  check(find(rows, P1).meetings.held === 2 && !!find(rows, P2), "staff see their own numbers");
  await expectError(() => stats(s1, s2), (e) => e.statusCode === 404, "staff cannot read a colleague's numbers (404)");
  await expectError(() => stats(admin2, s1), (e) => e.statusCode === 404, "an admin of another firm: 404");
  rows = await stats(accounts, s1);
  check(find(rows, P1).meetings.held === 2, "accounts get the numbers");
  const raw = JSON.stringify(rows);
  check(!raw.includes('"Meeting"') && !raw.includes('"Visit"'), "no titles or purposes anywhere in the payload");

  console.log("\n[4] Feature flags: a kind whose flag is off is null (shown as nothing)");
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ALL.filter((f) => f !== "MEETINGS") } });
  rows = await stats(admin, s1);
  check(find(rows, P1).meetings === null && find(rows, P1).siteVisits.held === 2, "MEETINGS off: meetings null, visits unaffected");
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ALL.filter((f) => f !== "SITE_REPORTS") } });
  rows = await stats(admin, s1);
  check(find(rows, P1).siteVisits === null && find(rows, P1).meetings.held === 2, "SITE_REPORTS off: visits null, meetings unaffected");
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ALL } });

  console.log("\n[5] Lifecycle moves the numbers");
  const extra = await mk(M.createMeeting, admin, P1, { ...mTitle, attendeeIds: [s1.id] });
  rows = await stats(admin, s1); check(find(rows, P1).meetings.scheduled === 3, "a new invite: scheduled 3");
  await M.cancelMeeting(ctxOf(admin), extra.id, { reason: REASON });
  rows = await stats(admin, s1); check(find(rows, P1).meetings.scheduled === 2, "cancelled: back to 2, not counted anywhere");
  const od = await prisma.meetingAttendee.findFirst({ where: { userId: s1.id, meeting: { projectId: P1.id, status: "scheduled", date: PAST } as any }, select: { meetingId: true } } as any) as any;
  await M.markMeetingHeld(ctxOf(admin), od.meetingId, { attendedUserIds: [s1.id] });
  rows = await stats(admin, s1); check(find(rows, P1).meetings.held === 3 && find(rows, P1).meetings.scheduled === 1, "the overdue one marked held: 3 held · 1 scheduled");

  summary("event person counts");
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
