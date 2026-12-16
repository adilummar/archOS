/**
 * Performance numbers on the Me page (docs/ME_TAB_PLAN.md step 6). Pure, so the server and the tests share one definition.
 *
 * Which tasks: the person's own finished tasks in the period (same set as the Done list: assignee now, completed in the period
 * by firm day, not archived, not cancelled). A reassigned task counts for whoever holds it when it is finished.
 *
 * On time % = on-time tasks / tasks that had a due date. Tasks with no due date are left out of the percentage (counted apart).
 *   Per-task rule (owner decision 2026-12-16, src/lib/my-done.ts): handed in on or before the due date, firm timezone; for a
 *   task that went through review, "handed in" is the last submission for review, compared with the task's current due date.
 * Rework = times sent back (Task.revisionCount, summed) and the share of finished tasks sent back at least once.
 * Percentages are whole numbers (rounded half up); null when there is nothing to divide by.
 */
import { timelinessOf, type DoneTaskInput } from "./my-done";

export interface PerformanceTaskInput extends DoneTaskInput {
  revisionCount: number;
}

export interface PerformanceSummary {
  /** Finished tasks in the period. */
  finished: number;
  /** Of those, tasks with a due date (the base of the on-time %). */
  withDueDate: number;
  onTime: number;
  late: number;
  noDueDate: number;
  /** onTime / withDueDate, whole percent; null when no task had a due date. */
  onTimePct: number | null;
  /** Sum of times sent back. */
  timesSentBack: number;
  /** Tasks sent back at least once. */
  tasksSentBack: number;
  /** tasksSentBack / finished, whole percent; null when nothing was finished. */
  sentBackPct: number | null;
  /** Mean days late across late tasks, one decimal; null when none was late. */
  averageDaysLate: number | null;
}

export const pct = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part * 100) / whole) : null);

export function performanceSummary(tasks: PerformanceTaskInput[], tz: string): PerformanceSummary {
  let onTime = 0, late = 0, noDueDate = 0, daysLateSum = 0, timesSentBack = 0, tasksSentBack = 0;
  for (const t of tasks) {
    const { timeliness, daysLate } = timelinessOf(t, tz);
    if (timeliness === "on_time") onTime++;
    else if (timeliness === "late") { late++; daysLateSum += daysLate; }
    else noDueDate++;
    const back = Math.max(0, t.revisionCount || 0);
    timesSentBack += back;
    if (back > 0) tasksSentBack++;
  }
  const withDueDate = onTime + late;
  return {
    finished: tasks.length,
    withDueDate,
    onTime,
    late,
    noDueDate,
    onTimePct: pct(onTime, withDueDate),
    timesSentBack,
    tasksSentBack,
    sentBackPct: pct(tasksSentBack, tasks.length),
    averageDaysLate: late > 0 ? Math.round((daysLateSum / late) * 10) / 10 : null,
  };
}
