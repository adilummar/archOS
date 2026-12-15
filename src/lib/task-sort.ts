/**
 * Deterministic urgency ordering for the Tasks list (extracted from tasks/page.tsx, perf audit B2.1).
 *
 *  1. Overdue tasks - earliest overdue due date first
 *  2. Due today
 *  3. Upcoming - nearest due date first
 *  4. No due date
 *  5. Completed (done / approved / completed) - newest completion/due/created date first
 * Within the same group: priority (high > normal/medium > low), then title.
 *
 * Behaviour is identical to the comparator that used to live inline in the page (verified by
 * scripts/test_b2_task_sort.cjs on 4 625 real tasks + edge cases). What changed is the cost: the old comparator
 * rebuilt a status array, formatted two dates and ranked both tasks on EVERY comparison (n log n times, ~110 k
 * date lookups for 4.6 k tasks). Here each task's sort key is computed once (cached per task object) and the
 * comparator only compares primitives.
 */

import { getDateInTimezone } from "./timezone";

export interface SortableTask {
  status: string;
  priority: string;
  title: string;
  dueDate?: string | null;
  completedAt?: string | null;
  createdAt?: string | null;
}

const DONE_STATUSES = new Set(["completed", "done", "approved"]);
const PRIORITY_ORDER: Record<string, number> = { high: 1, normal: 2, medium: 2, low: 3 };

// `Intl.Collator().compare` is what `String.prototype.localeCompare(x)` uses with no locale/options, just cheaper.
const collator = new Intl.Collator();

interface SortKey {
  rank: number;
  due: string;
  doneDate: string;
  pri: number;
  title: string;
}

let cacheContext = "";
let keyCache = new WeakMap<object, SortKey>();

function keyOf(t: SortableTask, timezone: string, todayLocalStr: string): SortKey {
  let key = keyCache.get(t);
  if (key) return key;
  const isDone = DONE_STATUSES.has(t.status);
  const due = t.dueDate ? getDateInTimezone(t.dueDate, timezone) : "";
  const rank = isDone ? 5 : !due ? 4 : due < todayLocalStr ? 1 : due === todayLocalStr ? 2 : 3;
  key = {
    rank,
    due,
    doneDate: (t.completedAt || t.dueDate || t.createdAt || "") as string,
    pri: PRIORITY_ORDER[t.priority] || 2,
    title: t.title,
  };
  keyCache.set(t, key);
  return key;
}

/** Returns a new array; the input is not modified. Stable for equal keys (same as the old comparator). */
export function sortTasksByUrgency<T extends SortableTask>(tasks: readonly T[], timezone: string, todayLocalStr: string): T[] {
  const ctx = timezone + "|" + todayLocalStr;
  if (ctx !== cacheContext) {
    cacheContext = ctx;
    keyCache = new WeakMap();
  }
  const decorated = tasks.map((task) => ({ task, k: keyOf(task, timezone, todayLocalStr) }));
  decorated.sort((a, b) => {
    const x = a.k;
    const y = b.k;
    if (x.rank !== y.rank) return x.rank - y.rank;
    if ((x.rank === 1 || x.rank === 3) && x.due !== y.due) return collator.compare(x.due, y.due);
    if (x.rank === 5 && x.doneDate !== y.doneDate) return collator.compare(y.doneDate, x.doneDate);
    if (x.pri !== y.pri) return x.pri - y.pri;
    return collator.compare(x.title, y.title);
  });
  return decorated.map((d) => d.task);
}
