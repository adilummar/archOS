process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Role scoping of everything the Staff "My Work" panel reads, through the REAL API routes: a staff member only ever receives their own
 * tasks, time, attendance, leave and workspace; a colleague's data is refused or absent; meeting expense notes are never in the payload;
 * a removed member (inactive membership) loses the project but keeps the tasks still assigned to them; a disabled feature returns nothing.
 * Disposable-DB only. Run: node run_db_test.cjs test_my_work_scope.ts
 */
import { prisma, check, summary, ctxOf, mkFirm, mkUser, mkProject, mkTask } from "./test_ws_kit";
import * as M from "./src/services/meeting.service";
import * as V from "./src/services/sitevisit.service";
import { getTodayInTimezone } from "./src/lib/timezone";
import { GET as tasksGet } from "./src/app/api/v1/tasks/route";
import { GET as statsGet } from "./src/app/api/v1/staff/[id]/project-stats/route";
import { GET as leaveGet } from "./src/app/api/v1/leave/route";
import { GET as historyGet } from "./src/app/api/v1/attendance/history/route";
import { GET as workspaceGet } from "./src/app/api/v1/staff-workspace/route";
import { GET as meetingsGet } from "./src/app/api/v1/meetings/route";
import { GET as visitsGet } from "./src/app/api/v1/site-visits/route";
import { GET as projectsGet } from "./src/app/api/v1/projects/route";
import { GET as revisionsGet } from "./src/app/api/v1/client-revisions/route";

const SECRET = "Taxi 450 and client lunch 1800";
const TODAY = getTodayInTimezone("Asia/Kolkata");
const FUTURE = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);

async function main() {
  const F = await mkFirm();
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ["DASHBOARD", "PROJECTS", "TASKS", "STAFF", "ATTENDANCE", "MEETINGS", "SITE_REPORTS"] } });
  const admin = await mkUser(F.id, "admin");
  const lead = await mkUser(F.id, "team_lead");
  const me = await mkUser(F.id, "staff");        // active member
  const mate = await mkUser(F.id, "staff");      // colleague on the same project
  const gone = await mkUser(F.id, "staff");      // removed from the project, one task still assigned
  const { project: P1 } = await mkProject(F.id, lead.id, [me.id, mate.id, gone.id]);
  const { project: P2 } = await mkProject(F.id, lead.id, [mate.id]); // a project I am NOT on
  const tMe = await mkTask(F.id, P1.id, me.id, "todo");
  const tMate = await mkTask(F.id, P1.id, mate.id, "todo");
  const tMate2 = await mkTask(F.id, P2.id, mate.id, "in_progress");
  const tGone = await mkTask(F.id, P1.id, gone.id, "in_progress");
  const tNone = await mkTask(F.id, P1.id, null, "todo");
  await prisma.projectStaff.update({ where: { projectId_userId: { projectId: P1.id, userId: gone.id } }, data: { status: "inactive", deactivatedAt: new Date() } });
  // attendance and leave of both
  await prisma.attendanceSession.create({ data: { id: "att_me_" + Date.now().toString(36), firmId: F.id, userId: me.id, date: TODAY, status: "checked_out", checkInTime: new Date(), totalWorkMinutes: 120 } });
  await prisma.attendanceSession.create({ data: { id: "att_mate_" + Date.now().toString(36), firmId: F.id, userId: mate.id, date: TODAY, status: "checked_out", checkInTime: new Date(), totalWorkMinutes: 999 } });
  await prisma.leaveRequest.create({ data: { id: "lv_me_" + Date.now().toString(36), firmId: F.id, userId: me.id, type: "annual", startDate: FUTURE, endDate: FUTURE, days: 1, status: "approved" } });
  await prisma.leaveRequest.create({ data: { id: "lv_mate_" + Date.now().toString(36), firmId: F.id, userId: mate.id, type: "sick", startDate: FUTURE, endDate: FUTURE, days: 1, status: "approved" } });
  // events on P1 (me invited to one, mate to another) and on P2; expense note on a held meeting
  const mine = await M.createMeeting(ctxOf(admin), P1.id, { title: "My review", mode: "in_person", date: FUTURE, time: "10:00", attendeeIds: [me.id] });
  await M.createMeeting(ctxOf(admin), P1.id, { title: "Mate review", mode: "in_person", date: FUTURE, time: "11:00", attendeeIds: [mate.id] });
  await M.createMeeting(ctxOf(admin), P2.id, { title: "Other project meeting", mode: "in_person", date: FUTURE, time: "12:00", attendeeIds: [mate.id] });
  const held = await M.createMeeting(ctxOf(admin), P1.id, { title: "Held with expenses", mode: "in_person", date: TODAY, time: "08:00", attendeeIds: [me.id] });
  await M.markMeetingHeld(ctxOf(admin), held.id, {});
  await M.amendMeetingNotes(ctxOf(admin), held.id, { expenseNote: SECRET });
  await V.createSiteVisit(ctxOf(admin), P1.id, { purpose: "My visit", date: FUTURE, time: "09:00", attendeeIds: [me.id] });

  const call = async (handler: any, userId: string, url = "http://x/api", params?: any) => {
    const res = await handler(new Request(url, { headers: { "x-test-user-id": userId } }), params ? { params: Promise.resolve(params) } : undefined);
    const text = await res.text();
    let body: any = null; try { body = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, text, body };
  };
  const arr = (b: any): any[] => (Array.isArray(b) ? b : b?.data ?? []);

  console.log("\n[1] my task list: only my own tasks");
  let r = await call(tasksGet, me.id);
  let ids = arr(r.body).map((t: any) => t.id);
  check(r.status === 200 && ids.includes(tMe.id), "my task is there");
  check(!ids.includes(tMate.id) && !ids.includes(tMate2.id) && !ids.includes(tGone.id) && !ids.includes(tNone.id), "a colleague's tasks, a task of a project I am not on and an unassigned task are NOT in my list");
  check(ids.length === 1, "exactly my own task");

  console.log("\n[2] my project stats: self only");
  r = await call(statsGet, me.id, "http://x/api", { id: me.id });
  const sp = (r.body?.projects ?? []).map((p: any) => p.projectId);
  check(r.status === 200 && sp.includes(P1.id) && !sp.includes(P2.id), "my stats list my project and not the one I am not on");
  const row = r.body.projects.find((p: any) => p.projectId === P1.id);
  check(row.myTasks === 1 && row.projectTasks === 4, `my open tasks vs project tasks are counts only (mine ${row.myTasks} of ${row.projectTasks})`);
  r = await call(statsGet, me.id, "http://x/api", { id: mate.id });
  check(r.status === 404 && !r.text.includes(P2.id), "a colleague's stats: 404, nothing leaked");
  r = await call(statsGet, me.id, "http://x/api", { id: lead.id });
  check(r.status === 404, "the team lead's stats: 404");

  console.log("\n[3] my attendance history and leave: only mine");
  r = await call(historyGet, me.id, `http://x/api?userId=${me.id}`);
  check(r.status === 200 && arr(r.body).every((s: any) => s.userId === me.id) && arr(r.body).length >= 1, "history of myself works");
  check(JSON.stringify(r.body).includes("120") && !JSON.stringify(r.body).includes("999"), "it carries my minutes and not my colleague's");
  r = await call(historyGet, me.id, `http://x/api?userId=${mate.id}`);
  check(r.status === 404 && !r.text.includes("999"), "a colleague's history: 404");
  r = await call(leaveGet, me.id);
  check(r.status === 200 && arr(r.body).length === 1 && arr(r.body).every((l: any) => l.userId === me.id), "leave: only my own request");

  console.log("\n[4] workspace payload: only mine");
  r = await call(workspaceGet, me.id);
  const wsTasks = (r.body?.assignedTasks ?? []).map((t: any) => t.id);
  check(r.status === 200 && wsTasks.includes(tMe.id) && !wsTasks.includes(tMate.id) && !wsTasks.includes(tGone.id), "workspace queue: my task only");

  console.log("\n[5] meetings and visits: my projects only, no expense note");
  r = await call(meetingsGet, me.id);
  const titles = arr(r.body).map((m: any) => m.title);
  check(r.status === 200 && titles.includes("My review") && titles.includes("Mate review"), "I see the meetings of my project (the panel then keeps only those where I am invited)");
  check(!titles.includes("Other project meeting"), "a meeting of a project I am not on is not in my list");
  check(!r.text.includes(SECRET) && !r.text.includes("expenseNote"), "no meeting expense note anywhere in my payload");
  const invited = arr(r.body).filter((m: any) => m.attendees.some((a: any) => a.userId === me.id)).map((m: any) => m.title);
  check(invited.includes("My review") && !invited.includes("Mate review"), "filtering to 'invited' keeps mine and drops my colleague's");
  r = await call(visitsGet, me.id);
  check(r.status === 200 && arr(r.body).map((v: any) => v.purpose).join() === "My visit", "site visits: my project's visit");
  r = await call(revisionsGet, me.id, "http://x/api?scope=mine");
  check(r.status === 200, "my client revisions endpoint answers for me (empty here)");
  r = await call(revisionsGet, me.id, "http://x/api?scope=queue");
  check(r.status !== 200 || (r.body?.items ?? r.body?.requests ?? []).length === 0, "the admin queue is not available to staff");

  console.log("\n[6] removed member: no project, but the task still assigned stays");
  r = await call(projectsGet, gone.id);
  check(!arr(r.body).map((p: any) => p.id).includes(P1.id), "the project is gone from their project list");
  r = await call(tasksGet, gone.id);
  ids = arr(r.body).map((t: any) => t.id);
  check(ids.length === 1 && ids[0] === tGone.id, "their task list holds only the task still assigned to them");
  r = await call(statsGet, gone.id, "http://x/api", { id: gone.id });
  // CHANGED DELIBERATELY (was: "their own stats still list the project"): a project the person was removed from yields no stats row at all,
  // so no project-wide task counts, meeting counts or time are returned for it.
  check(r.status === 200 && !r.body.projects.some((p: any) => p.projectId === P1.id) && !r.text.includes(P1.id), "their own stats do NOT list the project they left (no project-wide numbers)");
  r = await call(meetingsGet, gone.id);
  check(!arr(r.body).map((m: any) => m.title).includes("My review"), "no meetings of the project they left");
  r = await call(visitsGet, gone.id);
  check(arr(r.body).length === 0, "no site visits of the project they left");

  console.log("\n[7] a disabled feature returns nothing");
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ["DASHBOARD", "PROJECTS", "TASKS", "STAFF", "ATTENDANCE"] } });
  await new Promise((res) => setTimeout(res, 100));
  // the feature cache is 30 s per firm in a live server; this process reads it fresh on first use for a new firm id
  const F2 = await mkFirm();
  await prisma.firm.update({ where: { id: F2.id }, data: { enabledFeatures: ["DASHBOARD", "PROJECTS", "TASKS", "STAFF", "ATTENDANCE"] } });
  const s2 = await mkUser(F2.id, "staff");
  r = await call(meetingsGet, s2.id);
  check(r.status === 403, "MEETINGS off: the meetings endpoint answers 403 (the panel does not even ask)");
  r = await call(visitsGet, s2.id);
  check(r.status === 403, "SITE_REPORTS off: 403");

  summary("my work scope");
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
