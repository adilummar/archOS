/**
 * GET /api/v1/me/work — the caller's OWN finished tasks in a period (Me page, My Work tab, docs/ME_TAB_PLAN.md step 4).
 *
 * Own only: assigneeId = the caller, whatever the role, so it can never show anyone else's work. Read on the server so the "done"
 * list is not limited by the client task list. Archived and cancelled tasks are left out, like the Tasks page. Period and
 * on time / late rules: src/lib/my-done.ts.
 */
import type { AuthContext } from "./auth.service";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { getDateInTimezone, getTodayInTimezone, localTimeToUtc } from "@/lib/timezone";
import { OVERVIEW_COMPLETED_STATUSES } from "@/lib/task-overview";
import { addDays, presetRange, rangeProblem, timelinessOf, type DonePreset, type Timeliness } from "@/lib/my-done";
import { performanceSummary, type PerformanceSummary } from "@/lib/my-performance";
import { httpError } from "./event.service";

export interface DoneTaskRow {
  id: string;
  title: string;
  projectId: string;
  projectName: string | null;
  /** Firm-timezone date the task was completed. */
  completedOn: string;
  dueOn: string | null;
  timeliness: Timeliness;
  daysLate: number;
  /** Times a reviewer sent it back (Task.revisionCount). */
  sentBack: number;
}

export interface MyDoneWork {
  from: string;
  to: string;
  today: string;
  tasks: DoneTaskRow[];
}

type PeriodQuery = { from?: string | null; to?: string | null; preset?: string | null };

/** The firm-day period asked for (custom range checked, else this week / this month) and its UTC bounds [start, end). */
function resolvePeriod(q: PeriodQuery, tz: string) {
  const today = getTodayInTimezone(tz);
  let from: string, to: string;
  if (q.from || q.to) {
    const problem = rangeProblem(q.from, q.to);
    if (problem) throw httpError(problem, 422, "VALIDATION_ERROR");
    from = q.from as string;
    to = q.to as string;
  } else {
    const preset: DonePreset = q.preset === "month" ? "month" : "week";
    ({ from, to } = presetRange(preset, today));
  }
  // Firm-day bounds as UTC instants: [from 00:00, the day after `to` 00:00).
  return { today, from, to, start: localTimeToUtc(from, "00:00", tz), end: localTimeToUtc(addDays(to, 1), "00:00", tz) };
}

/** The caller's own finished tasks in [start, end): the one set both the Done list and the performance numbers use. */
const ownFinishedWhere = (ctx: AuthContext, start: Date, end: Date) => ({
  firmId: ctx.firmId,
  assigneeId: ctx.userId,
  isArchived: false,
  status: { in: [...OVERVIEW_COMPLETED_STATUSES] },
  completedAt: { gte: start, lt: end },
});

async function firmTimezone(tx: AuthTx, firmId: string): Promise<string> {
  const firm = await tx.firm.findFirst({ where: { id: firmId }, select: { timezone: true } });
  return firm?.timezone || "Asia/Kolkata";
}

export async function getMyDoneWork(ctx: AuthContext, q: PeriodQuery): Promise<MyDoneWork> {
  return withAuthTx(ctx, async (tx) => {
    const tz = await firmTimezone(tx, ctx.firmId);
    const { today, from, to, start, end } = resolvePeriod(q, tz);

    const rows = await tx.task.findMany({
      where: ownFinishedWhere(ctx, start, end),
      select: {
        id: true, title: true, projectId: true, dueDate: true, completedAt: true, approvedAt: true, lastSubmittedAt: true, revisionCount: true,
        project: { select: { name: true } },
      },
      orderBy: [{ completedAt: "desc" }, { id: "asc" }],
      take: 1000,
    });

    const tasks: DoneTaskRow[] = rows.map((t) => {
      const { timeliness, daysLate } = timelinessOf(t, tz);
      return {
        id: t.id,
        title: t.title,
        projectId: t.projectId,
        projectName: t.project?.name ?? null,
        completedOn: getDateInTimezone(t.completedAt!, tz),
        dueOn: t.dueDate ? getDateInTimezone(t.dueDate, tz) : null,
        timeliness,
        daysLate,
        sentBack: t.revisionCount,
      };
    });
    return { from, to, today, tasks };
  });
}

export interface MyPerformance extends PerformanceSummary {
  from: string;
  to: string;
  today: string;
}

/**
 * GET /api/v1/me/performance — on-time % and rework for the caller's own finished tasks in a period (plan step 6). Same task
 * set and period rules as getMyDoneWork, without its 1,000-row display cap. Formulas: src/lib/my-performance.ts.
 */
export async function getMyPerformance(ctx: AuthContext, q: PeriodQuery): Promise<MyPerformance> {
  return withAuthTx(ctx, async (tx) => {
    const tz = await firmTimezone(tx, ctx.firmId);
    const { today, from, to, start, end } = resolvePeriod(q, tz);
    const rows = await tx.task.findMany({
      where: ownFinishedWhere(ctx, start, end),
      select: { dueDate: true, completedAt: true, approvedAt: true, lastSubmittedAt: true, revisionCount: true },
    });
    return { from, to, today, ...performanceSummary(rows, tz) };
  });
}
