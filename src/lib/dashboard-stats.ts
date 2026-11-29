/**
 * Dashboard and project statistics: pure formulas (no React, no database), unit-tested by test_dashboard_stats.ts.
 * Everything here reuses the shared definitions in task-overview.ts (open / overdue / in review / completed / blocked); nothing new is
 * invented. All dates are firm-local calendar days (YYYY-MM-DD) in the firm timezone.
 */
import {
  computeTasksOverview, OVERVIEW_COMPLETED_STATUSES, OVERVIEW_TODO_STATUSES, OVERVIEW_IN_PROGRESS_STATUSES, OVERVIEW_BLOCKED_STATUSES,
  OVERVIEW_IN_REVIEW_STATUSES, OVERVIEW_REWORK_STATUSES, weekEndSunday, type OverviewTaskInput,
} from "./task-overview";
import { weekStartMonday } from "./my-work";
import { getDateInTimezone } from "./timezone";
import { isWorkingDay, type FirmCalendar } from "./working-days";

export { weekStartMonday, weekEndSunday };

const CLOSED = new Set<string>([...OVERVIEW_COMPLETED_STATUSES, "cancelled"]);

// ── Projects ───────────────────────────────────────────────────────────────────────────────────

/**
 * ONE project progress definition (projects list, project Overview, staff profile cards):
 * completed ÷ counted tasks of that project, where counted = not archived, not cancelled, known status, assigned OR unassigned.
 * `pct` is null when the project has no counted tasks (shown as "—", not 0%).
 */
export function projectProgress(tasks: readonly OverviewTaskInput[]): { done: number; total: number; pct: number | null } {
  const m = computeTasksOverview(tasks, "UTC", "1970-01-01");
  return { done: m.completed, total: m.total, pct: m.completionPct };
}

/** A person's open and overdue task counts (the Staff list and profile): shared definitions, firm timezone, no percentage (there is no capacity model). */
export function openAndOverdue(tasks: readonly OverviewTaskInput[], timezone: string, todayStr: string): { open: number; overdue: number } {
  const m = computeTasksOverview(tasks, timezone, todayStr);
  return { open: m.active, overdue: m.overdue };
}

/** The same definition from per-status counts (used by the projects payload, which counts in SQL instead of shipping every task). */
export function projectProgressFromCounts(byStatus: Readonly<Record<string, number>>): { done: number; total: number; pct: number | null } {
  const KNOWN = new Set<string>([...OVERVIEW_TODO_STATUSES, ...OVERVIEW_IN_PROGRESS_STATUSES, ...OVERVIEW_BLOCKED_STATUSES, ...OVERVIEW_IN_REVIEW_STATUSES, ...OVERVIEW_REWORK_STATUSES, ...OVERVIEW_COMPLETED_STATUSES]);
  let total = 0, done = 0;
  for (const [status, n] of Object.entries(byStatus)) {
    if (!KNOWN.has(status)) continue; // cancelled and unknown statuses are not counted
    total += n;
    if ((OVERVIEW_COMPLETED_STATUSES as readonly string[]).includes(status)) done += n;
  }
  return { done, total, pct: total > 0 ? Math.round((done / total) * 100) : null };
}

/** A project is at risk when it has at least one overdue open task (the same rule the project Overview "Schedule" card uses). */
export function isProjectAtRisk(tasks: readonly OverviewTaskInput[], timezone: string, todayStr: string): boolean {
  return computeTasksOverview(tasks, timezone, todayStr).overdue > 0;
}

/** Active projects split into on track / at risk. `tasksByProject` holds the project-wide tasks of each ACTIVE project. */
export function projectHealth(
  activeProjectIds: readonly string[],
  tasksByProject: ReadonlyMap<string, readonly OverviewTaskInput[]>,
  timezone: string,
  todayStr: string
): { active: number; atRisk: number; onTrack: number } {
  let atRisk = 0;
  for (const id of activeProjectIds) if (isProjectAtRisk(tasksByProject.get(id) ?? [], timezone, todayStr)) atRisk++;
  return { active: activeProjectIds.length, atRisk, onTrack: activeProjectIds.length - atRisk };
}

// ── Tasks ──────────────────────────────────────────────────────────────────────────────────────

/** "Priority tasks": open (not completed, not cancelled, not archived) tasks with priority "high". */
export function countOpenPriorityTasks(tasks: ReadonlyArray<OverviewTaskInput & { priority?: string | null }>): number {
  return tasks.filter((t) => !t.isArchived && !CLOSED.has(t.status) && t.priority === "high").length;
}

export interface WeekChartTask extends OverviewTaskInput {
  completedAt?: string | Date | null;
}
export interface WeekChartDay { day: string; date: string; due: number; done: number }

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

function addDays(dateStr: string, n: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}

/**
 * "Done vs Due", Monday to Sunday of the week containing `todayStr`, firm timezone.
 *  due  = non-cancelled, non-archived tasks whose due day is that day;
 *  done = completed tasks whose completion day (completedAt) is that day, whenever they were due.
 * No baseline or filler: an empty week is all zeros.
 */
export function weekChart(tasks: readonly WeekChartTask[], timezone: string, todayStr: string): WeekChartDay[] {
  const start = weekStartMonday(todayStr);
  const days: WeekChartDay[] = DAY_NAMES.map((day, i) => ({ day, date: addDays(start, i), due: 0, done: 0 }));
  const byDate = new Map(days.map((d) => [d.date, d]));
  for (const t of tasks) {
    if (t.isArchived || t.status === "cancelled") continue;
    if (t.dueDate) {
      const d = byDate.get(getDateInTimezone(t.dueDate, timezone));
      if (d) d.due++;
    }
    if ((OVERVIEW_COMPLETED_STATUSES as readonly string[]).includes(t.status) && t.completedAt) {
      const d = byDate.get(getDateInTimezone(t.completedAt, timezone));
      if (d) d.done++;
    }
  }
  return days;
}

// ── Time and attendance ────────────────────────────────────────────────────────────────────────

/** Minutes between "HH:MM" strings (office hours). Falls back to 09:15 to 18:00 only if a value is malformed. */
export function officeDayMinutes(officeStart: string | null | undefined, officeEnd: string | null | undefined): number {
  const toMin = (s: string | null | undefined, dflt: number) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(s ?? "");
    return m ? Number(m[1]) * 60 + Number(m[2]) : dflt;
  };
  const diff = toMin(officeEnd, 18 * 60) - toMin(officeStart, 9 * 60 + 15);
  return diff > 0 ? diff : 0;
}

/** Number of working days (firm calendar: workweek, Saturday policy, holidays) from `fromStr` to `toStr`, both inclusive. */
export function workingDaysBetween(fromStr: string, toStr: string, calendar: FirmCalendar): number {
  if (fromStr > toStr) return 0;
  let n = 0;
  for (let d = fromStr, guard = 0; d <= toStr && guard < 400; d = addDays(d, 1), guard++) {
    if (isWorkingDay(d, calendar).isWorking) n++;
  }
  return n;
}

/** Expected work minutes per person from `fromStr` to `toStr` inclusive: working days × office hours. */
export function expectedMinutesPerPerson(fromStr: string, toStr: string, calendar: FirmCalendar, officeStart: string, officeEnd: string | null): number {
  return workingDaysBetween(fromStr, toStr, calendar) * officeDayMinutes(officeStart, officeEnd);
}

/** utilization = tracked ÷ expected, rounded %, null when nothing is expected (no working day yet / zero people). Not capped. */
export function utilizationPct(trackedMinutes: number, expectedMinutes: number): number | null {
  return expectedMinutes > 0 ? Math.round((trackedMinutes / expectedMinutes) * 100) : null;
}

/** On-time check-ins: share of FIRST check-ins stored as on_time among on_time + late. not_applicable and legacy rows (null) are ignored. */
export function onTimePct(lateStatuses: ReadonlyArray<string | null | undefined>): number | null {
  let onTime = 0, late = 0;
  for (const s of lateStatuses) {
    if (s === "on_time") onTime++;
    else if (s === "late") late++;
  }
  return onTime + late > 0 ? Math.round((onTime / (onTime + late)) * 100) : null;
}

/** "+4" / "-3" percentage-point change versus last week; null unless both weeks have a value. */
export function deltaPoints(current: number | null, previous: number | null): number | null {
  return current === null || previous === null ? null : current - previous;
}
