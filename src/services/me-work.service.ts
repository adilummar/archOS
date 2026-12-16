/**
 * GET /api/v1/me/work — the caller's OWN finished tasks in a period (Me page, My Work tab, docs/ME_TAB_PLAN.md step 4).
 *
 * Own only: assigneeId = the caller, whatever the role, so it can never show anyone else's work. Read on the server so the "done"
 * list is not limited by the client task list. Archived and cancelled tasks are left out, like the Tasks page. Period and
 * on time / late rules: src/lib/my-done.ts.
 */
import type { AuthContext } from "./auth.service";
import { withAuthTx } from "@/lib/db-tx";
import { getDateInTimezone, getTodayInTimezone, localTimeToUtc } from "@/lib/timezone";
import { OVERVIEW_COMPLETED_STATUSES } from "@/lib/task-overview";
import { addDays, presetRange, rangeProblem, timelinessOf, type DonePreset, type Timeliness } from "@/lib/my-done";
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

export async function getMyDoneWork(ctx: AuthContext, q: { from?: string | null; to?: string | null; preset?: string | null }): Promise<MyDoneWork> {
  return withAuthTx(ctx, async (tx) => {
    const firm = await tx.firm.findFirst({ where: { id: ctx.firmId }, select: { timezone: true } });
    const tz = firm?.timezone || "Asia/Kolkata";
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
    const start = localTimeToUtc(from, "00:00", tz);
    const end = localTimeToUtc(addDays(to, 1), "00:00", tz);

    const rows = await tx.task.findMany({
      where: {
        firmId: ctx.firmId,
        assigneeId: ctx.userId,
        isArchived: false,
        status: { in: [...OVERVIEW_COMPLETED_STATUSES] },
        completedAt: { gte: start, lt: end },
      },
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
