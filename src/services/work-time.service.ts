import type { AuthContext } from "./auth.service";
import { withAuthTx } from "@/lib/db-tx";

/**
 * Tracked work time, read from TaskWorkSession (the same source as the per-task history and the project total):
 * closed sessions use their stored duration, a session that is still open counts up to now.
 * Visible to Admin / Accounts (whole firm) and Team Leads (only projects they lead or belong to). Staff never.
 */

function httpError(message: string, statusCode: number) {
  return Object.assign(new Error(message), { statusCode });
}

function assertViewer(ctx: AuthContext) {
  if (ctx.role !== "admin" && ctx.role !== "super_admin" && ctx.role !== "accounts" && ctx.role !== "team_lead") {
    throw httpError("Forbidden", 403);
  }
}

/** SQL fragment scope: Team Leads see only projects they lead or are a member of. */
const LEAD_SCOPE = (userId: string) => ({
  OR: [{ teamLeadId: userId }, { staffMembers: { some: { userId } } }],
});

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
        userId: true, taskId: true, startedAt: true, endedAt: true, durationSeconds: true,
        task: { select: { title: true, projectId: true, project: { select: { name: true } } } },
      },
    });

    const now = Date.now();
    const users = new Map<string, StaffWorkTime>();
    const perProject = new Map<string, StaffProjectTime & { tasks: Set<string> }>();

    for (const s of sessions) {
      const secs = s.endedAt ? s.durationSeconds ?? 0 : Math.max(0, Math.round((now - s.startedAt.getTime()) / 1000));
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
      if (!s.endedAt) {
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
      select: { taskId: true, startedAt: true, endedAt: true, durationSeconds: true },
    });
    const now = Date.now();
    const byTask: Record<string, number> = {};
    for (const s of sessions) {
      const secs = s.endedAt ? s.durationSeconds ?? 0 : Math.max(0, Math.round((now - s.startedAt.getTime()) / 1000));
      byTask[s.taskId] = (byTask[s.taskId] ?? 0) + secs;
    }
    return { byTask, serverNow: new Date(now) };
  });
}
