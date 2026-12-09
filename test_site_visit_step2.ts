/**
 * Site visits step 2 (migration 20261210_site_visit_details): visit numbers, visit types (duplicate check), type / assignee / map link
 * on visits, report details, the automatic follow-up visit (owner decision C1) and site issues (owner decision B3: staff may do all).
 * WRITES test rows: disposable / test DB only (test_ws_kit refuses anything but archos_remed* / archos_cr_test), with the owner's OK.
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, mkProject } from "./test_ws_kit";
import * as V from "./src/services/sitevisit.service";
import * as R from "./src/services/sitereport.service";
import * as T from "./src/services/sitevisit-type.service";
import * as I from "./src/services/siteissue.service";
import { typeKey, similarTypes } from "./src/lib/site-visit-types";
import { getTodayInTimezone } from "./src/lib/timezone";

const addDays = (date: string, n: number) => new Date(new Date(date + "T00:00:00Z").getTime() + n * 86_400_000).toISOString().slice(0, 10);
const TODAY = getTodayInTimezone("Asia/Kolkata");
const PAST = addDays(TODAY, -2), NEXT = addDays(TODAY, 6), LATER = addDays(TODAY, 9);
const YEAR = new Date().getUTCFullYear();

async function main() {
  const F = await mkFirm();
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ["DASHBOARD", "PROJECTS", "TASKS", "STAFF", "MEETINGS", "SITE_REPORTS"], timezone: "Asia/Kolkata" } });
  const admin = await mkUser(F.id, "admin");
  const accounts = await mkUser(F.id, "accounts");
  const tl = await mkUser(F.id, "team_lead");
  const s1 = await mkUser(F.id, "staff");
  const s2 = await mkUser(F.id, "staff");
  const sOut = await mkUser(F.id, "staff");
  const { project: P1 } = await mkProject(F.id, tl.id, [s1.id, s2.id]);
  const { project: P2 } = await mkProject(F.id, tl.id, [sOut.id]);
  const A = ctxOf(admin), L = ctxOf(tl), S1 = ctxOf(s1), SO = ctxOf(sOut);

  // ── Duplicate key: the app and the database agree ──
  for (const n of ["Plinth checking", "plinth-check", "Site marking & layout", "Slabs", "Columns check", "AB"]) {
    const row = await prisma.$queryRawUnsafe<{ k: string }[]>(`SELECT fn_site_visit_type_key($1) AS k`, n);
    check(row[0].k === typeKey(n), `typeKey("${n}") matches the SQL key (${typeKey(n)})`);
  }
  check(similarTypes("plinth checking", [{ name: "Foundation & plinth check" }, { name: "Plinth check" }, { name: "Column check" }])[0]?.name === "Plinth check", "similarTypes puts the exact-key match first");

  // ── Visit types ──
  const types = await T.listVisitTypes(S1);
  check(types.length === 10 && types.some((t) => t.name === "Footing check"), "a firm without types gets the 10 standard ones on first use");
  const wp = await T.createVisitType(S1, { name: "Waterproofing check" });
  check(wp.name === "Waterproofing check", "Staff can add a visit type");
  await expectError(() => T.createVisitType(L, { name: "  waterproofing-checks " }), (e) => e.statusCode === 409 && e.code === "DUPLICATE" && e.existing?.id === wp.id, "a near-duplicate name is refused with the existing type");
  await expectError(() => T.createVisitType(ctxOf(accounts), { name: "Anything" }), (e) => e.statusCode === 403, "Accounts cannot add types");
  await expectError(() => T.updateVisitType(S1, wp.id, { name: "Damp proofing" }), (e) => e.statusCode === 403, "Staff cannot rename a type");
  const renamed = await T.updateVisitType(A, wp.id, { name: "Damp proofing check" });
  check(renamed.name === "Damp proofing check", "Admin renames a type");
  await expectError(() => T.updateVisitType(A, wp.id, { name: "Footing checking" }), (e) => e.statusCode === 409, "a rename onto an existing type's key is refused");
  const footing = types.find((t) => t.name === "Footing check")!;

  // ── Visit numbers, type, assignee, map link ──
  const v1 = await V.createSiteVisit(L, P1.id, { purpose: "Footing level check", date: PAST, time: "09:30", durationMinutes: 90, attendeeIds: [s1.id, s2.id], visitTypeId: footing.id, assigneeId: s1.id, location: "Plot 14", locationLink: "https://maps.example/plot14" });
  check(v1.code === `SV-${YEAR}-001`, `first visit of the firm is SV-${YEAR}-001 (got ${v1.code})`);
  check((v1 as any).visitTypeName === "Footing check" && (v1 as any).assigneeName, "the visit returns its type and assignee names");
  const many = await Promise.all([1, 2, 3, 4].map((i) => V.createSiteVisit(A, P1.id, { purpose: `Parallel ${i}`, date: NEXT, time: "11:00" })));
  const codes = new Set([v1.code, ...many.map((m) => m.code)]);
  check(codes.size === 5, "visits created at the same moment get distinct numbers");
  await expectError(() => V.createSiteVisit(L, P1.id, { purpose: "X", date: NEXT, time: "10:00", assigneeId: sOut.id }), (e) => e.statusCode === 422, "the assignee must be a project member");
  await expectError(() => V.createSiteVisit(L, P1.id, { purpose: "X", date: NEXT, time: "10:00", locationLink: "javascript:alert(1)" }), (e) => e.statusCode === 422, "a non-web map link is refused");
  await T.updateVisitType(A, wp.id, { archived: true });
  await expectError(() => V.createSiteVisit(L, P1.id, { purpose: "X", date: NEXT, time: "10:00", visitTypeId: wp.id }), (e) => e.statusCode === 422, "an archived type cannot be used on a new visit");
  const edited = await V.updateSiteVisit(L, many[0].id, { assigneeId: s2.id, visitTypeId: footing.id });
  check((edited as any).assigneeName && edited.visitTypeId === footing.id, "a scheduled visit's type and assignee can be edited");
  await V.markSiteVisitHeld(L, v1.id, {});
  await expectError(() => V.updateSiteVisit(L, v1.id, { assigneeId: s2.id }), (e) => e.statusCode === 409, "a held visit's details are frozen");

  // ── Report details ──
  await expectError(() => R.createSiteReport(S1, P1.id, { date: PAST, workCompleted: "x", siteVisitId: v1.id, arrivedTime: "11:00", leftTime: "10:00" }), (e) => e.statusCode === 422, "left must be after arrived");
  await expectError(() => R.createSiteReport(S1, P1.id, { date: PAST, workCompleted: "x", siteVisitId: v1.id, followUpPriority: "urgent" }), (e) => e.statusCode === 422, "an unknown follow-up priority is refused");
  await expectError(() => R.createSiteReport(S1, P1.id, { date: PAST, workCompleted: "x", siteVisitId: v1.id, nextVisitDate: PAST }), (e) => e.statusCode === 422, "a next visit date in the past is refused");

  // ── Follow-up visit (Staff writes the report: C1) ──
  const rep = await R.createSiteReport(S1, P1.id, { date: PAST, workCompleted: "Footings checked", siteVisitId: v1.id, arrivedTime: "09:40", leftTime: "11:10", decisions: "Add cover blocks", followUpPriority: "high", nextVisitDate: NEXT });
  check(rep.arrivedTime === "09:40" && rep.leftTime === "11:10" && rep.decisions === "Add cover blocks" && rep.followUpPriority === "high", "report details are stored");
  check(!!rep.nextVisitId, "a next visit date creates the follow-up visit");
  const fu = await prisma.siteVisit.findUniqueOrThrow({ where: { id: rep.nextVisitId! }, include: { attendees: true } });
  check(fu.status === "scheduled" && fu.date === NEXT && fu.time === "09:30" && fu.durationMinutes === 90, "follow-up: scheduled on the date, same time and duration");
  check(fu.purpose === "Follow-up: Footing level check" && fu.location === "Plot 14" && fu.visitTypeId === footing.id && fu.assigneeId === s1.id, "follow-up copies purpose, place, type and assignee");
  check(fu.attendees.length === 2 && /^SV-\d{4}-\d{3,}$/.test(fu.code ?? ""), "follow-up copies the team and gets a number");
  check(fu.createdById === s1.id, "the follow-up records the staff member who triggered it");
  const resaved = await R.updateSiteReport(S1, rep.id, { decisions: "Add cover blocks; recheck levels" });
  check(resaved.nextVisitId === fu.id && (await prisma.siteVisit.count({ where: { projectId: P1.id, purpose: { startsWith: "Follow-up" } } })) === 1, "an unrelated edit does not create a second follow-up");
  await R.updateSiteReport(S1, rep.id, { nextVisitDate: LATER });
  const moved = await prisma.siteVisit.findUniqueOrThrow({ where: { id: fu.id }, include: { scheduleChanges: true } });
  check(moved.date === LATER && moved.scheduleChanges.length === 1 && moved.scheduleChanges[0].fromDate === NEXT, "changing the date reschedules the follow-up (kept in its history)");
  const kept = await R.updateSiteReport(S1, rep.id, { nextVisitDate: null });
  check(kept.nextVisitId === null && (await prisma.siteVisit.findUniqueOrThrow({ where: { id: fu.id } })).status === "scheduled", "clearing the date without confirmation keeps the visit and unlinks it");
  const again = await R.updateSiteReport(S1, rep.id, { nextVisitDate: NEXT });
  check(!!again.nextVisitId && again.nextVisitId !== fu.id, "setting a date again creates a new follow-up");
  await R.updateSiteReport(S1, rep.id, { nextVisitDate: null, cancelNextVisit: true });
  const gone = await prisma.siteVisit.findUniqueOrThrow({ where: { id: again.nextVisitId! } });
  check(gone.status === "cancelled" && (gone.cancelReason ?? "").length >= 10, "clearing with confirmation cancels the follow-up with a reason");

  // ── Issues (B3: staff can raise, re-check, resolve, reopen) ──
  const iss = await I.raiseSiteIssue(S1, P1.id, { title: "Cover blocks missing on east footing", priority: "high", raisedOnVisitId: v1.id, assigneeId: s2.id, dueDate: NEXT });
  check(iss.status === "open" && iss.priority === "high" && iss.raisedOnVisitTitle === "Footing level check" && !!iss.assigneeName, "Staff raises an issue on a visit");
  const p2Visit = await V.createSiteVisit(A, P2.id, { purpose: "P2 visit", date: NEXT, time: "10:00" });
  await expectError(() => I.raiseSiteIssue(S1, P1.id, { title: "x", raisedOnVisitId: p2Visit.id }), (e) => e.statusCode === 422, "an issue cannot be raised on another project's visit");
  await expectError(() => I.raiseSiteIssue(S1, P1.id, { title: "x", assigneeId: sOut.id }), (e) => e.statusCode === 422, "an issue can only be assigned to a project member");
  await expectError(() => I.raiseSiteIssue(S1, P1.id, { title: "   " }), (e) => e.statusCode === 422, "an issue needs a title");
  await expectError(() => I.listSiteIssues(SO, P1.id), (e) => e.statusCode === 404, "staff of another project cannot see the issues");
  await expectError(() => I.listSiteIssues(ctxOf(accounts), P1.id), (e) => e.statusCode === 403, "Accounts cannot see issues");
  const checked = await I.setIssueCheck(S1, iss.id, { siteVisitId: many[1].id });
  check(checked.checks.length === 1 && checked.checks[0].siteVisitId === many[1].id, "Staff ticks the issue as re-checked on a visit");
  const twice = await I.setIssueCheck(S1, iss.id, { siteVisitId: many[1].id });
  check(twice.checks.length === 1, "ticking twice keeps one re-check");
  const unchecked = await I.setIssueCheck(S1, iss.id, { siteVisitId: many[1].id, checked: false });
  check(unchecked.checks.length === 0, "a re-check can be unticked");
  await V.cancelSiteVisit(A, many[2].id, { reason: "Contractor not ready on site" });
  await expectError(() => I.setIssueCheck(S1, iss.id, { siteVisitId: many[2].id }), (e) => e.statusCode === 409, "no re-check on a cancelled visit");
  const upd = await I.updateSiteIssue(S1, iss.id, { priority: "medium", dueDate: LATER });
  check(upd.priority === "medium" && upd.dueDate === LATER, "Staff edits priority and due date");
  const res = await I.resolveSiteIssue(S1, iss.id, { note: "Blocks placed" });
  check(res.status === "resolved" && res.resolvedById === s1.id && res.resolutionNote === "Blocks placed", "Staff resolves the issue (B3)");
  await expectError(() => I.resolveSiteIssue(L, iss.id, {}), (e) => e.statusCode === 409, "resolving twice is refused");
  const reo = await I.reopenSiteIssue(L, iss.id);
  check(reo.status === "open" && reo.resolvedAt === null && reo.resolutionNote === null, "an issue can be reopened");
  const list = await I.listSiteIssues(L, P1.id);
  check(list.length === 1 && list[0].id === iss.id, "the project lists its issues");
  const logs = await prisma.activityLog.count({ where: { entity: "site_issue", entityId: iss.id } });
  check(logs >= 6, `issue actions are logged (${logs})`);

  // ── Firm isolation ──
  const G = await mkFirm();
  const gAdmin = await mkUser(G.id, "admin");
  await expectError(() => I.listSiteIssues(ctxOf(gAdmin), P1.id), (e) => e.statusCode === 404, "another firm's admin cannot see the issues");
  await expectError(() => I.resolveSiteIssue(ctxOf(gAdmin), iss.id, {}), (e) => e.statusCode === 404, "another firm's admin cannot resolve the issue");
  const gTypes = await T.listVisitTypes(ctxOf(gAdmin));
  check(gTypes.every((t) => t.id !== wp.id && t.name !== "Damp proofing check"), "visit types are per firm");

  summary("site visits step 2");
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
