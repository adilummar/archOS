import type { QueryClient } from "@tanstack/react-query";

/**
 * One place that says which cached screens depend on which data.
 *
 * Why: every screen keeps its own React Query cache entry. After a save, only the entries that are explicitly
 * invalidated are refetched; every other screen keeps showing its old copy until a full page reload. The old
 * per-hook invalidation lists drifted apart (e.g. a task review refreshed ['tasks', firmId] but not the project
 * task list ['tasks', 'project', ...], and no task save refreshed the dashboard). Mutations now call one of the
 * helpers below so a dependency is added in one spot.
 *
 * Keys are matched by PREFIX on their first segment, firm-agnostic on purpose: the whole cache is reset when the
 * signed-in user or firm changes (QueryProvider), so only the current firm's data is ever cached.
 *
 * Cost: invalidateQueries refetches only queries that are currently mounted; inactive ones are just marked stale
 * and refetch the next time a screen uses them. Listing a key that is not on screen costs nothing.
 */

type Root = string;

function invalidateRoots(qc: QueryClient, roots: readonly Root[]) {
  for (const root of new Set(roots)) {
    void qc.invalidateQueries({ queryKey: [root] });
  }
}

/** Summary screens computed on the server from tasks, projects, staff, attendance, leave and holidays. */
const SUMMARIES = ["dashboard-summary", "lead-overview", "staff-workspace", "alerts"] as const;

/** Everything that shows a task, its status, assignee, dates or counts. */
const TASK_VIEWS = [
  "tasks", // all task lists: firm list, project list, team-lead/staff lists, review queue, revision metrics
  "task", // task drawer detail
  "task-history",
  "payments", // a finished stage makes its payment ready to bill
  "projects", // project list cards (progress) and project detail
  "project-stages",
  "project-logs",
  "staff", // staff directory counts and staff profile task tabs
  "staff-project-stats",
  "client-revisions", // revision queue/overlay reference the task
  "me-work", // Me page Done list and performance numbers
  ...SUMMARIES,
] as const;

/** Everything that shows project data (name, status, team, stages, category). */
const PROJECT_VIEWS = [
  "payments",
  "projects",
  "project-stages",
  "project-logs",
  "project-setup-context",
  "categories", // category project counts
  "tasks", // task rows show project name/status
  "task",
  "staff", // staff profile project lists
  "staff-project-stats",
  "events", // meetings / site visits show the project
  "site-reports",
  ...SUMMARIES,
] as const;

/** Everything that shows a staff member (name, role, status, rate). */
const STAFF_VIEWS = [
  "staff",
  "tasks", // assignee names
  "task",
  "projects", // project team
  "attendance-weekly",
  "leave",
  "staff-work-time",
  ...SUMMARIES,
] as const;

/** Attendance sessions, breaks, task timers and work-session declarations / corrections. */
const ATTENDANCE_VIEWS = [
  "attendance",
  "attendance-history",
  "attendance-breakdown",
  "attendance-preview",
  "attendance-weekly",
  "missed-checkouts",
  "attendance-corrections",
  "work-sessions",
  "staff", // staff directory live status
  "tasks", // starting / pausing / submitting a task changes its status
  "task",
  "task-history",
  "projects",
  "task-work-times",
  "project-work-time",
  "staff-work-time",
  "staff-project-stats",
  "client-revisions", // revision work is started / paused from the workspace
  ...SUMMARIES,
] as const;

/** Working calendar: holidays, leave and firm settings shift due dates, availability and attendance expectations. */
const CALENDAR_VIEWS = [
  "holidays",
  "leave",
  "settings",
  "tasks",
  "task",
  "projects",
  "staff",
  "attendance-weekly",
  "me-attendance",
  ...SUMMARIES,
] as const;

/** Meetings, site visits and site reports. */
const EVENT_VIEWS = ["events", "event-counts", "site-reports", "site-visit-clashes", "meeting-clashes", "site-issues", "meeting-action-items", "meeting-minutes-history", "project-logs", "dashboard-summary", "alerts"] as const;

/** Client revisions on a task. */
const CLIENT_REVISION_VIEWS = [
  "client-revisions",
  "task-history",
  "project-logs",
  "tasks",
  "task",
  ...SUMMARIES,
] as const;

export const invalidateTaskData = (qc: QueryClient) => invalidateRoots(qc, TASK_VIEWS);
export const invalidateProjectData = (qc: QueryClient) => invalidateRoots(qc, PROJECT_VIEWS);
export const invalidateStaffData = (qc: QueryClient) => invalidateRoots(qc, STAFF_VIEWS);
export const invalidateAttendanceData = (qc: QueryClient) => invalidateRoots(qc, ATTENDANCE_VIEWS);
export const invalidateCalendarData = (qc: QueryClient) => invalidateRoots(qc, CALENDAR_VIEWS);
export const invalidateEventData = (qc: QueryClient) => invalidateRoots(qc, EVENT_VIEWS);
export const invalidateClientRevisionData = (qc: QueryClient) => invalidateRoots(qc, CLIENT_REVISION_VIEWS);
/**
 * Project AND task data in one pass (project create / delete / cancel, scope edits, new milestone). Calling the two
 * helpers back to back invalidated the shared keys twice, and the second call cancelled and restarted the first fetch.
 */
export const invalidateProjectAndTaskData = (qc: QueryClient) => invalidateRoots(qc, [...PROJECT_VIEWS, ...TASK_VIEWS]);
