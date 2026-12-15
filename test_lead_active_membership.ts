/**
 * A Team Lead whose project membership is INACTIVE (taken off the project) must lose all access that came from that membership:
 * meetings, site visits, site reports, counts, per-person project stats and the staff profile scope. The project they LEAD, and a
 * membership that is still active, keep working. Disposable-DB only. Run: node run_db_test.cjs test_lead_active_membership.ts
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, mkProject } from "./test_ws_kit";
import * as M from "./src/services/meeting.service";
import * as V from "./src/services/sitevisit.service";
import * as R from "./src/services/sitereport.service";
import { getEventCounts } from "./src/services/event.service";
import { getStaffProjectStats, LEAD_SCOPE } from "./src/services/work-time.service";
import { getStaffProfile } from "./src/services/staff.service";
import { getTodayInTimezone } from "./src/lib/timezone";
import { leadProjectScope, activeMembership } from "./src/lib/lead-scope";

const FUTURE = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);

async function main() {
  const F = await mkFirm();
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ["DASHBOARD", "PROJECTS", "TASKS", "STAFF", "ATTENDANCE", "MEETINGS", "SITE_REPORTS"] } });
  const admin = await mkUser(F.id, "admin");
  const lead = await mkUser(F.id, "team_lead");     // leads P1
  const tlOut = await mkUser(F.id, "team_lead");    // member of P1, then removed (inactive)
  const tlIn = await mkUser(F.id, "team_lead");     // member of P1, stays active (control)
  const tlLeads = await mkUser(F.id, "team_lead");  // LEADS P2 and was also once a member row there (inactive): lead role must still work
  const s = await mkUser(F.id, "staff");
  const { project: P1 } = await mkProject(F.id, lead.id, [s.id, tlOut.id, tlIn.id]);
  const { project: P2 } = await mkProject(F.id, tlLeads.id, [s.id, tlLeads.id]);
  const inactivate = (projectId: string, userId: string) => prisma.projectStaff.update({ where: { projectId_userId: { projectId, userId } }, data: { status: "inactive", deactivatedAt: new Date() } });

  const mtg = await M.createMeeting(ctxOf(admin), P1.id, { title: "Secret review", mode: "in_person", date: FUTURE, time: "10:00", attendeeIds: [s.id] });
  const visit = await V.createSiteVisit(ctxOf(admin), P1.id, { purpose: "Secret visit", date: FUTURE, time: "10:00", attendeeIds: [s.id] });
  const rep = await R.createSiteReport(ctxOf(admin), P1.id, { date: getTodayInTimezone("Asia/Kolkata"), workCompleted: "Secret work" });

  console.log("\n[1] Control: an ACTIVE member Team Lead has access");
  check((await M.listMeetings(ctxOf(tlOut))).length === 1 && (await M.listMeetings(ctxOf(tlIn))).length === 1, "both see the meeting while active");
  check((await getEventCounts(ctxOf(tlOut), P1.id)).meetings?.scheduled === 1, "counts for the project: scheduled 1");

  await inactivate(P1.id, tlOut.id);
  await inactivate(P2.id, tlLeads.id);

  console.log("\n[2] Inactive membership: no access to meetings");
  check((await M.listMeetings(ctxOf(tlOut))).length === 0, "firm-wide list is empty");
  await expectError(() => M.listMeetings(ctxOf(tlOut), { projectId: P1.id }), (e) => e.statusCode === 404, "list for the project: 404");
  await expectError(() => M.getMeeting(ctxOf(tlOut), mtg.id), (e) => e.statusCode === 404, "get by id: 404");
  await expectError(() => M.createMeeting(ctxOf(tlOut), P1.id, { title: "x", mode: "in_person", date: FUTURE, time: "10:00" }), (e) => e.statusCode === 403, "cannot schedule: 403");
  await expectError(() => M.cancelMeeting(ctxOf(tlOut), mtg.id, { reason: "Not my project anymore, trying anyway" }), (e) => e.statusCode === 404, "cannot cancel: 404");
  await expectError(() => M.rescheduleMeeting(ctxOf(tlOut), mtg.id, { date: FUTURE, time: "11:00" }), (e) => e.statusCode === 404, "cannot reschedule: 404");

  console.log("\n[3] ... site visits");
  check((await V.listSiteVisits(ctxOf(tlOut))).length === 0, "list is empty");
  await expectError(() => V.getSiteVisit(ctxOf(tlOut), visit.id), (e) => e.statusCode === 404, "get by id: 404");
  await expectError(() => V.createSiteVisit(ctxOf(tlOut), P1.id, { purpose: "x", date: FUTURE, time: "10:00" }), (e) => e.statusCode === 403, "cannot schedule: 403");

  console.log("\n[4] ... site reports");
  check((await R.listSiteReports(ctxOf(tlOut))).length === 0, "firm-wide list is empty (it used to list the project's reports)");
  await expectError(() => R.listSiteReports(ctxOf(tlOut), { projectId: P1.id }), (e) => e.statusCode === 404, "list for the project: 404");
  await expectError(() => R.createSiteReport(ctxOf(tlOut), P1.id, { date: getTodayInTimezone("Asia/Kolkata"), workCompleted: "x" }), (e) => e.statusCode === 404, "cannot add a report: 404");
  await expectError(() => R.updateSiteReport(ctxOf(tlOut), rep.id, { workCompleted: "tampered" }), (e) => e.statusCode === 404, "cannot edit a report: 404");
  await expectError(() => R.deleteSiteReport(ctxOf(tlOut), rep.id), (e) => e.statusCode === 404, "cannot delete a report: 404");

  console.log("\n[5] ... counts");
  await expectError(() => getEventCounts(ctxOf(tlOut), P1.id), (e) => e.statusCode === 404, "project counts: 404");
  const all = await getEventCounts(ctxOf(tlOut));
  check(all.meetings?.scheduled === 0 && all.siteVisits?.scheduled === 0 && all.siteReports === 0, "firm-wide counts: zeros, not the project's");

  console.log("\n[6] ... per-person project stats and the profile scope");
  await expectError(() => getStaffProjectStats(ctxOf(tlOut), s.id), (e) => e.statusCode === 404, "stats for a colleague of the removed project: 404");
  await expectError(() => getStaffProfile(ctxOf(tlOut), s.id), (e) => e.statusCode === 404, "staff profile of that colleague: 404");
  const stats = (await getStaffProjectStats(ctxOf(tlIn), s.id)).projects as Array<{ projectId: string }>;
  check(stats.some((p) => p.projectId === P1.id), "control: the still-active Team Lead sees the colleague on P1");
  check(!!(await getStaffProfile(ctxOf(tlIn), s.id)), "control: the still-active Team Lead gets the profile");

  console.log("\n[7] The project they LEAD keeps working even if a stale inactive member row exists");
  await M.createMeeting(ctxOf(tlLeads), P2.id, { title: "Led project meeting", mode: "in_person", date: FUTURE, time: "10:00" });
  check((await M.listMeetings(ctxOf(tlLeads), { projectId: P2.id })).length === 1, "lead of P2 lists and manages P2");
  check((await getStaffProjectStats(ctxOf(tlLeads), s.id)).projects.some((p: any) => p.projectId === P2.id), "lead of P2 sees the colleague through P2");

  console.log("\n[7b] Own stats: a removed Team Lead does not get the project in their OWN stats");
  const ownStatsOut = (await getStaffProjectStats(ctxOf(tlOut), tlOut.id)).projects as Array<{ projectId: string }>;
  check(!ownStatsOut.some((p) => p.projectId === P1.id), "a Team Lead removed from a project does not get it in their own stats");
  check((await getStaffProjectStats(ctxOf(tlIn), tlIn.id)).projects.some((p: any) => p.projectId === P1.id), "control: an active member still gets it in their own stats");

  console.log("\n[8] Reactivating restores access");
  await prisma.projectStaff.update({ where: { projectId_userId: { projectId: P1.id, userId: tlOut.id } }, data: { status: "active", deactivatedAt: null } });
  check((await M.listMeetings(ctxOf(tlOut))).length === 1, "meeting visible again");

  console.log("\n[9] The shared helper");
  const sc: any = leadProjectScope("U");
  check(sc.OR[0].teamLeadId === "U" && sc.OR[1].staffMembers.some.userId === "U" && sc.OR[1].staffMembers.some.status === "active", "leadProjectScope: lead OR active member");
  check(JSON.stringify(LEAD_SCOPE("U")) === JSON.stringify(sc), "LEAD_SCOPE is the same helper");
  check(activeMembership("U").status === "active" && activeMembership("U").userId === "U", "activeMembership");

  summary("team lead active membership");
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
