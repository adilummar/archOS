/**
 * Alert Centre rules engine: PURE (no React, no database). The service (src/services/alert.service.ts) loads a snapshot of
 * live data, this module turns it into alerts, and the service filters them for the viewer and adds read / snooze state.
 * Nothing here is stored: an alert exists while its condition holds and disappears when it is fixed.
 *
 * All dates are FIRM calendar days (YYYY-MM-DD in the firm timezone), never the UTC day.
 * Plan and owner decisions: docs/ALERT_CENTRE_PLAN.md (2026-12-10). Unit tests: test_alerts_engine.ts.
 */
import { getDateInTimezone } from "./timezone";
import { addDays } from "./staff-calendar";
import { isWorkingDay, type FirmCalendar } from "./working-days";
import { weekStartMonday } from "./my-work";
import {
  weekEndSunday, OVERVIEW_COMPLETED_STATUSES, OVERVIEW_IN_REVIEW_STATUSES, OVERVIEW_TODO_STATUSES, OVERVIEW_IN_PROGRESS_STATUSES,
  OVERVIEW_BLOCKED_STATUSES, OVERVIEW_REWORK_STATUSES,
} from "./task-overview";

// ── Rules ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export type AlertSeverity = "update" | "warning" | "critical" | "done";
export type AlertArea = "projects" | "tasks" | "staff" | "events" | "leads" | "payments";
export type AlertRecipient = "assignee" | "team_lead" | "admin" | "creator";
export const ALERT_SEVERITIES: readonly AlertSeverity[] = ["update", "warning", "critical", "done"];
export const ALERT_RECIPIENTS: readonly AlertRecipient[] = ["assignee", "team_lead", "admin", "creator"];

export const ALERT_RULE_KEYS = [
  "task_untouched", "task_unassigned", "task_overdue", "project_inactive", "milestone_at_risk",
  "task_submitted", "task_returned", "task_approved", "task_mention",
  "leave_clash", "staff_load", "late_checkins",
  "visit_report_missing", "minutes_missing", "meeting_reminder",
  "lead_follow_up", "payment_ready", "invoice_overdue",
  "escalation",
] as const;
export type AlertRuleKey = (typeof ALERT_RULE_KEYS)[number];

export interface AlertRuleSetting {
  key: AlertRuleKey;
  enabled: boolean;
  /** "Fires after" (days): its meaning is in the rule's `daysLabel`. null = the rule has no day setting. */
  days: number | null;
  /** A count limit: its meaning is in the rule's `thresholdLabel`. null = the rule has no count setting. */
  threshold: number | null;
  severity: AlertSeverity;
  sentTo: AlertRecipient[];
}

export interface AlertRuleMeta {
  label: string;
  area: AlertArea | null;
  kind: "watch" | "update" | "setting";
  daysLabel?: string;
  daysRange?: [number, number];
  thresholdLabel?: string;
  thresholdRange?: [number, number];
  /** Firm feature the rule depends on (the rule is skipped when the feature is off). */
  feature?: "MEETINGS" | "SITE_REPORTS" | "ATTENDANCE" | "CRM" | "FINANCE";
  /** Who gets it is fixed by the rule (shown instead of the recipient choices; sentTo stays empty). */
  fixedRecipients?: string;
}

export const ALERT_RULE_META: Record<AlertRuleKey, AlertRuleMeta> = {
  task_untouched: { label: "Task untouched", area: "tasks", kind: "watch", daysLabel: "working days without any change", daysRange: [1, 60] },
  task_unassigned: { label: "Unassigned task", area: "tasks", kind: "watch", daysLabel: "days without an owner", daysRange: [1, 60] },
  task_overdue: { label: "Task overdue", area: "tasks", kind: "watch", daysLabel: "days past the due date", daysRange: [1, 60] },
  project_inactive: { label: "Project inactive", area: "projects", kind: "watch", daysLabel: "days without activity (a project can set its own)", daysRange: [1, 365] },
  milestone_at_risk: { label: "Milestone at risk", area: "projects", kind: "watch", daysLabel: "days before the stage ends", daysRange: [1, 60], thresholdLabel: "% of tasks done, below which it fires", thresholdRange: [1, 100] },
  task_submitted: { label: "Task submitted or resubmitted", area: "tasks", kind: "update" },
  task_returned: { label: "Returned for changes", area: "tasks", kind: "update" },
  task_approved: { label: "Task approved", area: "tasks", kind: "update" },
  task_mention: { label: "Mentioned in a task comment", area: "tasks", kind: "update", fixedRecipients: "The person mentioned" },
  leave_clash: { label: "Leave clashes with a meeting or site visit", area: "staff", kind: "watch" },
  staff_load: { label: "Staff load", area: "staff", kind: "watch", thresholdLabel: "open tasks per working day", thresholdRange: [1, 50] },
  late_checkins: { label: "Late check-ins", area: "staff", kind: "watch", thresholdLabel: "late check-ins this month", thresholdRange: [1, 31], feature: "ATTENDANCE" },
  visit_report_missing: { label: "Site visit report missing", area: "events", kind: "watch", daysLabel: "days after the visit", daysRange: [1, 30], feature: "SITE_REPORTS" },
  minutes_missing: { label: "Meeting minutes missing", area: "events", kind: "watch", daysLabel: "days after the meeting", daysRange: [1, 30], feature: "MEETINGS" },
  // Meetings step 5: in-app reminder before a scheduled meeting (no email / push). "Assignee" = everyone invited.
  meeting_reminder: { label: "Meeting reminder", area: "events", kind: "watch", daysLabel: "days before the meeting (0 = on the day)", daysRange: [0, 14], feature: "MEETINGS" },
  // CRM: "assignee" = the person who has the lead. Nobody else but an Admin ever receives it (alert.service scopes it too).
  lead_follow_up: { label: "Lead follow-up due", area: "leads", kind: "watch", daysLabel: "days after the follow-up date (0 = on the day)", daysRange: [0, 14], feature: "CRM" },
  // Never with an amount. Accounts always receive it; a Team Lead sees it for the projects they lead; Staff never (alert.service scopes it).
  payment_ready: { label: "Payment ready to bill", area: "payments", kind: "watch", feature: "FINANCE" },
  // Never with an amount. Only Admin and Accounts: nobody else is even sent the invoices (collections.service).
  invoice_overdue: { label: "Invoice overdue", area: "payments", kind: "watch", daysLabel: "days after the due date (0 = the day after)", daysRange: [0, 60], feature: "FINANCE", fixedRecipients: "Admin and Accounts" },
  escalation: { label: "Unresolved alerts move up one level", area: null, kind: "setting", daysLabel: "days open before a warning becomes critical", daysRange: [1, 60] },
};

const rule = (key: AlertRuleKey, days: number | null, threshold: number | null, severity: AlertSeverity, sentTo: AlertRecipient[]): AlertRuleSetting =>
  ({ key, enabled: true, days, threshold, severity, sentTo });

/** Defaults from the owner's mockups. They apply until Admin changes a rule (a stored AlertRule row). */
export const ALERT_RULE_DEFAULTS: Record<AlertRuleKey, AlertRuleSetting> = {
  task_untouched: rule("task_untouched", 3, null, "warning", ["assignee", "team_lead"]),
  task_unassigned: rule("task_unassigned", 3, null, "warning", ["team_lead"]),
  task_overdue: rule("task_overdue", 5, null, "critical", ["assignee", "team_lead"]),
  project_inactive: rule("project_inactive", 7, null, "warning", ["team_lead"]),
  milestone_at_risk: rule("milestone_at_risk", 7, 50, "warning", ["team_lead"]),
  task_submitted: rule("task_submitted", null, null, "update", ["team_lead"]),
  task_returned: rule("task_returned", null, null, "update", ["assignee"]),
  task_approved: rule("task_approved", null, null, "done", ["assignee"]),
  task_mention: rule("task_mention", null, null, "update", []),
  leave_clash: rule("leave_clash", null, null, "warning", ["admin", "team_lead"]),
  staff_load: rule("staff_load", null, 3, "warning", ["team_lead"]),
  late_checkins: rule("late_checkins", null, 3, "warning", ["admin"]),
  visit_report_missing: rule("visit_report_missing", 1, null, "warning", ["assignee"]),
  minutes_missing: rule("minutes_missing", 1, null, "warning", ["creator"]),
  meeting_reminder: rule("meeting_reminder", 1, null, "update", ["assignee", "creator"]),
  lead_follow_up: rule("lead_follow_up", 0, null, "warning", ["assignee"]),
  // "update": it does not become critical, because nothing can mark it as billed before the invoices exist (plan step 3).
  payment_ready: rule("payment_ready", null, null, "update", ["admin"]),
  // Owner 2026-12-16: Admin + Accounts, the day after the due date, warning (critical after the escalation days).
  invoice_overdue: rule("invoice_overdue", 0, null, "warning", []),
  // 7 days (owner 2026-12-10; the mockups said 3, which turned almost every alert critical on real data).
  escalation: rule("escalation", 7, null, "critical", []),
};

/** How far back update alerts (submitted / returned / approved) and the activity feed look. */
export const UPDATE_WINDOW_DAYS = 14;
/** Visits and meetings older than this never raise "report / minutes missing" (old history would flood the list). */
export const EVENT_LOOKBACK_DAYS = 30;

/** Stored rows over the defaults; unknown keys are ignored. */
export interface StoredAlertRule {
  key?: string; ruleKey?: string; enabled?: boolean | null; days?: number | null; threshold?: number | null; severity?: string | null; sentTo?: string[] | null;
}
export function mergeRules(stored: ReadonlyArray<StoredAlertRule>): Record<AlertRuleKey, AlertRuleSetting> {
  const out = { ...ALERT_RULE_DEFAULTS } as Record<AlertRuleKey, AlertRuleSetting>;
  for (const r of stored) {
    const key = (r.ruleKey ?? r.key) as AlertRuleKey;
    if (!(ALERT_RULE_KEYS as readonly string[]).includes(key)) continue;
    const d = ALERT_RULE_DEFAULTS[key];
    out[key] = {
      key,
      enabled: r.enabled ?? d.enabled,
      days: d.days === null ? null : (r.days ?? d.days),
      threshold: d.threshold === null ? null : (r.threshold ?? d.threshold),
      severity: (ALERT_SEVERITIES as readonly string[]).includes(r.severity as string) ? (r.severity as AlertSeverity) : d.severity,
      sentTo: ALERT_RULE_META[key].fixedRecipients ? [] : Array.isArray(r.sentTo) ? (r.sentTo.filter((s) => (ALERT_RECIPIENTS as readonly string[]).includes(s)) as AlertRecipient[]) : d.sentTo,
    };
  }
  return out;
}

// ── Input snapshot ───────────────────────────────────────────────────────────────────────────────────────────────────

export interface AlertPerson { id: string; name: string; role: string }
export interface AlertProject {
  id: string; name: string; status: string; teamLeadId: string | null; alertInactiveDays: number | null;
  /** Latest change to the project, its tasks or stages, or its activity log (null = never: falls back to createdAt). */
  lastActivityAt: Date | null; createdAt: Date;
}
export interface AlertStage {
  id: string; projectId: string; name: string; status: string; isArchived: boolean;
  plannedEndDate: Date | string | null; tasksTotal: number; tasksDone: number;
}
export interface AlertReviewCycle { taskId: string; status: "revision_requested" | "approved"; at: Date; reviewerId: string; remark: string | null; revisionNumber: number }
export interface AlertTask {
  id: string; projectId: string; title: string; status: string; isArchived: boolean; assigneeId: string | null;
  createdAt: Date; dueDate: Date | string | null;
  /** Latest of: task update, work session start / end, review cycle. */
  lastTouchedAt: Date;
  lastSubmittedAt: Date | null; revisionCount: number;
}
export interface AlertEvent {
  kind: "meeting" | "siteVisit"; id: string; projectId: string; title: string; date: string; startsAt: Date; durationMinutes: number;
  status: string; createdById: string; assigneeId: string | null; attendeeIds: string[]; createdAt: Date;
  /** Meetings: minutes (discussion or decisions) written. Site visits: a report exists. */
  hasNotes: boolean;
  /** Meetings: HH:MM, the organiser (falls back to the creator) and whether the timer was started. */
  time?: string; organiserId?: string | null; started?: boolean;
}
export interface AlertLeave { id: string; userId: string; startDate: string; endDate: string; status: string; createdAt: Date }
export interface AlertLead {
  id: string; name: string; followUpDate: string; followUpNote: string;
  /** null = the person left the firm: the Admins get it. */
  ownerId: string | null; createdById: string;
}
export interface AlertPayment { id: string; name: string; projectId: string; projectName: string; stageName: string | null;
  /** null = not known (the project was completed before its stage or date). */
  readyDay: string | null }
export interface AlertOverdueInvoice { id: string; number: string; dueDate: string; projectId: string; projectName: string }
/** A comment that mentions people; recipientIds = the mentioned people who can still open the task (the loader checks). */
export interface AlertMention { commentId: string; taskId: string; taskTitle: string; projectId: string; projectName: string | null; authorId: string; at: Date; excerpt: string; recipientIds: string[] }
export interface AlertProjectStatusChange { id: string; projectId: string; userId: string | null; at: Date; description: string }

export interface AlertInput {
  now: Date;
  timezone: string;
  calendar: FirmCalendar;
  rules: Record<AlertRuleKey, AlertRuleSetting>;
  features: { meetings: boolean; siteVisits: boolean; attendance: boolean };
  officeStartTime: string;
  people: AlertPerson[];
  projects: AlertProject[];
  stages: AlertStage[];
  tasks: AlertTask[];
  /** Review cycles inside the update window (any order). */
  cycles: AlertReviewCycle[];
  events: AlertEvent[];
  leave: AlertLeave[];
  /** Late check-ins this firm month, per person. */
  lateCounts: Array<{ userId: string; count: number }>;
  projectStatusChanges: AlertProjectStatusChange[];
  /** Open leads with a follow-up date (absent = the firm has no CRM). */
  leads?: AlertLead[];
  /** Payments that can be billed now (absent = the firm has no Finance). */
  payments?: AlertPayment[];
  /** Issued invoices past their due date that still ask for money (absent = not Finance, or not Admin / Accounts). */
  overdueInvoices?: AlertOverdueInvoice[];
  /** Task comments inside the update window that mention someone (absent = none loaded). */
  mentions?: AlertMention[];
}

// ── Output ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** projectTasks = a project's task list (for alerts about several tasks of one project); id is the project id. */
export interface AlertLink { kind: "task" | "projectTasks" | "project" | "meeting" | "siteVisit" | "staff" | "lead" | "payment" | "invoice"; id: string; projectId?: string | null }
export interface Alert {
  /** Stable while the same problem lasts; a new occurrence of the same problem gets a new key (and is unread again). */
  key: string;
  rule: AlertRuleKey;
  area: AlertArea;
  kind: "watch" | "update";
  severity: AlertSeverity;
  /** True when an unresolved warning moved up to critical (escalation rule). */
  escalated: boolean;
  title: string;
  detail: string;
  /** Short tag such as "Rev 2". */
  badge: string | null;
  projectId: string | null;
  projectName: string | null;
  /** The person the alert is about (avatar). */
  subjectUserId: string | null;
  /** Everyone the rule sends it to ("Addressed to me"). */
  recipientIds: string[];
  /** When it started (ISO). */
  firedAt: string;
  /** Firm days since it started (0 = today). */
  daysOpen: number;
  link: AlertLink | null;
  /** A due date / day shown on the right ("Due Thu 10 Dec"), YYYY-MM-DD. */
  dueDay: string | null;
}

export type LoadLevel = "good" | "high" | "over";
export interface PersonLoad {
  userId: string; name: string;
  /** Open tasks (not in review) due by the end of the window, overdue included. */
  tasksDue: number; overdue: number;
  /** Working days left in the window (today .. Sunday; next week once this one has none left), minus approved leave. */
  workingDays: number; leaveDays: number;
  /** tasksDue ÷ workingDays, one decimal; null when there are no working days (on leave all week). */
  perDay: number | null;
  meetings: number; visits: number;
  limit: number; level: LoadLevel;
  windowStart: string; windowEnd: string;
}

export interface ActivityItem {
  id: string; kind: "submitted" | "returned" | "approved" | "scheduled" | "updated";
  at: string; actorId: string | null; text: string; projectId: string | null; projectName: string | null;
  /** People the item is about, for Staff scoping. */
  aboutIds: string[];
}

export interface AlertOutput {
  today: string;
  alerts: Alert[];
  load: PersonLoad[];
  activity: ActivityItem[];
}

// ── Helpers ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const COMPLETED = new Set<string>(OVERVIEW_COMPLETED_STATUSES);
const IN_REVIEW = new Set<string>(OVERVIEW_IN_REVIEW_STATUSES);
/** Open and with the assignee (not with the reviewer). */
const WORKABLE = new Set<string>([...OVERVIEW_TODO_STATUSES, ...OVERVIEW_IN_PROGRESS_STATUSES, ...OVERVIEW_BLOCKED_STATUSES, ...OVERVIEW_REWORK_STATUSES]);
const isLiveTask = (t: AlertTask) => !t.isArchived && t.status !== "cancelled";
const isOpen = (t: AlertTask) => isLiveTask(t) && !COMPLETED.has(t.status);

/** Calendar days from a to b (YYYY-MM-DD), b - a. */
export function dayDiff(a: string, b: string): number {
  const ua = Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10));
  const ub = Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10));
  return Math.round((ub - ua) / 86_400_000);
}
/** The n-th working day after `from` (n >= 1), or null if none within a year. */
export function nthWorkingDayAfter(from: string, n: number, cal: FirmCalendar): string | null {
  let d = from, seen = 0;
  for (let i = 0; i < 400; i++) {
    d = addDays(d, 1);
    if (isWorkingDay(d, cal).isWorking && ++seen >= n) return d;
  }
  return null;
}
/** Working days strictly after `from`, up to and including `to`. */
export function workingDaysAfter(from: string, to: string, cal: FirmCalendar): number {
  let n = 0;
  for (let d = addDays(from, 1), i = 0; d <= to && i < 400; d = addDays(d, 1), i++) if (isWorkingDay(d, cal).isWorking) n++;
  return n;
}
/** A short, stable hash for grouped alerts (so a different set of tasks is a new alert). FNV-1a, base 36. */
export function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const quoteList = (titles: string[], max = 3) => {
  const shown = titles.slice(0, max).map((t) => `"${t}"`).join(", ");
  return titles.length > max ? `${shown} and ${titles.length - max} more` : shown;
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "12 Dec" from YYYY-MM-DD. */
export const dayLabel = (d: string) => `${+d.slice(8, 10)} ${MONTHS[+d.slice(5, 7) - 1]}`;
const rangeLabel = (a: string, b: string) => (a === b ? dayLabel(a) : `${dayLabel(a)} to ${dayLabel(b)}`);
const STATUS_LABEL: Record<string, string> = { todo: "To Do", active: "To Do", assigned: "To Do", future: "To Do", in_progress: "In Progress", blocked: "Blocked", revision_requested: "Returned for changes" };

// ── Engine ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export function computeAlerts(input: AlertInput): AlertOutput {
  const { now, timezone: tz, calendar: cal, rules } = input;
  const today = getDateInTimezone(now, tz);
  const day = (d: Date | string | null | undefined) => (d ? getDateInTimezone(d, tz) : "");
  const name = new Map(input.people.map((p) => [p.id, p.name]));
  const nameOf = (id: string | null | undefined) => (id ? name.get(id) ?? "Someone" : "Nobody");
  const adminIds = input.people.filter((p) => p.role === "admin").map((p) => p.id);
  const projects = new Map(input.projects.map((p) => [p.id, p]));
  const activeProject = (id: string) => projects.get(id)?.status === "active";
  const leadOf = (projectId: string | null) => (projectId ? projects.get(projectId)?.teamLeadId ?? null : null);

  const resolve = (sentTo: AlertRecipient[], who: { projectId: string | null; assigneeId?: string | null; creatorId?: string | null }): string[] => {
    const ids = new Set<string>();
    for (const r of sentTo) {
      if (r === "admin") adminIds.forEach((a) => ids.add(a));
      else if (r === "team_lead") { const l = leadOf(who.projectId); if (l) ids.add(l); else adminIds.forEach((a) => ids.add(a)); }
      else if (r === "assignee") { if (who.assigneeId) ids.add(who.assigneeId); else { const l = leadOf(who.projectId); if (l) ids.add(l); } }
      else if (r === "creator" && who.creatorId) ids.add(who.creatorId);
    }
    return [...ids];
  };

  const escalation = rules.escalation;
  const alerts: Alert[] = [];
  const push = (a: Omit<Alert, "severity" | "escalated" | "daysOpen" | "kind" | "area"> & { firedDay: string }) => {
    const r = rules[a.rule];
    const meta = ALERT_RULE_META[a.rule];
    const daysOpen = Math.max(0, dayDiff(a.firedDay, today));
    const escalate = meta.kind === "watch" && escalation.enabled && r.severity === "warning" && escalation.days !== null && daysOpen >= escalation.days;
    const { firedDay: _f, ...rest } = a;
    void _f;
    alerts.push({ ...rest, area: meta.area as AlertArea, kind: meta.kind as "watch" | "update", severity: escalate ? "critical" : r.severity, escalated: escalate, daysOpen });
  };
  const on = (k: AlertRuleKey) => rules[k].enabled;
  const proj = (id: string) => projects.get(id)?.name ?? null;

  const tasks = input.tasks.filter((t) => isLiveTask(t) && activeProject(t.projectId));

  // Task untouched: open, assigned, with the assignee (not in review), no change for N working days.
  if (on("task_untouched")) {
    const n = rules.task_untouched.days ?? 3;
    for (const t of tasks) {
      if (!t.assigneeId || !WORKABLE.has(t.status)) continue;
      const touched = day(t.lastTouchedAt);
      const fired = nthWorkingDayAfter(touched, n, cal);
      if (!fired || fired > today) continue;
      const idle = workingDaysAfter(touched, today, cal);
      push({
        key: `task_untouched:${t.id}:${touched}`, rule: "task_untouched", firedDay: fired, firedAt: `${fired}T00:00:00.000Z`,
        title: `"${t.title}" untouched for ${plural(idle, "working day")}`,
        detail: `Assigned to ${nameOf(t.assigneeId)}, still ${STATUS_LABEL[t.status] ?? t.status}. Last change ${dayLabel(touched)}.`,
        badge: null, projectId: t.projectId, projectName: proj(t.projectId), subjectUserId: t.assigneeId,
        recipientIds: resolve(rules.task_untouched.sentTo, { projectId: t.projectId, assigneeId: t.assigneeId }),
        link: { kind: "task", id: t.id, projectId: t.projectId }, dueDay: null,
      });
    }
  }

  // Unassigned tasks: open, no owner, created more than N days ago. One alert per project.
  if (on("task_unassigned")) {
    const n = rules.task_unassigned.days ?? 3;
    const byProject = new Map<string, AlertTask[]>();
    for (const t of tasks) {
      if (t.assigneeId || !isOpen(t) || IN_REVIEW.has(t.status)) continue;
      if (dayDiff(day(t.createdAt), today) < n) continue;
      byProject.set(t.projectId, [...(byProject.get(t.projectId) ?? []), t]);
    }
    for (const [projectId, list] of byProject) {
      list.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      const fired = addDays(day(list[0].createdAt), n);
      push({
        key: `task_unassigned:${projectId}:${shortHash(list.map((t) => t.id).sort().join(","))}`, rule: "task_unassigned", firedDay: fired, firedAt: `${fired}T00:00:00.000Z`,
        title: list.length === 1 ? `"${list[0].title}" needs an owner` : `${list.length} tasks need an owner`,
        detail: `Older than ${plural(n, "day")}: ${quoteList(list.map((t) => t.title))}.`,
        badge: null, projectId, projectName: proj(projectId), subjectUserId: leadOf(projectId),
        recipientIds: resolve(rules.task_unassigned.sentTo, { projectId }),
        link: { kind: "projectTasks", id: projectId, projectId }, dueDay: null,
      });
    }
  }

  // Overdue by N days or more (same "overdue" definition as everywhere: not completed, due before today). One per project + assignee.
  if (on("task_overdue")) {
    const n = rules.task_overdue.days ?? 5;
    const groups = new Map<string, { projectId: string; assigneeId: string | null; list: Array<{ t: AlertTask; due: string }> }>();
    for (const t of tasks) {
      if (!isOpen(t) || !t.dueDate) continue;
      const due = day(t.dueDate);
      if (!due || dayDiff(due, today) < n) continue;
      const k = `${t.projectId}|${t.assigneeId ?? ""}`;
      const g = groups.get(k) ?? { projectId: t.projectId, assigneeId: t.assigneeId, list: [] };
      g.list.push({ t, due });
      groups.set(k, g);
    }
    for (const g of groups.values()) {
      g.list.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
      const fired = addDays(g.list[0].due, n);
      const late = dayDiff(g.list[0].due, today);
      push({
        key: `task_overdue:${g.projectId}:${g.assigneeId ?? "none"}:${shortHash(g.list.map((x) => x.t.id).sort().join(","))}`, rule: "task_overdue",
        firedDay: fired, firedAt: `${fired}T00:00:00.000Z`,
        title: g.list.length === 1 ? `"${g.list[0].t.title}" is ${plural(late, "day")} overdue` : `${g.list.length} tasks overdue by more than ${plural(n, "day")}`,
        detail: `${g.assigneeId ? nameOf(g.assigneeId) : "Unassigned"} · ${quoteList(g.list.map((x) => x.t.title))}.`,
        badge: null, projectId: g.projectId, projectName: proj(g.projectId), subjectUserId: g.assigneeId,
        recipientIds: resolve(rules.task_overdue.sentTo, { projectId: g.projectId, assigneeId: g.assigneeId }),
        link: g.list.length === 1 ? { kind: "task", id: g.list[0].t.id, projectId: g.projectId } : { kind: "projectTasks", id: g.projectId, projectId: g.projectId },
        dueDay: g.list[0].due,
      });
    }
  }

  // Project inactive: active project with no activity for its own limit (or the firm's).
  if (on("project_inactive")) {
    for (const p of input.projects) {
      if (p.status !== "active") continue;
      const limit = p.alertInactiveDays ?? rules.project_inactive.days ?? 7;
      const last = day(p.lastActivityAt ?? p.createdAt);
      const idle = dayDiff(last, today);
      if (idle < limit) continue;
      const fired = addDays(last, limit);
      push({
        key: `project_inactive:${p.id}:${last}`, rule: "project_inactive", firedDay: fired, firedAt: `${fired}T00:00:00.000Z`,
        title: `${p.name} has had no activity for ${plural(idle, "day")}`,
        detail: `No task updates or status changes since ${dayLabel(last)}. The limit for this project is ${plural(limit, "day")}.`,
        badge: null, projectId: p.id, projectName: p.name, subjectUserId: p.teamLeadId,
        recipientIds: resolve(rules.project_inactive.sentTo, { projectId: p.id }),
        link: { kind: "project", id: p.id, projectId: p.id }, dueDay: null,
      });
    }
  }

  // Milestone at risk: a stage ends within N days with less than X% of its tasks done.
  if (on("milestone_at_risk")) {
    const within = rules.milestone_at_risk.days ?? 7, pct = rules.milestone_at_risk.threshold ?? 50;
    for (const s of input.stages) {
      if (s.isArchived || s.status === "completed" || !activeProject(s.projectId) || !s.plannedEndDate || s.tasksTotal === 0) continue;
      const end = day(s.plannedEndDate);
      const left = dayDiff(today, end);
      if (left < 0 || left > within) continue;
      if ((s.tasksDone / s.tasksTotal) * 100 >= pct) continue;
      const fired = addDays(end, -within); // <= today, since left <= within
      push({
        key: `milestone_at_risk:${s.id}:${end}`, rule: "milestone_at_risk", firedDay: fired, firedAt: `${fired}T00:00:00.000Z`,
        title: `${s.name} ${left === 0 ? "ends today" : `ends in ${plural(left, "day")}`} with ${s.tasksDone} of ${s.tasksTotal} tasks done`,
        detail: `Below ${pct}% done with ${plural(left, "day")} to go.`,
        badge: null, projectId: s.projectId, projectName: proj(s.projectId), subjectUserId: leadOf(s.projectId),
        recipientIds: resolve(rules.milestone_at_risk.sentTo, { projectId: s.projectId }),
        link: { kind: "project", id: s.projectId, projectId: s.projectId }, dueDay: end,
      });
    }
  }

  // Updates: submitted (while still waiting for review), returned (until resubmitted), approved (inside the window).
  const windowStart = addDays(today, -UPDATE_WINDOW_DAYS);
  const lastCycle = new Map<string, AlertReviewCycle>();
  for (const c of input.cycles) { const p = lastCycle.get(c.taskId); if (!p || c.at > p.at) lastCycle.set(c.taskId, c); }
  for (const t of tasks) {
    if (on("task_submitted") && IN_REVIEW.has(t.status) && t.lastSubmittedAt) {
      const at = t.lastSubmittedAt;
      const re = t.revisionCount > 0;
      push({
        key: `task_submitted:${t.id}:${at.toISOString()}`, rule: "task_submitted", firedDay: day(at), firedAt: at.toISOString(),
        title: re ? `${nameOf(t.assigneeId)} resubmitted "${t.title}" (Rev ${t.revisionCount})` : `${nameOf(t.assigneeId)} submitted "${t.title}" for review`,
        detail: "Waiting for review.", badge: re ? `Rev ${t.revisionCount}` : null,
        projectId: t.projectId, projectName: proj(t.projectId), subjectUserId: t.assigneeId,
        recipientIds: resolve(rules.task_submitted.sentTo, { projectId: t.projectId, assigneeId: t.assigneeId }),
        link: { kind: "task", id: t.id, projectId: t.projectId }, dueDay: null,
      });
    }
    const c = lastCycle.get(t.id);
    if (!c || day(c.at) < windowStart) continue;
    if (c.status === "revision_requested" && on("task_returned") && !COMPLETED.has(t.status) && !(t.lastSubmittedAt && t.lastSubmittedAt > c.at)) {
      push({
        key: `task_returned:${t.id}:${c.at.toISOString()}`, rule: "task_returned", firedDay: day(c.at), firedAt: c.at.toISOString(),
        title: `"${t.title}" returned for changes`,
        detail: c.remark ? `${nameOf(c.reviewerId)}: ${c.remark}` : `Returned by ${nameOf(c.reviewerId)}.`,
        badge: `Rev ${c.revisionNumber}`, projectId: t.projectId, projectName: proj(t.projectId), subjectUserId: t.assigneeId,
        recipientIds: resolve(rules.task_returned.sentTo, { projectId: t.projectId, assigneeId: t.assigneeId }),
        link: { kind: "task", id: t.id, projectId: t.projectId }, dueDay: null,
      });
    }
    if (c.status === "approved" && on("task_approved")) {
      push({
        key: `task_approved:${t.id}:${c.at.toISOString()}`, rule: "task_approved", firedDay: day(c.at), firedAt: c.at.toISOString(),
        title: `"${t.title}" approved${t.revisionCount > 0 ? ` after ${plural(t.revisionCount, "revision")}` : ""}`,
        detail: `Approved by ${nameOf(c.reviewerId)}.`, badge: null,
        projectId: t.projectId, projectName: proj(t.projectId), subjectUserId: t.assigneeId,
        recipientIds: resolve(rules.task_approved.sentTo, { projectId: t.projectId, assigneeId: t.assigneeId }),
        link: { kind: "task", id: t.id, projectId: t.projectId }, dueDay: null,
      });
    }
  }

  // Mentioned in a task comment: one alert per comment, only to the people it mentions.
  if (on("task_mention")) {
    for (const m of input.mentions ?? []) {
      if (m.recipientIds.length === 0) continue;
      push({
        key: `task_mention:${m.commentId}`, rule: "task_mention", firedDay: day(m.at), firedAt: m.at.toISOString(),
        title: `${nameOf(m.authorId)} mentioned you on "${m.taskTitle}"`,
        detail: m.excerpt, badge: null,
        projectId: m.projectId, projectName: m.projectName, subjectUserId: m.authorId,
        recipientIds: m.recipientIds,
        link: { kind: "task", id: m.taskId, projectId: m.projectId }, dueDay: null,
      });
    }
  }

  const liveEvents = input.events.filter((e) => e.status !== "cancelled" && activeProject(e.projectId)
    && ((e.kind === "meeting" && input.features.meetings) || (e.kind === "siteVisit" && input.features.siteVisits)));
  const kindLabel = (k: AlertEvent["kind"]) => (k === "meeting" ? "meeting" : "site visit");

  // Leave clashes: pending or approved leave over a scheduled meeting / site visit the person is invited to or assigned.
  if (on("leave_clash")) {
    for (const l of input.leave) {
      if ((l.status !== "pending" && l.status !== "approved") || l.endDate < today) continue;
      for (const e of liveEvents) {
        if (e.status !== "scheduled" || e.date < l.startDate || e.date > l.endDate || e.date < today) continue;
        if (!(e.attendeeIds.includes(l.userId) || e.assigneeId === l.userId)) continue;
        const fired = day(l.createdAt) > today ? today : day(l.createdAt);
        push({
          key: `leave_clash:${l.id}:${e.id}`, rule: "leave_clash", firedDay: fired, firedAt: l.createdAt.toISOString(),
          title: `Leave ${l.status === "pending" ? "request " : ""}clashes with a ${kindLabel(e.kind)}`,
          detail: `${nameOf(l.userId)} ${l.status === "pending" ? "requested" : "is on leave"} ${rangeLabel(l.startDate, l.endDate)}. The ${kindLabel(e.kind)} "${e.title}" is on ${dayLabel(e.date)}.`,
          badge: l.status === "pending" ? "Pending" : null, projectId: e.projectId, projectName: proj(e.projectId), subjectUserId: l.userId,
          recipientIds: resolve(rules.leave_clash.sentTo, { projectId: e.projectId }),
          link: { kind: e.kind, id: e.id, projectId: e.projectId }, dueDay: e.date,
        });
      }
    }
  }

  // Staff load (counts, no hours): open tasks (not in review) due by the end of the window ÷ working days left.
  const load: PersonLoad[] = [];
  {
    const limit = rules.staff_load.threshold ?? 3;
    let wStart = today, wEnd = weekEndSunday(today);
    const workingIn = (a: string, b: string) => { const out: string[] = []; for (let d = a, i = 0; d <= b && i < 14; d = addDays(d, 1), i++) if (isWorkingDay(d, cal).isWorking) out.push(d); return out; };
    if (workingIn(wStart, wEnd).length === 0) { wStart = addDays(wEnd, 1); wEnd = weekEndSunday(wStart); }
    const windowDays = workingIn(wStart, wEnd);
    const approvedLeave = input.leave.filter((l) => l.status === "approved");
    const byUser = new Map<string, AlertTask[]>();
    for (const t of tasks) {
      if (!t.assigneeId || !WORKABLE.has(t.status) || !t.dueDate) continue;
      const due = day(t.dueDate);
      if (!due || due > wEnd) continue;
      byUser.set(t.assigneeId, [...(byUser.get(t.assigneeId) ?? []), t]);
    }
    for (const p of input.people) {
      if (p.role === "accounts") continue;
      const list = byUser.get(p.id) ?? [];
      const leaveDays = windowDays.filter((d) => approvedLeave.some((l) => l.userId === p.id && l.startDate <= d && l.endDate >= d)).length;
      const wd = windowDays.length - leaveDays;
      const tasksDue = list.length;
      const overdue = list.filter((t) => day(t.dueDate) < today).length;
      const perDay = wd > 0 ? Math.round((tasksDue / wd) * 10) / 10 : null;
      const mine = (e: AlertEvent) => e.status === "scheduled" && e.date >= wStart && e.date <= wEnd && (e.attendeeIds.includes(p.id) || e.assigneeId === p.id);
      const meetings = liveEvents.filter((e) => e.kind === "meeting" && mine(e)).length;
      const visits = liveEvents.filter((e) => e.kind === "siteVisit" && mine(e)).length;
      const over = perDay === null ? tasksDue > 0 : perDay > limit;
      const level: LoadLevel = over ? "over" : perDay !== null && perDay >= limit * 0.75 ? "high" : "good";
      if (tasksDue === 0 && meetings === 0 && visits === 0 && p.role === "admin") continue;
      load.push({ userId: p.id, name: p.name, tasksDue, overdue, workingDays: wd, leaveDays, perDay, meetings, visits, limit, level, windowStart: wStart, windowEnd: wEnd });
      if (!on("staff_load") || !over) continue;
      const projectIds = [...new Set(list.map((t) => t.projectId))];
      const recipients = new Set<string>();
      for (const pid of projectIds) resolve(rules.staff_load.sentTo, { projectId: pid, assigneeId: p.id }).forEach((r) => recipients.add(r));
      const extras = [leaveDays ? `on leave ${plural(leaveDays, "day")}` : "", meetings ? plural(meetings, "meeting") : "", visits ? plural(visits, "site visit") : ""].filter(Boolean);
      push({
        key: `staff_load:${p.id}:${weekStartMonday(wStart)}`, rule: "staff_load", firedDay: today, firedAt: `${today}T00:00:00.000Z`,
        title: wd > 0 ? `${p.name} has ${plural(tasksDue, "task")} due in ${plural(wd, "working day")}` : `${p.name} has ${plural(tasksDue, "task")} due while on leave`,
        detail: `${perDay !== null ? `${perDay} a day, the limit is ${limit}` : "No working days left this week"}${overdue ? ` · ${overdue} overdue` : ""}${extras.length ? ` · ${extras.join(", ")}` : ""}.`,
        badge: null, projectId: projectIds.length === 1 ? projectIds[0] : null, projectName: projectIds.length === 1 ? proj(projectIds[0]) : null,
        subjectUserId: p.id, recipientIds: [...recipients],
        link: { kind: "staff", id: p.id }, dueDay: null,
      });
    }
  }

  // Late check-ins: N or more this firm month.
  if (on("late_checkins") && input.features.attendance) {
    const n = rules.late_checkins.threshold ?? 3;
    const month = today.slice(0, 7);
    for (const lc of input.lateCounts) {
      if (lc.count < n) continue;
      push({
        key: `late_checkins:${lc.userId}:${month}`, rule: "late_checkins", firedDay: today, firedAt: `${today}T00:00:00.000Z`,
        title: `${nameOf(lc.userId)} checked in late ${plural(lc.count, "time")} this month`,
        detail: `Office start is ${input.officeStartTime}.`, badge: null, projectId: null, projectName: null, subjectUserId: lc.userId,
        recipientIds: resolve(rules.late_checkins.sentTo, { projectId: null }),
        link: { kind: "staff", id: lc.userId }, dueDay: null,
      });
    }
  }

  // Report / minutes missing: N days after the event ended, no notes, inside the lookback.
  // Lead follow-up due: an open lead whose date has come. A new date makes a new alert.
  if (on("lead_follow_up")) {
    for (const l of input.leads ?? []) {
      const fired = addDays(l.followUpDate, rules.lead_follow_up.days ?? 0);
      if (fired > today) continue;
      push({
        key: `lead_follow_up:${l.id}:${l.followUpDate}`, rule: "lead_follow_up", firedDay: fired, firedAt: `${fired}T00:00:00.000Z`,
        title: `Follow up with ${l.name}`, detail: l.followUpNote || `The follow-up was planned for ${dayLabel(l.followUpDate)}.`,
        badge: null, projectId: null, projectName: null, subjectUserId: l.ownerId,
        recipientIds: l.ownerId ? resolve(rules.lead_follow_up.sentTo, { projectId: null, assigneeId: l.ownerId, creatorId: l.createdById }) : adminIds,
        link: { kind: "lead", id: l.id }, dueDay: l.followUpDate,
      });
    }
  }

  // Ready to bill: the stage is finished, or the planned date has come. No amounts: a Team Lead reads these too.
  if (on("payment_ready")) {
    const accounts = input.people.filter((p) => p.role === "accounts").map((p) => p.id);
    for (const m of input.payments ?? []) {
      push({
        key: `payment_ready:${m.id}:${m.readyDay ?? "completed"}`, rule: "payment_ready", firedDay: m.readyDay ?? today, firedAt: `${m.readyDay ?? today}T00:00:00.000Z`,
        title: `Ready to bill: ${m.name}`, detail: !m.readyDay ? "The project is completed." : m.stageName ? `The stage "${m.stageName}" is finished.` : "Its planned date has come.",
        badge: null, projectId: m.projectId, projectName: m.projectName, subjectUserId: null,
        recipientIds: [...new Set([...resolve(rules.payment_ready.sentTo, { projectId: m.projectId }), ...accounts])],
        link: { kind: "payment", id: m.id, projectId: m.projectId }, dueDay: null,
      });
    }
  }

  // Invoice overdue: N days after the due date, while the invoice still asks for money. No amounts in the text.
  if (on("invoice_overdue")) {
    const money = input.people.filter((p) => p.role === "admin" || p.role === "accounts").map((p) => p.id);
    const after = rules.invoice_overdue.days ?? 0;
    for (const i of input.overdueInvoices ?? []) {
      const fired = addDays(i.dueDate, after + 1);
      if (fired > today) continue;
      const late = dayDiff(i.dueDate, today);
      push({
        key: `invoice_overdue:${i.id}:${i.dueDate}`, rule: "invoice_overdue", firedDay: fired, firedAt: `${fired}T00:00:00.000Z`,
        title: `Invoice overdue: ${i.number}`, detail: `It was due on ${dayLabel(i.dueDate)}, ${plural(late, "day")} ago, and is not fully paid.`,
        badge: null, projectId: i.projectId, projectName: i.projectName, subjectUserId: null, recipientIds: money,
        link: { kind: "invoice", id: i.id, projectId: i.projectId }, dueDay: i.dueDate,
      });
    }
  }

  const lookback = addDays(today, -EVENT_LOOKBACK_DAYS);
  for (const e of liveEvents) {
    const k: AlertRuleKey = e.kind === "meeting" ? "minutes_missing" : "visit_report_missing";
    if (!on(k) || e.hasNotes || e.date < lookback) continue;
    if (e.kind === "meeting" && e.status !== "held") continue;
    const end = new Date(e.startsAt.getTime() + e.durationMinutes * 60_000);
    const after = (rules[k].days ?? 1) * 86_400_000;
    if (now.getTime() - end.getTime() < after) continue;
    const fired = new Date(end.getTime() + after);
    const hours = Math.floor((now.getTime() - end.getTime()) / 3_600_000);
    push({
      key: `${k}:${e.id}`, rule: k, firedDay: day(fired), firedAt: fired.toISOString(),
      title: e.kind === "meeting" ? "Meeting minutes not written" : "Site visit report is missing",
      detail: `"${e.title}" on ${dayLabel(e.date)} has no ${e.kind === "meeting" ? "minutes" : "report"} after ${hours >= 48 ? plural(Math.floor(hours / 24), "day") : plural(hours, "hour")}.`,
      badge: null, projectId: e.projectId, projectName: proj(e.projectId), subjectUserId: e.assigneeId ?? e.createdById,
      recipientIds: resolve(rules[k].sentTo, { projectId: e.projectId, assigneeId: e.assigneeId ?? e.organiserId ?? e.createdById, creatorId: e.organiserId ?? e.createdById }),
      link: { kind: e.kind, id: e.id, projectId: e.projectId }, dueDay: null,
    });
  }

  // Meeting reminder: from N days before a scheduled meeting until it starts (or its timer is started). "Assignee" = everyone
  // invited; "Organiser" (creator) = the organiser. A reschedule gives a new key, so the reminder is unread again.
  if (on("meeting_reminder")) {
    const n = rules.meeting_reminder.days ?? 1;
    const tomorrow = addDays(today, 1);
    const sentTo = rules.meeting_reminder.sentTo;
    for (const e of liveEvents) {
      if (e.kind !== "meeting" || e.status !== "scheduled" || e.started || e.startsAt.getTime() <= now.getTime()) continue;
      const from = addDays(e.date, -n);
      if (today < from) continue;
      const organiser = e.organiserId ?? e.createdById;
      const ids = new Set(resolve(sentTo.filter((r) => r !== "assignee"), { projectId: e.projectId, creatorId: organiser }));
      if (sentTo.includes("assignee")) e.attendeeIds.forEach((u) => ids.add(u));
      const created = day(e.createdAt);
      const firedDay = created > from ? created : from;
      const firedAt = created > from ? e.createdAt : new Date(Math.min(now.getTime(), e.startsAt.getTime() - n * 86_400_000));
      const when = e.date === today ? "today" : e.date === tomorrow ? "tomorrow" : `on ${dayLabel(e.date)}`;
      push({
        key: `meeting_reminder:${e.id}:${e.date}T${e.time ?? ""}`, rule: "meeting_reminder", firedDay, firedAt: firedAt.toISOString(),
        title: `Meeting ${when}${e.time ? ` at ${e.time}` : ""}`,
        detail: `"${e.title}"${e.attendeeIds.length ? `, ${plural(e.attendeeIds.length, "person", "people")} invited` : ""}.`,
        badge: e.date === today ? "Today" : e.date === tomorrow ? "Tomorrow" : null,
        projectId: e.projectId, projectName: proj(e.projectId), subjectUserId: organiser, recipientIds: [...ids],
        link: { kind: "meeting", id: e.id, projectId: e.projectId }, dueDay: e.date,
      });
    }
  }

  // Activity feed (history, read state does not apply): submissions, review outcomes, scheduling, project status changes.
  const activity: ActivityItem[] = [];
  const taskById = new Map(input.tasks.map((t) => [t.id, t]));
  for (const t of input.tasks) {
    if (t.lastSubmittedAt && day(t.lastSubmittedAt) >= windowStart) {
      activity.push({ id: `sub:${t.id}:${t.lastSubmittedAt.toISOString()}`, kind: "submitted", at: t.lastSubmittedAt.toISOString(), actorId: t.assigneeId,
        text: t.revisionCount > 0 ? `${nameOf(t.assigneeId)} resubmitted "${t.title}" (Rev ${t.revisionCount})` : `${nameOf(t.assigneeId)} submitted "${t.title}" for review`,
        projectId: t.projectId, projectName: proj(t.projectId), aboutIds: t.assigneeId ? [t.assigneeId] : [] });
    }
  }
  for (const c of input.cycles) {
    const t = taskById.get(c.taskId);
    if (!t || day(c.at) < windowStart) continue;
    activity.push({ id: `cyc:${c.taskId}:${c.at.toISOString()}`, kind: c.status === "approved" ? "approved" : "returned", at: c.at.toISOString(), actorId: c.reviewerId,
      text: c.status === "approved" ? `"${t.title}" approved${c.revisionNumber > 0 ? ` after ${plural(c.revisionNumber, "revision")}` : ""}` : `"${t.title}" returned for Rev ${c.revisionNumber}`,
      projectId: t.projectId, projectName: proj(t.projectId), aboutIds: t.assigneeId ? [t.assigneeId] : [] });
  }
  for (const e of input.events) {
    if (day(e.createdAt) < windowStart || !((e.kind === "meeting" && input.features.meetings) || (e.kind === "siteVisit" && input.features.siteVisits))) continue;
    activity.push({ id: `evt:${e.id}`, kind: "scheduled", at: e.createdAt.toISOString(), actorId: e.createdById,
      text: `${e.kind === "meeting" ? "Meeting" : "Site visit"} scheduled: ${e.title} on ${dayLabel(e.date)}`,
      projectId: e.projectId, projectName: proj(e.projectId), aboutIds: [...new Set([...e.attendeeIds, ...(e.assigneeId ? [e.assigneeId] : []), e.createdById])] });
  }
  for (const s of input.projectStatusChanges) {
    if (day(s.at) < windowStart) continue;
    activity.push({ id: `prj:${s.id}`, kind: "updated", at: s.at.toISOString(), actorId: s.userId, text: s.description,
      projectId: s.projectId, projectName: proj(s.projectId), aboutIds: [] });
  }
  activity.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

  const rank: Record<AlertSeverity, number> = { critical: 0, warning: 1, update: 2, done: 3 };
  // Within a severity, genuine deadline problems come before alerts that are only critical because they were left open.
  alerts.sort((a, b) => rank[a.severity] - rank[b.severity] || Number(a.escalated) - Number(b.escalated) || (a.firedAt < b.firedAt ? 1 : a.firedAt > b.firedAt ? -1 : 0));
  load.sort((a, b) => (b.perDay ?? Infinity) - (a.perDay ?? Infinity) || a.name.localeCompare(b.name));
  return { today, alerts, load, activity };
}
