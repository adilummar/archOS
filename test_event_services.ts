process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Meetings and site visits (services + routes): lifecycle (create / edit / reschedule / cancel / held / amend / delete), role scoping,
 * tenant isolation, counts (held vs scheduled vs overdue), site reports, project cancel / delete hooks. Both kinds run from ONE table.
 * Disposable-DB only (see test_ws_kit.ts). Run: node run_db_test.cjs test_event_services.ts (scratchpad runner)
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, mkProject, mkTask, uid } from "./test_ws_kit";
import * as M from "./src/services/meeting.service";
import * as V from "./src/services/sitevisit.service";
import * as R from "./src/services/sitereport.service";
import { getEventCounts } from "./src/services/event.service";
import { cancelProject, deleteProject } from "./src/services/project.service";
import { getTodayInTimezone } from "./src/lib/timezone";
import { POST as meetingsPost } from "./src/app/api/v1/projects/[projectId]/meetings/route";
import { POST as reschedulePost } from "./src/app/api/v1/meetings/[id]/reschedule/route";
import { DELETE as meetingDelete } from "./src/app/api/v1/meetings/[id]/route";
import { GET as visitsGet } from "./src/app/api/v1/site-visits/route";

const addDays = (date: string, n: number) => new Date(new Date(date + "T00:00:00Z").getTime() + n * 86_400_000).toISOString().slice(0, 10);
const TODAY = getTodayInTimezone("Asia/Kolkata");
const PAST = addDays(TODAY, -3), FUTURE = addDays(TODAY, 7), FUTURE2 = addDays(TODAY, 9);
const REASON = "Client asked to postpone to next month";

const kinds = [
  { name: "meeting", S: { create: M.createMeeting, list: M.listMeetings, get: M.getMeeting, update: M.updateMeeting, reschedule: M.rescheduleMeeting, cancel: M.cancelMeeting, held: M.markMeetingHeld, amend: M.amendMeetingNotes, del: M.deleteMeeting }, title: "title", notes: "outcome", base: { title: "Design review", mode: "in_person" } as Record<string, any>, entity: "meeting", model: "meeting" },
  { name: "site visit", S: { create: V.createSiteVisit, list: V.listSiteVisits, get: V.getSiteVisit, update: V.updateSiteVisit, reschedule: V.rescheduleSiteVisit, cancel: V.cancelSiteVisit, held: V.markSiteVisitHeld, amend: V.amendSiteVisitNotes, del: V.deleteSiteVisit }, title: "purpose", notes: "observations", base: { purpose: "Slab check" } as Record<string, any>, entity: "site_visit", model: "siteVisit" },
];

async function main() {
  const F = await mkFirm();
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ["DASHBOARD", "PROJECTS", "TASKS", "STAFF", "ATTENDANCE", "MEETINGS", "SITE_REPORTS"] } });
  const admin = await mkUser(F.id, "admin");
  const accounts = await mkUser(F.id, "accounts");
  const tl = await mkUser(F.id, "team_lead"); // leads P1
  const tlMember = await mkUser(F.id, "team_lead"); // member of P1
  const tlOther = await mkUser(F.id, "team_lead"); // leads P2, no access to P1
  const s1 = await mkUser(F.id, "staff"); // member of P1
  const s2 = await mkUser(F.id, "staff"); // member of P1
  const sOut = await mkUser(F.id, "staff"); // member of P2 only
  const { project: P1 } = await mkProject(F.id, tl.id, [s1.id, s2.id, tlMember.id]);
  const { project: P2 } = await mkProject(F.id, tlOther.id, [sOut.id]);
  const { project: PE } = await mkProject(F.id, tl.id, [s1.id]); // a project with none
  const F2 = await mkFirm();
  await prisma.firm.update({ where: { id: F2.id }, data: { enabledFeatures: ["DASHBOARD", "PROJECTS", "MEETINGS", "SITE_REPORTS"] } });
  const admin2 = await mkUser(F2.id, "admin");
  const staff2 = await mkUser(F2.id, "staff");
  const { project: Q } = await mkProject(F2.id, null, [staff2.id]);

  for (const K of kinds) {
    const S = K.S;
    const mk = (over: Record<string, any> = {}, who = admin, project = P1) => S.create(ctxOf(who), project.id, { ...K.base, date: FUTURE, time: "10:30", ...over });
    console.log(`\n================ ${K.name.toUpperCase()} ================`);

    console.log(`\n[${K.name} 1] Create: who may, validation`);
    const a = await mk({ attendeeIds: [s1.id, s2.id] });
    check(a.status === "scheduled" && a.attendees.length === 2 && a.overdue === false && a.canManage === true, "admin creates a scheduled record with attendees");
    check(a.startsAt instanceof Date && a.startsAt.toISOString() === new Date(`${FUTURE}T05:00:00.000Z`).toISOString(), "startsAt is the firm-local time converted to UTC (10:30 IST = 05:00Z)");
    check(!!(await mk({}, tl)).id, "the team lead of the project creates one");
    check(!!(await mk({}, tlMember)).id, "a team lead who is a MEMBER of the project creates one");
    if (K.model === "meeting") check((await mk({}, s1)).organiserId === s1.id, "meetings: a staff member of the project creates one and is its organiser (owner decision 2026-12-10)");
    else await expectError(() => mk({}, s1), (e) => e.statusCode === 403, "staff (even a member) cannot create (403)");
    await expectError(() => mk({}, tlOther), (e) => e.statusCode === 403, "another team's lead cannot create (403: not in their scope)");
    await expectError(() => mk({}, accounts), (e) => e.statusCode === 403, "accounts cannot create (403)");
    await expectError(() => mk({}, admin2), (e) => e.statusCode === 404, "an admin of another firm: 404");
    await expectError(() => mk({ [K.title]: "  " }), (e) => e.statusCode === 422, "blank title / purpose: 422");
    await expectError(() => mk({ date: "2026-13-45" }), (e) => e.statusCode === 422, "impossible date: 422");
    await expectError(() => mk({ date: "01/12/2026" }), (e) => e.statusCode === 422, "bad date format: 422");
    await expectError(() => mk({ time: "7:00" }), (e) => e.statusCode === 422, "bad time: 422");
    await expectError(() => mk({ durationMinutes: 2 }), (e) => e.statusCode === 422, "duration < 5: 422");
    await expectError(() => mk({ durationMinutes: 90.5 }), (e) => e.statusCode === 422, "fractional duration: 422");
    if (K.model === "meeting") await expectError(() => mk({ mode: "site_visit" }), (e) => e.statusCode === 422, "mode 'site_visit' is not a meeting mode (visits are their own record)");
    await expectError(() => mk({ attendeeIds: [sOut.id] }), (e) => e.statusCode === 422, "an attendee who is not on the project: 422");
    await expectError(() => mk({ attendeeIds: [staff2.id] }), (e) => e.statusCode === 422, "an attendee from another firm: 422");
    await expectError(() => mk({ attendeeIds: "x" as any }), (e) => e.statusCode === 422, "attendeeIds must be a list: 422");
    check(!!(await mk({ attendeeIds: [admin.id] })).id, "an Admin can be invited to any project's record");

    console.log(`\n[${K.name} 2] List scope`);
    const ids = (rows: any[]) => rows.map((r) => r.id);
    const adminList = await S.list(ctxOf(admin), {});
    check(ids(adminList).includes(a.id), "admin sees it");
    check(ids(await S.list(ctxOf(tl), { projectId: P1.id })).includes(a.id), "team lead of the project sees it");
    check(ids(await S.list(ctxOf(s1), {})).includes(a.id) && (await S.list(ctxOf(s1), {})).every((r: any) => r.canManage === (K.model === "meeting")), K.model === "meeting" ? "staff member sees it and may manage meetings of their project" : "staff member sees it, read-only (canManage false)");
    check(!ids(await S.list(ctxOf(tlOther), {})).includes(a.id), "another team's lead does NOT see it in the firm-wide list");
    await expectError(() => S.list(ctxOf(tlOther), { projectId: P1.id }), (e) => e.statusCode === 404, "...and gets 404 asking for the project");
    check((await S.list(ctxOf(sOut), {})).length === 0, "a staff member of another project sees none");
    await expectError(() => S.list(ctxOf(sOut), { projectId: P1.id }), (e) => e.statusCode === 404, "...and 404 for a project they are not on");
    await expectError(() => S.list(ctxOf(accounts), {}), (e) => e.statusCode === 403, "accounts: no item lists (counts only)");
    await expectError(() => S.get(ctxOf(sOut), a.id), (e) => e.statusCode === 404, "get by id outside scope: 404 (existence hidden)");
    check((await S.get(ctxOf(s2), a.id)).id === a.id, "get by id inside scope works");
    check(!(await S.list(ctxOf(admin2), {})).some((r: any) => r.id === a.id), "another firm's admin never lists it");
    await expectError(() => S.get(ctxOf(admin2), a.id), (e) => e.statusCode === 404, "another firm's admin: get 404");
    await expectError(() => S.list(ctxOf(admin), { status: "weird" }), (e) => e.statusCode === 422, "unknown status filter: 422");
    check((await S.list(ctxOf(admin), { projectId: P1.id, from: FUTURE, to: FUTURE })).every((r: any) => r.date === FUTURE), "date range filter");

    console.log(`\n[${K.name} 3] Edit (scheduled only; date/time via reschedule)`);
    const ed = await S.update(ctxOf(tl), a.id, { [K.title]: "Renamed", location: "Site office", attendeeIds: [s1.id] });
    check(ed[K.title] === "Renamed" && ed.location === "Site office" && ed.attendees.length === 1, "edit changes details and replaces attendees");
    await expectError(() => S.update(ctxOf(tl), a.id, { date: FUTURE2 }), (e) => e.statusCode === 422, "changing the date through edit is refused (use reschedule)");
    if (K.model === "meeting") check((await S.update(ctxOf(s1), a.id, { agenda: "Added by staff" })).agenda === "Added by staff", "meetings: staff of the project can edit");
    else await expectError(() => S.update(ctxOf(s1), a.id, { location: "x" }), (e) => e.statusCode === 403, "staff cannot edit (403)");
    await expectError(() => S.update(ctxOf(sOut), a.id, { location: "x" }), (e) => e.statusCode === 404, "staff of another project: 404");
    await expectError(() => S.update(ctxOf(tlOther), a.id, { location: "x" }), (e) => e.statusCode === 404, "another team's lead: 404");
    await expectError(() => S.update(ctxOf(admin), a.id, { [K.title]: "" }), (e) => e.statusCode === 422, "empty title refused");

    console.log(`\n[${K.name} 4] Reschedule keeps the history`);
    const r1 = await S.reschedule(ctxOf(tl), a.id, { date: FUTURE2, time: "15:00", reason: "Client travelling" });
    check(r1.date === FUTURE2 && r1.time === "15:00" && r1.startsAt.toISOString() === new Date(`${FUTURE2}T09:30:00.000Z`).toISOString(), "new date/time stored and startsAt recomputed (15:00 IST = 09:30Z)");
    check(r1.scheduleChanges.length === 1 && r1.scheduleChanges[0].fromDate === FUTURE && r1.scheduleChanges[0].fromTime === "10:30" && r1.scheduleChanges[0].toDate === FUTURE2 && r1.scheduleChanges[0].changedById === tl.id && r1.scheduleChanges[0].reason === "Client travelling", "history row: old date/time, new date/time, who and why");
    const r2 = await S.reschedule(ctxOf(admin), a.id, { date: FUTURE2, time: "15:00", durationMinutes: 45 });
    check(r2.scheduleChanges.length === 2 && r2.durationMinutes === 45 && r2.scheduleChanges[1].changedByName !== null, "a second change appends (duration only changed), with the changer's name");
    await expectError(() => S.reschedule(ctxOf(admin), a.id, { date: FUTURE2, time: "15:00", durationMinutes: 45 }), (e) => e.statusCode === 422, "an unchanged 'reschedule' is refused");
    if (K.model === "meeting") { const sr = await mk({}); check((await S.reschedule(ctxOf(s1), sr.id, { date: FUTURE2, time: "09:00" })).date === FUTURE2, "meetings: staff of the project can reschedule"); }
    else await expectError(() => S.reschedule(ctxOf(s1), a.id, { date: FUTURE, time: "09:00" }), (e) => e.statusCode === 403, "staff cannot reschedule (403)");
    await expectError(() => S.reschedule(ctxOf(admin), a.id, { date: "nope", time: "09:00" }), (e) => e.statusCode === 422, "bad date refused");
    check((await prisma.activityLog.count({ where: { entityId: a.id, action: "rescheduled" } })) === 2, "each reschedule is in the activity log");

    console.log(`\n[${K.name} 5] Cancel (reason, stays visible, final)`);
    const c1 = await mk({}, admin);
    await expectError(() => S.cancel(ctxOf(tl), c1.id, { reason: "short" }), (e) => e.statusCode === 422, "reason under 10 characters: 422");
    await expectError(() => S.cancel(ctxOf(tl), c1.id, {}), (e) => e.statusCode === 422, "no reason: 422");
    await expectError(() => S.cancel(ctxOf(s1), c1.id, { reason: REASON }), (e) => e.statusCode === 403, "staff cannot cancel (403)");
    const cc = await S.cancel(ctxOf(tl), c1.id, { reason: REASON });
    check(cc.status === "cancelled" && cc.cancelReason === REASON && cc.cancelledById === tl.id && !!cc.cancelledAt, "cancelled with reason, who and when");
    check((await S.list(ctxOf(s1), { projectId: P1.id })).some((r: any) => r.id === c1.id && r.status === "cancelled"), "it stays visible as cancelled (also to staff)");
    await expectError(() => S.cancel(ctxOf(admin), c1.id, { reason: REASON }), (e) => e.statusCode === 409 && e.code === "NOT_SCHEDULED", "cancelling twice: 409");
    await expectError(() => S.reschedule(ctxOf(admin), c1.id, { date: FUTURE, time: "09:00" }), (e) => e.statusCode === 409, "a cancelled record cannot be rescheduled (409)");
    await expectError(() => S.update(ctxOf(admin), c1.id, { location: "x" }), (e) => e.statusCode === 409, "...or edited (409)");
    await expectError(() => S.held(ctxOf(admin), c1.id, {}), (e) => e.statusCode === 409, "...or marked held (409)");

    console.log(`\n[${K.name} 6] Mark held (organiser confirms attendance; not before its date)`);
    const hFuture = await mk({ attendeeIds: [s1.id] });
    await expectError(() => S.held(ctxOf(tl), hFuture.id, {}), (e) => e.statusCode === 409 && e.code === "NOT_YET", "a future-dated record cannot be marked held yet (409)");
    const h = await mk({ date: PAST, attendeeIds: [s1.id, s2.id, admin.id] });
    check(h.overdue === true, "a past-dated scheduled record is flagged overdue");
    if (K.model === "meeting") { const sh = await mk({ date: PAST, attendeeIds: [s1.id] }); check((await S.held(ctxOf(s1), sh.id, {})).status === "held", "meetings: staff of the project can mark held"); }
    else await expectError(() => S.held(ctxOf(s1), h.id, {}), (e) => e.statusCode === 403, "staff cannot mark held / mark their own attendance (403)");
    await expectError(() => S.held(ctxOf(tl), h.id, { attendedUserIds: [tl.id] }), (e) => e.statusCode === 422, "attendedUserIds must be invited people (422)");
    const [h1, h2] = await Promise.allSettled([S.held(ctxOf(tl), h.id, { attendedUserIds: [s1.id, admin.id], [K.notes]: "Approved" }), S.held(ctxOf(admin), h.id, {})]);
    check([h1, h2].filter((x) => x.status === "fulfilled").length === 1 && [h1, h2].filter((x) => x.status === "rejected").length === 1, "two simultaneous 'mark held': exactly one wins, the other gets a conflict");
    const held = (await S.get(ctxOf(admin), h.id)) as any;
    check(held.status === "held" && !!held.heldAt && held.overdue === false, "it is held (and no longer overdue)");
    const att = (u: any) => held.attendees.find((x: any) => x.userId === u.id)?.attended;
    const winner = held.heldById === tl.id;
    if (winner) check(att(s1) === true && att(admin) === true && att(s2) === false && held[K.notes] === "Approved", "attendance confirmed by the organiser: s1 + admin attended, s2 did not; notes saved");
    else check([s1, s2, admin].every((u) => att(u) === true), "attendance defaults to everyone invited");
    await expectError(() => S.held(ctxOf(admin), h.id, {}), (e) => e.statusCode === 409, "marking held twice: 409");
    await expectError(() => S.cancel(ctxOf(admin), h.id, { reason: REASON }), (e) => e.statusCode === 409, "a held record cannot be cancelled (409)");
    await expectError(() => S.reschedule(ctxOf(admin), h.id, { date: FUTURE, time: "09:00" }), (e) => e.statusCode === 409, "...or rescheduled (409)");
    await expectError(() => S.update(ctxOf(admin), h.id, { location: "x" }), (e) => e.statusCode === 409, "...or edited (409)");

    console.log(`\n[${K.name} 7] Amend the notes of a held record`);
    const am = await S.amend(ctxOf(tl), h.id, { [K.notes]: "Approved with minor changes" });
    check(am[K.notes] === "Approved with minor changes", "notes of a held record can be amended");
    if (K.model === "meeting") check((await S.amend(ctxOf(s1), h.id, { [K.notes]: "Approved with minor changes (staff)" }))[K.notes] === "Approved with minor changes (staff)", "meetings: staff of the project can amend notes (finalised minutes come in step 4)");
    else await expectError(() => S.amend(ctxOf(s1), h.id, { [K.notes]: "x" }), (e) => e.statusCode === 403, "staff cannot amend (403)");
    await expectError(() => S.amend(ctxOf(admin), a.id, { [K.notes]: "x" }), (e) => e.statusCode === 409, "a scheduled record has no notes to amend yet (409)");

    console.log(`\n[${K.name} 8] Delete (Admin only; cancelled or never-rescheduled scheduled; never held)`);
    await expectError(() => S.del(ctxOf(tl), c1.id), (e) => e.statusCode === 403, "a team lead cannot delete (403)");
    await expectError(() => S.del(ctxOf(s1), c1.id), (e) => e.statusCode === 403, "staff cannot delete (403)");
    await expectError(() => S.del(ctxOf(admin), h.id), (e) => e.statusCode === 409 && e.code === "HELD_IS_HISTORY", "a held record cannot be deleted (409)");
    await expectError(() => S.del(ctxOf(admin), a.id), (e) => e.statusCode === 409 && e.code === "HAS_HISTORY", "a rescheduled scheduled record cannot be deleted: cancel it instead (409)");
    await expectError(() => S.del(ctxOf(admin2), c1.id), (e) => e.statusCode === 404, "another firm's admin: 404");
    check((await S.del(ctxOf(admin), c1.id)).success === true && !(await (prisma as any)[K.model].findUnique({ where: { id: c1.id } })), "a cancelled record can be deleted by Admin");
    const log1 = await prisma.activityLog.findFirst({ where: { entityId: c1.id, action: "deleted" } });
    check(!!log1 && (log1.metadata as any)?.snapshot?.id === c1.id && log1.entity === K.entity, "the delete is in the activity log with a snapshot");
    const mistaken = await mk({ attendeeIds: [s1.id] });
    check((await S.del(ctxOf(admin), mistaken.id)).success === true, "a scheduled, never-rescheduled record (entered by mistake) can be deleted");
    const canc2 = await mk({});
    await S.reschedule(ctxOf(admin), canc2.id, { date: FUTURE2, time: "08:00" });
    await S.cancel(ctxOf(admin), canc2.id, { reason: REASON });
    check((await S.del(ctxOf(admin), canc2.id)).success === true && (await (prisma as any)[K.model + "ScheduleChange"].count({ where: { [K.model + "Id"]: canc2.id } })) === 0, "a cancelled + rescheduled record can be deleted; its history goes with it");

    console.log(`\n[${K.name} 9] Cross-firm and cross-project safety`);
    await expectError(() => S.cancel(ctxOf(admin2), a.id, { reason: REASON }), (e) => e.statusCode === 404, "another firm cannot cancel (404)");
    await expectError(() => S.reschedule(ctxOf(admin2), a.id, { date: FUTURE, time: "09:00" }), (e) => e.statusCode === 404, "another firm cannot reschedule (404)");
    await expectError(() => S.held(ctxOf(tlOther), h.id, {}), (e) => e.statusCode === 404, "another team's lead cannot mark held (404)");
    check((await (prisma as any)[K.model].findUnique({ where: { id: a.id } })).status === "scheduled", "none of those attempts changed the record");
  }

  console.log("\n================ COUNTS ================");
  const empty = await getEventCounts(ctxOf(admin), PE.id);
  check(empty.meetings!.held === 0 && empty.meetings!.scheduled === 0 && empty.siteVisits!.held === 0 && empty.siteReports === 0, "a project with none: all zeros (not null, not an error)");
  const c = await getEventCounts(ctxOf(admin), P1.id);
  const dbCount = (model: string, status: string) => (prisma as any)[model].count({ where: { projectId: P1.id, status } });
  check(c.meetings!.held === (await dbCount("meeting", "held")) && c.meetings!.scheduled === (await dbCount("meeting", "scheduled")) && c.meetings!.cancelled === (await dbCount("meeting", "cancelled")), `meeting counts match the database (held ${c.meetings!.held}, scheduled ${c.meetings!.scheduled}, cancelled ${c.meetings!.cancelled})`);
  check(c.siteVisits!.held === (await dbCount("siteVisit", "held")) && c.siteVisits!.scheduled === (await dbCount("siteVisit", "scheduled")), "site visit counts match the database");
  check(c.meetings!.held >= 1 && c.meetings!.scheduled >= 1 && c.meetings!.cancelled >= 0, "held and scheduled are reported separately");
  check(c.meetings!.overdue === (await (prisma as any).meeting.count({ where: { projectId: P1.id, status: "scheduled", startsAt: { lt: new Date() } } })), "overdue = scheduled records whose time has passed (and they are part of 'scheduled')");
  check(c.meetings!.overdue <= c.meetings!.scheduled, "overdue never exceeds scheduled");
  check((await getEventCounts(ctxOf(accounts), P1.id)).meetings!.held === c.meetings!.held, "accounts get the counts (counts only)");
  check((await getEventCounts(ctxOf(s1), P1.id)).meetings!.held === c.meetings!.held, "a staff member of the project gets the counts");
  await expectError(() => getEventCounts(ctxOf(sOut), P1.id), (e) => e.statusCode === 404, "a staff member of another project: 404");
  await expectError(() => getEventCounts(ctxOf(tlOther), P1.id), (e) => e.statusCode === 404, "another team's lead: 404");
  await expectError(() => getEventCounts(ctxOf(admin2), P1.id), (e) => e.statusCode === 404, "another firm: 404");
  check((await getEventCounts(ctxOf(tlOther))).meetings!.held === 0 && (await getEventCounts(ctxOf(sOut))).meetings!.scheduled === 0, "firm-wide counts only cover the caller's own projects");
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ["DASHBOARD", "PROJECTS"] } });
  const off = await getEventCounts(ctxOf(admin), P1.id);
  check(off.meetings === null && off.siteVisits === null && off.siteReports === null, "feature flags off: counts are null (the UI shows nothing)");
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ["DASHBOARD", "PROJECTS", "MEETINGS", "SITE_REPORTS"] } });
  const only = await getEventCounts(ctxOf(admin), P1.id);
  check(only.meetings !== null && only.siteVisits !== null, "flags back on: counts return");

  console.log("\n================ SITE REPORTS ================");
  const visit = await V.createSiteVisit(ctxOf(admin), P1.id, { purpose: "Report visit", date: PAST, time: "10:00" });
  const r1 = await R.createSiteReport(ctxOf(s1), P1.id, { date: PAST, workCompleted: "Footing done", workersPresent: 6, siteVisitId: visit.id });
  check(r1.reportedById === s1.id && r1.siteVisitId === visit.id && r1.canManage === true, "a staff member of the project creates a report (optionally linked to a visit)");
  const lone = await R.createSiteReport(ctxOf(admin), P1.id, { date: PAST, workCompleted: "General progress" });
  check(lone.siteVisitId === null, "a report without a visit is fine (separate record)");
  await expectError(() => R.createSiteReport(ctxOf(sOut), P1.id, { date: PAST, workCompleted: "x" }), (e) => e.statusCode === 404, "staff of another project cannot create (404)");
  await expectError(() => R.createSiteReport(ctxOf(accounts), P1.id, { date: PAST, workCompleted: "x" }), (e) => e.statusCode === 403, "accounts cannot create (403)");
  await expectError(() => R.createSiteReport(ctxOf(tlOther), P1.id, { date: PAST, workCompleted: "x" }), (e) => e.statusCode === 404, "another team's lead cannot create (404)");
  await expectError(() => R.createSiteReport(ctxOf(s1), P1.id, { date: PAST, workCompleted: " " }), (e) => e.statusCode === 422, "blank report: 422");
  await expectError(() => R.createSiteReport(ctxOf(s1), P1.id, { date: PAST, workCompleted: "x", workersPresent: -2 }), (e) => e.statusCode === 422, "negative workers: 422");
  const v2 = await V.createSiteVisit(ctxOf(admin), PE.id, { purpose: "Other project visit", date: PAST, time: "10:00" });
  await expectError(() => R.createSiteReport(ctxOf(s1), P1.id, { date: PAST, workCompleted: "x", siteVisitId: v2.id }), (e) => e.statusCode === 422, "linking to a visit of ANOTHER project: 422");
  check((await R.updateSiteReport(ctxOf(s1), r1.id, { workCompleted: "Footing and columns done" })).workCompleted === "Footing and columns done", "staff edit their OWN report");
  await expectError(() => R.updateSiteReport(ctxOf(s2), r1.id, { workCompleted: "hijack" }), (e) => e.statusCode === 403, "staff cannot edit a colleague's report (403)");
  check((await R.updateSiteReport(ctxOf(tl), r1.id, { weather: "Rain" })).weather === "Rain", "the team lead can edit any report on their project");
  await expectError(() => R.updateSiteReport(ctxOf(tlOther), r1.id, {}), (e) => e.statusCode === 404, "another team's lead: 404");
  check((await R.listSiteReports(ctxOf(s2), { projectId: P1.id })).length === 2, "staff of the project see its reports");
  check((await R.listSiteReports(ctxOf(sOut), {})).length === 0, "staff of another project see none");
  await expectError(() => R.listSiteReports(ctxOf(accounts), {}), (e) => e.statusCode === 403, "accounts: no report lists");
  check((await R.listSiteReports(ctxOf(admin), { siteVisitId: visit.id })).length === 1, "reports can be filtered by visit");
  await expectError(() => V.deleteSiteVisit(ctxOf(admin), visit.id), (e) => e.statusCode === 409, "a visit with reports cannot be deleted (409)");
  await expectError(() => R.deleteSiteReport(ctxOf(s2), r1.id), (e) => e.statusCode === 403, "staff cannot delete a colleague's report (403)");
  check((await R.deleteSiteReport(ctxOf(s1), r1.id)).success === true, "staff delete their own report");
  const dl = await prisma.activityLog.findFirst({ where: { entityId: r1.id, action: "deleted" } });
  check(!!dl && (dl.metadata as any)?.snapshot?.id === r1.id, "report deletion is in the activity log with a snapshot");
  check((await getEventCounts(ctxOf(admin), P1.id)).siteReports === 1, "report count reflects the database");

  console.log("\n================ PROJECT HOOKS ================");
  const { project: PC } = await mkProject(F.id, tl.id, [s1.id]);
  const sched = await M.createMeeting(ctxOf(admin), PC.id, { title: "Will be auto-cancelled", mode: "phone", date: FUTURE, time: "10:00" });
  const sv = await V.createSiteVisit(ctxOf(admin), PC.id, { purpose: "Auto-cancelled visit", date: FUTURE, time: "10:00" });
  const done = await M.createMeeting(ctxOf(admin), PC.id, { title: "Already held", mode: "phone", date: PAST, time: "10:00" });
  await M.markMeetingHeld(ctxOf(admin), done.id, {});
  await expectError(() => deleteProject(ctxOf(admin), PC.id), (e) => /meetings, site visits or site reports/.test(e.message), "a project with meetings / visits cannot be hard-deleted");
  await cancelProject(ctxOf(admin), PC.id, "Client withdrew from the project entirely");
  const afterM = await prisma.meeting.findUnique({ where: { id: sched.id } });
  const afterV = await prisma.siteVisit.findUnique({ where: { id: sv.id } });
  check(afterM!.status === "cancelled" && /^Project cancelled: Client withdrew/.test(afterM!.cancelReason!) && afterM!.cancelledById === admin.id, "cancelling the project auto-cancels its scheduled meeting (reason prefixed)");
  check(afterV!.status === "cancelled", "...and its scheduled site visit");
  check((await prisma.meeting.findUnique({ where: { id: done.id } }))!.status === "held", "a HELD meeting is left alone");
  check((await getEventCounts(ctxOf(admin), PC.id)).meetings!.scheduled === 0, "no scheduled count lingers on the cancelled project");
  await expectError(() => M.createMeeting(ctxOf(admin), PC.id, { title: "x", mode: "phone", date: FUTURE, time: "10:00" }), (e) => e.statusCode === 409 && e.code === "PROJECT_CANCELLED", "nothing can be scheduled on a cancelled project (409)");
  await expectError(() => V.createSiteVisit(ctxOf(admin), PC.id, { purpose: "x", date: FUTURE, time: "10:00" }), (e) => e.statusCode === 409, "...nor a site visit (409)");
  await expectError(() => R.createSiteReport(ctxOf(admin), PC.id, { date: PAST, workCompleted: "x" }), (e) => e.statusCode === 409, "...nor a site report (409)");
  const { project: PD } = await mkProject(F.id, tl.id, []);
  await mkTask(F.id, PD.id, null, "todo");
  check(!!(await deleteProject(ctxOf(admin), PD.id)), "a project with none of these (and no work sessions) can still be deleted");

  console.log("\n================ TENANT ISOLATION ================");
  const q = await M.createMeeting(ctxOf(admin2), Q.id, { title: "Firm B meeting", mode: "phone", date: FUTURE, time: "10:00" });
  check(!(await M.listMeetings(ctxOf(admin), {})).some((r: any) => r.id === q.id), "firm A's admin never lists firm B's meeting");
  await expectError(() => M.getMeeting(ctxOf(admin), q.id), (e) => e.statusCode === 404, "firm A cannot read it (404)");
  await expectError(() => M.deleteMeeting(ctxOf(admin), q.id), (e) => e.statusCode === 404, "firm A cannot delete it (404)");
  check((await getEventCounts(ctxOf(admin2), Q.id)).meetings!.scheduled === 1, "firm B's counts are its own");
  const cross = await prisma.$queryRawUnsafe<any[]>(`SELECT count(*)::int n FROM "Meeting" WHERE "firmId" <> "firmId"`);
  check(cross[0].n === 0, "(sanity) no row is inconsistent");

  console.log("\n================ HTTP ROUTES ================");
  const call = async (handler: any, userId: string, url: string, method: string, body?: unknown, params: any = {}) => {
    const res = await handler(new Request(url, { method, headers: { "content-type": "application/json", "x-test-user-id": userId }, body: body === undefined ? undefined : JSON.stringify(body) }), { params: Promise.resolve(params) });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  const created = await call(meetingsPost, tl.id, "http://x/api", "POST", { title: "Via API", mode: "teams", date: FUTURE, time: "09:00" }, { projectId: P1.id });
  check(created.status === 201 && created.body.status === "scheduled", "POST /projects/{id}/meetings: 201");
  check((await call(meetingsPost, s1.id, "http://x/api", "POST", { title: "x", mode: "teams", date: FUTURE, time: "09:00" }, { projectId: P1.id })).status === 201, "staff of the project POST: 201 (meetings, owner decision 2026-12-10)");
  check((await call(meetingsPost, sOut.id, "http://x/api", "POST", { title: "x", mode: "teams", date: FUTURE, time: "09:00" }, { projectId: P1.id })).status === 403, "staff of another project POST: 403 (not in their scope)");
  check((await call(meetingsPost, tlOther.id, "http://x/api", "POST", { title: "x", mode: "teams", date: FUTURE, time: "09:00" }, { projectId: P1.id })).status === 403, "another team's lead POST: 403");
  check((await call(meetingsPost, tl.id, "http://x/api", "POST", { title: "", mode: "teams", date: FUTURE, time: "09:00" }, { projectId: P1.id })).status === 422, "invalid body: 422");
  check((await call(reschedulePost, tl.id, "http://x/api", "POST", { date: FUTURE2, time: "09:00" }, { id: created.body.id })).status === 200, "POST /meetings/{id}/reschedule: 200");
  const again = await call(reschedulePost, tl.id, "http://x/api", "POST", { date: FUTURE2, time: "09:00" }, { id: created.body.id });
  check(again.status === 422, "an unchanged reschedule: 422");
  check((await call(meetingDelete, tl.id, "http://x/api", "DELETE", undefined, { id: created.body.id })).status === 403, "DELETE by a team lead: 403");
  const delRes = await call(meetingDelete, admin.id, "http://x/api", "DELETE", undefined, { id: created.body.id });
  check(delRes.status === 409, "DELETE of a rescheduled scheduled record: 409 (cancel it instead)");
  check(/rescheduled.*cancel it instead of deleting it/.test(delRes.body.error), `the user-facing message reaches the client unmasked (got: ${delRes.body.error})`);
  const staffDel = await call(meetingDelete, s1.id, "http://x/api", "DELETE", undefined, { id: created.body.id });
  check(staffDel.status === 403 && /only an Admin can permanently delete/.test(staffDel.body.error), "the 403 delete message is unmasked too");
  check((await call(visitsGet, s1.id, "http://x/api/v1/site-visits", "GET")).status === 200, "GET /site-visits as staff: 200 (own projects)");
  check((await call(visitsGet, accounts.id, "http://x/api/v1/site-visits", "GET")).status === 403, "GET /site-visits as accounts: 403");
  // a FRESH firm (the feature flags are cached in-process for 30 s per firm) with the flags off
  const F3 = await mkFirm();
  const admin3 = await mkUser(F3.id, "admin");
  const flagOff = await call(visitsGet, admin3.id, "http://x/api/v1/site-visits", "GET");
  check(flagOff.status === 403 || flagOff.status === 404, `feature flag off: the route refuses (${flagOff.status})`);
  const flagOffMeet = await call(meetingsPost, admin3.id, "http://x/api", "POST", { title: "x", mode: "phone", date: FUTURE, time: "10:00" }, { projectId: (await mkProject(F3.id, null, [])).project.id });
  check(flagOffMeet.status === 403 || flagOffMeet.status === 404, `...also for meetings (${flagOffMeet.status})`);

  void uid;
  const failed = summary("meetings / site visits services");
  await prisma.$disconnect();
  process.exit(failed ? 1 : 0);
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
