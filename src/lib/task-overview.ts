/**
 * Tasks Overview — pure metric calculation.
 *
 * Input is the already role/firm-scoped task list from the Tasks page
 * (`authorizedTasks`, optionally narrowed by project). No fetching here.
 *
 * Rules:
 *  - Archived and cancelled tasks are excluded from every metric.
 *  - Status buckets are mutually exclusive; total === todo + inProgress + blocked + inReview + rework + completed.
 *    inReview = awaiting a reviewer decision; rework = returned to staff (revision_requested), awaiting staff action.
 *    blocked = status "blocked" OR the task's isBlocked flag, on a task that is not completed. Blocked WINS over the other
 *    open buckets, so a task is never counted twice and "In progress" never includes a blocked task. ONE definition for the whole
 *    page: the strip, the Team Workload overview and the In progress pill all use isOverviewBlocked / isOverviewInProgress.
 *  - Statuses outside the known sets are NOT bucketed and NOT in total; they are
 *    reported via `unclassified` (diagnostics/tests only).
 *  - Overdue, dueToday and dueThisWeek are overlapping metrics (never added to the total); they only look at tasks that are not
 *    completed and NOT IN REVIEW (owner 2026-12-13: a submitted task waits on the reviewer, not the assignee). Overdue = due date before today; dueToday = due date is today (so a task due today is not overdue);
 *    dueThisWeek = due from today to the Sunday of the current Monday-to-Sunday week, TODAY INCLUDED (so it overlaps dueToday).
 *    All dates compare as YYYY-MM-DD in the firm timezone.
 *  - active = every counted task that is not completed and not in review (the working list; owner 2026-12-13); completionPct = completed / total, rounded (null when there are no tasks).
 *
 * "todo" bucket is labelled "Not Started" in the UI (todo, active, assigned and future: every task whose work has not
 * been explicitly started). Bucket mapping mirrors the Tasks page Kanban folding (tasks/page.tsx KANBAN_COLUMNS
 * and the todo/review filters) plus the page's existing "done" set.
 */
import { getDateInTimezone } from "./timezone";

export const OVERVIEW_TODO_STATUSES = ["todo", "active", "assigned", "future"] as const;
export const OVERVIEW_IN_PROGRESS_STATUSES = ["in_progress"] as const;
export const OVERVIEW_BLOCKED_STATUSES = ["blocked"] as const;
export const OVERVIEW_IN_REVIEW_STATUSES = ["review", "submitted_for_review"] as const;
export const OVERVIEW_REWORK_STATUSES = ["revision_requested"] as const;
export const OVERVIEW_COMPLETED_STATUSES = ["completed", "done", "approved"] as const;

export interface OverviewTaskInput {
  status: string;
  dueDate?: string | null;
  isArchived?: boolean | null;
  /** Task.isBlocked flag (a task can be flagged blocked while its status is still todo / in_progress). */
  isBlocked?: boolean | null;
  /** A completed task with an open post-completion client revision (overlay only; never changes the status buckets). */
  hasOpenClientRevision?: boolean | null;
}

export interface TasksOverviewMetrics {
  total: number;
  todo: number;
  inProgress: number;
  /** Status "blocked" or the isBlocked flag on a task that is not completed. Its own bucket: never also counted in inProgress. */
  blocked: number;
  inReview: number;
  /** Returned for rework: waiting on staff, not on a reviewer. */
  rework: number;
  completed: number;
  /** Overlapping metric — not part of `total`. */
  overdue: number;
  /** Overlapping: not completed, due today (firm timezone). */
  dueToday: number;
  /** Overlapping: not completed, due from today to Sunday of the current Monday-to-Sunday week (today included). */
  dueThisWeek: number;
  /** Counted tasks still to be worked on: not completed and not in review (= total - completed - inReview). */
  active: number;
  /** completed / total as a whole percent, null when there are no tasks. */
  completionPct: number | null;
  /** Non-cancelled, non-archived tasks with an unrecognised status (excluded from total). */
  unclassified: number;
  /** Overlapping metric (like overdue): completed tasks that currently have an open client revision. They STAY in `completed`. */
  underClientRevision: number;
}

/** YYYY-MM-DD of the Sunday that ends the Monday-to-Sunday week containing `dateStr` (a Sunday is its own week end). */
export function weekEndSunday(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay(); // 0 = Sunday
  dt.setUTCDate(dt.getUTCDate() + (dow === 0 ? 0 : 7 - dow));
  return dt.toISOString().slice(0, 10);
}

/** Blocked = status "blocked" or the isBlocked flag, on a task that is not completed. */
export function isOverviewBlocked(t: { status: string; isBlocked?: boolean | null }): boolean {
  if ((OVERVIEW_COMPLETED_STATUSES as readonly string[]).includes(t.status) || t.status === "cancelled") return false;
  return (OVERVIEW_BLOCKED_STATUSES as readonly string[]).includes(t.status) || !!t.isBlocked;
}

/** In progress = status "in_progress" and not blocked. The Tasks page "In progress" pill and the overview card both use this. */
export function isOverviewInProgress(t: { status: string; isBlocked?: boolean | null }): boolean {
  return (OVERVIEW_IN_PROGRESS_STATUSES as readonly string[]).includes(t.status) && !isOverviewBlocked(t);
}

/** Submitted and waiting for a reviewer decision: not on the working list (All / open / overdue), has its own "In review" pill. */
export function isInReviewStatus(status: string): boolean {
  return (OVERVIEW_IN_REVIEW_STATUSES as readonly string[]).includes(status);
}

function isKnownOpenStatus(status: string): boolean {
  return (
    (OVERVIEW_TODO_STATUSES as readonly string[]).includes(status) ||
    (OVERVIEW_IN_PROGRESS_STATUSES as readonly string[]).includes(status) ||
    (OVERVIEW_BLOCKED_STATUSES as readonly string[]).includes(status) ||
    (OVERVIEW_IN_REVIEW_STATUSES as readonly string[]).includes(status) ||
    (OVERVIEW_REWORK_STATUSES as readonly string[]).includes(status)
  );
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
    blocked: 0,
    inReview: 0,
    rework: 0,
    completed: 0,
    overdue: 0,
    dueToday: 0,
    dueThisWeek: 0,
    active: 0,
    completionPct: null,
    unclassified: 0,
    underClientRevision: 0,
  };

  const weekEnd = weekEndSunday(todayStr);
  for (const t of tasks) {
    if (t.isArchived || t.status === "cancelled") continue;

    let isCompleted = false;
    let isInReview = false;
    if (isOverviewBlocked(t) && isKnownOpenStatus(t.status)) m.blocked++;
    else if ((OVERVIEW_TODO_STATUSES as readonly string[]).includes(t.status)) m.todo++;
    else if ((OVERVIEW_IN_PROGRESS_STATUSES as readonly string[]).includes(t.status)) m.inProgress++;
    else if ((OVERVIEW_IN_REVIEW_STATUSES as readonly string[]).includes(t.status)) { m.inReview++; isInReview = true; }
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

    if (!isCompleted && !isInReview && t.dueDate) {
      const dueStr = getDateInTimezone(t.dueDate, timezone);
      if (dueStr) {
        if (dueStr < todayStr) m.overdue++;
        else {
          if (dueStr === todayStr) m.dueToday++;
          if (dueStr <= weekEnd) m.dueThisWeek++;
        }
      }
    }
  }

  m.active = m.total - m.completed - m.inReview;
  m.completionPct = m.total > 0 ? Math.round((m.completed / m.total) * 100) : null;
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
