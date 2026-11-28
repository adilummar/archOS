import { parseISO } from "date-fns";
import { isTaskCompleted } from "./task-utils";
import { isOverviewInProgress } from "./task-overview";

/**
 * Task filters of the Staff profile "Tasks" tab (pure). Same convention as the firm Tasks page:
 *  - "All" is the WORKING list: everything that is not finished. Finished tasks (completed / done / approved) have their own
 *    "Done" filter and count.
 *  - Cancelled and archived tasks never appear (the profile API already excludes them); if one slips through it is kept out of
 *    both All and Done and is not overdue.
 */
export type ProfileTaskFilter = "all" | "in_progress" | "overdue" | "done";

interface ProfileTaskLike {
  status: string;
  /** Task.isBlocked flag: a flagged task is Blocked, not In progress (one definition, see task-overview.ts). */
  isBlocked?: boolean | null;
  dueDate?: string | Date | null;
}

function isCancelled(t: ProfileTaskLike): boolean {
  return t.status === "cancelled";
}

export function isProfileTaskWorking(t: ProfileTaskLike): boolean {
  return !isTaskCompleted(t.status) && !isCancelled(t);
}

export function isProfileTaskOverdue(t: ProfileTaskLike, now: Date): boolean {
  if (!isProfileTaskWorking(t) || !t.dueDate) return false;
  const due = typeof t.dueDate === "string" ? parseISO(t.dueDate) : t.dueDate;
  return !isNaN(due.getTime()) && due < now;
}

export function matchesProfileTaskFilter(t: ProfileTaskLike, filter: ProfileTaskFilter, now: Date): boolean {
  if (filter === "done") return isTaskCompleted(t.status);
  if (filter === "overdue") return isProfileTaskOverdue(t, now);
  if (filter === "in_progress") return isOverviewInProgress(t);
  return isProfileTaskWorking(t); // "all"
}

export function profileTaskCounts(tasks: ProfileTaskLike[], now: Date): Record<ProfileTaskFilter, number> {
  const counts: Record<ProfileTaskFilter, number> = { all: 0, in_progress: 0, overdue: 0, done: 0 };
  for (const t of tasks) {
    for (const f of Object.keys(counts) as ProfileTaskFilter[]) {
      if (matchesProfileTaskFilter(t, f, now)) counts[f] += 1;
    }
  }
  return counts;
}
