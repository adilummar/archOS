/**
 * Team Lead "My Desk" overview: what is waiting on THIS Team Lead, their own task numbers, and the projects they lead or belong to.
 *
 * Nothing here re-derives who may approve what. Every "waiting on me" count comes from the same service that powers the screen it
 * links to, so a number here can never disagree with (or widen) the Approvals tab, the leave page or the corrections queue:
 *   task reviews      -> task.service getReviewQueue (canDecide)
 *   attendance fixes  -> attendance-correction.service listReviewQueue (canReview)
 *   leave requests    -> leave.service getLeaveRequests (pending, not my own)
 *   client revisions  -> client-revision.service getClientRevisionQueue (counts)
 * Numbers about tasks use the shared formulas (task-overview.ts) and the Team Lead scope rule (lead-scope.ts: projects they LEAD or
 * are an ACTIVE member of). Archived tasks and tasks of discontinued assignees are excluded, like the Tasks page.
 *
 * Team Lead only. Admin, Accounts and Staff get 403 (they have the dashboard / their own My Work panel).
 */
import type { AuthContext } from "./auth.service";
import { withAuthTx } from "@/lib/db-tx";
import { leadProjectScope } from "@/lib/lead-scope";
import { computeTasksOverview, OVERVIEW_COMPLETED_STATUSES, OVERVIEW_IN_REVIEW_STATUSES } from "@/lib/task-overview";
import { getTodayInTimezone, getTimeInTimezone } from "@/lib/timezone";
import { isWorkingDay } from "@/lib/working-days";
import { isProjectAtRisk } from "@/lib/dashboard-stats";
import { getReviewQueue } from "./task.service";
import { listReviewQueue } from "./attendance-correction.service";
import { getLeaveRequests } from "./leave.service";
import { getClientRevisionQueue } from "./client-revision.service";

export interface LeadAttentionReview { id: string; title: string; projectName: string | null; assigneeName: string | null; waitingSeconds: number | null }
export interface LeadAttentionLeave { id: string; userName: string; type: string; startDate: string; endDate: string }

export interface LeadProjectRow {
  id: string;
  name: string;
  status: string;
  /** "lead" = I lead it; "member" = I am an active member. */
  role: "lead" | "member";
  total: number;
  completed: number;
  open: number;
  overdue: number;
  blocked: number;
  inReview: number;
  /** Open tasks nobody is assigned to. */
  unassigned: number;
  atRisk: boolean;
}

export interface LeadPersonRow {
  userId: string;
  name: string;
  designation: string | null;
  /** present | late | leave | absent | off (non-working day); null when the ATTENDANCE feature is off */
  state: "present" | "late" | "leave" | "absent" | "off" | null;
  /** "Present 9:02", "Late 9:14 · 14m", "On leave", "Not checked in", "Non-working day"; null when ATTENDANCE is off */
  label: string | null;
  /** Their tasks in the projects I lead or belong to (never their work elsewhere). */
  open: number;
  overdue: number;
  blocked: number;
  inReview: number;
  /** Names of the live projects we share (at most 3). */
  projects: string[];
  projectCount: number;
}

export interface LeadOverview {
  timezone: string;
  today: string;
  attention: {
    taskReviews: { count: number; items: LeadAttentionReview[] };
    /** null when the ATTENDANCE feature is off */
    corrections: { count: number } | null;
    /** null when the STAFF feature is off */
    leave: { count: number; items: LeadAttentionLeave[] } | null;
    /** null when the TASKS feature is off */
    clientRevisions: { needsAssignment: number; awaitingReview: number; returned: number } | null;
    /** Overdue / blocked tasks of OTHER people in my scope (my own are in `mine`). */
    teamOverdue: number;
    teamBlocked: number;
    /** Open tasks with no assignee in the active projects I lead or belong to. */
    unassigned: number;
  };
  /** My own tasks only (assigneeId = me). */
  mine: { active: number; overdue: number; dueToday: number; dueThisWeek: number; inReview: number; rework: number; blocked: number; completed: number };
  projects: LeadProjectRow[];
  /** The people on my live projects (not me), most loaded first. */
  people: { attendanceOn: boolean; present: number; total: number; nonWorkingDay: boolean; rows: LeadPersonRow[] };
}

const COMPLETED = OVERVIEW_COMPLETED_STATUSES as readonly string[];
const IN_REVIEW = OVERVIEW_IN_REVIEW_STATUSES as readonly string[];
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const forbidden = () => Object.assign(new Error("My Desk is for Team Leads."), { statusCode: 403 });

export async function getLeadOverview(ctx: AuthContext): Promise<LeadOverview> {
  if (ctx.role !== "team_lead") throw forbidden();

  // ── own data: firm settings, projects in my scope, task rows ──
  const base = await withAuthTx(ctx, async (tx) => {
    const firm = await tx.firm.findFirst({ where: { id: ctx.firmId }, select: { timezone: true, enabledFeatures: true, workweekDays: true, saturdayPolicy: true } });
    if (!firm) throw Object.assign(new Error("Firm not found"), { statusCode: 404 });
    const tz = firm.timezone || "Asia/Kolkata";
    const today = getTodayInTimezone(tz);

    const scopeProjects = await tx.project.findMany({
      where: { firmId: ctx.firmId, ...leadProjectScope(ctx.userId) },
      select: { id: true, name: true, status: true, teamLeadId: true },
    });
    const scopeIds = scopeProjects.map((p) => p.id);

    const notDiscontinued = { OR: [{ assigneeId: null }, { assignee: { is: { status: { not: "discontinued" } } } }] };
    const select = { id: true, projectId: true, assigneeId: true, status: true, dueDate: true, isBlocked: true } as const;
    const [scopeRows, mineRows] = await Promise.all([
      scopeIds.length
        ? tx.task.findMany({ where: { firmId: ctx.firmId, isArchived: false, projectId: { in: scopeIds }, ...notDiscontinued }, select })
        : Promise.resolve([]),
      tx.task.findMany({ where: { firmId: ctx.firmId, isArchived: false, assigneeId: ctx.userId }, select }),
    ]);

    // ── people: active Staff / Team Leads on the live projects I lead or belong to (never me, never anyone outside this scope) ──
    const liveIds = scopeProjects.filter((p) => p.status === "active" || p.status === "on_hold").map((p) => p.id);
    const memberRows = liveIds.length
      ? await tx.projectStaff.findMany({
          where: { projectId: { in: liveIds }, status: "active", userId: { not: ctx.userId }, user: { is: { firmId: ctx.firmId, status: "active", role: { in: ["staff", "team_lead"] } } } },
          select: { userId: true, projectId: true, user: { select: { name: true, designation: true } } },
        })
      : [];
    const memberIds = [...new Set(memberRows.map((m) => m.userId))];
    let attendance: { sessions: Array<{ userId: string; checkInTime: Date; lateStatus: string | null; lateMinutes: number | null }>; onLeave: Set<string>; nonWorking: boolean } | null = null;
    if (firm.enabledFeatures.includes("ATTENDANCE")) {
      const holidays = await tx.firmHoliday.findMany({ where: { firmId: ctx.firmId }, select: { date: true, name: true, isRecurring: true } });
      const [sessions, leaves] = memberIds.length
        ? await Promise.all([
            tx.attendanceSession.findMany({ where: { firmId: ctx.firmId, userId: { in: memberIds }, date: today }, select: { userId: true, checkInTime: true, lateStatus: true, lateMinutes: true } }),
            tx.leaveRequest.findMany({ where: { firmId: ctx.firmId, userId: { in: memberIds }, status: "approved", startDate: { lte: today }, endDate: { gte: today } }, select: { userId: true } }),
          ])
        : [[], []];
      attendance = {
        sessions,
        onLeave: new Set(leaves.map((l) => l.userId)),
        nonWorking: !isWorkingDay(today, { workweekDays: firm.workweekDays, saturdayPolicy: firm.saturdayPolicy, holidays, timezone: tz }).isWorking,
      };
    }
    return { tz, today, features: firm.enabledFeatures, scopeProjects, scopeRows, mineRows, memberRows, attendance };
  });

  const { tz, today, features, scopeProjects, scopeRows, mineRows, memberRows, attendance } = base;
  const asInput = (r: (typeof scopeRows)[number]) => ({ status: r.status, dueDate: iso(r.dueDate), isBlocked: r.isBlocked, isArchived: false });

  // ── mine ──
  const m = computeTasksOverview(mineRows.map(asInput), tz, today);
  const mine = { active: m.active, overdue: m.overdue, dueToday: m.dueToday, dueThisWeek: m.dueThisWeek, inReview: m.inReview, rework: m.rework, blocked: m.blocked, completed: m.completed };

  // ── team (other people in my scope) ──
  const teamRows = scopeRows.filter((r) => r.assigneeId && r.assigneeId !== ctx.userId);
  const team = computeTasksOverview(teamRows.map(asInput), tz, today);

  // ── projects ──
  const byProject = new Map<string, typeof scopeRows>();
  for (const r of scopeRows) {
    const arr = byProject.get(r.projectId) ?? [];
    arr.push(r);
    byProject.set(r.projectId, arr);
  }
  const live = scopeProjects.filter((p) => p.status === "active" || p.status === "on_hold");
  const projects: LeadProjectRow[] = live.map((p) => {
    const rows = byProject.get(p.id) ?? [];
    const o = computeTasksOverview(rows.map(asInput), tz, today);
    // Same tasks as the Unassigned task alert counts (open, not in review), without its age limit or per-project split.
    const unassigned = rows.filter((r) => !r.assigneeId && r.status !== "cancelled" && !COMPLETED.includes(r.status) && !IN_REVIEW.includes(r.status)).length;
    return {
      id: p.id, name: p.name, status: p.status, role: p.teamLeadId === ctx.userId ? "lead" : "member",
      total: o.total, completed: o.completed, open: o.active, overdue: o.overdue, blocked: o.blocked, inReview: o.inReview,
      unassigned, atRisk: isProjectAtRisk(rows.map(asInput), tz, today),
    };
  });
  projects.sort((a, b) => Number(b.role === "lead") - Number(a.role === "lead") || b.overdue - a.overdue || b.open - a.open || a.name.localeCompare(b.name));
  const activeIds = new Set(scopeProjects.filter((p) => p.status === "active").map((p) => p.id));
  const unassigned = projects.filter((p) => activeIds.has(p.id)).reduce((n, p) => n + p.unassigned, 0);

  // ── people on my live projects ──
  const projectName = new Map(scopeProjects.map((p) => [p.id, p.name]));
  const personProjects = new Map<string, string[]>();
  const personInfo = new Map<string, { name: string; designation: string | null }>();
  for (const mr of memberRows) {
    personInfo.set(mr.userId, { name: mr.user.name, designation: mr.user.designation ?? null });
    const arr = personProjects.get(mr.userId) ?? [];
    const n = projectName.get(mr.projectId);
    if (n && !arr.includes(n)) arr.push(n);
    personProjects.set(mr.userId, arr);
  }
  const sessionOf = new Map((attendance?.sessions ?? []).map((s) => [s.userId, s]));
  const peopleRows: LeadPersonRow[] = [...personInfo].map(([userId, info]) => {
    const mineOf = computeTasksOverview(scopeRows.filter((r) => r.assigneeId === userId).map(asInput), tz, today);
    let state: LeadPersonRow["state"] = null, label: string | null = null;
    if (attendance) {
      const s = sessionOf.get(userId);
      if (s) {
        const at = getTimeInTimezone(s.checkInTime, tz).formatted;
        if (s.lateStatus === "late") { state = "late"; label = `Late ${at}${s.lateMinutes ? ` · ${s.lateMinutes}m` : ""}`; }
        else { state = "present"; label = `Present ${at}`; }
      } else if (attendance.onLeave.has(userId)) { state = "leave"; label = "On leave"; }
      else if (attendance.nonWorking) { state = "off"; label = "Non-working day"; }
      else { state = "absent"; label = "Not checked in"; }
    }
    const names = personProjects.get(userId) ?? [];
    return { userId, name: info.name, designation: info.designation, state, label, open: mineOf.active, overdue: mineOf.overdue, blocked: mineOf.blocked, inReview: mineOf.inReview, projects: names.slice(0, 3), projectCount: names.length };
  });
  peopleRows.sort((a, b) => b.overdue - a.overdue || b.open - a.open || a.name.localeCompare(b.name));
  const people = {
    attendanceOn: attendance !== null,
    present: peopleRows.filter((r) => r.state === "present" || r.state === "late").length,
    total: peopleRows.length,
    nonWorkingDay: attendance?.nonWorking ?? false,
    rows: peopleRows,
  };

  // ── waiting on me: the same services as the screens these link to ──
  const attendanceOn = features.includes("ATTENDANCE");
  const staffOn = features.includes("STAFF");
  const tasksOn = features.includes("TASKS");
  const [reviewQ, corrQ, leaveQ, revQ] = await Promise.all([
    getReviewQueue(ctx),
    attendanceOn ? listReviewQueue(ctx, { status: "pending" }) : Promise.resolve(null),
    staffOn ? getLeaveRequests(ctx, { status: "pending" }) : Promise.resolve(null),
    tasksOn ? getClientRevisionQueue(ctx) : Promise.resolve(null),
  ]);

  const reviews = reviewQ.items.filter((i) => i.canDecide);
  const leaves = leaveQ ? leaveQ.filter((r: { userId: string }) => r.userId !== ctx.userId) : null;

  return {
    timezone: tz,
    today,
    attention: {
      taskReviews: {
        count: reviews.length,
        items: reviews.slice(0, 5).map((i) => ({ id: i.id, title: i.title, projectName: i.project?.name ?? null, assigneeName: i.assignee?.name ?? null, waitingSeconds: i.waitingSeconds })),
      },
      corrections: corrQ ? { count: corrQ.filter((r: { canReview: boolean }) => r.canReview).length } : null,
      leave: leaves
        ? {
            count: leaves.length,
            items: leaves.slice(0, 5).map((r: { id: string; user: { name: string }; type: string; startDate: string; endDate: string }) => ({ id: r.id, userName: r.user.name, type: r.type, startDate: r.startDate, endDate: r.endDate })),
          }
        : null,
      clientRevisions: revQ ? { needsAssignment: revQ.counts.needs_assignment, awaitingReview: revQ.counts.awaiting_review, returned: revQ.counts.returned } : null,
      teamOverdue: team.overdue,
      teamBlocked: team.blocked,
      unassigned,
    },
    mine,
    projects,
    people,
  };
}
