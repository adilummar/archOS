/**
 * Work-session lifecycle, destructive-operation guards, Client Revision separation, concurrency and role visibility.
 * Disposable-DB only (see test_ws_kit.ts).
 */
import {
  prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, mkProject, mkTask, mkOpenSession, openSessions,
  minutesAgo, daysAgo, uid,
} from "./test_ws_kit";
import * as Att from "./src/services/attendance.service";
import * as Tasks from "./src/services/task.service";
import * as Proj from "./src/services/project.service";
import * as Users from "./src/services/user.service";
import * as CR from "./src/services/client-revision.service";
import * as Staff from "./src/services/staff.service";
import * as WS from "./src/services/work-session-resolution.service";
import { withAuthTx } from "./src/lib/db-tx";
import { closeTaskSessionsTx } from "./src/lib/work-session-coordinator";
import { classifyWorkSession } from "./src/lib/work-session-classifier";

const isRemovalBlocked = (e: any) => e?.code === "ACTIVE_TIMER_BLOCKS_REMOVAL" && e?.statusCode === 409;
const isBlocked = (e: any) => e?.code === "STALE_SESSION_BLOCKED" && e?.statusCode === 409;
const sessionStillOpen = async (id: string) => (await prisma.taskWorkSession.findUnique({ where: { id } }))!.endedAt === null;

async function main() {
  const F = await mkFirm();
  const admin = await mkUser(F.id, "admin");
  const tl = await mkUser(F.id, "team_lead");
  const accounts = await mkUser(F.id, "accounts");
  const adminCtx = ctxOf(admin), tlCtx = ctxOf(tl), accCtx = ctxOf(accounts);

  // ───────────────────────────────────────── 1. workday vs task timer
  console.log("\n[1] Check-in starts the workday and, when a task is chosen, that task in the SAME transaction; explicit start/switch; one active session");
  const s1 = await mkUser(F.id, "staff");
  const { project: P1, stage: P1S } = await mkProject(F.id, tl.id, [s1.id], { stage: true });
  const tA = await mkTask(F.id, P1.id, s1.id, "todo", P1S!.id);
  const tB = await mkTask(F.id, P1.id, s1.id, "todo", P1S!.id);
  const s1Ctx = ctxOf(s1);

  const att = await Att.checkIn(s1Ctx, { projectId: P1.id, taskId: tA.id } as any);
  check(att && att.status === "working", "staff can check in");
  // CHANGED (owner reversed D5): a task chosen at check-in now starts through the coordinator in the same transaction.
  const wsAtCheckIn = await prisma.taskWorkSession.findMany({ where: { userId: s1.id } });
  check(wsAtCheckIn.length === 1 && wsAtCheckIn[0].taskId === tA.id && wsAtCheckIn[0].endedAt === null && wsAtCheckIn[0].startEvent === "checkin", "check-in with a task opens exactly ONE work session for it (startEvent checkin)");
  const segAtCheckIn = await prisma.taskTimeSegment.findMany({ where: { sessionId: att!.id } });
  check(segAtCheckIn.length === 1 && segAtCheckIn[0].taskId === tA.id && segAtCheckIn[0].projectId === P1.id && segAtCheckIn[0].status === "active", "check-in creates one active task time segment, project derived from the task");
  check(att!.currentTaskId === tA.id && att!.currentProjectId === P1.id, "check-in sets currentTaskId / currentProjectId from the task");
  for (const u of [accounts, tl, admin]) {
    const a = await Att.checkIn(ctxOf(u), {});
    check(a && a.status === "working", `${u.role} can still check in without selecting a task`);
  }
  await Tasks.startTask(s1Ctx, tA.id);
  let open = await openSessions(s1.id);
  check(open.length === 1 && open[0].taskId === tA.id, "explicit start of the task already started at check-in is idempotent (still exactly one session)");
  check((await prisma.task.findUnique({ where: { id: tA.id } }))!.status === "in_progress", "task is in_progress after explicit start");
  await Tasks.startTask(s1Ctx, tA.id);
  check((await openSessions(s1.id)).length === 1, "repeated start is idempotent (still one open session)");
  await expectError(() => Tasks.startTask(adminCtx, tA.id), (e) => e.statusCode === 403 || e.code === "FORBIDDEN", "admin start-on-behalf is refused");
  await Tasks.startTask(s1Ctx, tB.id);
  open = await openSessions(s1.id);
  check(open.length === 1 && open[0].taskId === tB.id, "explicit switch: previous session closed, next opened (atomic, one active)");
  const closedA = await prisma.taskWorkSession.findFirst({ where: { taskId: tA.id, userId: s1.id } });
  check(!!closedA?.endedAt && closedA.endReason === "switch" && closedA.durationSeconds !== null, "switched-away session closed with reason 'switch'");

  console.log("\n[2] Concurrency: parallel starts never create two open sessions");
  const par = await Promise.allSettled([1, 2, 3, 4, 5, 6].map((i) => Tasks.startTask(s1Ctx, i % 2 ? tA.id : tB.id)));
  check((await openSessions(s1.id)).length === 1, "6 parallel starts on 2 tasks leave exactly ONE open session");
  check(par.some((r) => r.status === "fulfilled"), "at least one parallel start succeeded");
  const dupIdx = await prisma.$queryRaw<any[]>`SELECT indexname FROM pg_indexes WHERE indexname = 'TaskWorkSession_one_open_per_user_firm'`;
  check(dupIdx.length === 1, "partial unique index one-open-per-user-per-firm exists");

  console.log("\n[3] Break closes the task session and ending a break never resumes (rule 6)");
  const attNow = await Att.checkIn(s1Ctx, {}).catch(() => null);
  void attNow;
  const sess1 = await prisma.attendanceSession.findFirst({ where: { userId: s1.id }, orderBy: { date: "desc" } });
  await Tasks.startTask(s1Ctx, tA.id);
  await Att.startBreak(s1Ctx, sess1!.id);
  check((await openSessions(s1.id)).length === 0, "starting a break closes the active work session");
  check((await prisma.taskWorkSession.findFirst({ where: { taskId: tA.id, endReason: "break" } })) !== null, "closed with reason 'break'");
  await Att.endBreak(s1Ctx, sess1!.id, { replacementTaskId: tB.id, replacementProjectId: P1.id });
  check((await openSessions(s1.id)).length === 0, "ending a break does NOT reopen a task session (even with a replacement task in the payload)");
  const afterBreak = await prisma.attendanceSession.findUnique({ where: { id: sess1!.id } });
  check(afterBreak!.status === "working" && afterBreak!.currentTaskId === null, "after break: workday resumes, no current task");
  check((await prisma.taskTimeSegment.count({ where: { sessionId: sess1!.id, endTime: null } })) === 0, "no compatibility segment is opened by ending a break");

  console.log("\n[4] Interim departure, return, checkout");
  await Tasks.startTask(s1Ctx, tB.id);
  await Att.interimDeparture(s1Ctx, sess1!.id, "lunch out");
  check((await openSessions(s1.id)).length === 0, "interim departure closes the active session");
  await Att.checkIn(s1Ctx, {});
  check((await openSessions(s1.id)).length === 0, "return after interim departure does NOT auto-resume a task");
  await Tasks.startTask(s1Ctx, tA.id);
  await Att.checkOut(s1Ctx, sess1!.id, "done");
  check((await openSessions(s1.id)).length === 0, "checkout while a task is active closes the session");
  const co = await prisma.taskWorkSession.findFirst({ where: { userId: s1.id, endReason: "checkout" } });
  check(!!co && co.durationSeconds !== null && co.durationSeconds < 120, "checkout closes at server time (no inflated duration)");

  // ───────────────────────────────────────── 5. stale sessions never silently credited
  console.log("\n[5] Stale / ambiguous classification and no silent credit");
  const s2 = await mkUser(F.id, "staff");
  const { project: P2 } = await mkProject(F.id, tl.id, [s2.id]);
  const t2a = await mkTask(F.id, P2.id, s2.id, "in_progress");
  const t2b = await mkTask(F.id, P2.id, s2.id, "todo");
  const stale2 = await mkOpenSession(F.id, t2a.id, s2.id, daysAgo(3));
  const s2Ctx = ctxOf(s2);
  await expectError(() => Tasks.startTask(s2Ctx, t2b.id), isBlocked, "starting another task is BLOCKED while a stale session exists");
  check(await sessionStillOpen(stale2.id), "the stale session was NOT closed at 'now' (no multi-day credit)");
  await expectError(() => Tasks.submitTaskForReview(s2Ctx, t2a.id), isBlocked, "submit is blocked by a stale session");
  await expectError(() => Tasks.pauseTask(s2Ctx, t2a.id), isBlocked, "pause is blocked by a stale session");
  await Att.checkIn(s2Ctx, {});
  const a2 = await prisma.attendanceSession.findFirst({ where: { userId: s2.id }, orderBy: { date: "desc" } });
  await Att.startBreak(s2Ctx, a2!.id);
  check(await sessionStillOpen(stale2.id), "break leaves the stale session untouched (only live sessions are closed)");
  await Att.endBreak(s2Ctx, a2!.id);
  await Att.checkOut(s2Ctx, a2!.id, "bye");
  check(await sessionStillOpen(stale2.id), "checkout leaves the stale session untouched and still completes");

  const nowD = new Date();
  const base = { id: "x", startedAt: nowD, endedAt: null, taskId: "t", userId: "u", firmId: "f" };
  check(classifyWorkSession(base, { firmTimezone: "Asia/Kolkata", userOpenSessionsCount: 1 }).classification === "active", "classifier: live same-day session is active");
  check(classifyWorkSession({ ...base, startedAt: daysAgo(2) }, { firmTimezone: "Asia/Kolkata" }).classification === "stale", "classifier: earlier-day session is stale");
  check(classifyWorkSession(base, { firmTimezone: "Asia/Kolkata", userOpenSessionsCount: 2 }).classification === "ambiguous", "classifier: two open sessions is ambiguous");
  check(classifyWorkSession(base, { firmTimezone: "Asia/Kolkata", taskStatus: "cancelled" }).classification === "ambiguous", "classifier: open session on a cancelled task is ambiguous");
  check(classifyWorkSession({ ...base, clientRevisionId: "r1" }, { firmTimezone: "Asia/Kolkata", taskStatus: "completed" }).classification === "active", "classifier: a Client Revision session on a COMPLETED task is active (not ambiguous)");
  check(classifyWorkSession(base, { firmTimezone: "Asia/Kolkata", taskStatus: "completed" }).classification === "ambiguous", "classifier: an original-task session on a completed task is ambiguous");
  check(classifyWorkSession({ ...base, startedAt: minutesAgo(17 * 60) }, { firmTimezone: "UTC", attendanceStatus: null }).classification !== "ambiguous", "classifier: no office-hours / duration cutoff");

  // ───────────────────────────────────────── 6. destructive operations
  console.log("\n[6] Destructive / history-affecting operations are blocked by stale sessions and leave them open");
  async function fx(extraStaff = false) {
    const s = await mkUser(F.id, "staff");
    const s2x = extraStaff ? await mkUser(F.id, "staff") : null;
    const { project, stage } = await mkProject(F.id, tl.id, [s.id, ...(s2x ? [s2x.id] : [])], { stage: true });
    const t = await mkTask(F.id, project.id, s.id, "in_progress", stage!.id);
    const ses = await mkOpenSession(F.id, t.id, s.id, daysAgo(3));
    return { s, s2x, project, stage: stage!, t, ses };
  }
  const guarded: [string, (f: Awaited<ReturnType<typeof fx>>) => Promise<unknown>, boolean][] = [
    ["assignTask (reassignment)", (f) => Tasks.assignTask(adminCtx, f.t.id, f.s2x!.id), true],
    ["assignTaskWithOverride", (f) => Tasks.assignTaskWithOverride(tlCtx, { taskId: f.t.id, newAssigneeId: f.s2x!.id, reason: "override reason" }), true],
    ["assignTasksBulk", (f) => Tasks.assignTasksBulk(adminCtx, f.project.id, [f.t.id], f.s2x!.id), true],
    ["updateTask assignee change", (f) => Tasks.updateTask(adminCtx, f.t.id, { assigneeId: f.s2x!.id }), true],
    ["updateTask status change", (f) => Tasks.updateTask(adminCtx, f.t.id, { status: "todo" }), false],
    ["cancelTask", (f) => Tasks.cancelTask(adminCtx, f.t.id, "cancelling for test purposes"), false],
    ["archiveTask", (f) => Tasks.archiveTask(adminCtx, f.t.id), false],
    ["archiveProjectStage", (f) => Proj.archiveProjectStage(adminCtx, f.stage.id), false],
    ["cancelProject", (f) => Proj.cancelProject(adminCtx, f.project.id, "cancelling for test purposes"), false],
    ["updateUser deactivation", (f) => Users.updateUser(adminCtx, f.s.id, { status: "discontinued" }), false],
  ];
  for (const [label, op] of guarded) {
    const f = await fx(true);
    await expectError(() => op(f), isBlocked, `${label}: blocked with 409 STALE_SESSION_BLOCKED`);
    check(await sessionStillOpen(f.ses.id), `${label}: stale session untouched`);
  }
  {
    const f = await fx();
    await expectError(() => Tasks.deleteTask(adminCtx, f.t.id), (e) => /work session/i.test(e.message), "deleteTask: refused (work-session history)");
    await expectError(() => Proj.deleteProject(adminCtx, f.project.id), (e) => /work session/i.test(e.message), "deleteProject: refused (work-session history)");
    await expectError(() => Proj.deleteProjectStage(adminCtx, f.stage.id), (e) => !!e.message, "deleteProjectStage: refused");
    check(await sessionStillOpen(f.ses.id) && (await prisma.task.count({ where: { id: f.t.id } })) === 1, "history survives all delete attempts");
    await expectError(() => prisma.task.delete({ where: { id: f.t.id } }), (e) => /foreign key|violates|23001|RESTRICT/i.test(String(e.message) + (e.code ?? "")), "DB: hard-deleting a task with sessions is blocked by the RESTRICT foreign key");
  }
  // D1 (final decision, Option B): removal from a project is BLOCKED by ANY open session (stale or live); nothing is closed.
  {
    console.log("  -- D1: project membership removal with an open timer");
    const f = await fx();
    const memberActive = async () => (await prisma.projectStaff.findFirst({ where: { projectId: f.project.id, userId: f.s.id } }))?.status === "active";
    await expectError(() => Proj.removeStaffFromProject(tlCtx, f.project.id, f.s.id), isRemovalBlocked, "removeStaffFromProject (Team Lead, STALE session): 409 ACTIVE_TIMER_BLOCKS_REMOVAL");
    await expectError(() => Proj.removeStaffFromProject(adminCtx, f.project.id, f.s.id), (e) => isRemovalBlocked(e) && /stop the timer/i.test(e.message), "removeStaffFromProject (Admin): actionable message tells the member to stop the timer");
    await expectError(() => Proj.updateProject(adminCtx, f.project.id, { staffIds: [] } as any), isRemovalBlocked, "updateProject staffIds removal path: same 409");
    check(await sessionStillOpen(f.ses.id) && await memberActive(), "stale session untouched and membership still active");
    // a LIVE session (started just now) blocks too and is NOT auto-closed
    await prisma.taskWorkSession.update({ where: { id: f.ses.id }, data: { endedAt: new Date(), durationSeconds: 60, endReason: "test_cleanup" } });
    const live = await mkOpenSession(F.id, f.t.id, f.s.id, minutesAgo(2));
    await expectError(() => Proj.removeStaffFromProject(adminCtx, f.project.id, f.s.id), isRemovalBlocked, "removeStaffFromProject (LIVE session): blocked");
    const still = await prisma.taskWorkSession.findUnique({ where: { id: live.id } });
    check(still!.endedAt === null && still!.durationSeconds === null && await memberActive(), "live session is NOT closed, no time credited, membership untouched");
    check((await prisma.activityLog.count({ where: { entityId: f.s.id, action: "project_membership_deactivated" } })) === 0, "no deactivation audit row was written by the blocked attempts");
    // the member stops the timer (normal close), then removal is allowed
    await prisma.taskWorkSession.update({ where: { id: live.id }, data: { endedAt: new Date(), durationSeconds: 120, endReason: "paused" } });
    await Proj.removeStaffFromProject(adminCtx, f.project.id, f.s.id);
    const m = await prisma.projectStaff.findFirst({ where: { projectId: f.project.id, userId: f.s.id } });
    check(m?.status === "inactive", "after the member stopped the timer the removal succeeds");
    const hist = await prisma.taskWorkSession.findUnique({ where: { id: live.id } });
    check(hist!.durationSeconds === 120 && hist!.endReason === "paused", "session history preserved exactly as the member left it");
  }

  console.log("\n[7] D3: live sessions close safely at server time; no inflated time");
  {
    const s = await mkUser(F.id, "staff");
    const { project } = await mkProject(F.id, tl.id, [s.id]);
    const t = await mkTask(F.id, project.id, s.id, "in_progress");
    await Att.checkIn(ctxOf(s), {});
    await Tasks.startTask(ctxOf(s), t.id);
    await Proj.cancelProject(adminCtx, project.id, "project cancelled for test");
    const ws = await prisma.taskWorkSession.findFirst({ where: { taskId: t.id } });
    check(!!ws?.endedAt && ws.endReason === "project_cancelled" && (ws.durationSeconds ?? 999) < 120, "project cancellation closes the live session at server time");
  }
  {
    const s = await mkUser(F.id, "staff");
    const { project } = await mkProject(F.id, tl.id, [s.id]);
    const t = await mkTask(F.id, project.id, s.id, "in_progress");
    await Tasks.startTask(ctxOf(s), t.id);
    await Users.updateUser(adminCtx, s.id, { status: "discontinued" });
    const ws = await prisma.taskWorkSession.findFirst({ where: { taskId: t.id } });
    check(!!ws?.endedAt && ws.endReason === "user_deactivated" && (ws.durationSeconds ?? 999) < 120, "user deactivation closes the live session at server time");
  }
  {
    const s = await mkUser(F.id, "staff");
    const { project } = await mkProject(F.id, tl.id, [s.id]);
    const t = await mkTask(F.id, project.id, s.id, "in_progress");
    await Tasks.startTask(ctxOf(s), t.id);
    await Tasks.submitTaskForReview(ctxOf(s), t.id);
    const ws = await prisma.taskWorkSession.findFirst({ where: { taskId: t.id } });
    check(ws?.endReason === "submitted" && ws.endedAt !== null, "submit for review closes the session (review waiting time is not work)");
    const after = await prisma.task.findUnique({ where: { id: t.id } });
    check(after!.status === "submitted_for_review", "task is waiting for review");
  }

  // ───────────────────────────────────────── 8. Client Revision separation
  console.log("\n[8] Client Revision sessions are separated from original-task sessions");
  {
    const s = await mkUser(F.id, "staff");
    const s2x = await mkUser(F.id, "staff");
    const { project } = await mkProject(F.id, tl.id, [s.id, s2x.id]);
    const done = await mkTask(F.id, project.id, s.id, "completed");
    const rev = await prisma.taskClientRevision.create({
      data: {
        id: uid("rev"), firmId: F.id, taskId: done.id, revisionNumber: 1, requestDescription: "client wants changes",
        requestedById: tl.id, status: "in_progress", actionOwner: "staff", assigneeId: s.id, assignedById: tl.id, assignedAt: new Date(),
      },
    });
    const revCtx = ctxOf(s);
    await CR.startClientRevision(revCtx, rev.id);
    let o = await openSessions(s.id);
    check(o.length === 1 && o[0].clientRevisionId === rev.id, "revision start opens a session tagged with the revision");
    const closedOrig = await withAuthTx(adminCtx, (tx) => closeTaskSessionsTx(tx, adminCtx, done.id, "closed", "completed"));
    check(closedOrig.closedIds.length === 0 && (await openSessions(s.id)).length === 1, "an original-task closer does NOT close the revision session");
    await CR.pauseClientRevision(revCtx, rev.id);
    check((await openSessions(s.id)).length === 0, "revision pause closes only the revision session");
    await CR.startClientRevision(revCtx, rev.id);
    const withRev = await withAuthTx(adminCtx, (tx) => closeTaskSessionsTx(tx, adminCtx, done.id, "cancelled", "cancelled", new Date(), { includeRevisions: true }));
    check(withRev.closedIds.length === 1, "explicit includeRevisions closes it (cancel/archive flows)");
    // revision session classification is Active on a completed task, reassign closes it, stale blocks
    await CR.startClientRevision(revCtx, rev.id);
    await CR.assignClientRevision(adminCtx, rev.id, s2x.id);
    check((await openSessions(s.id)).length === 0, "revision reassignment closes the previous assignee's LIVE revision session");
    const revAfter = await prisma.taskClientRevision.findUnique({ where: { id: rev.id } });
    check(revAfter!.assigneeId === s2x.id, "revision reassigned");
    // stale revision session blocks reassignment and cancellation
    const done2 = await mkTask(F.id, project.id, s.id, "completed");
    const rev2 = await prisma.taskClientRevision.create({
      data: {
        id: uid("rev"), firmId: F.id, taskId: done2.id, revisionNumber: 2, requestDescription: "second request",
        requestedById: tl.id, status: "in_progress", actionOwner: "staff", assigneeId: s2x.id, assignedById: tl.id, assignedAt: new Date(),
      },
    });
    const staleRev = await mkOpenSession(F.id, done2.id, s2x.id, daysAgo(2), rev2.id);
    await expectError(() => CR.assignClientRevision(adminCtx, rev2.id, s.id), isBlocked, "revision reassignment blocked by a stale revision session");
    await expectError(() => CR.cancelClientRevision(adminCtx, rev2.id, "cancel this revision now"), isBlocked, "revision cancellation blocked by a stale revision session");
    await expectError(() => CR.pauseClientRevision(ctxOf(s2x), rev2.id), isBlocked, "revision pause blocked by a stale revision session (no silent credit)");
    check(await sessionStillOpen(staleRev.id), "stale revision session untouched");
  }

  // ───────────────────────────────────────── 9. role visibility (D6 / D7, Team Lead scope)
  console.log("\n[9] Role visibility (D2: staff see NO colleague availability/attendance), Accounts summaries (pre-existing), Team Lead lead/member scope");
  {
    const colleague = await mkUser(F.id, "staff");
    const me = await mkUser(F.id, "staff");
    const lead2 = await mkUser(F.id, "team_lead");
    const lead3 = await mkUser(F.id, "team_lead");
    const { project, stage } = await mkProject(F.id, lead2.id, [colleague.id, me.id, lead3.id], { stage: true });
    const task = await mkTask(F.id, project.id, colleague.id, "todo", stage!.id);
    const cCtx = ctxOf(colleague);
    await Att.checkIn(cCtx, {});
    await Att.switchTask(cCtx, { projectId: project.id, taskId: task.id });
    const cSession = await prisma.attendanceSession.findFirst({ where: { userId: colleague.id }, orderBy: { date: "desc" }, include: { taskSegments: true } });
    check((cSession?.taskSegments.length ?? 0) === 1, "setup: colleague has a task segment");

    const dirStaff: any[] = await Staff.getStaffWithAttendance(ctxOf(me), F.id);
    const row = dirStaff.find((r) => r.id === colleague.id);
    check(!!row && row.name === colleague.name && row.availability === undefined && row.todayApprovedLeave === null, "D2: staff sees the colleague as a basic directory entry with NO availability / leave field");
    check(!row.passwordHash && !row.email && !row.phone && (row.assignedTasks ?? []).length === 0 && (row.leaveRequests ?? []).length === 0, "staff directory row has no email/phone/hash, no tasks, no leave detail");
    check((row.attendanceSessions ?? []).length === 0 && !JSON.stringify(row).match(/checkInTime|taskSegments|breakRecords|present|on_leave|out_of_studio/), "D2: staff row contains no attendance, segment, break, time or presence data at all");
    const dirAcc: any[] = await Staff.getStaffWithAttendance(accCtx, F.id);
    const accRow = dirAcc.find((r) => r.id === colleague.id);
    check(!!accRow && !accRow.passwordHash && accRow.attendanceSessions.length === 1 && accRow.attendanceSessions[0].taskSegments.length === 0 && accRow.attendanceSessions[0].breakRecords.length === 0 && accRow.attendanceSessions[0].currentTaskId === null, "accounts sees the attendance summary but no segments, breaks or current task");
    const own = dirStaff.find((r) => r.id === me.id);
    check(!!own && own.email !== undefined, "own row stays complete");

    await expectError(() => Att.getAttendanceHistory(ctxOf(me), colleague.id), (e) => e.code === "NOT_FOUND", "staff cannot read a colleague's attendance history");
    await expectError(() => Att.getAttendanceHistory(accCtx, colleague.id), (e) => e.code === "NOT_FOUND", "accounts cannot read a colleague's attendance history");
    await expectError(() => Att.getTaskTimeBreakdown(ctxOf(me), cSession!.id), (e) => e.code === "NOT_FOUND", "staff cannot read a colleague's task breakdown");
    await expectError(() => Att.getTaskTimeBreakdown(accCtx, cSession!.id), (e) => e.code === "NOT_FOUND", "accounts cannot read a colleague's task breakdown");
    check((await Att.getTaskTimeBreakdown(cCtx, cSession!.id)).length === 1, "owner reads own breakdown");
    check((await Att.getAttendanceHistory(ctxOf(lead3), colleague.id)).length >= 1, "Team Lead who is only a MEMBER of the project can view (view scope = lead or member)");
    check((await Att.getAttendanceHistory(ctxOf(lead2), colleague.id)).length >= 1, "Team Lead who leads the project can view");
    const outsider = await mkUser(F.id, "team_lead");
    await expectError(() => Att.getAttendanceHistory(ctxOf(outsider), colleague.id), (e) => e.code === "NOT_FOUND", "Team Lead outside the project cannot view");
    const firmRows: any[] = await Att.getFirmAttendance(ctxOf(me), F.id);
    const fr = firmRows.find((r) => r.userId === colleague.id);
    check(!fr && firmRows.every((r) => r.userId === me.id), "D2: firm attendance for staff returns ONLY their own rows (no colleague rows)");
    const frA: any[] = await Att.getFirmAttendance(accCtx, F.id);
    const fa = frA.find((r) => r.userId === colleague.id);
    check(!!fa && fa.taskSegments.length === 0 && fa.currentTaskId === null && !!fa.checkInTime, "firm attendance for accounts: summary without segments / current task");

    const tlDir: any[] = await Staff.getTeamLeadStaffWithAttendance(ctxOf(lead3), lead3.id);
    check(tlDir.some((r) => r.id === colleague.id), "Team Lead directory includes staff of member projects");
  }

  // ───────────────────────────────────────── 10. cross-firm isolation
  console.log("\n[10] Cross-firm isolation");
  {
    const G = await mkFirm();
    const gAdmin = await mkUser(G.id, "admin");
    const f = await fx();
    await expectError(() => WS.resolveStaleSessionOptionA(ctxOf(gAdmin), f.ses.id, { adjustedEndedAt: daysAgo(2), reason: "cross firm attempt", expectedStartedAt: f.ses.startedAt }), (e) => e.statusCode === 404, "other firm's admin cannot resolve this session (404)");
    const lst = await WS.listStaleSessions(ctxOf(gAdmin));
    check(lst.every((x: any) => x.firmId === G.id), "other firm's admin cannot list this firm's sessions");
    await expectError(() => Tasks.cancelTask(ctxOf(gAdmin), f.t.id, "cross firm cancel attempt"), () => true, "other firm's admin cannot cancel this firm's task");
    check(await sessionStillOpen(f.ses.id), "session unaffected by the cross-firm attempts");
  }
}

main()
  .catch((e) => { console.error("SUITE ERROR:", e); process.exitCode = 2; })
  .finally(async () => {
    const failed = summary("work-session lifecycle (m1)");
    await prisma.$disconnect();
    if (failed) process.exitCode = 1;
  });
