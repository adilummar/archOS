/**
 * Site visit clash check (GET /api/v1/projects/{id}/site-visit-clashes): warn-only data for the visit drawer.
 * Covers: leave (approved / pending / rejected ignored), task deadlines on the firm-local day (done / approved ignored), other scheduled
 * meetings and site visits (cancelled ignored, the visit being edited excluded), role gate (Staff / Accounts 403, another team's lead 404),
 * other-project booking titles hidden from a Team Lead, firm isolation, bad date 422.
 * WRITES test rows: run only on a disposable DB (test_ws_kit refuses anything but archos_remed* / archos_cr_test) and with the owner's OK.
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, mkProject, mkTask } from "./test_ws_kit";
import { getSiteVisitClashes } from "./src/services/sitevisit-clash.service";
import * as V from "./src/services/sitevisit.service";
import * as M from "./src/services/meeting.service";
import { getTodayInTimezone, localTimeToUtc } from "./src/lib/timezone";

const addDays = (date: string, n: number) => new Date(new Date(date + "T00:00:00Z").getTime() + n * 86_400_000).toISOString().slice(0, 10);
const DAY = addDays(getTodayInTimezone("Asia/Kolkata"), 5);

async function main() {
  const F = await mkFirm();
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ["DASHBOARD", "PROJECTS", "TASKS", "STAFF", "MEETINGS", "SITE_REPORTS"], timezone: "Asia/Kolkata" } });
  const admin = await mkUser(F.id, "admin");
  const accounts = await mkUser(F.id, "accounts");
  const tl = await mkUser(F.id, "team_lead", "Lead One");
  const tlOther = await mkUser(F.id, "team_lead", "Lead Two");
  const sLeave = await mkUser(F.id, "staff", "Aziz Leave");
  const sPending = await mkUser(F.id, "staff", "Bina Pending");
  const sBusy = await mkUser(F.id, "staff", "Cyril Busy");
  const sFree = await mkUser(F.id, "staff", "Dana Free");
  const { project: P1 } = await mkProject(F.id, tl.id, [sLeave.id, sPending.id, sBusy.id, sFree.id]);
  const { project: P2 } = await mkProject(F.id, tlOther.id, [sBusy.id]);

  // Leave: approved for sLeave, pending for sPending, a rejected one for sFree (ignored).
  await prisma.leaveRequest.createMany({ data: [
    { firmId: F.id, userId: sLeave.id, startDate: addDays(DAY, -1), endDate: addDays(DAY, 1), status: "approved", type: "casual", days: 3, reason: "family" } as any,
    { firmId: F.id, userId: sPending.id, startDate: DAY, endDate: DAY, status: "pending", type: "casual", days: 1, reason: "x" } as any,
    { firmId: F.id, userId: sFree.id, startDate: DAY, endDate: DAY, status: "rejected", type: "casual", days: 1, reason: "x" } as any,
  ] });

  // Deadlines: sBusy has one open task due that day (late evening, firm-local) and one done task (ignored); sFree's task is due the next day.
  const t1 = await mkTask(F.id, P1.id, sBusy.id, "in_progress");
  const t2 = await mkTask(F.id, P1.id, sBusy.id, "done");
  const t3 = await mkTask(F.id, P1.id, sFree.id, "todo");
  await prisma.task.update({ where: { id: t1.id }, data: { dueDate: localTimeToUtc(DAY, "23:30", "Asia/Kolkata") } });
  await prisma.task.update({ where: { id: t2.id }, data: { dueDate: localTimeToUtc(DAY, "12:00", "Asia/Kolkata") } });
  await prisma.task.update({ where: { id: t3.id }, data: { dueDate: localTimeToUtc(addDays(DAY, 1), "00:30", "Asia/Kolkata") } });

  // Bookings: sBusy in a P2 meeting (title hidden from tl) and in a P1 site visit; a cancelled P1 visit (ignored); the edited visit (excluded).
  await M.createMeeting(ctxOf(admin), P2.id, { title: "Secret P2 meeting", mode: "in_person", date: DAY, time: "09:00", durationMinutes: 60, attendeeIds: [sBusy.id] });
  const other = await V.createSiteVisit(ctxOf(admin), P1.id, { purpose: "Column check", date: DAY, time: "14:00", attendeeIds: [sBusy.id] });
  const gone = await V.createSiteVisit(ctxOf(admin), P1.id, { purpose: "Dropped visit", date: DAY, time: "16:00", attendeeIds: [sFree.id] });
  await V.cancelSiteVisit(ctxOf(admin), gone.id, { reason: "Weather was too bad for the visit" });
  const editing = await V.createSiteVisit(ctxOf(admin), P1.id, { purpose: "Plinth check", date: DAY, time: "10:00", attendeeIds: [sFree.id] });

  // ── Admin view ──
  const a = await getSiteVisitClashes(ctxOf(admin), P1.id, { date: DAY, excludeId: editing.id });
  const by = (r: typeof a, id: string) => r.people.find((p) => p.userId === id);
  check(a.date === DAY, "returns the requested date");
  check(a.people.length === 5, `lists the lead and the 4 members (got ${a.people.length})`);
  check(by(a, sLeave.id)?.leave === "approved", "approved leave covering the day is reported");
  check(by(a, sPending.id)?.leave === "pending", "pending leave is reported as pending");
  check(by(a, sFree.id)?.leave === null, "rejected leave is ignored");
  check(by(a, sBusy.id)?.deadlines === 1, "one open task due that firm-local day (done task ignored)");
  check(by(a, sFree.id)?.deadlines === 0, "a task due just after midnight the next day is not counted");
  const busy = by(a, sBusy.id)?.bookings ?? [];
  check(busy.length === 2 && busy[0].time === "09:00" && busy[1].time === "14:00", "meeting + other site visit, sorted by time");
  check(busy[0].title === "Secret P2 meeting" && busy[1].title === "Column check", "Admin sees booking titles");
  check((by(a, sFree.id)?.bookings ?? []).length === 0, "the edited visit is excluded and the cancelled one ignored");
  check(!JSON.stringify(a).includes("family"), "leave reasons are never returned");
  const withSelf = await getSiteVisitClashes(ctxOf(admin), P1.id, { date: DAY });
  check((by(withSelf, sFree.id)?.bookings ?? []).length === 1, "without excludeId the visit itself counts as a booking");

  // ── Team Lead view ──
  const l = await getSiteVisitClashes(ctxOf(tl), P1.id, { date: DAY, excludeId: editing.id });
  const lb = by(l, sBusy.id)?.bookings ?? [];
  check(lb.length === 2 && lb[0].title === null && lb[1].title === "Column check", "a Team Lead does not see the title of another team's meeting");
  check(other.id !== editing.id, "sanity: distinct visits");

  // ── Gates ──
  await expectError(() => getSiteVisitClashes(ctxOf(sFree), P1.id, { date: DAY }), (e) => e.statusCode === 403, "Staff cannot run the clash check (403)");
  await expectError(() => getSiteVisitClashes(ctxOf(accounts), P1.id, { date: DAY }), (e) => e.statusCode === 403, "Accounts cannot run the clash check (403)");
  await expectError(() => getSiteVisitClashes(ctxOf(tlOther), P1.id, { date: DAY }), (e) => e.statusCode === 404, "another team's lead gets 404");
  await expectError(() => getSiteVisitClashes(ctxOf(admin), P1.id, { date: "2026-13-40" }), (e) => e.statusCode === 422, "an invalid date is 422");
  await expectError(() => getSiteVisitClashes(ctxOf(admin), P1.id, { date: null }), (e) => e.statusCode === 422, "a missing date is 422");
  const G = await mkFirm();
  const gAdmin = await mkUser(G.id, "admin");
  await expectError(() => getSiteVisitClashes(ctxOf(gAdmin), P1.id, { date: DAY }), (e) => e.statusCode === 404, "another firm's admin gets 404");

  summary("site visit clashes");
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
