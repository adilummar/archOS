process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Switching from one task to another from the dashboard timer (POST /api/v1/tasks/{id}/start with a task already running).
 * Everything that must happen together: the old task's session closes (reason 'switch', time kept), the new one opens, the old task
 * stays in_progress, and the ATTENDANCE side follows (segment closed/opened, current project/task) so the Team page and per-day breakdown do
 * not keep naming the task the person left. Plus the refusals: break, checked out, not assigned, same task (no-op), nothing half-done.
 * Disposable-DB only. Run: scratchpad run_ts.cjs test_task_switch.ts
 */
import { prisma, check, summary, ctxOf, mkFirm, mkUser, mkProject, mkTask, openSessions } from "./test_ws_kit";
import * as Att from "./src/services/attendance.service";
import * as Tasks from "./src/services/task.service";
import { getStaffWorkTime } from "./src/services/work-time.service";
import { POST as startPost } from "./src/app/api/v1/tasks/[taskId]/start/route";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const start = async (userId: string, taskId: string) => {
  const res = await startPost(new Request(`http://x/api/v1/tasks/${taskId}/start`, { method: "POST", headers: { "x-test-user-id": userId } }), { params: Promise.resolve({ taskId }) } as any);
  return res.status;
};
const segs = (sessionId: string) => prisma.taskTimeSegment.findMany({ where: { sessionId }, orderBy: { startTime: "asc" } });

async function main() {
  const F = await mkFirm();
  const tl = await mkUser(F.id, "team_lead");
  const admin = await mkUser(F.id, "admin");
  const s = await mkUser(F.id, "staff");
  const other = await mkUser(F.id, "staff");
  const { project: P1 } = await mkProject(F.id, tl.id, [s.id, other.id]);
  const { project: P2 } = await mkProject(F.id, tl.id, [s.id]);
  const tA = await mkTask(F.id, P1.id, s.id, "todo");
  const tB = await mkTask(F.id, P2.id, s.id, "todo");
  const tC = await mkTask(F.id, P1.id, s.id, "todo");
  const tOther = await mkTask(F.id, P1.id, other.id, "todo");

  const ci = await Att.checkIn(ctxOf(s), { taskId: tA.id });
  const attId = ci!.id;
  await sleep(1300);

  console.log("\n[1] Switch A -> B");
  check((await start(s.id, tB.id)) === 200, "switch accepted");
  const open = await openSessions(s.id);
  check(open.length === 1 && open[0].taskId === tB.id, "exactly one open session, now on B");
  const sA = await prisma.taskWorkSession.findFirst({ where: { taskId: tA.id, userId: s.id } });
  check(!!sA?.endedAt && sA.endReason === "switch" && (sA.durationSeconds ?? 0) >= 1, "A's session closed with reason 'switch' and its time kept");
  check(sA!.endedAt!.getTime() === open[0].startedAt.getTime(), "A stops at the very instant B starts (no gap, no overlap)");
  const rowA = await prisma.task.findUnique({ where: { id: tA.id } }), rowB = await prisma.task.findUnique({ where: { id: tB.id } });
  check(rowA!.status === "in_progress" && rowB!.status === "in_progress" && !!rowB!.startedAt, "A stays in_progress (not paused/submitted); B moves to in_progress with startedAt");
  const sg = await segs(attId);
  check(sg.length === 2 && sg[0].taskId === tA.id && sg[0].status === "completed" && !!sg[0].endTime && sg[1].taskId === tB.id && sg[1].status === "active" && !sg[1].endTime, "attendance: A's segment closed, B's segment open");
  check(sg[1].projectId === P2.id, "the new segment carries B's project");
  const att = await prisma.attendanceSession.findUnique({ where: { id: attId } });
  check(att!.status === "working" && att!.currentTaskId === tB.id && att!.currentProjectId === P2.id, "attendance still working; 'currently on' now B / B's project (the Team page reads this)");
  const wt = await getStaffWorkTime(ctxOf(admin));
  check(wt.users[s.id]?.current?.taskId === tB.id, "admin's 'working now' follows to B");
  check(await prisma.attendanceWorkInterval.count({ where: { sessionId: attId, status: "active" } }) === 1, "the workday interval was not touched (workday timer keeps running)");

  console.log("\n[2] Same task again is a no-op");
  const before = (await segs(attId)).length;
  check((await start(s.id, tB.id)) === 200 && (await openSessions(s.id)).length === 1 && (await segs(attId)).length === before, "starting the running task changes nothing (no extra segment, one session)");

  console.log("\n[3] Switch back, and a third task");
  await sleep(300);
  await start(s.id, tA.id);
  check((await openSessions(s.id))[0].taskId === tA.id, "back to A: one open session on A");
  const resumeA = await prisma.taskWorkSession.findMany({ where: { taskId: tA.id, userId: s.id }, orderBy: { startedAt: "asc" } });
  check(resumeA.length === 2 && resumeA[1].startEvent === "resume", "A now has two sessions (the second is a resume)");
  await start(s.id, tC.id);
  const sg3 = await segs(attId);
  check(sg3.filter((x) => x.status === "active").length === 1 && sg3[sg3.length - 1].taskId === tC.id, "always exactly one active segment, on the newest task");
  check((await prisma.attendanceSession.findUnique({ where: { id: attId } }))!.currentTaskId === tC.id, "current task = C");

  console.log("\n[4] Pause then start: attendance follows too");
  await Tasks.pauseTask(ctxOf(s), tC.id);
  check((await openSessions(s.id)).length === 0 && (await segs(attId)).every((x) => x.status === "completed"), "pause closes the session and the segment");
  await start(s.id, tB.id);
  const sg4 = await segs(attId);
  check(sg4.filter((x) => x.status === "active").length === 1 && sg4[sg4.length - 1].taskId === tB.id, "start after a pause opens a segment on B (it used to open none)");

  console.log("\n[5] Refusals change nothing");
  check((await start(s.id, tOther.id)) === 403, "another person's task: 403");
  check((await openSessions(s.id))[0].taskId === tB.id && (await prisma.attendanceSession.findUnique({ where: { id: attId } }))!.currentTaskId === tB.id, "still on B, attendance unchanged after the refusal");
  await Att.startBreak(ctxOf(s), attId);
  const segsOnBreak = (await segs(attId)).length;
  const st = await start(s.id, tA.id);
  check(st === 409 && (await openSessions(s.id)).length === 0 && (await segs(attId)).length === segsOnBreak, "during a break: 409, nothing opened");
  await Att.endBreak(ctxOf(s), attId);
  await Att.checkOut(ctxOf(s), attId);
  const st2 = await start(s.id, tA.id);
  check(st2 === 409 && (await openSessions(s.id)).length === 0, "after check-out: 409, nothing opened");

  console.log("\n[6] No attendance session today (attendance not tracked / not checked in): the timer still works, nothing to sync");
  const loner = await mkUser(F.id, "staff");
  const { project: PL } = await mkProject(F.id, tl.id, [loner.id]);
  const l1 = await mkTask(F.id, PL.id, loner.id, "todo"), l2 = await mkTask(F.id, PL.id, loner.id, "todo");
  check((await start(loner.id, l1.id)) === 200 && (await start(loner.id, l2.id)) === 200, "switch works without an attendance session");
  check((await openSessions(loner.id))[0].taskId === l2.id && (await prisma.taskTimeSegment.count({ where: { taskId: { in: [l1.id, l2.id] } } })) === 0, "one open session on the new task and no segments were invented");

  console.log("\n[7] Team Lead switching their own tasks");
  const tlA = await mkTask(F.id, P1.id, tl.id, "todo"), tlB = await mkTask(F.id, P2.id, tl.id, "todo");
  const tci = await Att.checkIn(ctxOf(tl), { taskId: tlA.id });
  await start(tl.id, tlB.id);
  check((await openSessions(tl.id))[0].taskId === tlB.id && (await prisma.attendanceSession.findUnique({ where: { id: tci!.id } }))!.currentTaskId === tlB.id, "Team Lead: session and attendance both on the new task");
}

main().then(async () => { const f = summary("task switch"); await prisma.$disconnect(); process.exit(f ? 1 : 0); }).catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
