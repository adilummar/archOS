process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Staff dashboard: project creation is forbidden for Staff (service + both API routes), Admin / Team Lead still pass the
 * role gate, and the hero timers' data source (staff workspace aggregate) is server-backed and rule-correct.
 * Disposable-DB only (see test_ws_kit.ts).
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, mkProject, mkTask, mkOpenSession, minutesAgo } from "./test_ws_kit";
import * as Proj from "./src/services/project.service";
import * as Att from "./src/services/attendance.service";
import * as Tasks from "./src/services/task.service";
import { getStaffWorkspaceData } from "./src/services/staff-workspace.service";
import { POST as projectsPost } from "./src/app/api/v1/projects/route";
import { POST as instantiatePost } from "./src/app/api/v1/projects/instantiate/route";
import { POST as tasksPost } from "./src/app/api/v1/tasks/route";
import { POST as startPost } from "./src/app/api/v1/tasks/[taskId]/start/route";
import * as StaffSvc from "./src/services/staff.service";
import { getAttendanceHistory } from "./src/services/attendance.service";

const startViaApi = async (userId: string, taskId: string) => {
  const res = await startPost(new Request("http://localhost/api", { method: "POST", headers: { "content-type": "application/json", "x-test-user-id": userId }, body: "{}" }), { params: Promise.resolve({ taskId }) });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
const callRoute = async (handler: (req: Request) => Promise<Response>, userId: string, body: unknown) => {
  const res = await handler(new Request("http://localhost/api", { method: "POST", headers: { "content-type": "application/json", "x-test-user-id": userId }, body: JSON.stringify(body) }));
  return res.status;
};

async function main() {
  const F = await mkFirm();
  const admin = await mkUser(F.id, "admin");
  const tl = await mkUser(F.id, "team_lead");
  const staff = await mkUser(F.id, "staff");
  const payload = { name: "Hacked Project", templateId: "x", categoryId: "x" };

  console.log("\n[1] Project creation is forbidden for Staff (server-side)");
  await expectError(() => Proj.instantiateProjectFromTemplate(ctxOf(staff), payload as any), (e) => e.statusCode === 403, "service: staff gets a 403 error");
  check((await callRoute(projectsPost, staff.id, payload)) === 403, "POST /api/v1/projects as staff -> 403");
  check((await callRoute(projectsPost, staff.id, {})) === 403, "POST /api/v1/projects as staff with an EMPTY body -> 403 (not a validation 400)");
  check((await callRoute(instantiatePost, staff.id, payload)) === 403, "POST /api/v1/projects/instantiate as staff -> 403");
  check((await callRoute(instantiatePost, staff.id, {})) === 403, "POST /api/v1/projects/instantiate as staff with an EMPTY body -> 403");
  check((await prisma.project.count({ where: { firmId: F.id } })) === 0, "no project was created by any staff attempt");

  console.log("\n[2] Admin and Team Lead creation rules unchanged (pass the role gate, template rules still apply)");
  for (const u of [admin, tl]) {
    check((await callRoute(projectsPost, u.id, {})) === 400, `${u.role}: empty body still fails validation (400, category required), not 403`);
    check((await callRoute(projectsPost, u.id, { categoryId: "c" })) === 400, `${u.role}: template still mandatory (400)`);
    const st = await callRoute(instantiatePost, u.id, payload);
    check(st !== 403, `${u.role}: instantiate is not forbidden (status ${st})`);
  }

  console.log("\n[2b] Task creation: Staff 403 through the API, Admin / Team Lead not forbidden");
  const tProj = (await mkProject(F.id, tl.id, [staff.id])).project;
  const taskBody = { projectId: tProj.id, title: "Sneaky task", assigneeId: staff.id };
  check((await callRoute(tasksPost, staff.id, taskBody)) === 403, "POST /api/v1/tasks as staff -> 403");
  check((await prisma.task.count({ where: { firmId: F.id, title: "Sneaky task" } })) === 0, "no task was created by the staff attempt");
  for (const u of [admin, tl]) {
    const st = await callRoute(tasksPost, u.id, taskBody);
    check(st === 201 || st === 400 || st === 422, `${u.role}: task creation is not forbidden (status ${st})`);
  }

  console.log("\n[3] Hero timers data: workday vs task timer are separate and server-backed");
  const { project } = await mkProject(F.id, tl.id, [staff.id]);
  const t1 = await mkTask(F.id, project.id, staff.id, "todo");
  const t2 = await mkTask(F.id, project.id, staff.id, "todo");
  const sCtx = ctxOf(staff);
  let ws: any = await getStaffWorkspaceData(sCtx);
  check(ws.workday.status === "not_checked_in" && ws.activeTaskSession === null, "before check-in: Not Checked In, No active task");
  await Att.checkIn(sCtx, {});
  ws = await getStaffWorkspaceData(sCtx);
  check(ws.workday.status === "working" && !!ws.workday.checkInTime && !!ws.workday.attendanceSessionId, "after check-in: Working with a check-in time and session id");
  check(ws.activeTaskSession === null, "check-in does NOT start a task (no active task session)");
  check(ws.assignedTasks.some((t: any) => t.id === t1.id && t.isEligibleToStart), "assigned task is listed as eligible but not started");
  await Tasks.startTask(sCtx, t1.id);
  ws = await getStaffWorkspaceData(sCtx);
  check(ws.activeTaskSession?.taskId === t1.id && ws.activeTaskSession.elapsedSeconds >= 0 && ws.activeTaskSession.elapsedSeconds < 30, "explicit start: active task timer from TaskWorkSession");
  // The task timer comes from the session start, not from the workday: backdate the session by 20 minutes (setup only).
  await prisma.$transaction([
    prisma.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`),
    prisma.$executeRawUnsafe(`UPDATE "TaskWorkSession" SET "startedAt" = (now() at time zone 'utc') - interval '20 minutes' WHERE "userId" = '${staff.id}' AND "endedAt" IS NULL`),
  ]);
  ws = await getStaffWorkspaceData(sCtx);
  check(Math.abs(ws.activeTaskSession.elapsedSeconds - 1200) < 15, `task elapsed (${ws.activeTaskSession?.elapsedSeconds}s) derives from the session start, not the workday`);
  check(ws.workday.accumulatedWorkSeconds < 120, "workday timer is independent of the task timer");
  const sid = ws.workday.attendanceSessionId;
  await Att.startBreak(sCtx, sid);
  ws = await getStaffWorkspaceData(sCtx);
  check(ws.workday.status === "on_break" && ws.activeTaskSession === null, "break: status On Break and the task session is closed");
  await Att.endBreak(sCtx, sid);
  ws = await getStaffWorkspaceData(sCtx);
  check(ws.workday.status === "working" && ws.activeTaskSession === null, "end break: back to Working, previous task NOT resumed");
  await Tasks.startTask(sCtx, t2.id);
  await Att.checkOut(sCtx, sid);
  ws = await getStaffWorkspaceData(sCtx);
  check(ws.workday.status === "checked_out" && ws.activeTaskSession === null && !!ws.workday.checkOutTime, "checkout: Checked Out and the active session is closed");
  check((await prisma.taskWorkSession.count({ where: { userId: staff.id, endedAt: null } })) === 0, "no open work session after checkout");

  console.log("\n[4] A stale open session is not presented as a running timer");
  const s2 = await mkUser(F.id, "staff");
  const { project: p2 } = await mkProject(F.id, tl.id, [s2.id]);
  const t3 = await mkTask(F.id, p2.id, s2.id, "in_progress");
  await mkOpenSession(F.id, t3.id, s2.id, new Date(Date.now() - 3 * 86_400_000));
  const ws2: any = await getStaffWorkspaceData(ctxOf(s2));
  check(ws2.activeTaskSession?.isStale === true || ws2.activeTaskSession === null, "stale session is flagged (isStale) and not a live timer");
  void minutesAgo;

  console.log("\n[5] Server-side start guard: no task start during a break or after checkout (any entry point)");
  const g = await mkUser(F.id, "staff");
  const { project: gp } = await mkProject(F.id, tl.id, [g.id]);
  const g1 = await mkTask(F.id, gp.id, g.id, "todo");
  const g2 = await mkTask(F.id, gp.id, g.id, "todo");
  const g3 = await mkTask(F.id, gp.id, g.id, "todo");
  const gCtx = ctxOf(g);
  const open = () => prisma.taskWorkSession.count({ where: { userId: g.id, endedAt: null } });
  check((await startViaApi(g.id, g1.id)).status === 200 && (await open()) === 1, "start while NOT checked in (no attendance record) is unaffected: 200");
  await Att.checkIn(gCtx, {});
  const gSid = (await prisma.attendanceSession.findFirst({ where: { userId: g.id } }))!.id;
  const w = await startViaApi(g.id, g2.id);
  check(w.status === 200 && (await open()) === 1, "start while WORKING: 200 and still exactly one open session (switch closes the previous one)");
  await Att.startBreak(gCtx, gSid);
  check((await open()) === 0, "break closed the active session");
  const onBreakApi = await startViaApi(g.id, g1.id);
  check(onBreakApi.status === 409 && /break/i.test(onBreakApi.body.error), "direct API start during a break -> 409 with an actionable message");
  await expectError(() => Tasks.startTask(gCtx, g1.id), (e) => e.statusCode === 409 && e.code === "ON_BREAK", "service start during a break -> 409 ON_BREAK");
  await expectError(() => Att.switchTask(gCtx, { projectId: gp.id, taskId: g1.id }), (e) => !!e, "switch endpoint during a break is refused too");
  check((await open()) === 0, "no session was opened by any rejected attempt");
  await Att.endBreak(gCtx, gSid);
  check((await open()) === 0, "ending the break does NOT resume a task");
  check((await startViaApi(g.id, g3.id)).status === 200 && (await open()) === 1, "after ending the break an explicit start works");
  await Att.checkOut(gCtx, gSid);
  check((await open()) === 0, "checkout closed the session");
  const afterCo = await startViaApi(g.id, g1.id);
  check(afterCo.status === 409 && /checked out/i.test(afterCo.body.error), "direct API start after checkout -> 409 with an actionable message");
  await expectError(() => Tasks.startTask(gCtx, g1.id), (e) => e.statusCode === 409 && e.code === "WORKDAY_CHECKED_OUT", "service start after checkout -> 409 WORKDAY_CHECKED_OUT");
  check((await open()) === 0, "still no open session after the rejected start");

  console.log("\n[6] D2: Staff see no colleague attendance/availability; Admin and Team Lead keep their views");
  const colleague = await mkUser(F.id, "staff");
  const { project: cp } = await mkProject(F.id, tl.id, [colleague.id, g.id]);
  void cp;
  await Att.checkIn(ctxOf(colleague), {});
  const staffView: any[] = await StaffSvc.getStaffWithAttendance(gCtx, F.id);
  const cRow = staffView.find((r) => r.id === colleague.id);
  check(!!cRow && cRow.name === colleague.name, "staff directory still lists the colleague's basic info (name)");
  check((cRow.attendanceSessions ?? []).length === 0 && cRow.availability === undefined && (cRow.assignedTasks ?? []).length === 0 && !cRow.todayApprovedLeave && !cRow.passwordHash, "staff row has NO attendance, availability, leave or task data");
  const adminView: any[] = await StaffSvc.getStaffWithAttendance(ctxOf(admin), F.id);
  check((adminView.find((r) => r.id === colleague.id)?.attendanceSessions ?? []).length === 1, "admin still sees the colleague's attendance");
  const tlView: any[] = await StaffSvc.getTeamLeadStaffWithAttendance(ctxOf(tl), tl.id);
  check((tlView.find((r) => r.id === colleague.id)?.attendanceSessions ?? []).length === 1, "team lead still sees attendance for their projects' staff");
  await expectError(() => getAttendanceHistory(gCtx, colleague.id), (e) => e.code === "NOT_FOUND", "staff cannot read a colleague's attendance history");
}

main()
  .catch((e) => { console.error("SUITE ERROR:", e); process.exitCode = 2; })
  .finally(async () => {
    const failed = summary("staff dashboard hero + project creation guard");
    await prisma.$disconnect();
    if (failed) process.exitCode = 1;
  });
