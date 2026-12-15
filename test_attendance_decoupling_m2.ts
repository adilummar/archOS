/**
 * Test Suite for Milestone M2: Attendance Integration & Workday Decoupling
 * Verified against disposable database archos_cr_test
 */

import { prisma } from "./src/lib/db";
import type { AuthContext } from "./src/services/auth.service";
import * as AttendanceService from "./src/services/attendance.service";
import * as Coordinator from "./src/lib/work-session-coordinator";
import { withAuthTx } from "./src/lib/db-tx";

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    passed++;
    console.log(`  [PASS] ${message}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${message}`);
  }
}

async function main() {
  console.log("=== RUNNING M2 ATTENDANCE DECOUPLING TEST SUITE ===");

  const firm = await prisma.firm.findFirstOrThrow({ where: { slug: "cr-demo" } });
  const staff = await prisma.user.findFirstOrThrow({ where: { email: "crstaffb@cr.local.test", firmId: firm.id } });
  const ctxStaff: AuthContext = { userId: staff.id, firmId: firm.id, role: staff.role };

  const [taskA, taskB] = await prisma.task.findMany({
    where: { firmId: firm.id, assigneeId: staff.id, isArchived: false, status: { notIn: ["completed", "cancelled"] } },
    take: 2,
  });

  // Clean any previous attendance and work sessions for today for staff
  const today = new Date().toISOString().slice(0, 10);
  await prisma.attendanceSession.deleteMany({
    where: { firmId: firm.id, userId: staff.id, date: today },
  });
  await prisma.taskWorkSession.updateMany({
    where: { firmId: firm.id, userId: staff.id, endedAt: null },
    data: { endedAt: new Date(), durationSeconds: 10, endReason: "test_m2_prep" },
  });

  // 1. Check in WITHOUT choosing a task (workday only)
  console.log("\n--- 1. Check-in without project or task ---");
  const attSession = await AttendanceService.checkIn(ctxStaff);
  assert(attSession !== null, "Check-in succeeded without projectId or taskId");
  assert(attSession?.status === "working", "Attendance status is 'working'");
  assert(attSession?.currentTaskId === null, "currentTaskId is null");
  assert(attSession?.currentProjectId === null, "currentProjectId is null");
  assert(attSession?.workIntervals.length === 1, "First work interval created");

  const openWorkSessions = await prisma.taskWorkSession.count({
    where: { firmId: firm.id, userId: staff.id, endedAt: null },
  });
  assert(openWorkSessions === 0, "Check-in did NOT create any TaskWorkSession");

  // 2. Explicitly start Task A
  console.log("\n--- 2. Explicit task start ---");
  await withAuthTx(ctxStaff, async (tx) => {
    const startRes = await Coordinator.beginTaskWorkSessionTx(tx, ctxStaff, taskA.id);
    assert(startRes.created, "Explicitly started Task A work session");
  });

  const activeAfterStart = await prisma.taskWorkSession.findFirst({
    where: { firmId: firm.id, userId: staff.id, endedAt: null },
  });
  assert(activeAfterStart?.taskId === taskA.id, "Active TaskWorkSession is on Task A");

  // 3. Take break -> must close TaskWorkSession
  console.log("\n--- 3. Break start closes task timer ---");
  await AttendanceService.startBreak(ctxStaff, attSession!.id);
  const breakActiveSession = await prisma.taskWorkSession.findFirst({
    where: { firmId: firm.id, userId: staff.id, endedAt: null },
  });
  assert(breakActiveSession === null, "Break start closed the active TaskWorkSession");
  const closedOnBreak = await prisma.taskWorkSession.findUnique({
    where: { id: activeAfterStart!.id },
  });
  assert(closedOnBreak?.endReason === "break", "Closed with endReason 'break'");

  // 4. End break -> resumes attendance shift, does NOT automatically resume task
  console.log("\n--- 4. Break end resumes attendance, does not auto-resume task ---");
  const resumedAtt = await AttendanceService.endBreak(ctxStaff, attSession!.id);
  assert(resumedAtt?.status === "working", "Attendance resumed to 'working'");
  const openAfterBreak = await prisma.taskWorkSession.count({
    where: { firmId: firm.id, userId: staff.id, endedAt: null },
  });
  assert(openAfterBreak === 0, "Break end did NOT automatically resume a task work session");

  // 5. Start Task B, then interim departure
  console.log("\n--- 5. Interim departure closes task timer ---");
  await withAuthTx(ctxStaff, async (tx) => {
    await Coordinator.beginTaskWorkSessionTx(tx, ctxStaff, taskB.id);
  });
  assert(
    (await prisma.taskWorkSession.count({ where: { firmId: firm.id, userId: staff.id, endedAt: null } })) === 1,
    "Task B session is active"
  );
  await AttendanceService.interimDeparture(ctxStaff, attSession!.id);
  assert(
    (await prisma.taskWorkSession.count({ where: { firmId: firm.id, userId: staff.id, endedAt: null } })) === 0,
    "Interim departure closed active TaskWorkSession"
  );

  // 6. Return from interim departure (same day check-in) and start task
  console.log("\n--- 6. Same-day return and checkout ---");
  await AttendanceService.checkIn(ctxStaff);
  await withAuthTx(ctxStaff, async (tx) => {
    await Coordinator.beginTaskWorkSessionTx(tx, ctxStaff, taskA.id);
  });
  assert(
    (await prisma.taskWorkSession.count({ where: { firmId: firm.id, userId: staff.id, endedAt: null } })) === 1,
    "Task A session active before checkout"
  );

  // 7. Checkout safely closes task work session
  await AttendanceService.checkOut(ctxStaff, attSession!.id);
  const afterCheckoutSessions = await prisma.taskWorkSession.findMany({
    where: { firmId: firm.id, userId: staff.id, endedAt: null },
  });
  assert(afterCheckoutSessions.length === 0, "Check-out safely closed all active task work sessions");

  const lastClosed = await prisma.taskWorkSession.findFirst({
    where: { firmId: firm.id, userId: staff.id, taskId: taskA.id },
    orderBy: { startedAt: "desc" },
  });
  assert(lastClosed?.endReason === "checkout", "Last session closed with endReason 'checkout'");

  console.log(`\n=== RESULTS: ${passed} PASSED | ${failed} FAILED ===`);
  await prisma.$disconnect();
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error("M2 TEST FAILURE:", e);
  process.exit(1);
});
