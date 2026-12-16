/**
 * Performance numbers on the Me page (docs/ME_TAB_PLAN.md step 6): the pure formulas in src/lib/my-performance.ts and
 * getMyPerformance (GET /api/v1/me/performance). Fixtures cover the plan's cases: no due date, due date moved during review,
 * reassigned tasks, archived tasks, the firm-timezone midnight edge, and the MY_PERFORMANCE switch.
 * WRITES test rows: test_ws_kit refuses anything but archos_remed* / archos_cr_test.
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkProject, mkUser, mkTask } from "./test_ws_kit";
import { getMyDoneWork, getMyPerformance } from "./src/services/me-work.service";
import { requireFeature } from "./src/services/feature.service";
import { performanceSummary, pct, type PerformanceTaskInput } from "./src/lib/my-performance";

const tz = "Asia/Kolkata";
const T = (o: Partial<PerformanceTaskInput>): PerformanceTaskInput => ({ dueDate: null, completedAt: "2026-03-01T10:00:00Z", revisionCount: 0, ...o });
const one = (o: Partial<PerformanceTaskInput>) => performanceSummary([T(o)], tz);

async function main() {
  console.log("[1] Formulas");
  const empty = performanceSummary([], tz);
  check(empty.finished === 0 && empty.onTimePct === null && empty.sentBackPct === null && empty.averageDaysLate === null, "nothing finished: no percentages (no 0% shown)");
  check(pct(2, 3) === 67 && pct(1, 3) === 33 && pct(1, 8) === 13 && pct(0, 5) === 0 && pct(1, 0) === null, "whole percent, half rounded up, nothing to divide by = null");

  const mix = performanceSummary([
    T({ dueDate: "2026-03-10T00:00:00Z", completedAt: "2026-03-09T10:00:00Z" }), // on time
    T({ dueDate: "2026-03-10T00:00:00Z", completedAt: "2026-03-10T10:00:00Z", revisionCount: 1 }), // on time, sent back once
    T({ dueDate: "2026-03-10T00:00:00Z", completedAt: "2026-03-05T10:00:00Z", revisionCount: 2 }), // on time, sent back twice
    T({ dueDate: "2026-03-10T00:00:00Z", completedAt: "2026-03-12T10:00:00Z" }), // 2 days late
    T({ completedAt: "2026-03-12T10:00:00Z" }), // no due date
  ], tz);
  check(mix.finished === 5 && mix.withDueDate === 4 && mix.onTime === 3 && mix.late === 1 && mix.noDueDate === 1, "counts: 3 on time, 1 late, 1 without a due date");
  check(mix.onTimePct === 75, "on time % = 3 of the 4 with a due date (no-due-date task left out of the base)");
  check(mix.timesSentBack === 3 && mix.tasksSentBack === 2 && mix.sentBackPct === 40, "rework: sent back 3 times, 2 of 5 tasks = 40%");
  check(mix.averageDaysLate === 2, "average days late");
  const avg = performanceSummary([T({ dueDate: "2026-03-10T00:00:00Z", completedAt: "2026-03-11T10:00:00Z" }), T({ dueDate: "2026-03-10T00:00:00Z", completedAt: "2026-03-12T10:00:00Z" })], tz);
  check(avg.averageDaysLate === 1.5 && avg.onTimePct === 0, "average of 1 and 2 days late = 1.5; all late = 0% (not null)");
  check(one({ revisionCount: -1 }).timesSentBack === 0, "a bad negative count never lowers the total");
  check(one({}).onTimePct === null && one({}).noDueDate === 1, "only tasks without a due date: on time % not shown");

  // Firm timezone midnight edge (IST = UTC+5:30). Due 10 Mar stored either as UTC midnight or as IST midnight.
  for (const due of ["2026-03-10T00:00:00Z", "2026-03-09T18:30:00Z"]) {
    check(one({ dueDate: due, completedAt: "2026-03-10T18:29:00Z" }).onTime === 1, `handed in 10 Mar 23:59 IST, due ${due} = on time`);
    const l = one({ dueDate: due, completedAt: "2026-03-10T18:31:00Z" });
    check(l.late === 1 && l.averageDaysLate === 1, `handed in 11 Mar 00:01 IST (still 10 Mar in UTC), due ${due} = 1 day late`);
  }

  // Due date moved during review: owner rule (2026-12-16) = last hand-in compared with the current due date.
  check(one({ dueDate: "2026-03-20T00:00:00Z", lastSubmittedAt: "2026-03-18T10:00:00Z", approvedAt: "2026-03-22T10:00:00Z", completedAt: "2026-03-22T10:00:00Z", revisionCount: 1 }).onTime === 1,
    "first handed in late for the old 10 Mar date, sent back with the due date moved to 20 Mar, handed in 18 Mar = on time");
  const back = one({ dueDate: "2026-03-10T00:00:00Z", lastSubmittedAt: "2026-03-14T10:00:00Z", approvedAt: "2026-03-15T10:00:00Z", completedAt: "2026-03-15T10:00:00Z", revisionCount: 1 });
  check(back.late === 1 && back.averageDaysLate === 4 && back.tasksSentBack === 1, "handed in on time, sent back, due date not moved, handed in again 14 Mar = 4 days late, rework 1");
  check(one({ dueDate: "2026-03-10T00:00:00Z", lastSubmittedAt: "2026-03-09T10:00:00Z", approvedAt: "2026-03-30T10:00:00Z", completedAt: "2026-03-30T10:00:00Z" }).onTime === 1,
    "a slow reviewer does not make the assignee late");

  console.log("[2] Service: own finished tasks, real rows");
  const firm = await mkFirm(), other = await mkFirm();
  const tl = ctxOf(await mkUser(firm.id, "team_lead")), staff = ctxOf(await mkUser(firm.id, "staff")), staff2 = ctxOf(await mkUser(firm.id, "staff"));
  const stranger = ctxOf(await mkUser(other.id, "staff"));
  const { project } = await mkProject(firm.id, tl.userId, [staff.userId, staff2.userId]);
  const mk = async (who: string, status: string, data: object) => {
    const task = await mkTask(firm.id, project.id, who, status);
    return prisma.task.update({ where: { id: task.id }, data });
  };
  const D = (s: string) => new Date(s);
  // March 2026 in the firm (IST). Staff's finished tasks:
  await mk(staff.userId, "completed", { dueDate: D("2026-03-10T00:00:00Z"), completedAt: D("2026-03-10T18:29:00Z") }); // on time (23:59 IST)
  await mk(staff.userId, "completed", { dueDate: D("2026-03-10T00:00:00Z"), completedAt: D("2026-03-10T18:31:00Z") }); // 1 day late (00:01 IST)
  await mk(staff.userId, "done", { dueDate: D("2026-03-20T00:00:00Z"), lastSubmittedAt: D("2026-03-18T10:00:00Z"), approvedAt: D("2026-03-22T10:00:00Z"), completedAt: D("2026-03-22T10:00:00Z"), revisionCount: 2 }); // due moved in review: on time, sent back twice
  await mk(staff.userId, "completed", { completedAt: D("2026-03-12T10:00:00Z") }); // no due date
  await mk(staff.userId, "completed", { dueDate: D("2026-03-01T00:00:00Z"), completedAt: D("2026-02-28T19:00:00Z") }); // 1 Mar 00:30 IST: in March, on time
  // Not counted for staff:
  await mk(staff.userId, "completed", { dueDate: D("2026-03-01T00:00:00Z"), completedAt: D("2026-03-05T10:00:00Z"), isArchived: true }); // archived
  await mk(staff.userId, "cancelled", { dueDate: D("2026-03-01T00:00:00Z"), completedAt: D("2026-03-05T10:00:00Z") }); // cancelled
  await mk(staff.userId, "completed", { dueDate: D("2026-03-01T00:00:00Z"), completedAt: D("2026-03-31T18:31:00Z") }); // 1 Apr IST: outside March
  await mk(staff.userId, "in_progress", { dueDate: D("2026-03-01T00:00:00Z"), completedAt: D("2026-03-05T10:00:00Z") }); // reopened
  // Reassigned: started by staff2, handed to staff, finished late. Counts for staff (holder at finish), never for staff2.
  const moved = await mk(staff2.userId, "in_progress", { dueDate: D("2026-03-15T00:00:00Z") });
  await prisma.task.update({ where: { id: moved.id }, data: { assigneeId: staff.userId, status: "completed", completedAt: D("2026-03-18T10:00:00Z"), revisionCount: 1 } });
  // Reassigned the other way: staff's task moved to staff2 before it was finished.
  const away = await mk(staff.userId, "in_progress", { dueDate: D("2026-03-15T00:00:00Z") });
  await prisma.task.update({ where: { id: away.id }, data: { assigneeId: staff2.userId, status: "completed", completedAt: D("2026-03-14T10:00:00Z") } });
  await mk(tl.userId, "completed", { dueDate: D("2026-03-15T00:00:00Z"), completedAt: D("2026-03-20T10:00:00Z") });

  const p = await getMyPerformance(staff, { from: "2026-03-01", to: "2026-03-31" });
  check(p.from === "2026-03-01" && p.to === "2026-03-31", "range echoed");
  check(p.finished === 6, `6 finished tasks (5 own + 1 reassigned to me; archived, cancelled, reopened, April, moved away left out) — got ${p.finished}`);
  check(p.withDueDate === 5 && p.onTime === 3 && p.late === 2 && p.noDueDate === 1, `3 on time, 2 late, 1 without a due date — got ${p.onTime}/${p.late}/${p.noDueDate}`);
  check(p.onTimePct === 60, `on time 3 of 5 = 60% — got ${p.onTimePct}`);
  check(p.timesSentBack === 3 && p.tasksSentBack === 2 && p.sentBackPct === 33, `rework: 3 times, 2 of 6 tasks = 33% — got ${p.timesSentBack}/${p.tasksSentBack}/${p.sentBackPct}`);
  check(p.averageDaysLate === 2, `average days late (1 and 3) = 2 — got ${p.averageDaysLate}`);

  const done = await getMyDoneWork(staff, { from: "2026-03-01", to: "2026-03-31" });
  const fromRows = { n: done.tasks.length, on: done.tasks.filter((t) => t.timeliness === "on_time").length, late: done.tasks.filter((t) => t.timeliness === "late").length, back: done.tasks.reduce((s, t) => s + t.sentBack, 0) };
  check(fromRows.n === p.finished && fromRows.on === p.onTime && fromRows.late === p.late && fromRows.back === p.timesSentBack, "numbers match the Done list rows for the same period, task for task");

  // Independent calculation in SQL, not using the TypeScript rules. Task times are stored as timestamp without time zone holding
  // UTC: read them as UTC, then move them to the firm timezone.
  const sql = (await prisma.$queryRaw<{ n: number; on: number; late: number; nodue: number; back: number; tasksback: number; dayslate: number }[]>`
    WITH t AS (
      SELECT "revisionCount" AS rc, (("dueDate" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata')::date AS due,
        ((CASE WHEN "approvedAt" IS NOT NULL AND "lastSubmittedAt" IS NOT NULL THEN "lastSubmittedAt" ELSE "completedAt" END) AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date AS handed
      FROM "Task" WHERE "firmId" = ${firm.id} AND "assigneeId" = ${staff.userId} AND "isArchived" = false
        AND status IN ('completed','done','approved') AND (("completedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata')::date BETWEEN '2026-03-01' AND '2026-03-31')
    SELECT COUNT(*)::int n, COUNT(*) FILTER (WHERE handed <= due)::int "on", COUNT(*) FILTER (WHERE handed > due)::int late,
      COUNT(*) FILTER (WHERE due IS NULL)::int nodue, COALESCE(SUM(rc), 0)::int back, COUNT(*) FILTER (WHERE rc > 0)::int tasksback,
      COALESCE(SUM(handed - due) FILTER (WHERE handed > due), 0)::int dayslate FROM t`)[0];
  check(sql.n === p.finished && sql.on === p.onTime && sql.late === p.late && sql.nodue === p.noDueDate && sql.back === p.timesSentBack
    && sql.tasksback === p.tasksSentBack && sql.dayslate / sql.late === p.averageDaysLate, `independent SQL gives the same numbers — SQL ${JSON.stringify(sql)}`);

  const p2 = await getMyPerformance(staff2, { from: "2026-03-01", to: "2026-03-31" });
  check(p2.finished === 1 && p2.onTime === 1, "staff2 gets only the task they held at finish (the one moved to them), not the one moved away");
  const ptl = await getMyPerformance(tl, { from: "2026-03-01", to: "2026-03-31" });
  check(ptl.finished === 1 && ptl.late === 1, "Team Lead: own tasks only, not the team's");
  const ps = await getMyPerformance(stranger, { from: "2026-03-01", to: "2026-03-31" });
  check(ps.finished === 0 && ps.onTimePct === null, "another firm's user sees nothing");
  const feb = await getMyPerformance(staff, { from: "2026-02-01", to: "2026-02-28" });
  check(feb.finished === 0, "28 Feb 19:00 UTC is 1 Mar in the firm: not in February");

  await expectError(() => getMyPerformance(staff, { from: "2026-03-31", to: "2026-03-01" }), (e) => e?.statusCode === 422, "reversed range refused (same rules as Done)");
  const wk = await getMyPerformance(staff, {});
  check(wk.from <= wk.today && wk.today <= wk.to, "no dates = this week");

  console.log("[3] MY_PERFORMANCE switch");
  await expectError(() => requireFeature(staff, "MY_PERFORMANCE"), (e) => String(e?.message).includes("FEATURE_DISABLED:MY_PERFORMANCE"), "off by default: the route refuses");
  const on = await mkFirm();
  await prisma.firm.update({ where: { id: on.id }, data: { enabledFeatures: { push: "MY_PERFORMANCE" } } });
  const onUser = ctxOf(await mkUser(on.id, "staff"));
  let allowed = true;
  try { await requireFeature(onUser, "MY_PERFORMANCE"); } catch { allowed = false; }
  check(allowed, "a firm with the module switched on is let through");

  summary("me performance");
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
