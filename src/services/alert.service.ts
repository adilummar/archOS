/**
 * Alert Centre service. Loads a snapshot of live data inside the viewer's scope, runs the pure rules engine (src/lib/alerts.ts),
 * then filters the result for the viewer and adds their read / snooze state. Alerts are never stored; only rule settings
 * (AlertRule, Admin-only) and per-person state (AlertState, own rows only: RLS own_rows) are.
 *
 * Who sees what (owner decisions, docs/ALERT_CENTRE_PLAN.md):
 *  - Admin: the whole firm ("Everyone"), and what is addressed to them ("Addressed to me").
 *  - Team Lead: alerts on the projects they lead or belong to, staff alerts about their team, and anything addressed to them.
 *  - Staff: only alerts addressed to them; their own load; activity about them.
 *  - Accounts: staff alerts only (late check-ins, leave clashes) with no project or task details.
 *  - Payments ready to bill: Admin, Accounts, and the Team Lead of the project (never an amount).
 *  - Invoices overdue: Admin and Accounts only (never an amount); nobody else is sent the invoices at all.
 *  - Lead follow-ups: Admin, and the person who has the lead. Nobody else, whatever the rule says.
 */
import type { AuthContext } from "./auth.service";
import { canUseCrm } from "@/lib/crm-access";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { httpError } from "./event.service";
import { readyPaymentsTx } from "./payment.service";
import { overdueInvoicesTx } from "./collections.service";
import { leadProjectScope, isLeadOfProject } from "@/lib/lead-scope";
import { getTodayInTimezone } from "@/lib/timezone";
import { addDays } from "@/lib/staff-calendar";
import {
  computeAlerts, mergeRules, ALERT_RULE_KEYS, ALERT_RULE_META, ALERT_RULE_DEFAULTS, ALERT_SEVERITIES, ALERT_RECIPIENTS,
  UPDATE_WINDOW_DAYS, EVENT_LOOKBACK_DAYS, type Alert, type AlertInput, type AlertRuleKey, type AlertRuleSetting, type PersonLoad,
  type ActivityItem, type AlertArea,
} from "@/lib/alerts";

const isAdmin = (ctx: AuthContext) => ctx.role === "admin" || ctx.role === "super_admin";
const COMPLETED = ["completed", "done", "approved"];
/** Accounts may see these rules only, without project details. */
const ACCOUNTS_RULES: readonly AlertRuleKey[] = ["late_checkins", "leave_clash", "payment_ready", "invoice_overdue"];
const UPCOMING_DAYS = 30;

export interface AlertView extends Alert { toMe: boolean; read: boolean; snoozed: boolean }
export interface UpcomingItem { kind: "meeting" | "siteVisit"; id: string; projectId: string; projectName: string | null; title: string; date: string; time: string }
export interface AlertCentre {
  today: string;
  role: string;
  /** Admin, Team Lead and Accounts can switch to "Everyone"; Staff only see what is addressed to them. */
  canSeeEveryone: boolean;
  alerts: AlertView[];
  load: PersonLoad[];
  activity: ActivityItem[];
  upcoming: UpcomingItem[];
  /** Names for avatars and the activity feed (active people of the firm). */
  people: Array<{ id: string; name: string }>;
  counts: { unread: number; unreadToMe: number; snoozed: number; critical: number; /** of critical: only because left open (escalation) */ escalated: number; byArea: Record<AlertArea, { total: number; critical: number }> };
}

// ── Snapshot ─────────────────────────────────────────────────────────────────────────────────────────────────────────

async function loadSnapshot(tx: AuthTx, ctx: AuthContext, now: Date) {
  const firm = await tx.firm.findUnique({
    where: { id: ctx.firmId },
    select: { timezone: true, workweekDays: true, saturdayPolicy: true, officeStartTime: true, enabledFeatures: true },
  });
  if (!firm) throw httpError("Firm not found", 404);
  const tz = firm.timezone || "Asia/Kolkata";
  const today = getTodayInTimezone(tz);
  const windowStart = addDays(today, -UPDATE_WINDOW_DAYS - 1);
  const windowStartAt = new Date(`${windowStart}T00:00:00.000Z`);
  const lookback = addDays(today, -EVENT_LOOKBACK_DAYS - 1);
  const until = addDays(today, Math.max(UPCOMING_DAYS, 14));
  const features = firm.enabledFeatures ?? [];
  const accountsOnly = ctx.role === "accounts";

  const [holidays, storedRules, people] = await Promise.all([
    tx.firmHoliday.findMany({ where: { firmId: ctx.firmId }, select: { date: true, name: true, isRecurring: true } }),
    tx.alertRule.findMany({ where: { firmId: ctx.firmId } }),
    tx.user.findMany({ where: { firmId: ctx.firmId, status: "active" }, select: { id: true, name: true, role: true } }),
  ]);

  // Project scope: Admin / Accounts the whole firm; Team Lead and Staff the projects they lead or actively belong to.
  const projectWhere = isAdmin(ctx) || accountsOnly ? { firmId: ctx.firmId } : { firmId: ctx.firmId, ...leadProjectScope(ctx.userId) };
  const projects = await tx.project.findMany({
    where: projectWhere,
    select: { id: true, name: true, status: true, teamLeadId: true, alertInactiveDays: true, createdAt: true, updatedAt: true,
      staffMembers: { where: { status: "active" }, select: { userId: true } } },
  });
  const projectIds = projects.map((p) => p.id);
  const activeIds = projects.filter((p) => p.status === "active").map((p) => p.id);

  const none = Promise.resolve([] as never[]);
  const [tasks, stages, taskActivity, stageActivity, logActivity, meetings, visits, statusLogs] = await Promise.all([
    accountsOnly ? none : tx.task.findMany({
      where: { firmId: ctx.firmId, projectId: { in: activeIds }, isArchived: false, status: { not: "cancelled" },
        OR: [{ status: { notIn: COMPLETED } }, { updatedAt: { gte: windowStartAt } }] },
      select: { id: true, projectId: true, title: true, status: true, isArchived: true, assigneeId: true, createdAt: true, dueDate: true,
        updatedAt: true, lastSubmittedAt: true, revisionCount: true },
    }),
    accountsOnly ? none : tx.projectStage.findMany({
      where: { projectId: { in: activeIds }, isArchived: false, status: { not: "completed" }, plannedEndDate: { not: null } },
      select: { id: true, projectId: true, name: true, status: true, isArchived: true, plannedEndDate: true },
    }),
    accountsOnly ? none : tx.task.groupBy({ by: ["projectId"], where: { projectId: { in: activeIds } }, _max: { updatedAt: true } }),
    accountsOnly ? none : tx.projectStage.groupBy({ by: ["projectId"], where: { projectId: { in: activeIds } }, _max: { updatedAt: true } }),
    accountsOnly ? none : tx.activityLog.groupBy({ by: ["projectId"], where: { firmId: ctx.firmId, projectId: { in: activeIds }, action: { not: "alert_rules_updated" } }, _max: { createdAt: true } }),
    features.includes("MEETINGS") ? tx.meeting.findMany({
      where: { firmId: ctx.firmId, projectId: { in: projectIds }, status: { not: "cancelled" }, OR: [{ date: { gte: lookback, lte: until } }, { createdAt: { gte: windowStartAt } }] },
      select: { id: true, projectId: true, title: true, date: true, time: true, startsAt: true, durationMinutes: true, status: true, createdById: true,
        createdAt: true, outcome: true, minutesNotes: true, organiserId: true, actualStartAt: true, attendees: { select: { userId: true } } },
    }) : none,
    features.includes("SITE_REPORTS") ? tx.siteVisit.findMany({
      where: { firmId: ctx.firmId, projectId: { in: projectIds }, status: { not: "cancelled" }, OR: [{ date: { gte: lookback, lte: until } }, { createdAt: { gte: windowStartAt } }] },
      select: { id: true, projectId: true, purpose: true, date: true, time: true, startsAt: true, durationMinutes: true, status: true, createdById: true,
        assigneeId: true, createdAt: true, attendees: { select: { userId: true } } },
    }) : none,
    accountsOnly ? none : tx.activityLog.findMany({
      where: { firmId: ctx.firmId, entity: "project", action: "status_changed", projectId: { in: projectIds }, createdAt: { gte: windowStartAt } },
      select: { id: true, projectId: true, userId: true, createdAt: true, description: true },
    }),
  ]);

  const taskIds = tasks.map((t) => t.id);
  const stageIds = stages.map((s) => s.id);
  const visitIds = visits.map((v) => v.id);
  const monthStart = `${today.slice(0, 7)}-01`;
  const [sessions, lastCycles, cycles, stageCounts, reports, leave, late, leads, payments, overdueInvoices] = await Promise.all([
    taskIds.length ? tx.taskWorkSession.groupBy({ by: ["taskId"], where: { taskId: { in: taskIds } }, _max: { startedAt: true, endedAt: true } }) : none,
    taskIds.length ? tx.taskReviewCycle.groupBy({ by: ["taskId"], where: { taskId: { in: taskIds } }, _max: { createdAt: true } }) : none,
    taskIds.length ? tx.taskReviewCycle.findMany({
      where: { taskId: { in: taskIds }, createdAt: { gte: windowStartAt }, statusRequested: { in: ["revision_requested", "approved"] } },
      select: { taskId: true, statusRequested: true, createdAt: true, reviewerId: true, remark: true, revisionNumber: true },
    }) : none,
    stageIds.length ? tx.task.groupBy({ by: ["stageId", "status"], where: { stageId: { in: stageIds }, isArchived: false, status: { not: "cancelled" } }, _count: { _all: true } }) : none,
    visitIds.length ? tx.siteReport.findMany({ where: { firmId: ctx.firmId, siteVisitId: { in: visitIds } }, select: { siteVisitId: true } }) : none,
    tx.leaveRequest.findMany({
      where: { firmId: ctx.firmId, status: { in: ["pending", "approved"] }, endDate: { gte: today } },
      select: { id: true, userId: true, startDate: true, endDate: true, status: true, createdAt: true },
    }),
    features.includes("ATTENDANCE") && (isAdmin(ctx) || accountsOnly)
      ? tx.attendanceSession.groupBy({ by: ["userId"], where: { firmId: ctx.firmId, date: { gte: monthStart, lte: today }, lateStatus: "late" }, _count: { _all: true } })
      : none,
    features.includes("CRM") && canUseCrm(ctx.role, ctx.crmAccess) ? tx.lead.findMany({
      where: { firmId: ctx.firmId, closedAt: null, followUpDate: { not: null, lte: today }, ...(isAdmin(ctx) ? {} : { ownerId: ctx.userId }) },
      select: { id: true, name: true, followUpDate: true, followUpNote: true, ownerId: true, createdById: true },
    }) : none,
    features.includes("FINANCE") ? readyPaymentsTx(tx, ctx, today, tz) : none,
    features.includes("FINANCE") ? overdueInvoicesTx(tx, ctx, today) : none,
  ]);

  // Comments that mention the viewer (only their own mentions are loaded: a mention is personal, even for Admins).
  // Kept only while the viewer can still open the task (same rule as the comments themselves).
  const mentionRows = await tx.taskComment.findMany({
    where: { firmId: ctx.firmId, mentionedUserIds: { has: ctx.userId }, deletedAt: null, authorId: { not: ctx.userId }, createdAt: { gte: windowStartAt } },
    select: { id: true, taskId: true, authorId: true, body: true, createdAt: true,
      task: { select: { title: true, projectId: true, assigneeId: true, isArchived: true, status: true,
        project: { select: { name: true, teamLeadId: true, staffMembers: { select: { userId: true, status: true } } } } } } },
    orderBy: { createdAt: "desc" }, take: 100,
  });
  const canOpenTask = (t: (typeof mentionRows)[number]["task"]) =>
    isAdmin(ctx) || accountsOnly || (ctx.role === "team_lead" && isLeadOfProject(t.project, ctx.userId)) || (ctx.role === "staff" && t.assigneeId === ctx.userId);
  const mentions = mentionRows.filter((m) => !m.task.isArchived && m.task.status !== "cancelled" && canOpenTask(m.task)).map((m) => ({
    commentId: m.id, taskId: m.taskId, taskTitle: m.task.title, projectId: m.task.projectId, projectName: m.task.project.name, authorId: m.authorId, at: m.createdAt,
    excerpt: m.body.length > 160 ? `${m.body.slice(0, 157).trimEnd()}…` : m.body, recipientIds: [ctx.userId],
  }));

  const maxDate = (...ds: Array<Date | null | undefined>) => ds.reduce<Date | null>((m, d) => (d && (!m || d > m) ? d : m), null);
  const sessionBy = new Map(sessions.map((s) => [s.taskId, maxDate(s._max.startedAt, s._max.endedAt)]));
  const cycleBy = new Map(lastCycles.map((c) => [c.taskId, c._max.createdAt]));
  const lastTask = new Map(taskActivity.map((r) => [r.projectId, r._max.updatedAt]));
  const lastStage = new Map(stageActivity.map((r) => [r.projectId, r._max.updatedAt]));
  const lastLog = new Map(logActivity.filter((r) => r.projectId).map((r) => [r.projectId as string, r._max.createdAt]));
  const stageTotals = new Map<string, { total: number; done: number }>();
  for (const r of stageCounts) {
    if (!r.stageId) continue;
    const s = stageTotals.get(r.stageId) ?? { total: 0, done: 0 };
    s.total += r._count._all;
    if (COMPLETED.includes(r.status)) s.done += r._count._all;
    stageTotals.set(r.stageId, s);
  }
  const reported = new Set(reports.map((r) => r.siteVisitId));

  const input: AlertInput = {
    now, timezone: tz,
    calendar: { workweekDays: firm.workweekDays, saturdayPolicy: firm.saturdayPolicy, holidays, timezone: tz },
    rules: mergeRules(storedRules),
    features: { meetings: features.includes("MEETINGS"), siteVisits: features.includes("SITE_REPORTS"), attendance: features.includes("ATTENDANCE") },
    officeStartTime: firm.officeStartTime,
    people,
    projects: projects.map((p) => ({
      id: p.id, name: p.name, status: p.status, teamLeadId: p.teamLeadId, alertInactiveDays: p.alertInactiveDays, createdAt: p.createdAt,
      lastActivityAt: maxDate(p.updatedAt, lastTask.get(p.id), lastStage.get(p.id), lastLog.get(p.id)),
    })),
    stages: stages.map((s) => ({ ...s, tasksTotal: stageTotals.get(s.id)?.total ?? 0, tasksDone: stageTotals.get(s.id)?.done ?? 0 })),
    tasks: tasks.map((t) => ({ ...t, lastTouchedAt: maxDate(t.updatedAt, sessionBy.get(t.id), cycleBy.get(t.id)) ?? t.updatedAt })),
    cycles: cycles.map((c) => ({ taskId: c.taskId, status: c.statusRequested as "revision_requested" | "approved", at: c.createdAt, reviewerId: c.reviewerId, remark: c.remark || null, revisionNumber: c.revisionNumber })),
    events: [
      ...meetings.map((m) => ({ kind: "meeting" as const, id: m.id, projectId: m.projectId, title: m.title, date: m.date, startsAt: m.startsAt, durationMinutes: m.durationMinutes,
        status: m.status, createdById: m.createdById, assigneeId: null, attendeeIds: m.attendees.map((a) => a.userId), createdAt: m.createdAt,
        hasNotes: !!(m.outcome?.trim() || m.minutesNotes?.trim()), time: m.time, organiserId: m.organiserId, started: !!m.actualStartAt })),
      ...visits.map((v) => ({ kind: "siteVisit" as const, id: v.id, projectId: v.projectId, title: v.purpose, date: v.date, startsAt: v.startsAt, durationMinutes: v.durationMinutes,
        status: v.status, createdById: v.createdById, assigneeId: v.assigneeId, attendeeIds: v.attendees.map((a) => a.userId), createdAt: v.createdAt, hasNotes: reported.has(v.id) })),
    ],
    leave,
    lateCounts: late.map((l) => ({ userId: l.userId, count: l._count._all })),
    leads: leads.map((l) => ({ ...l, followUpDate: l.followUpDate!, ownerId: people.some((p) => p.id === l.ownerId) ? l.ownerId : null })),
    payments,
    overdueInvoices,
    mentions,
    projectStatusChanges: statusLogs.filter((s) => s.projectId).map((s) => ({ id: s.id, projectId: s.projectId as string, userId: s.userId, at: s.createdAt, description: s.description })),
  };
  const upcoming: UpcomingItem[] = [
    ...meetings.map((m) => ({ kind: "meeting" as const, id: m.id, projectId: m.projectId, title: m.title, date: m.date, time: m.time, status: m.status })),
    ...visits.map((v) => ({ kind: "siteVisit" as const, id: v.id, projectId: v.projectId, title: v.purpose, date: v.date, time: v.time, status: v.status })),
  ].filter((e) => e.status === "scheduled" && e.date >= today && e.date <= addDays(today, UPCOMING_DAYS))
    .sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : 1))
    .map(({ status: _s, ...e }) => { void _s; return { ...e, projectName: projects.find((p) => p.id === e.projectId)?.name ?? null }; });

  return { input, today, projects, upcoming };
}

// ── Viewer filtering ─────────────────────────────────────────────────────────────────────────────────────────────────

function scopeForViewer(ctx: AuthContext, snap: Awaited<ReturnType<typeof loadSnapshot>>, out: ReturnType<typeof computeAlerts>) {
  const me = ctx.userId;
  if (isAdmin(ctx)) return { alerts: out.alerts, load: out.load, activity: out.activity, upcoming: snap.upcoming };

  if (ctx.role === "accounts") {
    const alerts = out.alerts.filter((a) => ACCOUNTS_RULES.includes(a.rule) || ((a.rule === "lead_follow_up" || a.rule === "task_mention") && a.recipientIds.includes(ctx.userId))).map((a) => a.rule === "leave_clash"
      ? { ...a, projectId: null, projectName: null, link: null, detail: a.detail.replace(/ The (meeting|site visit) ".*" is on /, " The $1 is on ") }
      : a);
    return { alerts, load: [] as PersonLoad[], activity: [] as ActivityItem[], upcoming: [] as UpcomingItem[] };
  }

  if (ctx.role === "team_lead") {
    const inScope = new Set(snap.projects.map((p) => p.id));
    const team = new Set<string>([me]);
    for (const p of snap.projects) { p.staffMembers.forEach((m) => team.add(m.userId)); if (p.teamLeadId) team.add(p.teamLeadId); }
    const alerts = out.alerts.filter((a) => a.recipientIds.includes(me)
      || (a.rule !== "late_checkins" && ((a.projectId && inScope.has(a.projectId)) || (a.area === "staff" && !a.projectId && a.subjectUserId && team.has(a.subjectUserId)))));
    return { alerts, load: out.load.filter((l) => team.has(l.userId)), activity: out.activity.filter((i) => !i.projectId || inScope.has(i.projectId)), upcoming: snap.upcoming };
  }

  // Staff (and any other role): only what is addressed to them.
  return {
    alerts: out.alerts.filter((a) => a.recipientIds.includes(me)),
    load: out.load.filter((l) => l.userId === me),
    activity: out.activity.filter((i) => i.aboutIds.includes(me) || i.actorId === me),
    upcoming: snap.upcoming.filter((u) => snap.input.events.some((e) => e.id === u.id && (e.attendeeIds.includes(me) || e.assigneeId === me || e.createdById === me))),
  };
}

async function compute(tx: AuthTx, ctx: AuthContext, now: Date) {
  const snap = await loadSnapshot(tx, ctx, now);
  const out = computeAlerts(snap.input);
  const visible = scopeForViewer(ctx, snap, out);
  const states = visible.alerts.length
    ? await tx.alertState.findMany({ where: { firmId: ctx.firmId, userId: ctx.userId, alertKey: { in: visible.alerts.map((a) => a.key) } }, select: { alertKey: true, readAt: true, snoozedUntil: true } })
    : [];
  const stateBy = new Map(states.map((s) => [s.alertKey, s]));
  const today = out.today;
  const alerts: AlertView[] = visible.alerts.map((a) => {
    const s = stateBy.get(a.key);
    return { ...a, toMe: a.recipientIds.includes(ctx.userId), read: !!s?.readAt, snoozed: !!s?.snoozedUntil && s.snoozedUntil > today };
  });
  return { snap, today, alerts, visible };
}

// ── Public API ───────────────────────────────────────────────────────────────────────────────────────────────────────

export async function getAlertCentre(ctx: AuthContext, now = new Date()): Promise<AlertCentre> {
  return withAuthTx(ctx, async (tx) => {
    const { today, alerts, visible, snap } = await compute(tx, ctx, now);
    const shown = alerts.filter((a) => !a.snoozed);
    // The centre already has the bell's number: keep it, so the next bell refresh needs no rebuild (ALERT-03).
    rememberAlertCount(ctx, shown.filter((a) => !a.read && a.toMe).length);
    const byArea = { projects: { total: 0, critical: 0 }, tasks: { total: 0, critical: 0 }, staff: { total: 0, critical: 0 }, events: { total: 0, critical: 0 }, leads: { total: 0, critical: 0 }, payments: { total: 0, critical: 0 } };
    for (const a of shown) { byArea[a.area].total++; if (a.severity === "critical") byArea[a.area].critical++; }
    return {
      today, role: ctx.role, canSeeEveryone: ctx.role !== "staff",
      alerts, load: visible.load, activity: visible.activity, upcoming: visible.upcoming,
      people: snap.input.people.map((p) => ({ id: p.id, name: p.name })),
      counts: {
        unread: shown.filter((a) => !a.read).length,
        unreadToMe: shown.filter((a) => !a.read && a.toMe).length,
        snoozed: alerts.length - shown.length,
        critical: shown.filter((a) => a.severity === "critical").length,
        escalated: shown.filter((a) => a.escalated).length,
        byArea,
      },
    };
  });
}

/** The header bell: unread alerts addressed to me (not snoozed). */
/**
 * The header bell asks for this on every page, and working it out means building the whole Alert Centre (about ten queries). The
 * browser refreshes it every minute anyway, so each person's number is kept for COUNT_TTL_MS in this (single) Node process.
 * Marking alerts read / snoozed and changing the rules clear it at once. ARCHOS_ALERT_COUNT_TTL_MS=0 turns the cache off.
 */
const COUNT_TTL_MS = Number(process.env.ARCHOS_ALERT_COUNT_TTL_MS ?? 45_000);
const g = globalThis as unknown as { __archosAlertCount?: Map<string, { unread: number; firmId: string; expires: number }> };
const countCache = (g.__archosAlertCount ??= new Map());

function forgetAlertCounts(match: { userId?: string; firmId?: string }) {
  for (const [key, v] of countCache) if ((match.userId && key === match.userId) || (match.firmId && v.firmId === match.firmId)) countCache.delete(key);
}

function rememberAlertCount(ctx: AuthContext, unread: number) {
  if (COUNT_TTL_MS <= 0) return;
  if (countCache.size > 5000) countCache.clear();
  countCache.set(ctx.userId, { unread, firmId: ctx.firmId, expires: Date.now() + COUNT_TTL_MS });
}

export async function getUnreadAlertCount(ctx: AuthContext, now = new Date()): Promise<{ unread: number }> {
  const hit = countCache.get(ctx.userId);
  if (COUNT_TTL_MS > 0 && hit && hit.firmId === ctx.firmId && hit.expires > Date.now()) return { unread: hit.unread };
  const result = await withAuthTx(ctx, async (tx) => {
    const { alerts } = await compute(tx, ctx, now);
    return { unread: alerts.filter((a) => a.toMe && !a.read && !a.snoozed).length };
  });
  rememberAlertCount(ctx, result.unread);
  return result;
}

const KEY_RE = /^[a-z_]{3,40}:[A-Za-z0-9_:.\-]{1,250}$/;
const ACTIONS = ["read", "unread", "snooze", "unsnooze", "read_all"] as const;
type StateAction = (typeof ACTIONS)[number];

/**
 * Read / unread / snooze (until tomorrow, firm day) / unsnooze the given keys, or "read_all": every alert currently visible to
 * me, optionally one area. Only my own rows are ever written (and RLS own_rows enforces it).
 */
export async function setAlertState(ctx: AuthContext, body: unknown, now = new Date()): Promise<{ updated: number }> {
  try {
    return await setAlertStateNow(ctx, body, now);
  } finally {
    forgetAlertCounts({ userId: ctx.userId });
  }
}

async function setAlertStateNow(ctx: AuthContext, body: unknown, now: Date): Promise<{ updated: number }> {
  const b = (body ?? {}) as { action?: unknown; keys?: unknown; area?: unknown };
  if (!(ACTIONS as readonly unknown[]).includes(b.action)) throw httpError("action must be read, unread, snooze, unsnooze or read_all", 422);
  const action = b.action as StateAction;
  return withAuthTx(ctx, async (tx) => {
    let keys: string[];
    let today: string;
    if (action === "read_all") {
      const area = b.area;
      if (area !== undefined && !["projects", "tasks", "staff", "events", "leads", "payments"].includes(area as string)) throw httpError("Unknown area", 422);
      const c = await compute(tx, ctx, now);
      today = c.today;
      keys = c.alerts.filter((a) => !a.read && !a.snoozed && (!area || a.area === area)).map((a) => a.key);
    } else {
      if (!Array.isArray(b.keys) || b.keys.length === 0 || b.keys.length > 500) throw httpError("keys must be a list of 1 to 500 alert keys", 422);
      if (!b.keys.every((k) => typeof k === "string" && KEY_RE.test(k))) throw httpError("Invalid alert key", 422);
      keys = [...new Set(b.keys as string[])];
      const firm = await tx.firm.findUnique({ where: { id: ctx.firmId }, select: { timezone: true } });
      today = getTodayInTimezone(firm?.timezone || "Asia/Kolkata");
    }
    if (keys.length === 0) return { updated: 0 };
    const data =
      action === "read" || action === "read_all" ? { readAt: now }
      : action === "unread" ? { readAt: null }
      : action === "snooze" ? { snoozedUntil: addDays(today, 1) }
      : { snoozedUntil: null };
    await tx.alertState.createMany({ data: keys.map((alertKey) => ({ firmId: ctx.firmId, userId: ctx.userId, alertKey })), skipDuplicates: true });
    const r = await tx.alertState.updateMany({ where: { firmId: ctx.firmId, userId: ctx.userId, alertKey: { in: keys } }, data });
    return { updated: r.count };
  });
}

export interface AlertRuleView extends AlertRuleSetting {
  label: string; area: AlertArea | null; kind: "watch" | "update" | "setting";
  daysLabel: string | null; daysRange: [number, number] | null; thresholdLabel: string | null; thresholdRange: [number, number] | null;
  feature: string | null; isDefault: boolean;
  /** Set when the rule decides who gets it (e.g. "The person mentioned"); the recipient choices are hidden. */
  fixedRecipients: string | null;
}

/** Everyone in the firm may read the rules (the Settings tab); only Admin may change them. */
/** Active projects with their own inactivity limit (null = the firm's "Project inactive" days). Admin only. */
export interface ProjectInactivityLimit { id: string; name: string; alertInactiveDays: number | null }
export interface AlertRulesResult { rules: AlertRuleView[]; canEdit: boolean; projects: ProjectInactivityLimit[] }

export async function getAlertRules(ctx: AuthContext): Promise<AlertRulesResult> {
  return withAuthTx(ctx, async (tx) => {
    const stored = await tx.alertRule.findMany({ where: { firmId: ctx.firmId } });
    const projects = isAdmin(ctx)
      ? await tx.project.findMany({ where: { firmId: ctx.firmId, status: "active" }, select: { id: true, name: true, alertInactiveDays: true }, orderBy: { name: "asc" } })
      : [];
    const merged = mergeRules(stored);
    const storedKeys = new Set(stored.map((s) => s.ruleKey));
    return {
      canEdit: isAdmin(ctx),
      projects,
      rules: ALERT_RULE_KEYS.map((k) => {
        const m = ALERT_RULE_META[k];
        return { ...merged[k], label: m.label, area: m.area, kind: m.kind, daysLabel: m.daysLabel ?? null, daysRange: m.daysRange ?? null,
          thresholdLabel: m.thresholdLabel ?? null, thresholdRange: m.thresholdRange ?? null, feature: m.feature ?? null, isDefault: !storedKeys.has(k), fixedRecipients: m.fixedRecipients ?? null };
      }),
    };
  });
}

/** Admin only. Body: { rules: [{ key, enabled?, days?, threshold?, severity?, sentTo? }] }. Unchanged fields keep their value. */
export async function updateAlertRules(ctx: AuthContext, body: unknown): Promise<AlertRulesResult> {
  try {
    return await updateAlertRulesNow(ctx, body);
  } finally {
    forgetAlertCounts({ firmId: ctx.firmId });
  }
}

async function updateAlertRulesNow(ctx: AuthContext, body: unknown): Promise<AlertRulesResult> {
  if (!isAdmin(ctx)) throw httpError("Only an Admin can change alert rules", 403);
  const list = (body as { rules?: unknown })?.rules;
  if (!Array.isArray(list) || list.length === 0 || list.length > ALERT_RULE_KEYS.length) throw httpError("rules must be a non-empty list", 422);
  const seen = new Set<string>();
  const changes: Array<{ key: AlertRuleKey; patch: Partial<AlertRuleSetting> }> = [];
  for (const raw of list) {
    const r = (raw ?? {}) as Record<string, unknown>;
    const key = r.key as AlertRuleKey;
    if (!(ALERT_RULE_KEYS as readonly unknown[]).includes(key)) throw httpError(`Unknown rule: ${String(r.key)}`, 422);
    if (seen.has(key)) throw httpError(`Rule listed twice: ${key}`, 422);
    seen.add(key);
    const meta = ALERT_RULE_META[key];
    const patch: Partial<AlertRuleSetting> = {};
    if (r.enabled !== undefined) { if (typeof r.enabled !== "boolean") throw httpError(`${meta.label}: enabled must be true or false`, 422); patch.enabled = r.enabled; }
    if (r.days !== undefined) {
      if (!meta.daysRange) throw httpError(`${meta.label} has no day setting`, 422);
      if (!Number.isInteger(r.days) || (r.days as number) < meta.daysRange[0] || (r.days as number) > meta.daysRange[1]) throw httpError(`${meta.label}: days must be a whole number from ${meta.daysRange[0]} to ${meta.daysRange[1]}`, 422);
      patch.days = r.days as number;
    }
    if (r.threshold !== undefined) {
      if (!meta.thresholdRange) throw httpError(`${meta.label} has no limit setting`, 422);
      if (!Number.isInteger(r.threshold) || (r.threshold as number) < meta.thresholdRange[0] || (r.threshold as number) > meta.thresholdRange[1]) throw httpError(`${meta.label}: the limit must be a whole number from ${meta.thresholdRange[0]} to ${meta.thresholdRange[1]}`, 422);
      patch.threshold = r.threshold as number;
    }
    if (r.severity !== undefined) {
      if (meta.kind === "setting" || !(ALERT_SEVERITIES as readonly unknown[]).includes(r.severity)) throw httpError(`${meta.label}: severity must be update, warning, critical or done`, 422);
      patch.severity = r.severity as AlertRuleSetting["severity"];
    }
    if (r.sentTo !== undefined) {
      if (meta.kind === "setting") throw httpError(`${meta.label} is not sent to anyone`, 422);
      if (meta.fixedRecipients) throw httpError(`${meta.label} always goes to ${meta.fixedRecipients.toLowerCase()}`, 422);
      if (!Array.isArray(r.sentTo) || r.sentTo.length === 0 || !r.sentTo.every((s) => (ALERT_RECIPIENTS as readonly unknown[]).includes(s))) throw httpError(`${meta.label}: send it to at least one of assignee, team lead, admin, creator`, 422);
      patch.sentTo = [...new Set(r.sentTo as AlertRuleSetting["sentTo"])];
    }
    changes.push({ key, patch });
  }
  await withAuthTx(ctx, async (tx) => {
    const stored = await tx.alertRule.findMany({ where: { firmId: ctx.firmId } });
    const merged = mergeRules(stored);
    const summary: string[] = [];
    for (const { key, patch } of changes) {
      const next = { ...merged[key], ...patch };
      const d = ALERT_RULE_DEFAULTS[key];
      const data = { enabled: next.enabled, days: d.days === null ? null : next.days, threshold: d.threshold === null ? null : next.threshold, severity: next.severity, sentTo: next.sentTo, updatedById: ctx.userId };
      await tx.alertRule.upsert({ where: { firmId_ruleKey: { firmId: ctx.firmId, ruleKey: key } }, create: { firmId: ctx.firmId, ruleKey: key, ...data }, update: data });
      summary.push(ALERT_RULE_META[key].label);
    }
    await tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, entity: "firm", entityId: ctx.firmId, action: "alert_rules_updated", description: `Alert rules changed: ${summary.join(", ")}` } });
  });
  return getAlertRules(ctx);
}

/** Range for a project's own inactivity limit (matches the DB check on Project."alertInactiveDays"). */
export const PROJECT_INACTIVE_RANGE: [number, number] = [1, 365];

/** Admin only: { projectId, days } sets a project's own inactivity limit; days null returns it to the firm default. */
export async function setProjectInactiveDays(ctx: AuthContext, body: unknown): Promise<ProjectInactivityLimit> {
  try {
    return await setProjectInactiveDaysNow(ctx, body);
  } finally {
    forgetAlertCounts({ firmId: ctx.firmId });
  }
}

async function setProjectInactiveDaysNow(ctx: AuthContext, body: unknown): Promise<ProjectInactivityLimit> {
  if (!isAdmin(ctx)) throw httpError("Only an Admin can change alert rules", 403);
  const b = (body ?? {}) as { projectId?: unknown; days?: unknown };
  if (typeof b.projectId !== "string" || !b.projectId) throw httpError("projectId is required", 422);
  const [lo, hi] = PROJECT_INACTIVE_RANGE;
  if (b.days !== null && (!Number.isInteger(b.days) || (b.days as number) < lo || (b.days as number) > hi)) {
    throw httpError(`days must be a whole number from ${lo} to ${hi}, or null for the firm default`, 422);
  }
  const days = b.days as number | null;
  return withAuthTx(ctx, async (tx) => {
    const p = await tx.project.findFirst({ where: { id: b.projectId as string, firmId: ctx.firmId }, select: { id: true, name: true, alertInactiveDays: true } });
    if (!p) throw httpError("Project not found", 404);
    if (p.alertInactiveDays === days) return p;
    // Raw update on purpose: Prisma's @updatedAt would mark the project as touched today, which is exactly what the
    // inactivity alert measures. For the same reason the log row carries no projectId (project activity counts it).
    await tx.$executeRaw`UPDATE "Project" SET "alertInactiveDays" = ${days} WHERE id = ${p.id} AND "firmId" = ${ctx.firmId}`;
    await tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, entity: "project", entityId: p.id, action: "alert_rules_updated",
      description: days === null ? `Inactivity alert for ${p.name} back to the firm default` : `Inactivity alert for ${p.name} set to ${days} days` } });
    return { ...p, alertInactiveDays: days };
  });
}
