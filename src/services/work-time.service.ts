import type { AuthContext } from "./auth.service";
import { leadProjectScope } from "@/lib/lead-scope";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { classifySessionsTx } from "@/lib/work-session-coordinator";
import { isTaskCompleted } from "@/lib/task-utils";

/**
 * Tracked work time, read from TaskWorkSession (the same source as the per-task history and the project total):
 * closed sessions use their stored duration, a session that is still open counts up to now.
 * EXCEPT a stale / ambiguous open session (a timer left running from an earlier day): it is not a running timer, so it is
 * neither "working now" nor credited until the owner declares the end time or an Admin resolves it (same rule as the
 * staff workspace). Open sessions are few, so classifying them costs little.
 * Visible to Admin / Accounts (whole firm) and Team Leads (only projects they lead or belong to). Staff never.
 */

/** Ids of the OPEN sessions in `sessions` that are stale or ambiguous (read-only). */
export async function staleOpenSessionIds(
  tx: AuthTx,
  ctx: AuthContext,
  sessions: Array<{ id: string; userId: string; taskId: string; firmId: string; startedAt: Date; endedAt: Date | null; clientRevisionId: string | null }>
): Promise<Set<string>> {
  const open = sessions.filter((s) => s.endedAt === null);
  if (open.length === 0) return new Set();
  const classified = await classifySessionsTx(tx, ctx, open, new Date());
  return new Set(classified.filter((c) => c.result.classification === "stale" || c.result.classification === "ambiguous").map((c) => c.session.id as string));
}

function httpError(message: string, statusCode: number) {
  return Object.assign(new Error(message), { statusCode });
}

function assertViewer(ctx: AuthContext) {
  if (ctx.role !== "admin" && ctx.role !== "super_admin" && ctx.role !== "accounts" && ctx.role !== "team_lead") {
    throw httpError("Forbidden", 403);
  }
}

/** SQL fragment scope: Team Leads see only projects they lead or are a member of. */
export const LEAD_SCOPE = leadProjectScope; // active memberships only (see lib/lead-scope.ts)

export interface StaffProjectTime {
  projectId: string;
  projectName: string;
  seconds: number;
  taskCount: number;
  lastWorkedAt: Date | null;
  working: boolean;
}

export interface StaffWorkTime {
  userId: string;
  totalSeconds: number;
  projects: StaffProjectTime[];
  /** Set while the person has a running task timer. */
  current: { projectId: string; projectName: string; taskId: string; taskTitle: string; startedAt: Date } | null;
}

/** Work time per staff member, broken down by project. `userId` narrows it to one person. */
export async function getStaffWorkTime(ctx: AuthContext, opts?: { userId?: string }) {
  assertViewer(ctx);
  return withAuthTx(ctx, async (tx) => {
    const sessions = await tx.taskWorkSession.findMany({
      where: {
        firmId: ctx.firmId,
        ...(opts?.userId ? { userId: opts.userId } : {}),
        task: { project: ctx.role === "team_lead" ? LEAD_SCOPE(ctx.userId) : { firmId: ctx.firmId } },
      },
      select: {
        id: true, firmId: true, clientRevisionId: true,
        userId: true, taskId: true, startedAt: true, endedAt: true, durationSeconds: true,
        task: { select: { title: true, projectId: true, project: { select: { name: true } } } },
      },
    });
    const staleIds = await staleOpenSessionIds(tx, ctx, sessions);

    const now = Date.now();
    const users = new Map<string, StaffWorkTime>();
    const perProject = new Map<string, StaffProjectTime & { tasks: Set<string> }>();

    for (const s of sessions) {
      const staleOpen = !s.endedAt && staleIds.has(s.id);
      const secs = s.endedAt ? s.durationSeconds ?? 0 : staleOpen ? 0 : Math.max(0, Math.round((now - s.startedAt.getTime()) / 1000));
      let u = users.get(s.userId);
      if (!u) { u = { userId: s.userId, totalSeconds: 0, projects: [], current: null }; users.set(s.userId, u); }
      u.totalSeconds += secs;

      const key = `${s.userId}:${s.task.projectId}`;
      let p = perProject.get(key);
      if (!p) {
        p = { projectId: s.task.projectId, projectName: s.task.project.name, seconds: 0, taskCount: 0, lastWorkedAt: null, working: false, tasks: new Set() };
        perProject.set(key, p);
        u.projects.push(p);
      }
      p.seconds += secs;
      p.tasks.add(s.taskId);
      const last = s.endedAt ?? new Date(now);
      if (!p.lastWorkedAt || last > p.lastWorkedAt) p.lastWorkedAt = last;
      if (!s.endedAt && !staleOpen) {
        p.working = true;
        u.current = { projectId: s.task.projectId, projectName: s.task.project.name, taskId: s.taskId, taskTitle: s.task.title, startedAt: s.startedAt };
      }
    }

    const out: Record<string, StaffWorkTime> = {};
    for (const u of users.values()) {
      u.projects = u.projects
        .map((p) => { const { tasks, ...rest } = p as StaffProjectTime & { tasks: Set<string> }; return { ...rest, taskCount: tasks.size }; })
        .sort((a, b) => b.seconds - a.seconds);
      out[u.userId] = u;
    }
    return { users: out, serverNow: new Date(now) };
  });
}

/** Work time per task (seconds), optionally for one project. Scope as above. */
export async function getTaskWorkTimes(ctx: AuthContext, opts?: { projectId?: string }) {
  assertViewer(ctx);
  return withAuthTx(ctx, async (tx) => {
    const sessions = await tx.taskWorkSession.findMany({
      where: {
        firmId: ctx.firmId,
        task: {
          ...(opts?.projectId ? { projectId: opts.projectId } : {}),
          ...(ctx.role === "team_lead" ? { project: LEAD_SCOPE(ctx.userId) } : {}),
        },
      },
      select: { id: true, firmId: true, userId: true, clientRevisionId: true, taskId: true, startedAt: true, endedAt: true, durationSeconds: true },
    });
    const staleIds = await staleOpenSessionIds(tx, ctx, sessions);
    const now = Date.now();
    const byTask: Record<string, number> = {};
    for (const s of sessions) {
      const staleOpen = !s.endedAt && staleIds.has(s.id);
      const secs = s.endedAt ? s.durationSeconds ?? 0 : staleOpen ? 0 : Math.max(0, Math.round((now - s.startedAt.getTime()) / 1000));
      byTask[s.taskId] = (byTask[s.taskId] ?? 0) + secs;
    }
    return { byTask, serverNow: new Date(now) };
  });
}

/**
 * Seconds a session credits: closed = stored duration; open = up to `nowMs`; a stale / ambiguous OPEN session credits nothing
 * (see the header comment). Shared by every work-time view so the numbers always agree.
 */
export function creditedSeconds(
  s: { id: string; startedAt: Date; endedAt: Date | null; durationSeconds: number | null },
  staleIds: Set<string>,
  nowMs: number
): number {
  if (s.endedAt) return s.durationSeconds ?? 0;
  if (staleIds.has(s.id)) return 0;
  return Math.max(0, Math.round((nowMs - s.startedAt.getTime()) / 1000));
}

// ─── PER-PROJECT STATS OF ONE PERSON (Staff profile, Projects tab) ───────────

export interface StaffProjectStat {
  projectId: string;
  /** Non-archived, non-cancelled tasks assigned to this person on the project, and how many of those are finished. */
  myTasks: number;
  myDoneTasks: number;
  /** Same counts for every assignee (and unassigned) on the project. */
  projectTasks: number;
  projectDoneTasks: number;
  /** Time THIS person has spent on the project: all their task work sessions on it (client-revision work included, as in the
   *  project total); open sessions count up to now, stale / ambiguous open sessions are ignored. */
  mySeconds: number;
  /** A live (non-stale) timer of this person is running on the project right now. */
  working: boolean;
  /** Meetings / site visits of this person on the project: HELD = held and the organiser confirmed they attended; SCHEDULED = still
   *  scheduled and they are invited (overdue ones included). Cancelled are not counted. null = that feature is off for the firm. */
  meetings: { held: number; scheduled: number } | null;
  siteVisits: { held: number; scheduled: number } | null;
}

/**
 * Per-project numbers for the Staff profile. Access:
 *  - Admin / Accounts: any person in the firm (Accounts: summary numbers only, as elsewhere).
 *  - Team Lead: only projects they lead or belong to; a person who shares none of them is "not found" (same as the profile).
 *  - Staff and any other role: only themselves (their own time per project, nothing about anyone else).
 * Tenant scoped through withAuthTx (RLS + explicit firm filters); no bare prisma.
 */
export async function getStaffProjectStats(ctx: AuthContext, userId: string) {
  return withAuthTx(ctx, async (tx) => {
    const isSelf = ctx.userId === userId;
    const isFull = ctx.role === "admin" || ctx.role === "super_admin" || ctx.role === "accounts";
    const isLead = ctx.role === "team_lead";
    if (!isSelf && !isFull && !isLead) throw httpError("Staff member not found", 404);

    const target = await tx.user.findFirst({ where: { id: userId, firmId: ctx.firmId }, select: { id: true } });
    if (!target) throw httpError("Staff member not found", 404);

    const scoped = isLead && !isSelf; // a Team Lead looking at someone else only sees their own projects
    if (scoped) {
      const shared = await tx.project.count({
        where: { firmId: ctx.firmId, status: "active", staffMembers: { some: { userId } }, ...LEAD_SCOPE(ctx.userId) },
      });
      if (shared === 0) throw httpError("Staff member not found", 404);
    }
    // Whose projects count. A person looking at THEMSELVES only gets projects they currently belong to: Staff through an ACTIVE membership,
    // a Team Lead through leading or an active membership. A project they were removed from yields no row at all (no project-wide numbers);
    // the open tasks still assigned to them are served by their own task list, not by project stats.
    const projectScope = scoped || (isSelf && isLead)
      ? LEAD_SCOPE(ctx.userId)
      : isSelf && !isFull
        ? { staffMembers: { some: { userId: ctx.userId, status: "active" } } }
        : {};

    const [memberships, sessions] = await Promise.all([
      tx.projectStaff.findMany({ where: { userId, project: { firmId: ctx.firmId, ...projectScope } }, select: { projectId: true } }),
      tx.taskWorkSession.findMany({
        where: { firmId: ctx.firmId, userId, task: { project: { firmId: ctx.firmId, ...projectScope } } },
        select: { id: true, firmId: true, userId: true, taskId: true, clientRevisionId: true, startedAt: true, endedAt: true, durationSeconds: true, task: { select: { projectId: true } } },
      }),
    ]);

    const taskWhere = { firmId: ctx.firmId, isArchived: false, status: { not: "cancelled" }, project: { firmId: ctx.firmId, ...projectScope } };
    const [mineByStatus, allByStatus] = await Promise.all([
      tx.task.groupBy({ by: ["projectId", "status"], where: { ...taskWhere, assigneeId: userId }, _count: { _all: true } }),
      tx.task.groupBy({ by: ["projectId", "status"], where: taskWhere, _count: { _all: true } }),
    ]);

    // Meetings and site visits (separate records, separate feature flags: MEETINGS / SITE_REPORTS): the ones this person attended
    // (held) or is invited to (scheduled), restricted to the projects the caller may see.
    const features = (await tx.firm.findUnique({ where: { id: ctx.firmId }, select: { enabledFeatures: true } }))?.enabledFeatures ?? [];
    const meetingsOn = features.includes("MEETINGS");
    const visitsOn = features.includes("SITE_REPORTS");
    const eventStatus = { in: ["held", "scheduled"] };
    const eventProject = { firmId: ctx.firmId, ...projectScope };
    const [meetingRows, visitRows] = await Promise.all([
      meetingsOn
        ? tx.meetingAttendee.findMany({ where: { userId, meeting: { firmId: ctx.firmId, status: eventStatus, project: eventProject } }, select: { attended: true, meeting: { select: { projectId: true, status: true } } } })
        : Promise.resolve([] as Array<{ attended: boolean | null; meeting: { projectId: string; status: string } }>),
      visitsOn
        ? tx.siteVisitAttendee.findMany({ where: { userId, siteVisit: { firmId: ctx.firmId, status: eventStatus, project: eventProject } }, select: { attended: true, siteVisit: { select: { projectId: true, status: true } } } })
        : Promise.resolve([] as Array<{ attended: boolean | null; siteVisit: { projectId: string; status: string } }>),
    ]);

    const ids = new Set<string>();
    meetingRows.forEach((r) => ids.add(r.meeting.projectId));
    visitRows.forEach((r) => ids.add(r.siteVisit.projectId));
    memberships.forEach((m) => ids.add(m.projectId));
    sessions.forEach((s) => ids.add(s.task.projectId));
    mineByStatus.forEach((g) => ids.add(g.projectId));
    // For a Team Lead / everyone: the explicit project filter above already confined every source; also keep only projects of this firm.
    const projects = await tx.project.findMany({ where: { id: { in: Array.from(ids) }, firmId: ctx.firmId, ...projectScope }, select: { id: true } });
    const allowed = new Set(projects.map((p) => p.id));

    const stat = new Map<string, StaffProjectStat>();
    const get = (projectId: string) => {
      let s = stat.get(projectId);
      if (!s) {
        s = {
          projectId, myTasks: 0, myDoneTasks: 0, projectTasks: 0, projectDoneTasks: 0, mySeconds: 0, working: false,
          meetings: meetingsOn ? { held: 0, scheduled: 0 } : null, siteVisits: visitsOn ? { held: 0, scheduled: 0 } : null,
        };
        stat.set(projectId, s);
      }
      return s;
    };
    for (const id of allowed) get(id);
    for (const g of mineByStatus) if (allowed.has(g.projectId)) { const s = get(g.projectId); s.myTasks += g._count._all; if (isTaskCompleted(g.status)) s.myDoneTasks += g._count._all; }
    for (const g of allByStatus) if (allowed.has(g.projectId)) { const s = get(g.projectId); s.projectTasks += g._count._all; if (isTaskCompleted(g.status)) s.projectDoneTasks += g._count._all; }

    for (const r of meetingRows) {
      if (!allowed.has(r.meeting.projectId)) continue;
      const c = get(r.meeting.projectId).meetings!;
      if (r.meeting.status === "scheduled") c.scheduled += 1;
      else if (r.meeting.status === "held" && r.attended === true) c.held += 1;
    }
    for (const r of visitRows) {
      if (!allowed.has(r.siteVisit.projectId)) continue;
      const c = get(r.siteVisit.projectId).siteVisits!;
      if (r.siteVisit.status === "scheduled") c.scheduled += 1;
      else if (r.siteVisit.status === "held" && r.attended === true) c.held += 1;
    }

    const staleIds = await staleOpenSessionIds(tx, ctx, sessions);
    const now = Date.now();
    for (const s of sessions) {
      if (!allowed.has(s.task.projectId)) continue;
      const row = get(s.task.projectId);
      row.mySeconds += creditedSeconds(s, staleIds, now);
      if (!s.endedAt && !staleIds.has(s.id)) row.working = true;
    }

    return { userId, projects: Array.from(stat.values()), serverNow: new Date(now) };
  });
}
