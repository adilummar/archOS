/**
 * "My Work" (Staff side panel) — pure logic. Input is data the caller already loaded for THEMSELVES (their own task list, their own
 * attendance history, the meetings / visits of their projects, their own leave); nothing here fetches or widens access. Reuses the
 * Tasks page definitions (task-overview.ts): one definition of overdue / due today / this week (Monday to Sunday, firm timezone),
 * blocked, rework and in progress, so the panel never disagrees with the Tasks page.
 *
 * Pending-task groups are mutually exclusive: a task appears once, under the FIRST group that fits, in this order:
 *   overdue > due today > sent back (rework) > blocked > due this week > in progress > waiting for review > not started.
 */
import { getDateInTimezone } from "./timezone";
import {
  OVERVIEW_COMPLETED_STATUSES,
  OVERVIEW_IN_REVIEW_STATUSES,
  OVERVIEW_IN_PROGRESS_STATUSES,
  OVERVIEW_REWORK_STATUSES,
  OVERVIEW_TODO_STATUSES,
  computeTasksOverview,
  isOverviewBlocked,
  weekEndSunday,
  type TasksOverviewMetrics,
} from "./task-overview";

export interface MyWorkTask {
  id: string;
  title: string;
  status: string;
  priority?: string | null;
  dueDate?: string | null;
  isBlocked?: boolean | null;
  isArchived?: boolean | null;
  completedAt?: string | null;
  projectId?: string | null;
  projectName?: string | null;
  /** Latest review cycle (newest first), as the staff task list returns it. */
  reviewCycles?: Array<{ remark?: string | null; statusRequested?: string | null; createdAt?: string | null }> | null;
}

export type PendingGroupId = "overdue" | "due_today" | "rework" | "blocked" | "due_week" | "in_progress" | "in_review" | "not_started";

export const PENDING_GROUP_ORDER: PendingGroupId[] = ["overdue", "due_today", "rework", "blocked", "due_week", "in_progress", "in_review", "not_started"];
export const PENDING_GROUP_LABEL: Record<PendingGroupId, string> = {
  overdue: "Overdue",
  due_today: "Due today",
  rework: "Sent back to me",
  blocked: "Blocked",
  due_week: "Due this week",
  in_progress: "In progress",
  in_review: "Waiting for review",
  not_started: "Not started",
};

/** Statuses a staff member may start / resume (same set as the workspace and the coordinator). */
export const STARTABLE_STATUSES = ["todo", "assigned", "active", "in_progress", "revision_requested"] as const;

const PRIORITY_RANK: Record<string, number> = { high: 0, urgent: 0, normal: 1, medium: 1, low: 2 };
const prio = (p?: string | null) => PRIORITY_RANK[(p ?? "normal").toLowerCase()] ?? 1;

/** Counted = not archived, not cancelled, known status (same rule as computeTasksOverview). */
function isOpenCounted(t: MyWorkTask): boolean {
  if (t.isArchived || t.status === "cancelled") return false;
  if ((OVERVIEW_COMPLETED_STATUSES as readonly string[]).includes(t.status)) return false;
  return (
    (OVERVIEW_TODO_STATUSES as readonly string[]).includes(t.status) ||
    (OVERVIEW_IN_PROGRESS_STATUSES as readonly string[]).includes(t.status) ||
    (OVERVIEW_IN_REVIEW_STATUSES as readonly string[]).includes(t.status) ||
    (OVERVIEW_REWORK_STATUSES as readonly string[]).includes(t.status) ||
    t.status === "blocked"
  );
}

/** The single group an OPEN task belongs to (null for completed / cancelled / archived / unknown). */
export function pendingGroupOf(t: MyWorkTask, tz: string, todayStr: string): PendingGroupId | null {
  if (!isOpenCounted(t)) return null;
  const due = t.dueDate ? getDateInTimezone(t.dueDate, tz) : "";
  if (due && due < todayStr) return "overdue";
  if (due && due === todayStr) return "due_today";
  if ((OVERVIEW_REWORK_STATUSES as readonly string[]).includes(t.status)) return "rework";
  if (isOverviewBlocked(t)) return "blocked";
  if (due && due <= weekEndSunday(todayStr)) return "due_week";
  if ((OVERVIEW_IN_PROGRESS_STATUSES as readonly string[]).includes(t.status)) return "in_progress";
  if ((OVERVIEW_IN_REVIEW_STATUSES as readonly string[]).includes(t.status)) return "in_review";
  return "not_started";
}

/** Priority (high first), then due date (earliest first, none last), then title: deterministic. */
function compareTasks(a: MyWorkTask, b: MyWorkTask, tz: string): number {
  const p = prio(a.priority) - prio(b.priority);
  if (p) return p;
  const da = a.dueDate ? getDateInTimezone(a.dueDate, tz) : "9999-12-31";
  const db = b.dueDate ? getDateInTimezone(b.dueDate, tz) : "9999-12-31";
  if (da !== db) return da < db ? -1 : 1;
  return a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
}

export interface PendingGroup { id: PendingGroupId; label: string; tasks: MyWorkTask[] }

/** Non-empty groups, in display order, each sorted; a task is listed exactly once. */
export function groupPendingTasks(tasks: readonly MyWorkTask[], tz: string, todayStr: string): PendingGroup[] {
  const buckets = new Map<PendingGroupId, MyWorkTask[]>();
  for (const t of tasks) {
    const g = pendingGroupOf(t, tz, todayStr);
    if (!g) continue;
    const list = buckets.get(g);
    if (list) list.push(t); else buckets.set(g, [t]);
  }
  return PENDING_GROUP_ORDER.filter((g) => buckets.has(g)).map((g) => ({ id: g, label: PENDING_GROUP_LABEL[g], tasks: buckets.get(g)!.sort((a, b) => compareTasks(a, b, tz)) }));
}

/**
 * "Next up": the task to start next. Only startable, not blocked tasks that are not already running. Overdue first, then due today,
 * then sent back, then the rest by priority / due date. null when there is nothing to start.
 */
export function pickNextUp(tasks: readonly MyWorkTask[], tz: string, todayStr: string, runningTaskId?: string | null): MyWorkTask | null {
  const rank: Record<string, number> = { overdue: 0, due_today: 1, rework: 2 };
  const candidates = tasks.filter(
    (t) => t.id !== runningTaskId && (STARTABLE_STATUSES as readonly string[]).includes(t.status) && isOpenCounted(t) && !isOverviewBlocked(t)
  );
  if (candidates.length === 0) return null;
  const key = (t: MyWorkTask) => rank[pendingGroupOf(t, tz, todayStr) ?? ""] ?? 3;
  return [...candidates].sort((a, b) => key(a) - key(b) || compareTasks(a, b, tz))[0];
}

/** Monday of the week containing `dateStr` (YYYY-MM-DD). */
export function weekStartMonday(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay(); // 0 = Sunday
  dt.setUTCDate(dt.getUTCDate() - (dow === 0 ? 6 : dow - 1));
  return dt.toISOString().slice(0, 10);
}

export interface MyWorkSummary extends TasksOverviewMetrics {
  /** Completed tasks whose completion date (firm timezone) falls in the current Monday-to-Sunday week. */
  doneThisWeek: number;
}

/** The caller's own counts: the shared overview definitions plus "done this week". */
export function summarizeMyWork(tasks: readonly MyWorkTask[], tz: string, todayStr: string): MyWorkSummary {
  const m = computeTasksOverview(tasks, tz, todayStr);
  const start = weekStartMonday(todayStr), end = weekEndSunday(todayStr);
  let doneThisWeek = 0;
  for (const t of tasks) {
    if (t.isArchived || t.status === "cancelled") continue;
    if (!(OVERVIEW_COMPLETED_STATUSES as readonly string[]).includes(t.status) || !t.completedAt) continue;
    const c = getDateInTimezone(t.completedAt, tz);
    if (c && c >= start && c <= end) doneThisWeek++;
  }
  return { ...m, doneThisWeek };
}

/** The reviewer's latest remark on a task of mine that was sent back or approved (null when there is none). */
export interface ReviewFeedback { taskId: string; taskTitle: string; projectName: string | null; outcome: "revision_requested" | "approved"; remark: string; at: string | null }
export function latestReviewFeedback(tasks: readonly MyWorkTask[], limit = 3): ReviewFeedback[] {
  const out: ReviewFeedback[] = [];
  for (const t of tasks) {
    if (t.isArchived || t.status === "cancelled") continue;
    const c = t.reviewCycles?.[0];
    if (!c || !c.remark || !c.remark.trim()) continue;
    if (c.statusRequested !== "revision_requested" && c.statusRequested !== "approved") continue;
    out.push({ taskId: t.id, taskTitle: t.title, projectName: t.projectName ?? null, outcome: c.statusRequested, remark: c.remark.trim(), at: c.createdAt ?? null });
  }
  return out.sort((a, b) => (b.at ?? "").localeCompare(a.at ?? "")).slice(0, limit);
}

/** Minutes worked in the current Monday-to-today window from the caller's own attendance sessions (effective minutes). */
export function sumWeekWorkMinutes(sessions: ReadonlyArray<{ date: string; effectiveWorkMinutes?: number | null; totalWorkMinutes?: number | null }>, todayStr: string): number {
  const start = weekStartMonday(todayStr);
  let total = 0;
  for (const s of sessions) {
    if (s.date >= start && s.date <= todayStr) total += Math.max(0, s.effectiveWorkMinutes ?? s.totalWorkMinutes ?? 0);
  }
  return total;
}

/** This week (Monday to today) from the caller's own attendance rows: hours, days with a session, late arrivals. */
export function summarizeAttendanceWeek(
  rows: ReadonlyArray<{ date: string; effectiveWorkMinutes?: number | null; totalWorkMinutes?: number | null; lateStatus?: string | null }>,
  todayStr: string
): { minutes: number; days: number; late: number } {
  const start = weekStartMonday(todayStr);
  const inWeek = rows.filter((r) => r.date >= start && r.date <= todayStr);
  return { minutes: sumWeekWorkMinutes(rows, todayStr), days: new Set(inWeek.map((r) => r.date)).size, late: inWeek.filter((r) => r.lateStatus === "late").length };
}

// ─── Upcoming meetings / site visits (where I am invited) ─────────────────────────────────────────────────────────────
export interface MyEvent {
  id: string; projectId: string; projectName?: string | null; title?: string; purpose?: string; date: string; time: string; startsAt: string;
  status: string; attendees: Array<{ userId: string }>;
}
export interface UpcomingEvent { id: string; kind: "meeting" | "siteVisit"; projectId: string; projectName: string | null; title: string; date: string; time: string; startsAt: string }

/** Scheduled events whose start is still ahead (`nowMs`) and where `myId` is invited, soonest first. Held / cancelled / past never show. */
export function upcomingEventsFor(events: readonly MyEvent[], kind: "meeting" | "siteVisit", myId: string, nowMs: number, limit = 5): UpcomingEvent[] {
  return events
    .filter((e) => e.status === "scheduled" && new Date(e.startsAt).getTime() >= nowMs && e.attendees.some((a) => a.userId === myId))
    .map((e) => ({ id: e.id, kind, projectId: e.projectId, projectName: e.projectName ?? null, title: (e.title ?? e.purpose ?? "").toString(), date: e.date, time: e.time, startsAt: e.startsAt }))
    .sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime())
    .slice(0, limit);
}

/** The next upcoming event (meeting or visit) per project, for the "My projects" rows. */
export function nextEventByProject(upcoming: readonly UpcomingEvent[]): Map<string, UpcomingEvent> {
  const out = new Map<string, UpcomingEvent>();
  for (const e of [...upcoming].sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime())) if (!out.has(e.projectId)) out.set(e.projectId, e);
  return out;
}

// ─── Leave and holidays ───────────────────────────────────────────────────────────────────────────────────────────────
export interface MyLeave { id: string; type: string; startDate: string; endDate: string; status: string; days?: number }
/** Approved leave that has not ended yet (today included), soonest first. Pending / rejected / cancelled never show. */
export function upcomingApprovedLeave(leave: readonly MyLeave[], todayStr: string, limit = 3): MyLeave[] {
  return leave.filter((l) => l.status === "approved" && l.endDate >= todayStr).sort((a, b) => a.startDate.localeCompare(b.startDate)).slice(0, limit);
}
export interface MyHoliday { id?: string; name: string; date: string }
export function upcomingHolidays(holidays: readonly MyHoliday[], todayStr: string, limit = 3): MyHoliday[] {
  return holidays.filter((h) => h.date >= todayStr).sort((a, b) => a.date.localeCompare(b.date)).slice(0, limit);
}
