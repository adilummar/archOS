process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Check-in WITH a task (owner decision: reverses the old D5 "check-in starts the workday only" rule).
 * One transaction: attendance + work interval + task work session (same coordinator as "Start task") + task time segment.
 * All-or-nothing, derived project, one open session per person, double-click / concurrent safe, tenant isolated, and the
 * existing stale-session / break / checkout rules still hold. Disposable-DB only (see test_ws_kit.ts).
 * Run (scratchpad runner, loads .env.local without printing it): node run_db_test.cjs test_checkin_with_task.ts
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, mkProject, mkTask, mkOpenSession, openSessions, daysAgo, uid } from "./test_ws_kit";
import * as Att from "./src/services/attendance.service";
import * as Tasks from "./src/services/task.service";
import { getStaffWorkTime, getTaskWorkTimes } from "./src/services/work-time.service";
import { POST as checkInPost } from "./src/app/api/v1/attendance/check-in/route";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const attCount = (userId: string) => prisma.attendanceSession.count({ where: { userId } });
const wsCount = (userId: string) => prisma.taskWorkSession.count({ where: { userId } });
const postCheckIn = (userId: string, body: unknown) =>
  checkInPost(new Request("http://localhost/api/v1/attendance/check-in", { method: "POST", headers: { "content-type": "application/json", "x-test-user-id": userId }, body: JSON.stringify(body) }), { params: Promise.resolve({}) } as any);

async function main() {
  const F = await mkFirm();
  const tl = await mkUser(F.id, "team_lead");
  const admin = await mkUser(F.id, "admin");
  const s = await mkUser(F.id, "staff");
  const { project: P1 } = await mkProject(F.id, tl.id, [s.id]);
  const { project: P2 } = await mkProject(F.id, tl.id, [s.id]);
  const tA = await mkTask(F.id, P1.id, s.id, "todo");
  const tB = await mkTask(F.id, P2.id, s.id, "todo");

  console.log("\n[1] Happy path: check-in + task start in one go, project derived from the task");
  const t0 = Date.now();
  // The client also sends a WRONG projectId (P2): it must be ignored, the project comes from the task (P1).
  const r = await Att.checkIn(ctxOf(s), { taskId: tA.id, projectId: P2.id });
  check(r?.status === "working" && r?.currentTaskId === tA.id && r?.currentProjectId === P1.id, "attendance working, currentTaskId = task, currentProjectId = the TASK's project (client projectId ignored)");
  check(r?.startedTask?.taskId === tA.id && r?.startedTask?.projectId === P1.id && !!r?.startedTask?.projectName, "response carries startedTask (task, project id and name) for the confirmation");
  const open1 = await openSessions(s.id);
  check(open1.length === 1 && open1[0].taskId === tA.id && open1[0].startEvent === "checkin" && open1[0].userId === s.id && open1[0].firmId === F.id, "exactly one open work session, on that task, startEvent checkin");
  const seg = await prisma.taskTimeSegment.findMany({ where: { sessionId: r!.id } });
  check(seg.length === 1 && seg[0].taskId === tA.id && seg[0].projectId === P1.id && seg[0].status === "active" && seg[0].endTime === null, "one active TaskTimeSegment with the derived project");
  check(seg[0].startTime.getTime() === open1[0].startedAt.getTime(), "segment and work session share the same start instant");
  check(Math.abs(open1[0].startedAt.getTime() - new Date(r!.checkInTime).getTime()) < 2000, "task timer starts at the check-in moment");
  check(r!.workIntervals.length === 1 && r!.workIntervals[0].status === "active", "one active work interval");
  const taskRow = await prisma.task.findUnique({ where: { id: tA.id } });
  check(taskRow!.status === "in_progress" && !!taskRow!.startedAt, "task moved to in_progress with startedAt");
  const logs = await prisma.activityLog.findMany({ where: { userId: s.id }, orderBy: { createdAt: "asc" } });
  check(logs.some((l) => l.entity === "attendance" && l.action === "checked_in" && l.projectId === P1.id && (l.metadata as any)?.taskId === tA.id), "activity log: checked_in carries the project and task");
  check(logs.some((l) => l.entity === "task" && l.action === "started" && (l.metadata as any)?.event === "checkin"), "activity log: task 'started' with event checkin (first-ever session of the task)");

  console.log("\n[2] Project and task time count from that moment (same source as Team Workload / project pages)");
  await sleep(1300);
  const wtAdmin = await getStaffWorkTime(ctxOf(admin));
  const mine = wtAdmin.users[s.id];
  check(!!mine && mine.current?.taskId === tA.id && mine.current?.projectId === P1.id && !!mine.current?.projectName, "admin: 'working now' = this task / project");
  const p1row = mine?.projects.find((p) => p.projectId === P1.id);
  check(!!p1row && p1row.seconds >= 1 && p1row.working === true, `admin: project time is already counting (${p1row?.seconds}s, working)`);
  const taskTimes = await getTaskWorkTimes(ctxOf(admin), { projectId: P1.id });
  check((taskTimes.byTask[tA.id] ?? 0) >= 1, "task time is counting");
  const wtTl = await getStaffWorkTime(ctxOf(tl));
  check(wtTl.users[s.id]?.current?.taskId === tA.id, "team lead of the project sees it");
  const tlOther = await mkUser(F.id, "team_lead");
  await mkProject(F.id, tlOther.id, []);
  check(!(await getStaffWorkTime(ctxOf(tlOther))).users[s.id], "a team lead of an unrelated project does NOT see this person's work");
  await expectError(() => getStaffWorkTime(ctxOf(s)), (e) => e.statusCode === 403, "staff cannot read work-time (403)");

  console.log("\n[3] Break / checkout stop the timer with the existing rules");
  const att1 = (await prisma.attendanceSession.findFirst({ where: { userId: s.id } }))!;
  await Att.startBreak(ctxOf(s), att1.id);
  check((await openSessions(s.id)).length === 0, "break closes the task session");
  await Att.endBreak(ctxOf(s), att1.id);
  check((await openSessions(s.id)).length === 0, "ending the break does NOT resume the task (existing rule)");
  await Tasks.startTask(ctxOf(s), tA.id);
  check((await openSessions(s.id)).length === 1, "explicit start after the break works");
  await Att.checkOut(ctxOf(s), att1.id);
  check((await openSessions(s.id)).length === 0, "checkout closes the task session");
  const segAfter = await prisma.taskTimeSegment.findMany({ where: { sessionId: att1.id } });
  check(segAfter.every((x) => x.endTime !== null), "no task segment is left open after checkout");

  console.log("\n[4] All-or-nothing: every task-step failure rolls back the WHOLE check-in");
  const other = await mkUser(F.id, "staff");
  const { project: PO } = await mkProject(F.id, tl.id, [other.id]);
  const foreignTask = await mkTask(F.id, PO.id, other.id, "todo"); // assigned to someone else
  const archived = await mkTask(F.id, P1.id, null, "todo");
  const completed = await mkTask(F.id, P1.id, null, "completed");
  const inReview = await mkTask(F.id, P1.id, null, "submitted_for_review");
  const { project: PC } = await mkProject(F.id, tl.id, []);
  const cancelledProjTask = await mkTask(F.id, PC.id, null, "todo");
  await prisma.project.update({ where: { id: PC.id }, data: { status: "cancelled" } });
  const cases: Array<[string, (u: any) => Promise<string>, number[]]> = [
    ["a task assigned to a colleague", async () => foreignTask.id, [403]],
    ["a task that does not exist", async () => "00000000-0000-4000-8000-000000000000", [404]],
    ["an archived task", async (u) => { const t = await mkTask(F.id, P1.id, u.id, "todo"); await prisma.task.update({ where: { id: t.id }, data: { isArchived: true } }); return t.id; }, [422]],
    ["a completed task", async (u) => (await mkTask(F.id, P1.id, u.id, "completed")).id, [422]],
    ["a task awaiting review", async (u) => (await mkTask(F.id, P1.id, u.id, "submitted_for_review")).id, [422]],
    ["a task of a cancelled project", async (u) => { const t = await mkTask(F.id, PC.id, u.id, "todo"); return t.id; }, [422]],
  ];
  void archived; void completed; void inReview; void cancelledProjTask;
  for (const [label, pick, statuses] of cases) {
    const u = await mkUser(F.id, "staff");
    await prisma.projectStaff.create({ data: { projectId: P1.id, userId: u.id, status: "active" } });
    const taskId = await pick(u);
    await expectError(() => Att.checkIn(ctxOf(u), { taskId }), (e) => statuses.includes(e.statusCode), `${label}: refused (${statuses.join("/")})`);
    check((await attCount(u.id)) === 0 && (await wsCount(u.id)) === 0 && (await prisma.taskTimeSegment.count({ where: { session: { userId: u.id } } })) === 0, `${label}: NO attendance row, interval, segment or work session was left behind`);
    check((await prisma.activityLog.count({ where: { userId: u.id } })) === 0, `${label}: no activity log either`);
    // and the person can still check in normally afterwards (the fallback "Check in without a task")
    const fb = await Att.checkIn(ctxOf(u), {});
    check(fb?.status === "working" && fb?.startedTask === null && (await wsCount(u.id)) === 0, `${label}: fallback check-in without a task works`);
  }
  const au = await mkUser(F.id, "staff");
  const adminTask = await mkTask(F.id, P1.id, s.id, "todo");
  await expectError(() => Att.checkIn(ctxOf(admin), { taskId: adminTask.id }), (e) => e.statusCode === 403, "admin cannot check in on a staff member's task (no start-on-behalf)");
  check((await attCount(admin.id)) === 0 && (await openSessions(s.id)).length === 0, "admin refusal left nothing behind and did not start the staff member's task");
  for (const bad of ["", "   ", 42, {}, []] as any[]) {
    await expectError(() => Att.checkIn(ctxOf(au), { taskId: bad }), (e) => e.statusCode === 422, `taskId ${JSON.stringify(bad)} rejected (422)`);
  }
  check((await attCount(au.id)) === 0, "invalid taskId payloads created no attendance row");

  console.log("\n[5] Tenant isolation: a task of another firm cannot be started through check-in");
  const F2 = await mkFirm();
  const tl2 = await mkUser(F2.id, "team_lead");
  const s2 = await mkUser(F2.id, "staff");
  const { project: Q } = await mkProject(F2.id, tl2.id, [s2.id]);
  const qTask = await mkTask(F2.id, Q.id, s2.id, "todo");
  const intruder = await mkUser(F.id, "staff");
  await expectError(() => Att.checkIn(ctxOf(intruder), { taskId: qTask.id }), (e) => [403, 404].includes(e.statusCode), "firm A user cannot start firm B's task (even its own-id guess)");
  check((await attCount(intruder.id)) === 0 && (await wsCount(s2.id)) === 0 && (await prisma.task.findUnique({ where: { id: qTask.id } }))!.status === "todo", "no state change in either firm");
  const wsOther = (await prisma.attendanceSession.count({ where: { firmId: F2.id } }));
  check(wsOther === 0, "firm B has no attendance rows from the attempt");

  console.log("\n[6] Stale open session from an earlier day blocks the task step (existing rule); fallback without a task works");
  const stu = await mkUser(F.id, "staff");
  const { project: P6 } = await mkProject(F.id, tl.id, [stu.id]);
  const staleTask = await mkTask(F.id, P6.id, stu.id, "in_progress");
  const pickTask = await mkTask(F.id, P6.id, stu.id, "todo");
  const stale = await mkOpenSession(F.id, staleTask.id, stu.id, daysAgo(3));
  await expectError(() => Att.checkIn(ctxOf(stu), { taskId: pickTask.id }), (e) => e.statusCode === 409 && e.code === "STALE_SESSION_BLOCKED", "check-in with a task is blocked: 409 STALE_SESSION_BLOCKED");
  check((await attCount(stu.id)) === 0, "...and the check-in itself was rolled back");
  const staleAfter = await prisma.taskWorkSession.findUnique({ where: { id: stale.id } });
  check(staleAfter!.endedAt === null && staleAfter!.durationSeconds === null && staleAfter!.startedAt.getTime() === stale.startedAt.getTime(), "the stale session was NOT closed, modified or credited");
  // A stale open session is NOT "working now" for Admin / Team Lead and is not credited (same rule as the staff workspace).
  const wtStale = await getStaffWorkTime(ctxOf(admin));
  check(!wtStale.users[stu.id]?.current, "admin: a stale open session is NOT shown as 'working now'");
  check((wtStale.users[stu.id]?.totalSeconds ?? 0) === 0 && wtStale.users[stu.id]?.projects.every((p) => p.working === false && p.seconds === 0), "admin: the stale session credits no time and is not 'working' on its project");
  check((await getTaskWorkTimes(ctxOf(admin), { projectId: P6.id })).byTask[staleTask.id] === undefined || (await getTaskWorkTimes(ctxOf(admin), { projectId: P6.id })).byTask[staleTask.id] === 0, "per-task time: the stale session credits nothing");
  const fb6 = await Att.checkIn(ctxOf(stu), {});
  check(fb6?.status === "working" && (await openSessions(stu.id)).length === 1 && (await openSessions(stu.id))[0].id === stale.id, "check-in without a task still works; the stale session is left for declaration / admin resolution");

  console.log("\n[7] A live session on another task is switched (one open session at all times)");
  const lv = await mkUser(F.id, "staff");
  const { project: P7 } = await mkProject(F.id, tl.id, [lv.id]);
  const lA = await mkTask(F.id, P7.id, lv.id, "todo");
  const lB = await mkTask(F.id, P7.id, lv.id, "todo");
  await Tasks.startTask(ctxOf(lv), lA.id); // started before checking in
  const r7 = await Att.checkIn(ctxOf(lv), { taskId: lB.id });
  const open7 = await openSessions(lv.id);
  check(open7.length === 1 && open7[0].taskId === lB.id, "exactly one open session, now on the chosen task");
  const closedA7 = await prisma.taskWorkSession.findFirst({ where: { userId: lv.id, taskId: lA.id } });
  check(!!closedA7?.endedAt && closedA7.endReason === "switch", "the previous task's session was closed with reason 'switch'");
  check(r7?.currentTaskId === lB.id, "attendance points at the chosen task");
  console.log("   --- same task already running: idempotent");
  const lv2 = await mkUser(F.id, "staff");
  const { project: P7b } = await mkProject(F.id, tl.id, [lv2.id]);
  const same = await mkTask(F.id, P7b.id, lv2.id, "todo");
  await Tasks.startTask(ctxOf(lv2), same.id);
  const r7b = await Att.checkIn(ctxOf(lv2), { taskId: same.id });
  check((await openSessions(lv2.id)).length === 1 && (await wsCount(lv2.id)) === 1 && r7b?.currentTaskId === same.id, "checking in on the task that is already running keeps ONE session (no duplicate)");

  console.log("\n[8] Same-day return with a task: lateness untouched, new interval, one open session");
  const rt = await mkUser(F.id, "staff");
  const { project: P8 } = await mkProject(F.id, tl.id, [rt.id]);
  const r8a = await mkTask(F.id, P8.id, rt.id, "todo");
  const r8b = await mkTask(F.id, P8.id, rt.id, "todo");
  await prisma.firm.update({ where: { id: F.id }, data: { officeStartTime: "00:00", workweekDays: [1, 2, 3, 4, 5, 6, 7], saturdayPolicy: "all_working" } });
  const first8 = await Att.checkIn(ctxOf(rt), { taskId: r8a.id });
  await Att.interimDeparture(ctxOf(rt), first8!.id, "lunch");
  check((await openSessions(rt.id)).length === 0, "interim departure closed the task session");
  const back8 = await Att.checkIn(ctxOf(rt), { taskId: r8b.id });
  check(back8!.id === first8!.id && back8!.workIntervals.length === 2 && back8!.currentTaskId === r8b.id, "same session, shift #2, current task = the new one");
  check(back8!.lateStatus === first8!.lateStatus && back8!.lateMinutes === first8!.lateMinutes, "late status untouched by the return");
  const o8 = await openSessions(rt.id);
  check(o8.length === 1 && o8[0].taskId === r8b.id, "exactly one open session");
  const segs8 = await prisma.taskTimeSegment.findMany({ where: { sessionId: first8!.id }, orderBy: { startTime: "asc" } });
  check(segs8.length === 2 && segs8[0].endTime !== null && segs8[1].endTime === null && segs8[1].workIntervalId === back8!.workIntervals[1].id, "segment 1 closed, segment 2 open on the second interval");

  console.log("\n[9] Concurrency / double-click through the HTTP route");
  const dc = await mkUser(F.id, "staff");
  const { project: P9 } = await mkProject(F.id, tl.id, [dc.id]);
  const dcTask = await mkTask(F.id, P9.id, dc.id, "todo");
  const [a, b] = await Promise.all([postCheckIn(dc.id, { taskId: dcTask.id }), postCheckIn(dc.id, { taskId: dcTask.id })]);
  const codes = [a.status, b.status].sort();
  check(codes[0] === 200 && codes[1] === 409, `two quick clicks: exactly one 200 and one 409 (got ${codes.join(",")})`);
  const loser = (a.status === 409 ? a : b);
  check((await loser.json()).code === "ALREADY_CHECKED_IN", "the loser says ALREADY_CHECKED_IN (the UI treats it as success)");
  check((await attCount(dc.id)) === 1 && (await prisma.attendanceWorkInterval.count({ where: { session: { userId: dc.id } } })) === 1 && (await wsCount(dc.id)) === 1 && (await prisma.taskTimeSegment.count({ where: { session: { userId: dc.id } } })) === 1, "exactly one attendance row, one interval, one work session, one segment");
  const many = await mkUser(F.id, "staff");
  const { project: P9b } = await mkProject(F.id, tl.id, [many.id]);
  const manyTask = await mkTask(F.id, P9b.id, many.id, "todo");
  const burst = await Promise.all(Array.from({ length: 6 }, () => postCheckIn(many.id, { taskId: manyTask.id })));
  const bs = burst.map((x) => x.status);
  check(bs.filter((x) => x === 200).length === 1 && bs.filter((x) => x === 409).length === 5, `6 concurrent check-ins: one 200, five 409 (got ${bs.join(",")})`);
  check((await attCount(many.id)) === 1 && (await wsCount(many.id)) === 1 && (await openSessions(many.id)).length === 1, "6 concurrent: still one attendance row and one open session");
  const race = await mkUser(F.id, "staff");
  const { project: P9c } = await mkProject(F.id, tl.id, [race.id]);
  const raceTask = await mkTask(F.id, P9c.id, race.id, "todo");
  const [x1, x2] = await Promise.all([postCheckIn(race.id, { taskId: raceTask.id }), Tasks.startTask(ctxOf(race), raceTask.id).then(() => ({ status: 200 })).catch(() => ({ status: 409 }))]);
  void x1; void x2;
  check((await openSessions(race.id)).length === 1 && (await wsCount(race.id)) === 1, "check-in racing a manual 'Start task' on the same task: still one open session");

  console.log("\n[10] Route contract: errors carry the right status and code");
  const rc = await mkUser(F.id, "staff");
  const bad = await postCheckIn(rc.id, { taskId: foreignTask.id });
  check(bad.status === 403 && (await attCount(rc.id)) === 0, "someone else's task => 403 and nothing created (was a 500 before the route mapped statusCode)");
  const bad2 = await postCheckIn(rc.id, { taskId: 12345 });
  check(bad2.status === 422, "non-string taskId => 422");
  const ok0 = await postCheckIn(rc.id, {});
  const ok0b = await ok0.json();
  check(ok0.status === 200 && ok0b.startedTask === null && ok0b.currentTaskId === null, "no body task => workday-only check-in (startedTask null)");
  const rb = await mkUser(F.id, "staff");
  const rbAtt = await Att.checkIn(ctxOf(rb), {});
  await Att.startBreak(ctxOf(rb), rbAtt!.id);
  const onBreak = await postCheckIn(rb.id, {});
  check(onBreak.status === 409 && (await onBreak.json()).code === "ON_BREAK", "check-in while on a break => 409 ON_BREAK (was 500)");
  await Att.endBreak(ctxOf(rb), rbAtt!.id);
  await Att.checkOut(ctxOf(rb), rbAtt!.id);
  const fin = await postCheckIn(rb.id, {});
  check(fin.status === 409 && (await fin.json()).code === "DAILY_SESSION_FINALIZED", "check-in after checkout => 409 DAILY_SESSION_FINALIZED (was 500)");

  console.log("\n[11] Rework task is startable from check-in and resumes its revision");
  const rw = await mkUser(F.id, "staff");
  const { project: P11 } = await mkProject(F.id, tl.id, [rw.id]);
  const rwTask = await mkTask(F.id, P11.id, rw.id, "revision_requested");
  const r11 = await Att.checkIn(ctxOf(rw), { taskId: rwTask.id });
  check(r11?.currentTaskId === rwTask.id && (await prisma.task.findUnique({ where: { id: rwTask.id } }))!.status === "in_progress", "revision_requested task starts from check-in");

  console.log("\n[12] Firm without the Attendance feature: check-in with a task still works, no lateness recorded");
  const NF = await mkFirm({ attendance: false });
  const nTl = await mkUser(NF.id, "team_lead");
  const ns = await mkUser(NF.id, "staff");
  const { project: NP } = await mkProject(NF.id, nTl.id, [ns.id]);
  const nTask = await mkTask(NF.id, NP.id, ns.id, "todo");
  const nr = await Att.checkIn(ctxOf(ns), { taskId: nTask.id });
  check(nr?.currentTaskId === nTask.id && nr?.lateStatus === null && (await openSessions(ns.id)).length === 1, "task starts, lateness stays null");

  void uid;
  const failed = summary("check-in with task");
  await prisma.$disconnect();
  process.exit(failed ? 1 : 0);
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
