import { withAuthTx } from "@/lib/db-tx";
import { CLOSED_TASK_STATUSES } from "@/lib/task-utils";
import { createManyChunked, createdAtSequence } from "@/lib/batch-writes";
import type { AuthContext } from "./auth.service";
import { format, parseISO } from "date-fns";
import {
  isWorkingDay,
  getNextWorkingDay,
  FirmCalendar,
  FirmCalendarHoliday,
} from "@/lib/working-days";

export interface CreateHolidayInput {
  name: string;
  date: string; // YYYY-MM-DD
  isRecurring?: boolean;
  description?: string;
}

export interface UpdateHolidayInput {
  name?: string;
  date?: string;
  isRecurring?: boolean;
  description?: string;
}

export interface ReconcilePreviewItem {
  taskId: string;
  title: string;
  projectId: string;
  projectName: string;
  stageId?: string | null;
  stageName?: string | null;
  oldDueDate: string;
  newDueDate: string;
  nonWorkingReason: string;
  isAtRisk: boolean;
  riskReason?: string;
}

/**
 * Returns the unified calendar configuration for a firm.
 */
export async function getFirmCalendar(ctx: AuthContext): Promise<FirmCalendar> {
  return withAuthTx(ctx, async (tx) => {
    const firm = await tx.firm.findUnique({
      where: { id: ctx.firmId },
      select: {
        workweekDays: true,
        saturdayPolicy: true,
        timezone: true,
      },
    });

    const holidays = await tx.firmHoliday.findMany({
      where: { firmId: ctx.firmId },
      select: {
        id: true,
        date: true,
        name: true,
        isRecurring: true,
        description: true,
      },
      orderBy: { date: "asc" },
    });

    return {
      workweekDays: firm?.workweekDays?.length ? firm.workweekDays : [1, 2, 3, 4, 5],
      saturdayPolicy: firm?.saturdayPolicy || "all_off",
      timezone: firm?.timezone || "Asia/Kolkata",
      holidays: holidays.map((h: any) => ({
        date: h.date,
        name: h.name,
        isRecurring: Boolean(h.isRecurring),
      })),
    };
  });
}

/**
 * Fetches all holidays for a firm, optionally filtered by year.
 */
export async function getFirmHolidays(ctx: AuthContext, year?: number) {
  return withAuthTx(ctx, async (tx) => {
    const where: any = { firmId: ctx.firmId };
    if (year) {
      where.OR = [
        { date: { startsWith: `${year}-` } },
        { isRecurring: true },
      ];
    }

    return tx.firmHoliday.findMany({
      where,
      orderBy: { date: "asc" },
    });
  });
}

/**
 * Creates a firm holiday.
 */
export async function createFirmHoliday(ctx: AuthContext, data: CreateHolidayInput) {
  if (ctx.role !== "admin") {
    throw Object.assign(new Error("Unauthorized: Only Admin can manage firm holidays"), {
      statusCode: 403,
    });
  }

  const name = data.name?.trim();
  if (!name) {
    throw Object.assign(new Error("Holiday name is required"), { statusCode: 400 });
  }

  const date = data.date?.trim();
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw Object.assign(new Error("Invalid holiday date. Expected YYYY-MM-DD"), { statusCode: 400 });
  }

  return withAuthTx(ctx, async (tx) => {
    const existing = await tx.firmHoliday.findUnique({
      where: {
        firmId_date: {
          firmId: ctx.firmId,
          date,
        },
      },
    });

    if (existing) {
      throw Object.assign(new Error(`A holiday already exists on date ${date}: "${existing.name}"`), {
        code: "CONFLICT",
        statusCode: 409,
      });
    }

    const holiday = await tx.firmHoliday.create({
      data: {
        firmId: ctx.firmId,
        name,
        date,
        isRecurring: Boolean(data.isRecurring),
        description: data.description ? data.description.trim() : null,
      },
    });

    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        entity: "firm",
        entityId: ctx.firmId,
        action: "HOLIDAY_CREATED",
        description: `Created firm holiday: ${holiday.name} (${holiday.date})`,
      },
    });

    return holiday;
  });
}

/**
 * Updates a firm holiday.
 */
export async function updateFirmHoliday(ctx: AuthContext, id: string, data: UpdateHolidayInput) {
  if (ctx.role !== "admin") {
    throw Object.assign(new Error("Unauthorized: Only Admin can manage firm holidays"), {
      statusCode: 403,
    });
  }

  return withAuthTx(ctx, async (tx) => {
    const existing = await tx.firmHoliday.findFirst({
      where: { id, firmId: ctx.firmId },
    });

    if (!existing) {
      throw Object.assign(new Error("Holiday not found"), { statusCode: 404 });
    }

    const updateData: any = {};
    if (data.name !== undefined) {
      const trimmed = data.name.trim();
      if (!trimmed) throw Object.assign(new Error("Holiday name cannot be empty"), { statusCode: 400 });
      updateData.name = trimmed;
    }

    if (data.date !== undefined) {
      const trimmedDate = data.date.trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmedDate)) {
        throw Object.assign(new Error("Invalid date format. Expected YYYY-MM-DD"), { statusCode: 400 });
      }
      if (trimmedDate !== existing.date) {
        const clash = await tx.firmHoliday.findUnique({
          where: { firmId_date: { firmId: ctx.firmId, date: trimmedDate } },
        });
        if (clash && clash.id !== id) {
          throw Object.assign(new Error(`A holiday already exists on ${trimmedDate}: "${clash.name}"`), {
            code: "CONFLICT",
            statusCode: 409,
          });
        }
        updateData.date = trimmedDate;
      }
    }

    if (data.isRecurring !== undefined) {
      updateData.isRecurring = Boolean(data.isRecurring);
    }

    if (data.description !== undefined) {
      updateData.description = data.description ? data.description.trim() : null;
    }

    const updated = await tx.firmHoliday.update({
      where: { id },
      data: updateData,
    });

    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        entity: "firm",
        entityId: ctx.firmId,
        action: "HOLIDAY_UPDATED",
        description: `Updated holiday: ${updated.name} (${updated.date})`,
      },
    });

    return updated;
  });
}

/**
 * Deletes a firm holiday.
 */
export async function deleteFirmHoliday(ctx: AuthContext, id: string) {
  if (ctx.role !== "admin") {
    throw Object.assign(new Error("Unauthorized: Only Admin can manage firm holidays"), {
      statusCode: 403,
    });
  }

  return withAuthTx(ctx, async (tx) => {
    const existing = await tx.firmHoliday.findFirst({
      where: { id, firmId: ctx.firmId },
    });

    if (!existing) {
      throw Object.assign(new Error("Holiday not found"), { statusCode: 404 });
    }

    await tx.firmHoliday.delete({ where: { id } });

    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        entity: "firm",
        entityId: ctx.firmId,
        action: "HOLIDAY_DELETED",
        description: `Removed firm holiday: ${existing.name} (${existing.date})`,
      },
    });

    return { success: true };
  });
}

/**
 * Previews which open tasks fall on non-working days and will be shifted.
 */
export async function previewDeadlineReconciliation(
  ctx: AuthContext,
  customCalendar?: Partial<FirmCalendar>
): Promise<{
  totalAffected: number;
  atRiskCount: number;
  items: ReconcilePreviewItem[];
}> {
  return withAuthTx(ctx, async (tx) => {
    const firm = await tx.firm.findUnique({
      where: { id: ctx.firmId },
      select: {
        workweekDays: true,
        saturdayPolicy: true,
        timezone: true,
      },
    });

    const holidays = await tx.firmHoliday.findMany({
      where: { firmId: ctx.firmId },
      select: { date: true, name: true, isRecurring: true },
    });

    const calendar: FirmCalendar = {
      workweekDays: customCalendar?.workweekDays ?? firm?.workweekDays ?? [1, 2, 3, 4, 5],
      saturdayPolicy: customCalendar?.saturdayPolicy ?? firm?.saturdayPolicy ?? "all_off",
      timezone: firm?.timezone || "Asia/Kolkata",
      holidays: customCalendar?.holidays ?? holidays.map((h: any) => ({
        date: h.date,
        name: h.name,
        isRecurring: Boolean(h.isRecurring),
      })),
    };

    // Find all active/open tasks with a dueDate set
    const openTasks = await tx.task.findMany({
      where: {
        firmId: ctx.firmId,
        isArchived: false,
        status: { notIn: [...CLOSED_TASK_STATUSES] },
        dueDate: { not: null },
        project: { status: { not: "completed" } }, // read-only
      },
      include: {
        project: {
          select: { id: true, name: true, expectedEndDate: true },
        },
        stage: {
          select: { id: true, name: true, plannedEndDate: true },
        },
      },
      orderBy: { dueDate: "asc" },
    });

    const items: ReconcilePreviewItem[] = [];

    for (const task of openTasks) {
      if (!task.dueDate) continue;

      const currentDueStr = format(task.dueDate, "yyyy-MM-dd");
      const status = isWorkingDay(currentDueStr, calendar);

      if (!status.isWorking) {
        const nextWorkDate = getNextWorkingDay(currentDueStr, calendar);
        const newDueStr = format(nextWorkDate, "yyyy-MM-dd");

        let isAtRisk = false;
        let riskReason = "";

        // Check if new dueDate exceeds stage plannedEndDate or project expectedEndDate
        if (task.stage?.plannedEndDate) {
          const stageEndStr = format(task.stage.plannedEndDate, "yyyy-MM-dd");
          if (newDueStr > stageEndStr) {
            isAtRisk = true;
            riskReason = `New due date (${newDueStr}) exceeds milestone deadline (${stageEndStr})`;
          }
        }

        if (!isAtRisk && task.project?.expectedEndDate) {
          const projectEndStr = format(task.project.expectedEndDate, "yyyy-MM-dd");
          if (newDueStr > projectEndStr) {
            isAtRisk = true;
            riskReason = `New due date (${newDueStr}) exceeds contractual project handover date (${projectEndStr})`;
          }
        }

        items.push({
          taskId: task.id,
          title: task.title,
          projectId: task.projectId,
          projectName: task.project?.name || "Unknown Project",
          stageId: task.stageId,
          stageName: task.stage?.name || "No Milestone",
          oldDueDate: currentDueStr,
          newDueDate: newDueStr,
          nonWorkingReason: status.reason || "Non-working day",
          isAtRisk,
          riskReason: isAtRisk ? riskReason : undefined,
        });
      }
    }

    const atRiskCount = items.filter((i) => i.isAtRisk).length;

    return {
      totalAffected: items.length,
      atRiskCount,
      items,
    };
  });
}

/**
 * Executes the deadline reconciliation for all open tasks falling on non-working days.
 * Directly shifts affected tasks to the next valid working day and updates risk flags.
 */
export async function reconcileDeadlines(ctx: AuthContext) {
  if (ctx.role !== "admin") {
    throw Object.assign(new Error("Unauthorized: Only Admin can trigger deadline reconciliation"), {
      statusCode: 403,
    });
  }

  const preview = await previewDeadlineReconciliation(ctx);

  if (preview.totalAffected === 0) {
    return {
      shiftedCount: 0,
      atRiskCount: 0,
      items: [],
      message: "All active task deadlines already align with firm working days.",
    };
  }

  return withAuthTx(ctx, async (tx) => {
    // Perf audit C6.4: one UPDATE and one INSERT for all shifted tasks (was 2 statements per task). Same values:
    // dueDate = the new date at 00:00 UTC, isAtRisk, riskReason (null when empty). Rows are locked in id order and
    // updatedAt is written as UTC wall-clock (raw SQL bypasses Prisma's @updatedAt).
    const items = preview.items;
    const taskIds = items.map((i) => i.taskId);
    const dueDates = items.map((i) => `${i.newDueDate} 00:00:00`);
    const risks = items.map((i) => i.isAtRisk);
    const reasons = items.map((i) => i.riskReason || "");
    const positions = items.map((_, i) => i + 1);
    await tx.$executeRaw`
      WITH locked AS (
        SELECT id FROM "Task" WHERE id = ANY(${taskIds}::text[]) AND "firmId" = ${ctx.firmId} ORDER BY id FOR UPDATE
      )
      UPDATE "Task" t
      SET "dueDate" = v.due, "isAtRisk" = v.risk, "riskReason" = NULLIF(v.reason, ''),
          "updatedAt" = (clock_timestamp() AT TIME ZONE 'UTC') + (v.pos * interval '1 millisecond')
      FROM unnest(${taskIds}::text[], ${dueDates}::timestamp[], ${risks}::boolean[], ${reasons}::text[], ${positions}::int[])
           AS v(id, due, risk, reason, pos)
      WHERE t.id = v.id AND t.id IN (SELECT id FROM locked)`;

    // Log rows keep their creation order (list order, then the summary row last): strictly increasing timestamps.
    const logClock = createdAtSequence(items.length + 1);
    await createManyChunked(items, (chunk) =>
      tx.activityLog.createMany({
        data: chunk.map((item) => ({
          firmId: ctx.firmId,
          userId: ctx.userId,
          projectId: item.projectId,
          entity: "task",
          entityId: item.taskId,
          action: "DEADLINE_RECONCILED",
          description: `Deadline automatically shifted from ${item.oldDueDate} to ${item.newDueDate} (${item.nonWorkingReason})${
            item.isAtRisk ? ` [AT RISK: ${item.riskReason}]` : ""
          }`,
          createdAt: logClock(),
        })),
      })
    );

    await tx.activityLog.create({
      data: {
        createdAt: logClock(),
        firmId: ctx.firmId,
        userId: ctx.userId,
        entity: "firm",
        entityId: ctx.firmId,
        action: "CALENDAR_RECONCILIATION_COMPLETED",
        description: `Working days reconciliation completed: shifted ${preview.totalAffected} task(s), ${preview.atRiskCount} at-risk.`,
      },
    });

    return {
      shiftedCount: preview.totalAffected,
      atRiskCount: preview.atRiskCount,
      items: preview.items,
      message: `Successfully shifted ${preview.totalAffected} deadline(s) to the next valid working day.`,
    };
  });
}
