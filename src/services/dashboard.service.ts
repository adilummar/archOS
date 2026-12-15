/**
 * Dashboard summary: every dashboard number for the caller's role, computed on the server through withAuthTx (RLS plus explicit firm
 * filters, never the bare prisma client) with the SAME shared formulas as the Tasks page (task-overview.ts / dashboard-stats.ts).
 *
 * Scope, stated once (same as GET /api/v1/tasks):
 *   Admin / Super admin / Accounts: the whole firm.
 *   Team Lead: tasks where assigneeId = me OR project in leadProjectScope(me) (projects they LEAD or are an ACTIVE member of);
 *              people = active members of those projects (plus themselves).
 *   Staff:     their own tasks; no team data at all.
 * Task rows exclude archived tasks and tasks of discontinued assignees; unassigned tasks are not in the task numbers (like the list)
 * but ARE in project health (project-wide, like the project Overview).
 */
import type { AuthContext } from "./auth.service";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { leadProjectScope } from "@/lib/lead-scope";
import { computeTasksOverview, OVERVIEW_COMPLETED_STATUSES, weekEndSunday } from "@/lib/task-overview";
import { getTodayInTimezone, getTimeInTimezone } from "@/lib/timezone";
import {
  countOpenPriorityTasks, weekChart, projectHealth, expectedMinutesPerPerson, utilizationPct, onTimePct, deltaPoints, weekStartMonday,
  type WeekChartDay,
} from "@/lib/dashboard-stats";
import { isWorkingDay } from "@/lib/working-days";
import { withEffectiveMinutesTx } from "./attendance-correction.service";

export interface DashboardTeamRow {
  userId: string; name: string; open: number; overdue: number;
  /** present | late | leave | absent | off (non-working day, nobody expected) */
  state: "present" | "late" | "leave" | "absent" | "off";
  /** "Present 9:02", "Late 9:14 · 14m", "On leave", "Not checked in", "Non-working day" */
  label: string;
}

export interface DashboardSummary {
  timezone: string;
  today: string;
  role: string;
  /** Admin / Team Lead only: they approve. Everyone else sees "This week" instead of the approval tile. */
  canApprove: boolean;
  tasks: { total: number; active: number; completed: number; inReview: number; overdue: number; dueToday: number; dueThisWeek: number; priority: number };
  approvals: { count: number; titles: string[] } | null;
  thisWeek: { count: number; titles: string[] } | null;
  chart: WeekChartDay[];
  projects: { active: number; atRisk: number; onTrack: number };
  /** null when the ATTENDANCE feature is off */
  week: { utilizationPct: number | null; onTimePct: number | null; deltaUtilization: number | null; deltaOnTime: number | null; trackedMinutes: number; expectedMinutes: number; people: number } | null;
  /** null for Staff and when ATTENDANCE is off */
  team: { present: number; total: number; nonWorkingDay: boolean; rows: DashboardTeamRow[] } | null;
  /**
   * Staff only (null for every other role): THIS person's meetings and site visits on the projects they are an active member of.
   * scheduled = still scheduled and they are invited (overdue ones included); held = held and the organiser confirmed they attended.
   * Cancelled are never counted. A kind whose feature flag (MEETINGS / SITE_REPORTS) is off is null. Same definition as the staff profile.
   */
  myEvents: { meetings: { held: number; scheduled: number } | null; siteVisits: { held: number; scheduled: number } | null } | null;
  /** Staff and Team Lead only (null for everyone else): the caller's OWN week, activity and agenda. */
  personal: DashboardPersonal | null;
}

export interface DashboardActivity {
  /** Tasks assigned to me and completed in the period. */
  tasks: number;
  /** Held meetings / site visits in the period where I was confirmed as attending (null = feature off). */
  meetings: number | null;
  siteVisits: number | null;
  /** Team Lead: reviews I gave (approved or returned). Staff: my tasks submitted for review in the period. */
  reviews: number;
}
export interface DashboardAgendaItem { kind: "meeting" | "siteVisit"; id: string; time: string; title: string; projectName: string }
export interface DashboardPersonal {
  /** My tasks due Mon-Sun this week, and how many of them are done; my tracked hours against a full office week. */
  target: { tasksDone: number; tasksDue: number; minutesTracked: number | null; minutesExpected: number | null };
  activity: { week: DashboardActivity; month: DashboardActivity; reviewsLabel: "given" | "submitted" };
  /** Still-scheduled meetings and site visits I am invited to, organise or am assigned to. */
  agenda: { today: DashboardAgendaItem[]; tomorrow: DashboardAgendaItem[] };
}

const COMPLETED = OVERVIEW_COMPLETED_STATUSES as readonly string[];
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export async function getDashboardSummary(ctx: AuthContext): Promise<DashboardSummary> {
  return withAuthTx(ctx, async (tx) => {
    const firm = await tx.firm.findFirst({
      where: { id: ctx.firmId },
      select: { timezone: true, officeStartTime: true, officeEndTime: true, workweekDays: true, saturdayPolicy: true, enabledFeatures: true },
    });
    if (!firm) throw Object.assign(new Error("Firm not found"), { statusCode: 404 });
    const tz = firm.timezone || "Asia/Kolkata";
    const today = getTodayInTimezone(tz);
    const wantsAttendance = firm.enabledFeatures.includes("ATTENDANCE");
    const role = ctx.role;
    const isStaff = role === "staff";
    const isLead = role === "team_lead";
    const canApprove = role === "admin" || role === "super_admin" || isLead;

    // ── scope ──
    const scopeProjects = isLead
      ? await tx.project.findMany({ where: { firmId: ctx.firmId, ...leadProjectScope(ctx.userId) }, select: { id: true, status: true } })
      : isStaff
        ? await tx.project.findMany({ where: { firmId: ctx.firmId, staffMembers: { some: { userId: ctx.userId, status: "active" } } }, select: { id: true, status: true } })
        : await tx.project.findMany({ where: { firmId: ctx.firmId }, select: { id: true, status: true } });
    const scopeProjectIds = scopeProjects.map((p) => p.id);
    const activeProjectIds = scopeProjects.filter((p) => p.status === "active").map((p) => p.id);

    const taskScope = isStaff
      ? { assigneeId: ctx.userId }
      : isLead
        ? { OR: [{ assigneeId: ctx.userId }, { projectId: { in: scopeProjectIds } }] }
        : { assigneeId: { not: null } };
    const rows = await tx.task.findMany({
      where: { firmId: ctx.firmId, isArchived: false, assignee: { is: { status: { not: "discontinued" } } }, ...taskScope },
      select: { id: true, title: true, status: true, priority: true, dueDate: true, isBlocked: true, projectId: true, assigneeId: true, completedAt: true },
    });
    const tasks = rows.map((r) => ({ ...r, dueDate: iso(r.dueDate), completedAt: iso(r.completedAt), isArchived: false }));

    const ov = computeTasksOverview(tasks, tz, today);
    // Open = still to be worked on (in review is with the reviewer), same as dueThisWeek in task-overview.ts.
    const open = tasks.filter((t) => t.status !== "cancelled" && !COMPLETED.includes(t.status) && !["submitted_for_review", "review"].includes(t.status));
    const inReviewTasks = tasks.filter((t) => ["submitted_for_review", "review"].includes(t.status) && !(t.isBlocked));
    const byDue = (a: { dueDate: string | null }, b: { dueDate: string | null }) => (a.dueDate ?? "9").localeCompare(b.dueDate ?? "9");
    const weekEndStr = weekEndSunday(today);
    const dueSoon = open
      .filter((t) => t.dueDate && getDateStr(t.dueDate, tz) >= today && getDateStr(t.dueDate, tz) <= weekEndStr)
      .sort(byDue);

    // ── project health (project-wide, incl. unassigned) ──
    const projectTaskRows = activeProjectIds.length
      ? await tx.task.findMany({
          where: { firmId: ctx.firmId, isArchived: false, projectId: { in: activeProjectIds } },
          select: { projectId: true, status: true, dueDate: true, isBlocked: true },
        })
      : [];
    const byProject = new Map<string, any[]>();
    for (const r of projectTaskRows) {
      const arr = byProject.get(r.projectId) ?? [];
      arr.push({ status: r.status, dueDate: iso(r.dueDate), isBlocked: r.isBlocked, isArchived: false });
      byProject.set(r.projectId, arr);
    }
    const projects = projectHealth(activeProjectIds, byProject, tz, today);

    // ── attendance-based parts ──
    let week: DashboardSummary["week"] = null;
    let team: DashboardSummary["team"] = null;
    if (wantsAttendance) {
      const pool = await peopleInScope(tx, ctx, scopeProjectIds);
      const poolIds = pool.map((p) => p.id);
      const monday = weekStartMonday(today);
      const prevMonday = addDays(monday, -7);
      const prevSameDay = addDays(today, -7);
      const holidays = await tx.firmHoliday.findMany({ where: { firmId: ctx.firmId }, select: { date: true, name: true, isRecurring: true } });
      const calendar = { workweekDays: firm.workweekDays, saturdayPolicy: firm.saturdayPolicy, holidays, timezone: tz };
      const sessionsRaw = poolIds.length
        ? await tx.attendanceSession.findMany({
            where: { firmId: ctx.firmId, userId: { in: poolIds }, date: { gte: prevMonday, lte: today } },
            select: { id: true, userId: true, date: true, checkInTime: true, totalWorkMinutes: true, lateStatus: true, lateMinutes: true },
          })
        : [];
      const sessions = await withEffectiveMinutesTx(tx, ctx.firmId, sessionsRaw);
      const inRange = (from: string, to: string) => sessions.filter((s) => s.date >= from && s.date <= to);
      const thisWeekS = inRange(monday, today);
      const lastWeekS = inRange(prevMonday, prevSameDay);
      const expectedThis = expectedMinutesPerPerson(monday, today, calendar, firm.officeStartTime, firm.officeEndTime) * poolIds.length;
      const expectedLast = expectedMinutesPerPerson(prevMonday, prevSameDay, calendar, firm.officeStartTime, firm.officeEndTime) * poolIds.length;
      const trackedThis = thisWeekS.reduce((s, r) => s + r.effectiveWorkMinutes, 0);
      const trackedLast = lastWeekS.reduce((s, r) => s + r.effectiveWorkMinutes, 0);
      const utilNow = utilizationPct(trackedThis, expectedThis);
      const utilPrev = utilizationPct(trackedLast, expectedLast);
      const onNow = onTimePct(thisWeekS.map((s) => s.lateStatus));
      const onPrev = onTimePct(lastWeekS.map((s) => s.lateStatus));
      week = {
        utilizationPct: utilNow, onTimePct: onNow, deltaUtilization: deltaPoints(utilNow, utilPrev), deltaOnTime: deltaPoints(onNow, onPrev),
        trackedMinutes: trackedThis, expectedMinutes: expectedThis, people: poolIds.length,
      };

      if (!isStaff) {
        const nonWorking = !isWorkingDay(today, calendar).isWorking;
        const todaySessions = new Map<string, (typeof sessions)[number]>();
        for (const s of sessions) if (s.date === today && !todaySessions.has(s.userId)) todaySessions.set(s.userId, s);
        const leaves = poolIds.length
          ? await tx.leaveRequest.findMany({ where: { firmId: ctx.firmId, userId: { in: poolIds }, status: "approved", startDate: { lte: today }, endDate: { gte: today } }, select: { userId: true } })
          : [];
        const onLeave = new Set(leaves.map((l) => l.userId));
        const openBy = new Map<string, number>(), overdueBy = new Map<string, number>();
        for (const t of tasks) {
          if (!t.assigneeId) continue;
          const m = computeTasksOverview([t], tz, today);
          if (m.active > 0) openBy.set(t.assigneeId, (openBy.get(t.assigneeId) ?? 0) + 1);
          if (m.overdue > 0) overdueBy.set(t.assigneeId, (overdueBy.get(t.assigneeId) ?? 0) + 1);
        }
        const all: DashboardTeamRow[] = pool.map((p) => {
          const s = todaySessions.get(p.id);
          let state: DashboardTeamRow["state"] = "absent", label = "Not checked in";
          if (s) {
            const at = getTimeInTimezone(s.checkInTime, tz).formatted;
            if (s.lateStatus === "late") { state = "late"; label = `Late ${at}${s.lateMinutes ? ` · ${s.lateMinutes}m` : ""}`; }
            else { state = "present"; label = `Present ${at}`; }
          } else if (onLeave.has(p.id)) { state = "leave"; label = "On leave"; }
          else if (nonWorking) { state = "off"; label = "Non-working day"; }
          return { userId: p.id, name: p.name, open: openBy.get(p.id) ?? 0, overdue: overdueBy.get(p.id) ?? 0, state, label };
        });
        all.sort((a, b) => b.open - a.open || a.name.localeCompare(b.name));
        team = {
          present: all.filter((r) => r.state === "present" || r.state === "late").length,
          total: all.length, nonWorkingDay: nonWorking, rows: all.slice(0, 4),
        };
      }
    }

    // ── Staff: my meetings and site visits (replaces the project-health block on the Staff dashboard) ──
    let myEvents: DashboardSummary["myEvents"] = null;
    if (isStaff) {
      const meetingsOn = firm.enabledFeatures.includes("MEETINGS");
      const visitsOn = firm.enabledFeatures.includes("SITE_REPORTS");
      const status = { in: ["held", "scheduled"] };
      const projectIn = { in: scopeProjectIds };
      const [meetingRows, visitRows] = await Promise.all([
        meetingsOn && scopeProjectIds.length
          ? tx.meetingAttendee.findMany({ where: { userId: ctx.userId, meeting: { firmId: ctx.firmId, status, projectId: projectIn } }, select: { attended: true, meeting: { select: { status: true } } } })
          : Promise.resolve([] as Array<{ attended: boolean | null; meeting: { status: string } }>),
        visitsOn && scopeProjectIds.length
          ? tx.siteVisitAttendee.findMany({ where: { userId: ctx.userId, siteVisit: { firmId: ctx.firmId, status, projectId: projectIn } }, select: { attended: true, siteVisit: { select: { status: true } } } })
          : Promise.resolve([] as Array<{ attended: boolean | null; siteVisit: { status: string } }>),
      ]);
      const tally = (rows: Array<{ attended: boolean | null; status: string }>) => ({
        scheduled: rows.filter((r) => r.status === "scheduled").length,
        held: rows.filter((r) => r.status === "held" && r.attended === true).length,
      });
      myEvents = {
        meetings: meetingsOn ? tally(meetingRows.map((r) => ({ attended: r.attended, status: r.meeting.status }))) : null,
        siteVisits: visitsOn ? tally(visitRows.map((r) => ({ attended: r.attended, status: r.siteVisit.status }))) : null,
      };
    }

    const personal = isStaff || isLead ? await personalPart(tx, ctx, firm, tz, today, isLead) : null;

    return {
      timezone: tz, today, role, canApprove,
      tasks: { total: ov.total, active: ov.active, completed: ov.completed, inReview: ov.inReview, overdue: ov.overdue, dueToday: ov.dueToday, dueThisWeek: ov.dueThisWeek, priority: countOpenPriorityTasks(tasks) },
      approvals: canApprove ? { count: inReviewTasks.length, titles: inReviewTasks.slice(0, 2).map((t) => t.title) } : null,
      thisWeek: canApprove ? null : { count: ov.dueThisWeek, titles: dueSoon.slice(0, 2).map((t) => t.title) },
      chart: weekChart(tasks, tz, today),
      projects,
      week,
      team,
      myEvents,
      personal,
    };
  });
}

/** The caller's own target, activity and agenda (Staff and Team Lead dashboards). */
async function personalPart(
  tx: AuthTx, ctx: AuthContext,
  firm: { officeStartTime: string; officeEndTime: string | null; workweekDays: number[]; saturdayPolicy: string; enabledFeatures: string[] },
  tz: string, today: string, isLead: boolean,
): Promise<DashboardPersonal> {
  const me = ctx.userId;
  const monday = weekStartMonday(today);
  const sunday = addDays(monday, 6);
  const monthStart = `${today.slice(0, 7)}-01`;
  const tomorrow = addDays(today, 1);
  const meetingsOn = firm.enabledFeatures.includes("MEETINGS");
  const visitsOn = firm.enabledFeatures.includes("SITE_REPORTS");
  const attendanceOn = firm.enabledFeatures.includes("ATTENDANCE");
  // The earlier of the month start and the week start; instants are widened by a day and then compared as firm-local days.
  const from = monthStart < monday ? monthStart : monday;
  const fromAt = new Date(`${addDays(from, -1)}T00:00:00.000Z`);
  const dayOf = (d: Date) => getDateStr(d.toISOString(), tz);

  const [myTasks, reviewsGiven, meetingRows, visitRows, agendaMeetings, agendaVisits] = await Promise.all([
    tx.task.findMany({
      where: {
        firmId: ctx.firmId, assigneeId: me, isArchived: false, status: { not: "cancelled" },
        OR: [
          { dueDate: { gte: new Date(`${addDays(monday, -1)}T00:00:00.000Z`), lte: new Date(`${addDays(sunday, 1)}T23:59:59.999Z`) } },
          { completedAt: { gte: fromAt } },
          { lastSubmittedAt: { gte: fromAt } },
        ],
      },
      select: { status: true, dueDate: true, completedAt: true, lastSubmittedAt: true },
    }),
    isLead
      ? tx.taskReviewCycle.findMany({ where: { reviewerId: me, createdAt: { gte: fromAt }, task: { firmId: ctx.firmId } }, select: { createdAt: true } })
      : Promise.resolve([] as Array<{ createdAt: Date }>),
    meetingsOn
      ? tx.meetingAttendee.findMany({ where: { userId: me, attended: true, meeting: { firmId: ctx.firmId, status: "held", date: { gte: from, lte: today } } }, select: { meeting: { select: { date: true } } } })
      : Promise.resolve([] as Array<{ meeting: { date: string } }>),
    visitsOn
      ? tx.siteVisitAttendee.findMany({ where: { userId: me, attended: true, siteVisit: { firmId: ctx.firmId, status: "held", date: { gte: from, lte: today } } }, select: { siteVisit: { select: { date: true } } } })
      : Promise.resolve([] as Array<{ siteVisit: { date: string } }>),
    meetingsOn
      ? tx.meeting.findMany({
          where: { firmId: ctx.firmId, status: "scheduled", date: { in: [today, tomorrow] }, OR: [{ organiserId: me }, { attendees: { some: { userId: me } } }] },
          select: { id: true, date: true, time: true, title: true, project: { select: { name: true } } },
          orderBy: [{ date: "asc" }, { time: "asc" }],
        })
      : Promise.resolve([] as Array<{ id: string; date: string; time: string; title: string; project: { name: string } }>),
    visitsOn
      ? tx.siteVisit.findMany({
          where: { firmId: ctx.firmId, status: "scheduled", date: { in: [today, tomorrow] }, OR: [{ assigneeId: me }, { attendees: { some: { userId: me } } }] },
          select: { id: true, date: true, time: true, purpose: true, project: { select: { name: true } } },
          orderBy: [{ date: "asc" }, { time: "asc" }],
        })
      : Promise.resolve([] as Array<{ id: string; date: string; time: string; purpose: string; project: { name: string } }>),
  ]);

  const done = (st: string) => (COMPLETED as readonly string[]).includes(st);
  const dueThisWeek = myTasks.filter((t) => t.dueDate && dayOf(t.dueDate) >= monday && dayOf(t.dueDate) <= sunday);
  const inPeriod = (d: Date | null, start: string) => !!d && dayOf(d) >= start && dayOf(d) <= today;
  const activityFor = (start: string): DashboardActivity => ({
    tasks: myTasks.filter((t) => done(t.status) && inPeriod(t.completedAt, start)).length,
    meetings: meetingsOn ? meetingRows.filter((r) => r.meeting.date >= start).length : null,
    siteVisits: visitsOn ? visitRows.filter((r) => r.siteVisit.date >= start).length : null,
    reviews: isLead
      ? reviewsGiven.filter((r) => inPeriod(r.createdAt, start)).length
      : myTasks.filter((t) => inPeriod(t.lastSubmittedAt, start)).length,
  });

  let minutesTracked: number | null = null;
  let minutesExpected: number | null = null;
  if (attendanceOn) {
    const holidays = await tx.firmHoliday.findMany({ where: { firmId: ctx.firmId }, select: { date: true, name: true, isRecurring: true } });
    const calendar = { workweekDays: firm.workweekDays, saturdayPolicy: firm.saturdayPolicy, holidays, timezone: tz };
    const raw = await tx.attendanceSession.findMany({
      where: { firmId: ctx.firmId, userId: me, date: { gte: monday, lte: today } },
      select: { id: true, userId: true, date: true, checkInTime: true, totalWorkMinutes: true, lateStatus: true, lateMinutes: true },
    });
    const sessions = await withEffectiveMinutesTx(tx, ctx.firmId, raw);
    minutesTracked = sessions.reduce((n, r) => n + r.effectiveWorkMinutes, 0);
    minutesExpected = expectedMinutesPerPerson(monday, sunday, calendar, firm.officeStartTime, firm.officeEndTime);
  }

  const agendaItems: Array<DashboardAgendaItem & { date: string }> = [
    ...agendaMeetings.map((m) => ({ kind: "meeting" as const, id: m.id, date: m.date, time: m.time, title: m.title, projectName: m.project.name })),
    ...agendaVisits.map((v) => ({ kind: "siteVisit" as const, id: v.id, date: v.date, time: v.time, title: v.purpose, projectName: v.project.name })),
  ].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const strip = (item: DashboardAgendaItem & { date: string }): DashboardAgendaItem =>
    ({ kind: item.kind, id: item.id, time: item.time, title: item.title, projectName: item.projectName });

  return {
    target: { tasksDone: dueThisWeek.filter((t) => done(t.status)).length, tasksDue: dueThisWeek.length, minutesTracked, minutesExpected },
    activity: { week: activityFor(monday), month: activityFor(monthStart), reviewsLabel: isLead ? "given" : "submitted" },
    agenda: { today: agendaItems.filter((a) => a.date === today).map(strip), tomorrow: agendaItems.filter((a) => a.date === tomorrow).map(strip) },
  };
}

function addDays(dateStr: string, n: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}
function getDateStr(iso: string, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

/** People whose time counts: active Staff and Team Leads. Admin / Accounts: the whole firm; Team Lead: active members of their scope projects plus themselves; Staff: themselves. */
async function peopleInScope(tx: any, ctx: AuthContext, scopeProjectIds: string[]): Promise<Array<{ id: string; name: string }>> {
  const roles = ["staff", "team_lead"];
  if (ctx.role === "staff") {
    const me = await tx.user.findFirst({ where: { id: ctx.userId, firmId: ctx.firmId }, select: { id: true, name: true } });
    return me ? [me] : [];
  }
  if (ctx.role === "team_lead") {
    return tx.user.findMany({
      where: {
        firmId: ctx.firmId, status: "active", role: { in: roles },
        OR: [{ id: ctx.userId }, { projectStaff: { some: { status: "active", projectId: { in: scopeProjectIds } } } }],
      },
      select: { id: true, name: true },
    });
  }
  return tx.user.findMany({ where: { firmId: ctx.firmId, status: "active", role: { in: roles } }, select: { id: true, name: true } });
}
