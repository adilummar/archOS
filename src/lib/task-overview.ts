/**
 * Tasks Overview — pure metric calculation.
 *
 * Input is the already role/firm-scoped task list from the Tasks page
 * (`authorizedTasks`, optionally narrowed by project). No fetching here.
 *
 * Rules:
 *  - Archived and cancelled tasks are excluded from every metric.
 *  - Status buckets are mutually exclusive; total === todo + inProgress + inReview + rework + completed.
 *    inReview = awaiting a reviewer decision; rework = returned to staff (revision_requested), awaiting staff action.
 *  - Statuses outside the known sets are NOT bucketed and NOT in total; they are
 *    reported via `unclassified` (diagnostics/tests only).
 *  - Overdue is an overlapping metric (never added to the total). Completed tasks are
 *    never overdue; "due today" is not overdue. Dates compare as YYYY-MM-DD in the firm timezone.
 *
 * "todo" bucket is labelled "Not Started" in the UI (todo, active, assigned and future: every task whose work has not
 * been explicitly started). Bucket mapping mirrors the Tasks page Kanban folding (tasks/page.tsx KANBAN_COLUMNS
 * and the todo/review filters) plus the page's existing "done" set.
 */
import { getDateInTimezone } from "./timezone";

export const OVERVIEW_TODO_STATUSES = ["todo", "active", "assigned", "future"] as const;
export const OVERVIEW_IN_PROGRESS_STATUSES = ["in_progress", "blocked"] as const;
export const OVERVIEW_IN_REVIEW_STATUSES = ["review", "submitted_for_review"] as const;
export const OVERVIEW_REWORK_STATUSES = ["revision_requested"] as const;
export const OVERVIEW_COMPLETED_STATUSES = ["completed", "done", "approved"] as const;

export interface OverviewTaskInput {
  status: string;
  dueDate?: string | null;
  isArchived?: boolean | null;
  /** A completed task with an open post-completion client revision (overlay only; never changes the status buckets). */
  hasOpenClientRevision?: boolean | null;
}

export interface TasksOverviewMetrics {
  total: number;
  todo: number;
  inProgress: number;
  inReview: number;
  /** Returned for rework: waiting on staff, not on a reviewer. */
  rework: number;
  completed: number;
  /** Overlapping metric — not part of `total`. */
  overdue: number;
  /** Non-cancelled, non-archived tasks with an unrecognised status (excluded from total). */
  unclassified: number;
  /** Overlapping metric (like overdue): completed tasks that currently have an open client revision. They STAY in `completed`. */
  underClientRevision: number;
}

export function computeTasksOverview(
  tasks: readonly OverviewTaskInput[],
  timezone: string,
  todayStr: string
): TasksOverviewMetrics {
  const m: TasksOverviewMetrics = {
    total: 0,
    todo: 0,
    inProgress: 0,
    inReview: 0,
    rework: 0,
    completed: 0,
    overdue: 0,
    unclassified: 0,
    underClientRevision: 0,
  };

  for (const t of tasks) {
    if (t.isArchived || t.status === "cancelled") continue;

    let isCompleted = false;
    if ((OVERVIEW_TODO_STATUSES as readonly string[]).includes(t.status)) m.todo++;
    else if ((OVERVIEW_IN_PROGRESS_STATUSES as readonly string[]).includes(t.status)) m.inProgress++;
    else if ((OVERVIEW_IN_REVIEW_STATUSES as readonly string[]).includes(t.status)) m.inReview++;
    else if ((OVERVIEW_REWORK_STATUSES as readonly string[]).includes(t.status)) m.rework++;
    else if ((OVERVIEW_COMPLETED_STATUSES as readonly string[]).includes(t.status)) {
      m.completed++;
      isCompleted = true;
      if (t.hasOpenClientRevision) m.underClientRevision++;
    } else {
      m.unclassified++;
      continue;
    }

    m.total++;

    if (!isCompleted && t.dueDate) {
      const dueStr = getDateInTimezone(t.dueDate, timezone);
      if (dueStr && dueStr < todayStr) m.overdue++;
    }
  }

  return m;
}

/** Per-assignee workload row. Counts only; no scoring or ranking. */
export interface StaffWorkloadRow {
  /** Assignee id, or null for tasks without an assignee. */
  assigneeId: string | null;
  total: number;
  completed: number;
  inProgress: number;
  overdue: number;
}

export interface WorkloadTaskInput extends OverviewTaskInput {
  assigneeId?: string | null;
}

/**
 * Staff-wise workload: one pass to bucket tasks by assignee, then the same
 * computeTasksOverview() rules per assignee, so every row follows the overview
 * definitions (cancelled/archived excluded, overdue overlaps). Rows with zero
 * actionable tasks are dropped. Output order is by assigneeId (stable);
 * callers sort for display by name, never by a performance measure.
 */
export function computeStaffWorkload(
  tasks: readonly WorkloadTaskInput[],
  timezone: string,
  todayStr: string
): StaffWorkloadRow[] {
  const byAssignee = new Map<string | null, WorkloadTaskInput[]>();
  for (const t of tasks) {
    const key = t.assigneeId ?? null;
    const list = byAssignee.get(key);
    if (list) list.push(t);
    else byAssignee.set(key, [t]);
  }
  const rows: StaffWorkloadRow[] = [];
  for (const [assigneeId, list] of byAssignee) {
    const m = computeTasksOverview(list, timezone, todayStr);
    if (m.total === 0) continue;
    rows.push({ assigneeId, total: m.total, completed: m.completed, inProgress: m.inProgress, overdue: m.overdue });
  }
  return rows.sort((a, b) => String(a.assigneeId ?? "").localeCompare(String(b.assigneeId ?? "")));
}
