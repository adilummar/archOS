/**
 * A Team Lead's OWN time and attendance, through the same services Staff use (the My Desk workday block just surfaces them):
 * check-in with a task, task timer, break (pauses, never auto-resumes), check-out, the workspace payload, the person's own history,
 * and who may see it: Admin sees the Team Lead on the firm-wide day list, another Team Lead only through a shared project.
 * A Team Lead can only run tasks ASSIGNED to them. Disposable-DB only. Run: scratchpad run_ts.cjs test_lead_own_time.ts
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, mkProject, mkTask, openSessions } from "./test_ws_kit";
import * as Att from "./src/services/attendance.service";
import { getStaffWorkspaceData } from "./src/services/staff-workspace.service";
import { getTodayInTimezone } from "./src/lib/timezone";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const F = await mkFirm();
  const admin = await mkUser(F.id, "admin");
  const tl = await mkUser(F.id, "team_lead", "Lead A");
  const tlShared = await mkUser(F.id, "team_lead", "Lead Shared");
  const tlOther = await mkUser(F.id, "team_lead", "Lead Other");
  const s1 = await mkUser(F.id, "staff");
  const { project: P1 } = await mkProject(F.id, tl.id, [s1.id, tlShared.id]);
  const { project: P2 } = await mkProject(F.id, tlOther.id, [s1.id]);
  const mine = await mkTask(F.id, P1.id, tl.id, "todo");
  const colleagues = await mkTask(F.id, P1.id, s1.id, "todo");

  console.log("\n[1] Workspace payload for a Team Lead (the data behind the workday block)");
  let ws = await getStaffWorkspaceData(ctxOf(tl));
  check(ws.workday.status === "not_checked_in", "before check-in: not_checked_in");
  check(ws.assignedTasks.length === 1 && ws.assignedTasks[0].id === mine.id && ws.assignedTasks[0].isEligibleToStart, "the picker lists ONLY tasks assigned to the lead (not a colleague's)");

  console.log("\n[2] Check-in with a task, task timer");
  const r = await Att.checkIn(ctxOf(tl), { taskId: mine.id });
  check(r?.status === "working" && r?.currentTaskId === mine.id && r?.currentProjectId === P1.id, "Team Lead checks in on their own task (project derived from the task)");
  const open = await openSessions(tl.id);
  check(open.length === 1 && open[0].taskId === mine.id && open[0].userId === tl.id, "one open work session for the Team Lead on that task");
  ws = await getStaffWorkspaceData(ctxOf(tl));
  check(ws.workday.status === "working" && ws.activeTaskSession?.taskId === mine.id && !!ws.workday.attendanceSessionId, "workspace: working, active task = mine, session id present");

  console.log("\n[3] Break pauses everything and never auto-resumes");
  const sid = r!.id;
  await Att.startBreak(ctxOf(tl), sid);
  ws = await getStaffWorkspaceData(ctxOf(tl));
  check(ws.workday.status === "on_break" && ws.activeTaskSession === null && ws.workday.activeBreak !== null, "on break: task timer closed, break running");
  await sleep(1100);
  await Att.endBreak(ctxOf(tl), sid);
  ws = await getStaffWorkspaceData(ctxOf(tl));
  check(ws.workday.status === "working" && ws.activeTaskSession === null, "after the break: working again, NO task resumed on its own");
  check(ws.workday.accumulatedBreakSeconds >= 1, `break time recorded (${ws.workday.accumulatedBreakSeconds}s)`);
  check((await openSessions(tl.id)).length === 0, "no open task session after the break");

  console.log("\n[4] Only my own assigned tasks can be started");
  await expectError(() => Att.switchTask(ctxOf(tl), { sessionId: sid, taskId: colleagues.id, projectId: P1.id } as any), (e) => /not assigned|Unauthorized|FORBIDDEN/i.test(`${e?.code} ${e?.message}`), "starting a colleague's task is refused");

  console.log("\n[5] Check-out, history, week totals");
  await sleep(600);
  await Att.checkOut(ctxOf(tl), sid);
  ws = await getStaffWorkspaceData(ctxOf(tl));
  check(ws.workday.status === "checked_out" && !!ws.workday.checkOutTime, "checked out");
  const hist = await Att.getAttendanceHistory(ctxOf(tl), tl.id);
  const today = getTodayInTimezone("Asia/Kolkata");
  check(hist.length === 1 && hist[0].userId === tl.id && hist[0].status === "checked_out", "the Team Lead's own history has the day");
  check(hist[0].date === today || typeof hist[0].date === "string", "history row carries the date (used for the week tiles)");
  check(hist[0].lateStatus !== undefined, "late status is stored on the row (late-arrival count)");

  console.log("\n[6] Who can see a Team Lead's attendance");
  const day = await Att.getFirmAttendance(ctxOf(admin), F.id, hist[0].date);
  check(day.some((x: any) => x.userId === tl.id && x.user?.role === "team_lead"), "Admin sees the Team Lead on the firm-wide day list (role team_lead)");
  // Existing rule (attendance.service getAttendanceHistory): a Team Lead sees a person's history only when that person is a MEMBER of a
  // project the viewer leads or belongs to. A project's leader has no member row by default, so it is not visible to a fellow member.
  const before = await Att.getAttendanceHistory(ctxOf(tlShared), tl.id).then(() => true, () => false);
  check(before === false, "a fellow member does NOT see the project leader's history unless the leader is also a member of a shared project (existing rule)");
  await prisma.projectStaff.create({ data: { projectId: P1.id, userId: tl.id, status: "active" } });
  const shared = await Att.getAttendanceHistory(ctxOf(tlShared), tl.id).then(() => true, () => false);
  check(shared === true, "once the Team Lead is a member of a shared project, the other Team Lead can see the history");
  await expectError(() => Att.getAttendanceHistory(ctxOf(tlOther), tl.id), (e) => e?.statusCode === 404 || /not found/i.test(e?.message), "a Team Lead with no shared project gets 404");
  await expectError(() => Att.getAttendanceHistory(ctxOf(s1), tl.id), (e) => e?.statusCode === 404 || /not found/i.test(e?.message), "Staff cannot read a Team Lead's history (404)");
  void P2;
}

main().then(async () => { const f = summary("lead own time"); await prisma.$disconnect(); process.exit(f ? 1 : 0); }).catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
