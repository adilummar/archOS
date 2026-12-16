import type { AuthContext } from "./auth.service";
import { pickTaskEdit } from "@/lib/task-update-fields";
import { Prisma } from "@prisma/client";
import { leadProjectScope, isLeadOfProject, isActiveMember } from "@/lib/lead-scope";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { isWorkingDay } from "@/lib/working-days";
import { embedTaskMeta, extractTaskMeta } from "@/lib/task-meta";
import { hasOpenClientRevisionTx } from "./client-revision.service";
import { computeSequenceBlocker } from "@/lib/task-sequence";
import { staleOpenSessionIds, creditedSeconds } from "./work-time.service";
import { beginTaskWorkSessionTx, assertNoStaleOrAmbiguousSessionsTx, closeTaskSessionsTx, lockUsersForWorkTx } from "@/lib/work-session-coordinator";

/** Convert "YYYY-MM-DD" strings to a full Date object. Passes through Date objects unchanged. */
function toDateTime(val: any): Date | undefined {
  if (!val) return undefined;
  if (val instanceof Date) return val;
  if (typeof val === "string" && val.length === 10) return new Date(val + "T00:00:00.000Z");
  return new Date(val);
}

export async function validateWorkingDueDate(tx: any, firmId: string, dueDateInput: any) {
  if (!dueDateInput) return;
  const dateStr = typeof dueDateInput === "string"
    ? dueDateInput.slice(0, 10)
    : (dueDateInput instanceof Date ? dueDateInput.toISOString().slice(0, 10) : String(dueDateInput).slice(0, 10));

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return;

  const [firm, holidays] = await Promise.all([
    tx.firm.findUnique({
      where: { id: firmId },
      select: { workweekDays: true, saturdayPolicy: true, timezone: true }
    }),
    tx.firmHoliday.findMany({
      where: { firmId },
      select: { date: true, name: true, isRecurring: true }
    })
  ]);

  const calendar = {
    workweekDays: firm?.workweekDays?.length ? firm.workweekDays : [1, 2, 3, 4, 5],
    saturdayPolicy: firm?.saturdayPolicy || "all_off",
    timezone: firm?.timezone || "Asia/Kolkata",
    holidays: holidays.map((h: any) => ({ date: h.date, name: h.name, isRecurring: Boolean(h.isRecurring) })),
  };

  const status = isWorkingDay(dateStr, calendar);
  if (!status.isWorking) {
    throw Object.assign(
      new Error(`Task completion date cannot fall on a non-working day (${status.reason || 'Non-working day'}). Please select a working day.`),
      { code: "VALIDATION_ERROR", statusCode: 400 }
    );
  }
}

export async function applySingleStaffAutoAssignment(tx: any, projectId: string, firmId: string) {
  const projectStaff = await tx.projectStaff.findMany({
    where: { projectId, status: 'active' },
    include: { user: true }
  });
  const activeStaff = projectStaff.filter((ps: any) => ps.user.role === 'staff' && ps.user.status === 'active' && ps.user.firmId === firmId);
  if (activeStaff.length === 1) {
    await tx.task.updateMany({
      where: {
        projectId,
        project: { status: { not: 'completed' } }, // team changes stay possible there, its tasks are read-only
        firmId,
        status: 'active',
        assigneeId: null,
        isArchived: false
      },
      data: {
        assigneeId: activeStaff[0].userId
      }
    });
  }
}

export async function getTasksByProject(ctx: AuthContext, projectId: string) {
  return withAuthTx(ctx, async (tx) => {
    let projectWhere: any = {
      id: projectId,
      firmId: ctx.firmId,
    };

    if (ctx.role === "admin" || ctx.role === "super_admin" || ctx.role === "accounts") {
      // Admin: firm-scoped access
    } else if (ctx.role === "team_lead") {
      projectWhere.OR = leadProjectScope(ctx.userId).OR;
    } else if (ctx.role === "staff") {
      projectWhere.staffMembers = { some: { userId: ctx.userId, status: "active" } };
    } else {
      throw new Error("Project not found");
    }

    const project = await tx.project.findFirst({
      where: projectWhere,
      select: { id: true }
    });

    if (!project) {
      throw new Error("Project not found");
    }

    const tasks = await tx.task.findMany({
      where: { projectId, firmId: ctx.firmId, isArchived: false },
      include: {
        assignee: { select: { id: true, name: true, avatarInitials: true, avatarColor: true } },
        assigner: { select: { id: true, name: true } },
        subtasks: { orderBy: { createdAt: "asc" } },
        reviewCycles: true,
        stage: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    return tasks.map((t: any) => {
      const meta = extractTaskMeta(t.description);
      return {
        ...t,
        cancellationReason: meta.cancellationReason,
        cancelledAt: meta.cancelledAt,
        cancelledById: meta.cancelledById,
        cleanDescription: meta.cleanDescription,
      };
    });
  });
}

export async function getAllTasksByFirm(ctx: AuthContext, firmId: string, options?: { assignedOnly?: boolean }) {
  return withAuthTx(ctx, async (tx) => {
    let where: any = { firmId, isArchived: false };
    const filterAssigned = options?.assignedOnly !== false;
    if (filterAssigned) {
      where.assigneeId = { not: null };
      where.assignee = {
        is: {
          status: { not: "discontinued" }
        }
      };
    }
    if (ctx.role !== "admin" && ctx.role !== "super_admin" && ctx.role !== "accounts") {
      where = {
        ...where,
        OR: [
          { assigneeId: ctx.userId },
          {
            project: {
              OR: leadProjectScope(ctx.userId).OR
            }
          }
        ]
      };
    }
    const tasks = await tx.task.findMany({
      where,
      include: {
        project: { select: { id: true, name: true, stages: { select: { id: true, name: true, order: true } } } },
        stage: { select: { id: true, name: true } },
        assignee: { select: { id: true, name: true, avatarInitials: true, avatarColor: true } },
        subtasks: { orderBy: { createdAt: "asc" } },
        reviewCycles: true,
      },
      orderBy: { createdAt: "desc" },
    });

    return tasks.map((t: any) => {
      const meta = extractTaskMeta(t.description);
      return {
        ...t,
        cancellationReason: meta.cancellationReason,
        cancelledAt: meta.cancelledAt,
        cancelledById: meta.cancelledById,
        cleanDescription: meta.cleanDescription,
      };
    });
  });
}

const LIST_VIEW_ROLES = ["admin", "super_admin", "accounts", "team_lead"];

/** Raw row of the slim list query (see getTaskListView). */
type TaskListRow = {
  metaDesc: string | null;
  subtaskTotal: number;
  subtaskDone: number;
  hasReviewCycles: boolean;
  [column: string]: unknown;
};

/**
 * Slim "list view" of the firm task list (perf audit C7). Opt-in via GET /api/v1/tasks?view=list.
 *
 * Same rows, same filters and same ordering as getAllTasksByFirm for the admin/accounts roles, but:
 *  - only scalar columns (no description / project / stage / assignee / subtasks / reviewCycles),
 *  - null columns are omitted,
 *  - subtask counts and a review-history flag replace the nested arrays,
 *  - cancellation metadata is still extracted from the description server-side.
 * Runs inside withAuthTx, so RLS applies exactly as before. Other roles keep the full shape.
 */
export async function getTaskListView(ctx: AuthContext, firmId: string, options?: { assignedOnly?: boolean }) {
  if (!LIST_VIEW_ROLES.includes(ctx.role)) {
    throw Object.assign(new Error("List view is not available for this role"), { statusCode: 403 });
  }
  const assignedOnly = options?.assignedOnly !== false;
  return withAuthTx(ctx, async (tx) => {
    // Team Lead scope (stated rule): assigneeId = me OR project in leadProjectScope(me) (projects they LEAD or are an ACTIVE member of; an
    // inactive membership never gives a project). Every status is included; archived and discontinued assignees are excluded like for Admin.
    // The firm is always the caller's own (never a client-supplied id). Admin / Accounts are unscoped.
    const isLeadRole = ctx.role === "team_lead";
    if (isLeadRole) firmId = ctx.firmId;
    const scopeProjectIds = isLeadRole
      ? (await tx.project.findMany({ where: { firmId: ctx.firmId, ...leadProjectScope(ctx.userId) }, select: { id: true } })).map((p) => p.id)
      : [];
    const scopeSql = isLeadRole ? Prisma.sql`AND (t."assigneeId" = ${ctx.userId} OR t."projectId" = ANY(${scopeProjectIds}::text[]))` : Prisma.empty;
    const rows = assignedOnly
      ? await tx.$queryRaw<TaskListRow[]>`
          SELECT t.id, t."firmId", t."projectId", t."stageId", t."assigneeId", t."assignerId", t.title, t."order",
                 t.status, t.priority, t."dueDate", t."startedAt", t."startDate", t."completedAt",
                 t."approvalStatus", t."approvalNote", t."approvedById", t."isBlocked", t."blockedReason",
                 t."isAtRisk", t."riskReason", t.tags, t."isArchived", t."archivedAt", t."createdAt", t."updatedAt",
                 t."revisionCount", t."firstSubmittedAt", t."lastSubmittedAt", t."approvedAt",
                 CASE WHEN t.description LIKE '%<!--%meta:%' THEN t.description END AS "metaDesc",
                 COALESCE(st.total, 0)::int AS "subtaskTotal", COALESCE(st.done, 0)::int AS "subtaskDone",
                 EXISTS (SELECT 1 FROM "TaskReviewCycle" r WHERE r."taskId" = t.id) AS "hasReviewCycles"
          FROM "Task" t
          JOIN "User" a ON a.id = t."assigneeId"
          LEFT JOIN LATERAL (
            SELECT count(*) AS total, count(*) FILTER (WHERE s.completed) AS done FROM "Subtask" s WHERE s."taskId" = t.id
          ) st ON true
          WHERE t."firmId" = ${firmId} AND NOT t."isArchived" AND a.status <> 'discontinued' ${scopeSql}
          ORDER BY t."createdAt" DESC`
      : await tx.$queryRaw<TaskListRow[]>`
          SELECT t.id, t."firmId", t."projectId", t."stageId", t."assigneeId", t."assignerId", t.title, t."order",
                 t.status, t.priority, t."dueDate", t."startedAt", t."startDate", t."completedAt",
                 t."approvalStatus", t."approvalNote", t."approvedById", t."isBlocked", t."blockedReason",
                 t."isAtRisk", t."riskReason", t.tags, t."isArchived", t."archivedAt", t."createdAt", t."updatedAt",
                 t."revisionCount", t."firstSubmittedAt", t."lastSubmittedAt", t."approvedAt",
                 CASE WHEN t.description LIKE '%<!--%meta:%' THEN t.description END AS "metaDesc",
                 COALESCE(st.total, 0)::int AS "subtaskTotal", COALESCE(st.done, 0)::int AS "subtaskDone",
                 EXISTS (SELECT 1 FROM "TaskReviewCycle" r WHERE r."taskId" = t.id) AS "hasReviewCycles"
          FROM "Task" t
          LEFT JOIN LATERAL (
            SELECT count(*) AS total, count(*) FILTER (WHERE s.completed) AS done FROM "Subtask" s WHERE s."taskId" = t.id
          ) st ON true
          WHERE t."firmId" = ${firmId} AND NOT t."isArchived" ${scopeSql}
          ORDER BY t."createdAt" DESC`;

    return rows.map((row) => {
      const { metaDesc, ...rest } = row;
      const out: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(rest)) {
        if (value !== null && value !== undefined) out[key] = value;
      }
      // `tags` is a non-null text[] column (the full view always sends it, [] when empty): keep that contract.
      if (!Array.isArray(out.tags)) out.tags = [];
      if (metaDesc) {
        const meta = extractTaskMeta(metaDesc);
        if (meta.cancellationReason !== undefined) out.cancellationReason = meta.cancellationReason;
        if (meta.cancelledAt !== undefined) out.cancelledAt = meta.cancelledAt;
        if (meta.cancelledById !== undefined) out.cancelledById = meta.cancelledById;
      }
      return out;
    });
  });
}

export async function getTasksByUser(ctx: AuthContext, userId: string, firmId: string, userEmail?: string) {
  return withAuthTx(ctx, async (tx) => {
    let realUserId = userId;
    if (userEmail) {
      const dbUser = await tx.user.findFirst({ where: { email: userEmail, firmId: ctx.firmId }, select: { id: true, firmId: true } });
      if (dbUser) realUserId = dbUser.id;
    }
    // Who may read whose tasks: Staff only their own (RLS only separates firms, so this check is the only guard); a Team Lead only the part of
    // that person's work inside their own scope (their own tasks or projects they lead / are an ACTIVE member of); Admin / Accounts any person.
    const isStaffRole = ctx.role === "staff";
    if (isStaffRole && realUserId !== ctx.userId) {
      throw Object.assign(new Error("You can only view your own tasks"), { statusCode: 403 });
    }
    const leadScope =
      ctx.role === "team_lead" && realUserId !== ctx.userId
        ? { project: { OR: leadProjectScope(ctx.userId).OR } }
        : {};
    return tx.task.findMany({
      // The firm is always the caller's own for the scoped roles (never a client-supplied id).
      where: { assigneeId: realUserId, firmId: isStaffRole || ctx.role === "team_lead" ? ctx.firmId : firmId, isArchived: false, ...leadScope },
      include: {
        project: { select: { name: true } },
        subtasks: { orderBy: { createdAt: "asc" } },
        reviewCycles: true,
      },
      orderBy: { createdAt: "desc" },
    });
  });
}

/** Fields a new task may be created with. Everything else in the request body (status, approval, archive, firmId...) is ignored. */
const TASK_CREATE_FIELDS = ["projectId", "stageId", "assigneeId", "title", "description", "order", "priority", "dueDate", "startDate", "tags"] as const;

const forbidden = (message: string) => Object.assign(new Error(message), { statusCode: 403, safe: true });

/** A late-assignment override may be recorded by an Admin or by the project's Team Lead. */
function canOverrideLeadTime(ctx: AuthContext, projectTeamLeadId: string | null | undefined) {
  return ctx.role === 'admin' || ctx.role === 'super_admin' || (ctx.role === 'team_lead' && projectTeamLeadId === ctx.userId);
}

export async function createTask(ctx: AuthContext, body: any) {
  if (ctx.role === 'staff') throw new Error('Unauthorized: Staff cannot create tasks');
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw Object.assign(new Error('Invalid task'), { statusCode: 400, safe: true });
  const data: any = {};
  for (const key of TASK_CREATE_FIELDS) if (body[key] !== undefined) data[key] = body[key];
  // Optional: the reason for a due date inside the firm's minimum lead time, recorded in the same transaction as the task,
  // so a refused override never leaves a half-saved task behind.
  const lateReason = typeof body.lateOverride?.reason === 'string' ? body.lateOverride.reason.trim() : '';
  if (body.lateOverride !== undefined && !lateReason) throw Object.assign(new Error('A reason is required for a late assignment'), { statusCode: 422, safe: true });
  return withAuthTx(ctx, async (tx) => {
    data.firmId = ctx.firmId;
    data.assignerId = ctx.userId;
    if (data.dueDate) {
      await validateWorkingDueDate(tx, ctx.firmId, data.dueDate);
    }
    if (data.assigneeId) {
      const assigneeUser = await tx.user.findFirst({
        where: { id: data.assigneeId, firmId: ctx.firmId },
        select: { id: true, status: true },
      });
      if (!assigneeUser) {
        throw new Error("Assignee not found in this firm");
      }
      if (assigneeUser.status !== "active") {
        throw new Error("Cannot assign task to an inactive staff member");
      }
      if (data.projectId) {
        const prj = await tx.project.findFirst({
          where: { id: data.projectId, firmId: ctx.firmId },
          select: {
            status: true,
            teamLeadId: true,
            staffMembers: {
              where: { userId: data.assigneeId, status: "active" },
              select: { userId: true },
            },
          },
        });
        if (prj?.status === "cancelled") {
          throw new Error("Cannot create tasks for a cancelled project");
        }
        const isLead = prj?.teamLeadId === data.assigneeId;
        const isMember = prj && prj.staffMembers.length > 0;
        if (!isLead && !isMember) {
          throw new Error("Assignee is not an active member of this project");
        }
      }
    }
    if (data.stageId) {
      if (!data.projectId) {
        throw new Error("Project is required when stage is specified");
      }
      const stage = await tx.projectStage.findFirst({
        where: {
          id: data.stageId,
          projectId: data.projectId,
          isArchived: false,
        },
        select: { id: true, projectId: true },
      });
      if (!stage) {
        throw new Error("Invalid stage: The selected stage does not belong to this project or is archived");
      }
    }
    let overrideProjectLeadId: string | null | undefined;
    if (lateReason) {
      if (!data.projectId || !data.dueDate || !data.assigneeId) throw Object.assign(new Error('A late assignment needs a project, an assignee and a due date'), { statusCode: 422, safe: true });
      const prj = await tx.project.findFirst({ where: { id: data.projectId, firmId: ctx.firmId }, select: { teamLeadId: true } });
      if (!prj) throw Object.assign(new Error('Project not found'), { statusCode: 404, safe: true });
      overrideProjectLeadId = prj.teamLeadId;
      if (!canOverrideLeadTime(ctx, overrideProjectLeadId)) throw forbidden("Only an Admin or the project's Team Lead can approve a late assignment");
    }
    const task = await tx.task.create({ data });
    await tx.activityLog.create({
      data: {
        firmId: data.firmId,
        userId: data.assignerId,
        projectId: data.projectId,
        entity: "task",
        entityId: task.id,
        action: "created",
        description: "Task created",
      },
    });
    if (lateReason) {
      const firm = await tx.firm.findUnique({ where: { id: ctx.firmId }, select: { minimumTaskLeadTimeDays: true } });
      const due = new Date(data.dueDate);
      const today = new Date();
      due.setUTCHours(0, 0, 0, 0); today.setUTCHours(0, 0, 0, 0);
      await tx.taskAssignmentOverride.create({
        data: {
          firmId: ctx.firmId,
          taskId: task.id,
          teamLeadId: ctx.userId,
          assigneeId: data.assigneeId,
          requestedDueDate: toDateTime(data.dueDate),
          requiredLeadTimeDays: firm?.minimumTaskLeadTimeDays ?? 0,
          actualLeadTimeDays: Math.ceil((due.getTime() - today.getTime()) / 86400000),
          reason: lateReason,
        },
      });
      await tx.activityLog.create({
        data: {
          firmId: ctx.firmId,
          userId: ctx.userId,
          projectId: data.projectId,
          entity: "task",
          entityId: task.id,
          action: "late_assignment_override",
          description: "Late assignment approved with reason: " + lateReason,
        },
      });
    }
    
    // Auto-assign if single staff project and task is active
    if (task.status === 'active') {
      await applySingleStaffAutoAssignment(tx, data.projectId, ctx.firmId);
    }
    
    return tx.task.findUnique({ where: { id: task.id } }); // Return updated task
  });
}

export async function updateTask(ctx: AuthContext, taskId: string, data: any, _firmId?: string, _actorId?: string) {
  // Only the fields this role may edit, type-checked. The request body never reaches the database as it came.
  const edit = pickTaskEdit(ctx.role, data);
  return withAuthTx(ctx, async (tx) => {
    const existing = await tx.task.findFirst({
      where: { id: taskId, firmId: ctx.firmId }, // this firm only, even if row-level security were ever off
      include: {
        stage: { select: { plannedEndDate: true } },
        project: { select: { expectedEndDate: true, teamLeadId: true } }
      }
    });
    if (!existing) throw new Error('Task not found');
    if (ctx.role === 'staff' && existing.assigneeId !== ctx.userId) throw new Error('Unauthorized');
    if (ctx.role === 'team_lead' && existing.project.teamLeadId !== ctx.userId) {
      throw new Error('Unauthorized: Only the Team Lead of this project can edit its tasks');
    }
    if (edit.stageId) {
      const stage = await tx.projectStage.findFirst({ where: { id: String(edit.stageId), projectId: existing.projectId }, select: { id: true } });
      if (!stage) throw Object.assign(new Error('Milestone not found in this project'), { statusCode: 422, safe: true });
    }

    // Convert date-only strings (YYYY-MM-DD) to full ISO DateTime for Prisma
    const updateData: any = { ...edit };
    if (updateData.dueDate !== undefined) {
      if (updateData.dueDate && typeof updateData.dueDate === "string" && updateData.dueDate.length === 10) {
        updateData.dueDate = new Date(updateData.dueDate + "T00:00:00.000Z");
      }
      if (updateData.dueDate) {
        await validateWorkingDueDate(tx, ctx.firmId, updateData.dueDate);
        const dueStr = (updateData.dueDate instanceof Date)
          ? updateData.dueDate.toISOString().slice(0, 10)
          : String(updateData.dueDate).slice(0, 10);

        let atRisk = false;
        let riskReason: string | null = null;
        if (existing.stage?.plannedEndDate) {
          const sEnd = existing.stage.plannedEndDate.toISOString().slice(0, 10);
          if (dueStr > sEnd) {
            atRisk = true;
            riskReason = `Due date exceeds milestone planned end date (${sEnd})`;
          }
        }
        if (!atRisk && existing.project?.expectedEndDate) {
          const pEnd = existing.project.expectedEndDate.toISOString().slice(0, 10);
          if (dueStr > pEnd) {
            atRisk = true;
            riskReason = `Due date exceeds contractual project handover date (${pEnd})`;
          }
        }
        updateData.isAtRisk = atRisk;
        updateData.riskReason = riskReason;
      } else {
        updateData.isAtRisk = false;
        updateData.riskReason = null;
      }
    }
    // Assignee changes go through the single shared assignment rules (assignTaskTx): Admin / the project's Team Lead
    // only, active staff member of the project, no status change. Everything else in this patch is applied below.
    if (updateData.assigneeId) {
      if (updateData.assigneeId !== existing.assigneeId) {
        await assignTaskTx(tx, ctx, taskId, updateData.assigneeId);
      }
      delete updateData.assigneeId;
    }
    // A completed task with an open post-completion client revision keeps its completed state: the original completion
    // must not be reversed while the revision is running (close or cancel the revision first).
    if (existing.status === 'completed' && updateData.status && updateData.status !== 'completed' && await hasOpenClientRevisionTx(tx, taskId)) {
      throw Object.assign(new Error('Cannot change the status of a completed task while a client revision is open. Close or cancel the revision first.'), { statusCode: 409 });
    }
    if (existing.status === 'in_progress' && updateData.status && updateData.status !== 'in_progress') {
      await closeTaskSessionsTx(tx, ctx, taskId, 'closed', updateData.status);
    }
    const task = await tx.task.update({ where: { id: taskId }, data: updateData });
    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        projectId: task.projectId,
        entity: "task",
        entityId: task.id,
        action: "updated",
        description: "Task updated",
      },
    });
    return task;
  });
}

export async function deleteTask(ctx: AuthContext, taskId: string, _firmId?: string, _actorId?: string) {
  if (ctx.role !== 'admin' && ctx.role !== 'team_lead') throw new Error('Unauthorized: Staff cannot delete tasks');
  return withAuthTx(ctx, async (tx) => {
    const existing = await tx.task.findFirst({
      where: { id: taskId, firmId: ctx.firmId },
      include: {
        project: { select: { id: true, teamLeadId: true } },
        reviewCycles: { select: { id: true }, take: 1 },
        assignmentOverrides: { select: { id: true }, take: 1 },
      },
    });
    if (!existing) throw new Error("Task not found");

    if (ctx.role === "team_lead" && existing.project.teamLeadId !== ctx.userId) {
      throw new Error("Unauthorized: Only designated Team Lead can delete tasks in this project");
    }

    const hasTimeSegments = await tx.taskTimeSegment.findFirst({
      where: { taskId },
      select: { id: true },
    });
    if (hasTimeSegments) {
      throw new Error("Cannot hard-delete task with logged time segments; archive it instead.");
    }

    const hasWorkSessions = await tx.taskWorkSession.findFirst({
      where: { taskId },
      select: { id: true },
    });
    if (hasWorkSessions) {
      throw new Error("Cannot hard-delete task with recorded work session history; archive it instead.");
    }

    if (existing.reviewCycles.length > 0 || existing.assignmentOverrides.length > 0) {
      throw new Error("Cannot hard-delete task with review or assignment history; archive it instead.");
    }

    const hasClientRevisions = await tx.taskClientRevision.findFirst({ where: { taskId }, select: { id: true } });
    if (hasClientRevisions) {
      throw new Error("Cannot hard-delete task with client revision history; archive it instead.");
    }

    if (existing.assigneeId) {
      throw new Error("Cannot hard-delete an assigned task; cancel or archive it instead.");
    }

    if (existing.status !== "future" && existing.status !== "todo" && existing.status !== "active") {
      throw new Error("Cannot hard-delete task with active or completed status; archive it instead.");
    }

    await tx.subtask.deleteMany({ where: { taskId } });
    await tx.task.delete({ where: { id: taskId } });

    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        projectId: existing.projectId,
        entity: "task",
        entityId: taskId,
        action: "deleted",
        description: `Task "${existing.title}" deleted`,
      },
    });
    return { success: true, deleted: true };
  });
}

export async function archiveTask(ctx: AuthContext, taskId: string) {
  if (ctx.role !== 'admin' && ctx.role !== 'team_lead') throw new Error('Unauthorized: Staff cannot archive tasks');
  return withAuthTx(ctx, async (tx) => {
    const existing = await tx.task.findFirst({
      where: { id: taskId, firmId: ctx.firmId },
      include: { project: { select: { id: true, teamLeadId: true } } },
    });
    if (!existing) throw new Error("Task not found");

    if (ctx.role === "team_lead" && existing.project.teamLeadId !== ctx.userId) {
      throw new Error("Unauthorized: Only designated Team Lead can archive tasks in this project");
    }

    if (existing.isArchived) {
      return existing;
    }

    // Guard against stale or ambiguous work sessions
    await assertNoStaleOrAmbiguousSessionsTx(tx, ctx, { taskId });

    if (await hasOpenClientRevisionTx(tx, taskId)) {
      throw Object.assign(new Error('Cannot archive a task while a client revision is open. Close or cancel the revision first.'), { statusCode: 409 });
    }

    // Safely close any active timers
    const now = new Date();
    await closeTaskSessionsTx(tx, ctx, taskId, 'archived', existing.status, now, { includeRevisions: true });
    const activeSegments = await tx.taskTimeSegment.findMany({
      where: { taskId, endTime: null },
    });
    for (const seg of activeSegments) {
      const durationMinutes = Math.floor(
        (now.getTime() - new Date(seg.startTime).getTime()) / 60000
      );
      await tx.taskTimeSegment.update({
        where: { id: seg.id },
        data: { endTime: now, durationMinutes, status: "completed" },
      });
    }
    await tx.attendanceSession.updateMany({
      where: { currentTaskId: taskId },
      data: { currentTaskId: null },
    });

    const task = await tx.task.update({
      where: { id: taskId },
      data: {
        isArchived: true,
        archivedAt: new Date(),
      },
    });

    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        projectId: existing.projectId,
        entity: "task",
        entityId: taskId,
        action: "archived",
        description: `Task "${existing.title}" archived`,
      },
    });

    return task;
  });
}

export async function cancelTask(ctx: AuthContext, taskId: string, reason: string) {
  if (ctx.role !== 'admin' && ctx.role !== 'team_lead') throw new Error('Unauthorized: Staff cannot cancel tasks');
  if (!reason || reason.trim().length < 10) throw new Error('Cancellation reason must be at least 10 characters');

  return withAuthTx(ctx, async (tx) => {
    const existing = await tx.task.findFirst({
      where: { id: taskId, firmId: ctx.firmId },
      include: {
        project: { select: { id: true, teamLeadId: true, name: true } },
      },
    });
    if (!existing) throw new Error("Task not found");

    if (ctx.role === "team_lead" && existing.project.teamLeadId !== ctx.userId) {
      throw new Error("Unauthorized: Only designated Team Lead can cancel tasks in this project");
    }

    if (existing.status === "cancelled") {
      throw new Error("Task is already cancelled");
    }

    if (existing.status === "completed" || existing.status === "approved" || existing.status === "done") {
      throw new Error("Cannot cancel a completed task; archive it instead.");
    }

    // Guard against stale or ambiguous work sessions
    await assertNoStaleOrAmbiguousSessionsTx(tx, ctx, { taskId });

    const trimmedReason = reason.trim();
    const cancelledAtIso = new Date().toISOString();
    const now = new Date();

    await closeTaskSessionsTx(tx, ctx, taskId, 'cancelled', 'cancelled', now, { includeRevisions: true });

    // Close any active TaskTimeSegment
    const activeSegments = await tx.taskTimeSegment.findMany({
      where: { taskId, endTime: null },
    });
    for (const seg of activeSegments) {
      const durationMinutes = Math.floor(
        (now.getTime() - new Date(seg.startTime).getTime()) / 60000
      );
      await tx.taskTimeSegment.update({
        where: { id: seg.id },
        data: { endTime: now, durationMinutes, status: "completed" },
      });
    }

    // Reset currentTaskId on active attendance sessions
    await tx.attendanceSession.updateMany({
      where: { currentTaskId: taskId },
      data: { currentTaskId: null },
    });

    const updatedDesc = embedTaskMeta(existing.description, {
      cancellationReason: trimmedReason,
      cancelledAt: cancelledAtIso,
      cancelledById: ctx.userId,
    });

    const updatedTask = await tx.task.update({
      where: { id: taskId },
      data: {
        status: "cancelled",
        description: updatedDesc,
      },
      include: {
        project: { select: { id: true, name: true } },
        stage: { select: { id: true, name: true } },
        assignee: { select: { id: true, name: true, avatarInitials: true, avatarColor: true } },
        subtasks: { orderBy: { createdAt: "asc" } },
        reviewCycles: true,
      },
    });

    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        projectId: existing.projectId,
        entity: "task",
        entityId: taskId,
        action: "cancelled",
        description: `Task "${existing.title}" cancelled: ${trimmedReason}`,
      },
    });

    // A cancelled task is finished for the sequence (same as an approved one): open the next task in project order,
    // otherwise a project whose open task is cancelled stays locked until someone releases a task by hand.
    // No-op when an earlier task is still open, i.e. when the cancelled task was not the one the project waited on.
    await activateNextTask(ctx, tx, existing.projectId);

    return {
      ...updatedTask,
      cancellationReason: trimmedReason,
      cancelledAt: cancelledAtIso,
      cancelledById: ctx.userId,
      cleanDescription: extractTaskMeta(updatedDesc).cleanDescription,
    };
  });
}

export async function reorderStageTasks(ctx: AuthContext, stageId: string, orderedTaskIds: string[]) {
  if (ctx.role !== 'admin' && ctx.role !== 'team_lead') throw new Error('Unauthorized');
  if (!orderedTaskIds || orderedTaskIds.length === 0) throw new Error("orderedTaskIds must be a non-empty array");

  return withAuthTx(ctx, async (tx) => {
    const stage = await tx.projectStage.findFirst({
      where: { id: stageId },
      include: { project: { select: { id: true, firmId: true, teamLeadId: true } } },
    });
    if (!stage || stage.project.firmId !== ctx.firmId) throw new Error("Stage not found");

    if (ctx.role === "team_lead" && stage.project.teamLeadId !== ctx.userId) {
      throw new Error("Unauthorized: Only designated Team Lead can reorder tasks in this project");
    }

    const tasks = await tx.task.findMany({
      where: { id: { in: orderedTaskIds }, stageId, firmId: ctx.firmId },
      select: { id: true },
    });
    if (tasks.length !== orderedTaskIds.length) {
      throw new Error("Invalid task list: one or more tasks do not belong to this stage");
    }

    // Perf audit C6.3: ONE statement instead of 2n sequential updates (80 tasks = 166 round trips).
    // The old "temporary +10000 offset" pass is not needed: Task.order has no unique constraint.
    // Rows are locked in id order so two concurrent reorders cannot deadlock; updatedAt rises with the new order
    // exactly as the old one-by-one updates made it rise (and is written as UTC wall-clock like Prisma does).
    const orders = orderedTaskIds.map((_, i) => i + 1);
    await tx.$executeRaw`
      WITH locked AS (
        SELECT id FROM "Task"
        WHERE id = ANY(${orderedTaskIds}::text[]) AND "stageId" = ${stageId} AND "firmId" = ${ctx.firmId}
        ORDER BY id FOR UPDATE
      )
      UPDATE "Task" t
      SET "order" = v.ord, "updatedAt" = (clock_timestamp() AT TIME ZONE 'UTC') + (v.ord * interval '1 millisecond')
      FROM unnest(${orderedTaskIds}::text[], ${orders}::int[]) AS v(id, ord)
      WHERE t.id = v.id AND t.id IN (SELECT id FROM locked)`;

    // Same objects (scalar columns) and the same order the caller sent, as before.
    return tx.task.findMany({ where: { id: { in: orderedTaskIds } }, orderBy: { order: "asc" } });
  });
}

/**
 * LEGACY entry point, kept so older callers still work. It no longer trusts the client: reviewerId/firmId arguments are
 * ignored (the authenticated context is the reviewer) and the decision goes through the same locked, authorized,
 * revision-counting functions as the dedicated approve / request-revision endpoints.
 */
export async function reviewTask(ctx: AuthContext, taskId: string, _reviewerId: string, _firmId: string, data: { approvalStatus?: string; approvalNote?: string; newDueDate?: Date }) {
  if (data?.approvalStatus === "approved") return approveTaskSequence(ctx, taskId);
  if (data?.approvalStatus === "revision_requested") {
    return requestTaskRevisionSequence(ctx, taskId, data.approvalNote ?? "", data.newDueDate ?? null);
  }
  throw Object.assign(new Error("Invalid review decision"), { statusCode: 400 });
}

export async function assignTaskWithOverride(ctx: AuthContext, data: any) {
  return withAuthTx(ctx, async (tx) => {
    const task = await tx.task.findFirst({ where: { id: data.taskId, firmId: ctx.firmId }, include: { project: true } });
    if (!task) throw new Error("Task not found");
    // Was a plain Error, which the API answered with a bare 500 "Internal Server Error" after the task had already been saved.
    if (!canOverrideLeadTime(ctx, task.project.teamLeadId)) throw forbidden("Only an Admin or the project's Team Lead can approve a late assignment");
    data.firmId = ctx.firmId; // never the firm named in the request body

    // Guard against stale or ambiguous work sessions
    await assertNoStaleOrAmbiguousSessionsTx(tx, ctx, { taskId: data.taskId });

    // Block override if current assignee has an open work session on this task
    const openSession = await tx.taskWorkSession.findFirst({
      where: { taskId: data.taskId, endedAt: null },
      select: { id: true }
    });
    if (openSession) {
      throw Object.assign(
        new Error('Cannot override assignment while current assignee has an active work session. Ask them to switch or pause first.'),
        { statusCode: 409 }
      );
    }

    await tx.taskAssignmentOverride.create({
      data: {
        firmId: data.firmId,
        taskId: data.taskId,
        teamLeadId: ctx.userId,
        assigneeId: data.assigneeId,
        requestedDueDate: data.requestedDueDate,
        requiredLeadTimeDays: data.requiredLeadTimeDays,
        actualLeadTimeDays: data.actualLeadTimeDays,
        reason: data.reason,
      }
    });

    const updatedTask = await tx.task.update({
      where: { id: data.taskId },
      data: { assigneeId: data.assigneeId, dueDate: toDateTime(data.requestedDueDate) }
    });

    await tx.activityLog.create({
      data: {
        firmId: data.firmId,
        userId: ctx.userId,
        projectId: task.projectId,
        entity: "task",
        entityId: data.taskId,
        action: "late_assignment_override",
        description: "Task assignment forcefully overridden with reason: " + data.reason
      }
    });

    return updatedTask;
  });
}

export async function getTaskById(ctx: AuthContext, taskId: string) {
  return withAuthTx(ctx, async (tx) => {
    const task = await tx.task.findUnique({
      where: { id: taskId },
      include: {
        project: {
          select: {
            id: true,
            name: true,
            firmId: true,
            teamLeadId: true,
            staffMembers: { select: { userId: true, status: true } },
            stages: { select: { id: true, name: true, order: true } },
          },
        },
        stage: { select: { id: true, name: true, order: true } },
        assignee: { select: { id: true, name: true, avatarInitials: true, avatarColor: true } },
        assigner: { select: { id: true, name: true } },
        subtasks: { orderBy: { createdAt: "asc" } },
        reviewCycles: { orderBy: { revisionNumber: "asc" } },
      },
    });

    if (!task || task.firmId !== ctx.firmId) {
      throw Object.assign(new Error("Task not found"), { statusCode: 404 });
    }

    // Role-based scoping
    const isAdmin = ctx.role === "admin" || ctx.role === "super_admin" || ctx.role === "accounts";
    const isLead = ctx.role === "team_lead" && (isLeadOfProject(task.project, ctx.userId));
    const isStaffMember = ctx.role === "staff" && (task.assigneeId === ctx.userId || isActiveMember(task.project.staffMembers, ctx.userId));

    if (!isAdmin && !isLead && !isStaffMember) {
      throw Object.assign(new Error("Task not found"), { statusCode: 404 });
    }

    const meta = extractTaskMeta(task.description);

    // Read-only explanation for a locked task: which earlier task is the project waiting on? Computed with the same
    // ordering as activateNextTask. It changes nothing (no status, activation or assignment) and is only attached for
    // 'future' tasks, so every other task detail response is identical to before.
    const sequenceBlocker = task.status === "future" && !task.isArchived ? await loadSequenceBlockerTx(tx, ctx, task) : null;
    // Early-release marker, only for tasks that can be in that state (todo / in_progress); other responses unchanged.
    const releasedEarly = task.status === "todo" || task.status === "in_progress" ? await getReleasedEarlyTx(tx, task.id) : undefined;

    return {
      ...task,
      cancellationReason: meta.cancellationReason,
      cancelledAt: meta.cancelledAt,
      cancelledById: meta.cancelledById,
      cleanDescription: meta.cleanDescription,
      ...(task.status === "future" ? { sequenceBlocker } : {}),
      ...(releasedEarly !== undefined ? { releasedEarly } : {}),
    };
  });
}

/** Read-only: the earlier open task a locked task is waiting on (same ordering as activateNextTask). */
async function loadSequenceBlockerTx(tx: AuthTx, ctx: AuthContext, task: { id: string; projectId: string }) {
  const projectTasks = await tx.task.findMany({
    where: { projectId: task.projectId, firmId: ctx.firmId, isArchived: false },
    orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    select: {
      id: true, title: true, status: true, order: true, stageId: true, assigneeId: true,
      assignee: { select: { name: true } },
    },
  });
  const stages = await tx.projectStage.findMany({
    where: { projectId: task.projectId, isArchived: false },
    orderBy: { order: "asc" },
    select: { id: true, name: true, order: true },
  });
  return computeSequenceBlocker(
    task.id,
    stages,
    projectTasks.map(
      (t: { id: string; title: string; status: string; order: number; stageId: string | null; assigneeId: string | null; assignee: { name: string } | null }) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        order: t.order,
        // A task without a stage is not part of the stage sequence; "" never matches a stage id.
        stageId: t.stageId ?? "",
        assigneeId: t.assigneeId,
        assigneeName: t.assignee?.name ?? null,
      })
    )
  );
}

/**
 * Read-only: was this task released early (ahead of the sequence) and not locked again since? Derived from the audit
 * trail (ActivityLog), so no new column is needed. Returns null when it was not released early.
 */
async function getReleasedEarlyTx(tx: AuthTx, taskId: string): Promise<{ at: Date; byName: string | null } | null> {
  const last = await tx.activityLog.findFirst({
    where: { entity: "task", entityId: taskId, action: { in: [RELEASED_ACTION, RELOCKED_ACTION] } },
    orderBy: { createdAt: "desc" },
    select: { action: true, createdAt: true, user: { select: { name: true } } },
  });
  return last && last.action === RELEASED_ACTION ? { at: last.createdAt, byName: last.user?.name ?? null } : null;
}

/**
 * Add a subtask. SAME authorization as toggling / deleting one: Admin, the project's Team Lead (or a lead who is an ACTIVE member), the task's
 * assignee, or an ACTIVE project member. A task of another firm or an unknown id is "not found"; anyone else (including a member who was removed
 * from the project and is not the assignee) is refused.
 */
export async function addSubtask(ctx: AuthContext, data: any) {
  return withAuthTx(ctx, async (tx) => {
    const task = await tx.task.findFirst({
      where: { id: String(data?.taskId ?? ""), firmId: ctx.firmId },
      select: { id: true, assigneeId: true, project: { select: { teamLeadId: true, staffMembers: { select: { userId: true, status: true } } } } },
    });
    if (!task) throw Object.assign(new Error("Task not found"), { statusCode: 404 });
    const isAdmin = ctx.role === "admin" || ctx.role === "super_admin";
    const isLead = ctx.role === "team_lead" && isLeadOfProject(task.project, ctx.userId);
    const isAssignee = task.assigneeId === ctx.userId;
    const isProjectStaff = ctx.role !== "team_lead" && isActiveMember(task.project.staffMembers, ctx.userId);
    if (!isAdmin && !isLead && !isAssignee && !isProjectStaff) throw Object.assign(new Error("Unauthorized"), { statusCode: 403 });
    return tx.subtask.create({ data });
  });
}

export async function toggleSubtask(ctx: AuthContext, subtaskId: string, completed?: boolean) {
  return withAuthTx(ctx, async (tx) => {
    const subtask = await tx.subtask.findUnique({
      where: { id: subtaskId },
      include: {
        task: {
          include: {
            project: {
              include: {
                staffMembers: true,
              },
            },
          },
        },
      },
    });

    if (!subtask || subtask.task.firmId !== ctx.firmId) {
      throw Object.assign(new Error("Subtask not found"), { statusCode: 404 });
    }

    // Role-based authorization
    const isAdmin = ctx.role === "admin" || ctx.role === "super_admin";
    const isLead = ctx.role === "team_lead" && (isLeadOfProject(subtask.task.project, ctx.userId));
    const isAssignee = subtask.task.assigneeId === ctx.userId;
    // a Team Lead is covered by isLead above (active membership only); an inactive member row must not grant access through this path
  const isProjectStaff = ctx.role !== "team_lead" && isActiveMember(subtask.task.project.staffMembers, ctx.userId);

    if (!isAdmin && !isLead && !isAssignee && !isProjectStaff) {
      throw Object.assign(new Error("Unauthorized"), { statusCode: 403 });
    }

    const nextCompleted = typeof completed === "boolean" ? completed : !subtask.completed;
    const completedAt = nextCompleted ? new Date() : null;

    return tx.subtask.update({
      where: { id: subtaskId },
      data: {
        completed: nextCompleted,
        completedAt,
      },
    });
  });
}

export async function deleteSubtask(ctx: AuthContext, subtaskId: string) {
  return withAuthTx(ctx, async (tx) => {
    const subtask = await tx.subtask.findUnique({
      where: { id: subtaskId },
      include: {
        task: {
          include: {
            project: {
              include: {
                staffMembers: true,
              },
            },
          },
        },
      },
    });

    if (!subtask || subtask.task.firmId !== ctx.firmId) {
      throw Object.assign(new Error("Subtask not found"), { statusCode: 404 });
    }

    // Role-based authorization: Admin, Team Lead of the project, Task Assignee, or Subtask Creator
    const isAdmin = ctx.role === "admin" || ctx.role === "super_admin";
    const isLead = ctx.role === "team_lead" && (isLeadOfProject(subtask.task.project, ctx.userId));
    const isAssignee = subtask.task.assigneeId === ctx.userId;
    const isCreator = subtask.createdById === ctx.userId;

    if (!isAdmin && !isLead && !isAssignee && !isCreator) {
      throw Object.assign(new Error("Unauthorized"), { statusCode: 403 });
    }

    await tx.subtask.delete({
      where: { id: subtaskId },
    });

    return { success: true, deleted: true };
  });
}


// ─── SEQUENTIAL WORKFLOW ACTIONS ─────────────────────────────────────────────

/** Transaction-scoped query body (shared by the single-query wrapper and the one-transaction union below). */
async function teamLeadActiveTasksTx(tx: AuthTx, teamLeadId: string) {
  return (async () => {
    const tasks = await tx.task.findMany({
      where: {
        status: { in: ['active', 'todo', 'assigned', 'in_progress', 'revision_requested', 'submitted_for_review', 'review'] },
        project: { teamLeadId }
      },
      include: {
        project: { select: { id: true, name: true, staffMembers: { include: { user: { select: { id: true, name: true } } } } } },
        stage: { select: { id: true, name: true, order: true } },
        assignee: { select: { id: true, name: true, avatarInitials: true, avatarColor: true } },
        subtasks: { orderBy: { createdAt: "asc" } },
      },
      orderBy: [{ stage: { order: 'asc' } }, { order: 'asc' }, { createdAt: 'asc' }]
    });
    const currentByProject = new Map<string, (typeof tasks)[number]>();
    for (const task of tasks) {
      if (!currentByProject.has(task.projectId)) {
        currentByProject.set(task.projectId, task);
      }
    }
    return Array.from(currentByProject.values());
  })();
}

export async function getTeamLeadActiveTasks(ctx: AuthContext, teamLeadId: string) {
  return withAuthTx(ctx, (tx) => teamLeadActiveTasksTx(tx, teamLeadId));
}

/** Transaction-scoped query body (shared by the single-query wrapper and the one-transaction union below). */
async function teamLeadReviewQueueTx(tx: AuthTx, teamLeadId: string) {
  return (async () => {
    return tx.task.findMany({
      where: {
        status: { in: ['submitted_for_review', 'review'] },
        project: { teamLeadId }
      },
      include: {
        project: { select: { id: true, name: true } },
        stage: { select: { id: true, name: true } },
        assignee: { select: { id: true, name: true, avatarInitials: true, avatarColor: true } },
        reviewCycles: { orderBy: { createdAt: 'desc' }, take: 1 },
        subtasks: { orderBy: { createdAt: "asc" } },
      },
      orderBy: { updatedAt: 'desc' }
    });
  })();
}

export async function getTeamLeadReviewQueue(ctx: AuthContext, teamLeadId: string) {
  return withAuthTx(ctx, (tx) => teamLeadReviewQueueTx(tx, teamLeadId));
}

/** Transaction-scoped query body (shared by the single-query wrapper and the one-transaction union below). */
async function staffAssignedTasksTx(tx: AuthTx, staffId: string) {
  return (async () => {
    return tx.task.findMany({
      where: {
        assigneeId: staffId,
      },
      include: {
        project: { select: { id: true, name: true } },
        stage: { select: { id: true, name: true } },
        assignee: { select: { id: true, name: true, avatarInitials: true, avatarColor: true } },
        reviewCycles: { orderBy: { createdAt: 'desc' }, take: 1 },
        subtasks: { orderBy: { createdAt: "asc" } },
      },
      orderBy: { updatedAt: 'desc' }
    });
  })();
}

export async function getStaffAssignedTasks(ctx: AuthContext, staffId: string) {
  return withAuthTx(ctx, (tx) => staffAssignedTasksTx(tx, staffId));
}

/**
 * @deprecated Kept only as an alias (a root-level test script still calls it). The old implementation returned ONE current task per led project; a
 * Team Lead's task list is now the scoped list (assigneeId = me OR project in leadProjectScope(me)), see getTaskListView / getAllTasksByFirm.
 */
export async function getTeamLeadTaskUnion(ctx: AuthContext, _teamLeadId: string) {
  return getAllTasksByFirm(ctx, ctx.firmId);
}

export async function assignActiveTask(ctx: AuthContext, taskId: string, dueDate: Date | null, assigneeId?: string, priority?: string) {
  return withAuthTx(ctx, async (tx) => {
    if (dueDate && Number.isNaN(dueDate.getTime())) {
      throw new Error('Invalid due date');
    }
    const parsedDueDate = dueDate ? toDateTime(dueDate) : null;
    if (dueDate && (!parsedDueDate || Number.isNaN(parsedDueDate.getTime()))) {
      throw new Error('Invalid due date');
    }
    const task = await tx.task.findUnique({
      where: { id: taskId },
      include: { project: { include: { staffMembers: true } } }
    });
    
    if (!task) throw new Error('Task not found');
    if (task.firmId !== ctx.firmId) throw new Error('Task does not belong to this firm');
    if (task.status !== 'active' && task.status !== 'todo') throw new Error('Only active or todo tasks can be assigned');
    if (task.project.teamLeadId !== ctx.userId && ctx.role !== 'admin') {
      throw new Error('Unauthorized');
    }

    const firm = await tx.firm.findUnique({ where: { id: task.firmId } });
    if (parsedDueDate && firm && firm.minimumTaskLeadTimeDays > 0) {
      const diffMs = parsedDueDate.getTime() - Date.now();
      const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
      if (diffDays < firm.minimumTaskLeadTimeDays) {
         throw new Error(`Due date must satisfy minimum lead time of ${firm.minimumTaskLeadTimeDays} days.`);
      }
    }

    const projectStaff = task.project.staffMembers.filter((sm: any) => sm.userId !== task.project.teamLeadId && sm.status === "active");
    let finalAssigneeId = assigneeId;
    if (projectStaff.length === 1) {
       finalAssigneeId = projectStaff[0].userId;
    } else if (projectStaff.length === 0) {
       throw new Error('Assignee must be a project staff member');
    } else if (!finalAssigneeId) {
       throw new Error('Project has multiple staff. Assignee must be selected.');
    }

    const isMember = projectStaff.some((sm: any) => sm.userId === finalAssigneeId && sm.status === "active");
    if (!isMember) {
       throw new Error('Assignee is not an active member of this project');
    }

    const assigneeUser = await tx.user.findUnique({ where: { id: finalAssigneeId } });
    if (!assigneeUser) throw new Error('Assignee not found');
    if (assigneeUser.firmId !== ctx.firmId) throw new Error('Assignee does not belong to this firm');
    if (assigneeUser.status !== 'active') throw new Error('Assignee must be an active user');
    if (assigneeUser.role !== 'staff') throw new Error('Assignee must be a staff member');

    const updatedTask = await tx.task.update({
      where: { id: taskId },
      data: {
        status: 'assigned',
        assigneeId: finalAssigneeId,
        assignerId: ctx.userId,
        dueDate: parsedDueDate,
        ...(priority ? { priority } : {})
      }
    });

    await tx.activityLog.create({
      data: {
        firmId: task.firmId,
        userId: ctx.userId,
        projectId: task.projectId,
        entity: 'task',
        entityId: taskId,
        action: 'assigned',
        description: 'Task was assigned to staff',
        metadata: { fromStatus: task.status, toStatus: 'assigned', assigneeId: finalAssigneeId }
      }
    });

    return updatedTask;
  });
}

// ─── FLEXIBLE (CROSS-MILESTONE) ASSIGNMENT ───────────────────────────────────
// Assignment is independent of the milestone sequence: it sets WHO owns a task and nothing else. It never changes
// status, startedAt, dueDate, priority, stage or order, never activates a milestone and never starts a task.
// (The sequential flow - activateNextTask / applySingleStaffAutoAssignment / assignActiveTask - is unchanged; a
// pre-assigned 'future' task keeps its assignee when the sequence later activates it.)
const ASSIGN_BLOCKED_STATUSES = ['completed', 'done', 'approved', 'cancelled'];
export const MAX_BULK_ASSIGN = 200;

/** Assigns / reassigns ONE task inside an existing transaction. Returns whether the assignee actually changed. */
export async function assignTaskTx(tx: AuthTx, ctx: AuthContext, taskId: string, assigneeId: string) {
  if (ctx.role !== 'admin' && ctx.role !== 'team_lead') {
    throw Object.assign(new Error('Unauthorized: only Admin and Team Lead can assign tasks'), { statusCode: 403 });
  }
  if (typeof assigneeId !== 'string' || !assigneeId.trim()) {
    throw Object.assign(new Error('Assignee is required'), { statusCode: 422 });
  }
  const task = await tx.task.findFirst({
    where: { id: taskId, firmId: ctx.firmId },
    include: { project: { select: { id: true, status: true, teamLeadId: true } } },
  });
  if (!task) throw Object.assign(new Error('Task not found'), { statusCode: 404 });
  if (ctx.role === 'team_lead' && task.project.teamLeadId !== ctx.userId) {
    throw Object.assign(new Error('Unauthorized: you do not lead this project'), { statusCode: 403 });
  }
  if (task.isArchived) throw Object.assign(new Error('Archived tasks cannot be assigned'), { statusCode: 422 });
  if (ASSIGN_BLOCKED_STATUSES.includes(task.status)) {
    throw Object.assign(new Error(`Tasks that are ${task.status} cannot be assigned`), { statusCode: 422 });
  }
  if (task.project.status === 'cancelled') {
    throw Object.assign(new Error('Tasks of a cancelled project cannot be assigned'), { statusCode: 422 });
  }

  const assignee = await tx.user.findFirst({
    where: { id: assigneeId, firmId: ctx.firmId },
    select: { id: true, name: true, role: true, status: true },
  });
  if (!assignee) throw Object.assign(new Error('Assignee not found in this firm'), { statusCode: 404 });
  if (assignee.status !== 'active') throw Object.assign(new Error('Assignee must be an active user'), { statusCode: 422 });
  if (assignee.role !== 'staff') throw Object.assign(new Error('Assignee must be a staff member'), { statusCode: 422 });
  const membership = await tx.projectStaff.findFirst({
    where: { projectId: task.projectId, userId: assigneeId, status: 'active' },
    select: { userId: true },
  });
  if (!membership) throw Object.assign(new Error('Assignee is not an active member of this project'), { statusCode: 422 });

  if (task.assigneeId === assigneeId) return { task, changed: false };

  if (task.assigneeId) {
    // Guard against stale or ambiguous work sessions
    await assertNoStaleOrAmbiguousSessionsTx(tx, ctx, { taskId });

    // Do not pull a task away from someone whose work timer is still running on it.
    const openSession = await tx.taskWorkSession.findFirst({
      where: { taskId, endedAt: null },
      select: { id: true },
    });
    const openTimer = await tx.taskTimeSegment.findFirst({
      where: { taskId, endTime: null, status: 'active' },
      select: { id: true },
    });
    if (openSession || openTimer) {
      throw Object.assign(
        new Error('Cannot reassign while the current assignee has an open work timer on this task. Ask them to switch task or pause first.'),
        { statusCode: 409 }
      );
    }
  }

  const previous = task.assigneeId
    ? await tx.user.findUnique({ where: { id: task.assigneeId }, select: { name: true } })
    : null;
  // The previous assignee's work period ends here (status and startedAt stay); the new assignee starts / resumes explicitly.
  if (task.assigneeId) await closeTaskSessionsTx(tx, ctx, taskId, 'reassigned', task.status);

  const updated = await tx.task.update({
    where: { id: taskId },
    data: { assigneeId, assignerId: ctx.userId },
    include: { assignee: { select: { id: true, name: true, avatarInitials: true, avatarColor: true } } },
  });
  await tx.activityLog.create({
    data: {
      firmId: ctx.firmId,
      userId: ctx.userId,
      projectId: task.projectId,
      entity: 'task',
      entityId: taskId,
      action: previous ? 'reassigned' : 'assigned',
      description: previous
        ? `Task reassigned from ${previous.name} to ${assignee.name}`
        : `Task assigned to ${assignee.name}`,
      metadata: { fromStatus: task.status, toStatus: task.status, previousAssigneeId: task.assigneeId, assigneeId },
    },
  });
  return { task: updated, changed: true };
}

export async function assignTask(ctx: AuthContext, taskId: string, assigneeId: string) {
  return withAuthTx(ctx, async (tx) => (await assignTaskTx(tx, ctx, taskId, assigneeId)).task);
}

/** Assigns many tasks of ONE project (any milestones, any order) to one staff member, all-or-nothing. */
export async function assignTasksBulk(ctx: AuthContext, projectId: string, taskIds: string[], assigneeId: string) {
  if (!Array.isArray(taskIds) || taskIds.length === 0 || taskIds.some((id) => typeof id !== 'string' || !id.trim())) {
    throw Object.assign(new Error('At least one task is required'), { statusCode: 422 });
  }
  const ids = Array.from(new Set(taskIds));
  if (ids.length > MAX_BULK_ASSIGN) {
    throw Object.assign(new Error(`At most ${MAX_BULK_ASSIGN} tasks can be assigned at once`), { statusCode: 422 });
  }
  return withAuthTx(ctx, async (tx) => {
    const inProject = await tx.task.count({ where: { id: { in: ids }, projectId, firmId: ctx.firmId } });
    if (inProject !== ids.length) {
      throw Object.assign(new Error('One or more tasks were not found in this project'), { statusCode: 404 });
    }
    let assigned = 0;
    let unchanged = 0;
    for (const id of ids) {
      const { changed } = await assignTaskTx(tx, ctx, id, assigneeId);
      if (changed) assigned++; else unchanged++;
    }
    return { assigned, unchanged, total: ids.length };
  });
}

// ─── CONTROLLED EARLY RELEASE ─────────────────────────────────────────────────
// Concepts: ASSIGNED (someone is responsible) is not RELEASED (the task may be started now) is not IN PROGRESS (the
// assignee explicitly started it). "Released" is represented by the existing status model: 'future' is locked, 'todo'
// is ready-to-start (the same state tasks created by "Add Task" have), and every start gate already accepts 'todo'.
// Releasing therefore changes ONE task's status future -> todo and nothing else: no milestone is activated, no other
// task is unlocked, nothing is started and no work session is created. The assignee still has to click Start Task.
// The audit trail is the ActivityLog ('released' / 'relocked'); no schema change.
export const RELEASED_ACTION = 'released';
export const RELOCKED_ACTION = 'relocked';

/** Authorizes and locks the task row for a release / lock-again decision (Admin, or the project's own Team Lead). */
async function lockTaskForRelease(tx: AuthTx, ctx: AuthContext, taskId: string) {
  if (ctx.role !== 'admin' && ctx.role !== 'team_lead') {
    throw httpError('Unauthorized: only Admin and the project Team Lead can release or lock tasks', 403);
  }
  // Serialize concurrent decisions on the same task: the second request waits, then sees the committed state.
  await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${taskId} FOR UPDATE`;
  const task = await tx.task.findFirst({
    where: { id: taskId, firmId: ctx.firmId },
    include: { project: { select: { id: true, status: true, teamLeadId: true } } },
  });
  if (!task) throw httpError('Task not found', 404);
  if (ctx.role === 'team_lead' && task.project.teamLeadId !== ctx.userId) {
    throw httpError('Unauthorized: you do not lead this project', 403);
  }
  if (task.isArchived) throw httpError('Archived tasks cannot be released or locked', 422);
  if (task.project.status === 'cancelled') throw httpError('Tasks of a cancelled project cannot be released or locked', 422);
  return task;
}

/** Releases ONE locked task for work ahead of the sequence. Returns the updated task. */
export async function releaseTaskTx(tx: AuthTx, ctx: AuthContext, taskId: string) {
  const task = await lockTaskForRelease(tx, ctx, taskId);

  if (task.status !== 'future') {
    if (['todo', 'assigned', 'active'].includes(task.status)) {
      throw httpError('This task is already available to start', 409);
    }
    throw httpError(`Only locked tasks can be released (this task is ${task.status})`, 422);
  }
  if (!task.assigneeId) throw httpError('Assign a staff member before releasing the task', 422);

  // The responsible person must still be an active staff member of this project (same rules as assignment).
  const assignee = await tx.user.findFirst({
    where: { id: task.assigneeId, firmId: ctx.firmId },
    select: { id: true, name: true, role: true, status: true },
  });
  if (!assignee || assignee.status !== 'active' || assignee.role !== 'staff') {
    throw httpError('The assignee must be an active staff member. Reassign the task before releasing it', 422);
  }
  const membership = await tx.projectStaff.findFirst({
    where: { projectId: task.projectId, userId: task.assigneeId, status: 'active' },
    select: { userId: true },
  });
  if (!membership) throw httpError('The assignee is not an active member of this project. Reassign the task before releasing it', 422);

  const blocker = await loadSequenceBlockerTx(tx, ctx, task);

  // Status-guarded write: if anything changed the task since the lock, exactly zero rows match and we refuse.
  const res = await tx.task.updateMany({ where: { id: taskId, firmId: ctx.firmId, status: 'future' }, data: { status: 'todo' } });
  if (res.count !== 1) throw httpError('The task changed while it was being released. Please refresh and try again', 409);

  await tx.activityLog.create({
    data: {
      firmId: ctx.firmId,
      userId: ctx.userId,
      projectId: task.projectId,
      entity: 'task',
      entityId: taskId,
      action: RELEASED_ACTION,
      description: `Task released for work ahead of the sequence${blocker ? ` (${blocker.tasksAhead} earlier open task${blocker.tasksAhead === 1 ? '' : 's'})` : ''}`,
      metadata: {
        fromStatus: 'future', toStatus: 'todo', assigneeId: task.assigneeId, actorRole: ctx.role,
        tasksAhead: blocker?.tasksAhead ?? 0, blockedByTaskId: blocker?.currentTaskId ?? null,
      },
    },
  });
  return tx.task.findUnique({
    where: { id: taskId },
    include: { assignee: { select: { id: true, name: true, avatarInitials: true, avatarColor: true } } },
  });
}

export async function releaseTask(ctx: AuthContext, taskId: string) {
  return withAuthTx(ctx, async (tx) => releaseTaskTx(tx, ctx, taskId));
}

/**
 * Locks a released task again. Only while it is still exactly as it was released: status 'todo', never started, no work
 * session or time segment, and its latest release/lock event is a release. A task that was simply created as 'todo'
 * (Add Task) was never released, so it cannot be locked here.
 */
export async function relockTaskTx(tx: AuthTx, ctx: AuthContext, taskId: string) {
  const task = await lockTaskForRelease(tx, ctx, taskId);

  if (task.status !== 'todo') throw httpError('Only a released task that has not been started can be locked again', 409);
  if (task.startedAt) throw httpError('This task has already been started and cannot be locked again', 409);
  const sessions = await tx.taskWorkSession.count({ where: { taskId } });
  const segments = await tx.taskTimeSegment.count({ where: { taskId } });
  if (sessions > 0 || segments > 0) throw httpError('Work has been recorded on this task, so it cannot be locked again', 409);
  if (!(await getReleasedEarlyTx(tx, taskId))) throw httpError('This task was not released early, so it cannot be locked again', 422);

  const res = await tx.task.updateMany({ where: { id: taskId, firmId: ctx.firmId, status: 'todo', startedAt: null }, data: { status: 'future' } });
  if (res.count !== 1) throw httpError('The task changed while it was being locked. Please refresh and try again', 409);

  await tx.activityLog.create({
    data: {
      firmId: ctx.firmId,
      userId: ctx.userId,
      projectId: task.projectId,
      entity: 'task',
      entityId: taskId,
      action: RELOCKED_ACTION,
      description: 'Task locked again until it is next in the sequence',
      metadata: { fromStatus: 'todo', toStatus: 'future', actorRole: ctx.role },
    },
  });
  return tx.task.findUnique({
    where: { id: taskId },
    include: { assignee: { select: { id: true, name: true, avatarInitials: true, avatarColor: true } } },
  });
}

export async function relockTask(ctx: AuthContext, taskId: string) {
  return withAuthTx(ctx, async (tx) => relockTaskTx(tx, ctx, taskId));
}

// ─── WORK SESSIONS (server-authoritative active-work time) ────────────────────
// A work session is opened by the explicit Start / Resume action and closed by submit-for-review (or cancel,
// archive, reassignment, or a manual status change away from in_progress). Duration is derived from the two
// persisted timestamps; nothing depends on a browser timer or an open tab. A partial unique index guarantees at
// most one OPEN session per task and user, so duplicate / concurrent starts cannot create two sessions.

export type { WorkSessionEvent } from "@/lib/work-session-coordinator";

/**
 * Internal: starts a task inside an EXISTING transaction.
 * Used by the public startTask endpoint (attendance check-in uses beginWorkSessionTx directly).
 * Startable states: todo | assigned | active | revision_requested (same set as attendance check-in).
 * 'in_progress' never changes the status: it only makes sure the assignee has an open work session (resume after a
 * reassignment); with an open session it is a no-op (idempotent).
 */
export async function startTaskTx(tx: any, ctx: AuthContext, taskId: string) {
  const coordResult = await beginTaskWorkSessionTx(tx, ctx, taskId, { autoSwitch: true });
  // A new session was opened (a start, a resume after a pause, or a SWITCH that closed the previous task's session): keep the attendance side in
  // step, exactly like check-in and the attendance-page switch do. Without it the per-day task breakdown and "currently working on" (Team page,
  // attendance page) would keep naming the task the person just left. An idempotent no-op (same task already running) changes nothing.
  if (coordResult.created && coordResult.task) await syncAttendanceToTaskTx(tx, ctx, coordResult.task);
  return coordResult.task;
}

/**
 * Attendance-side bookkeeping for a task start/switch: closes the open TaskTimeSegment(s) of today's WORKING attendance session, opens one on
 * `task`, and points the session's current project/task at it. No-op when the person has no working attendance session (attendance not
 * tracked, not checked in, on a break: a start is refused earlier in those cases anyway) or no active work interval.
 */
async function syncAttendanceToTaskTx(tx: AuthTx, ctx: AuthContext, task: { id: string; projectId: string }) {
  const session = await tx.attendanceSession.findFirst({
    where: { firmId: ctx.firmId, userId: ctx.userId, status: "working" },
    include: { workIntervals: { where: { status: "active" }, take: 1 } },
  });
  const interval = session?.workIntervals?.[0];
  if (!session || !interval) return;
  const now = new Date();
  const open = await tx.taskTimeSegment.findMany({ where: { sessionId: session.id, status: "active" } });
  for (const seg of open) {
    await tx.taskTimeSegment.update({
      where: { id: seg.id },
      data: { endTime: now, durationMinutes: Math.max(0, Math.floor((now.getTime() - new Date(seg.startTime).getTime()) / 60000)), status: "completed" },
    });
  }
  await tx.taskTimeSegment.create({
    data: { sessionId: session.id, workIntervalId: interval.id, projectId: task.projectId, taskId: task.id, startTime: now, status: "active" },
  });
  await tx.attendanceSession.update({ where: { id: session.id }, data: { currentProjectId: task.projectId, currentTaskId: task.id } });
}

/** Public endpoint wrapper: starts a task in its own transaction. */
export async function startTask(ctx: AuthContext, taskId: string) {
  return withAuthTx(ctx, async (tx) => startTaskTx(tx, ctx, taskId));
}

/** Pauses the active timer on a task (closes active work session with reason 'paused'). */
export async function pauseTaskTx(tx: AuthTx, ctx: AuthContext, taskId: string) {
  const task = await tx.task.findUnique({ where: { id: taskId } });
  if (!task) throw httpError('Task not found', 404);
  if (task.assigneeId !== ctx.userId && ctx.role !== 'admin') {
    throw httpError('Unauthorized: task is not assigned to you', 403);
  }
  const now = new Date();
  const openSegments = await tx.taskTimeSegment.findMany({
    where: { taskId, endTime: null, session: { userId: ctx.userId } },
  });
  for (const seg of openSegments) {
    const durationMinutes = Math.floor((now.getTime() - new Date(seg.startTime).getTime()) / 60000);
    await tx.taskTimeSegment.update({
      where: { id: seg.id },
      data: { endTime: now, durationMinutes, status: 'completed' },
    });
  }
  await closeTaskSessionsTx(tx, ctx, taskId, 'paused', task.status, now);
  return { success: true, taskId, status: task.status };
}

export async function pauseTask(ctx: AuthContext, taskId: string) {
  return withAuthTx(ctx, async (tx) => pauseTaskTx(tx, ctx, taskId));
}

// ─── REVIEW WORKFLOW: submit → (approve | request rework) ────────────────────
// Approval is an OUTCOME, not a persisted status: it moves the task to the existing final `completed` status and
// activates the next task (existing sequential rules). Revisions are counted ONLY from explicit rework requests
// (Task.revisionCount + one TaskRevision row each). Resubmission and approval never change the count.

function httpError(message: string, statusCode: number) {
  return Object.assign(new Error(message), { statusCode });
}

/** Reviewer eligibility: firm admin, or the project's team lead. Same rule as before; no new reviewers are introduced. */
function canReviewTask(ctx: AuthContext, task: { project: { teamLeadId: string | null } }) {
  return ctx.role === 'admin' || ctx.role === 'super_admin' || task.project.teamLeadId === ctx.userId;
}

/** Locks the task row and returns it with the project; every review decision starts here so decisions serialize. */
async function lockTaskForReviewDecision(tx: AuthTx, ctx: AuthContext, taskId: string) {
  await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${taskId} FOR UPDATE`;
  const task = await tx.task.findFirst({ where: { id: taskId, firmId: ctx.firmId }, include: { project: true } });
  if (!task) throw httpError('Task not found', 404);
  if (!canReviewTask(ctx, task)) throw httpError('Unauthorized: you are not a reviewer for this task', 403);
  // A reviewer cannot decide their own submission. Admins keep the existing exception so a solo firm is not blocked.
  if (task.assigneeId === ctx.userId && ctx.role !== 'admin' && ctx.role !== 'super_admin') {
    throw httpError('Unauthorized: you cannot review your own submission', 403);
  }
  if (task.status !== 'submitted_for_review' && task.status !== 'review') {
    throw httpError('Task is not awaiting review (a decision may already have been made)', 409);
  }
  return task;
}

/** Closes the review cycle of the latest rework request that was resubmitted and is still undecided. */
async function decideOpenRevisionTx(tx: AuthTx, taskId: string, outcome: 'approved' | 'revision_requested', ctx: AuthContext, now: Date) {
  const open = await tx.taskRevision.findFirst({
    where: { taskId, outcome: 'pending', resubmittedAt: { not: null } },
    orderBy: { revisionNumber: 'desc' },
    select: { id: true },
  });
  if (open) {
    await tx.taskRevision.update({ where: { id: open.id }, data: { outcome, decidedAt: now, decidedById: ctx.userId } });
  }
}

export async function submitTaskForReview(ctx: AuthContext, taskId: string) {
  return withAuthTx(ctx, async (tx) => {
    // Lock order: user work lock (L0) before the task row (same order as start / cancel).
    const preSubmit = await tx.task.findUnique({ where: { id: taskId }, select: { assigneeId: true } });
    await lockUsersForWorkTx(tx, [preSubmit?.assigneeId ?? ctx.userId]);
    await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${taskId} FOR UPDATE`;
    const task = await tx.task.findUnique({ where: { id: taskId } });
    if (!task) throw new Error('Task not found');
    if (task.assigneeId !== ctx.userId && ctx.role !== 'admin') {
      throw new Error('Unauthorized');
    }
    if (!['active', 'todo', 'assigned', 'in_progress', 'revision_requested', 'submitted_for_review', 'review'].includes(task.status)) {
      throw new Error('Task cannot be submitted from current state');
    }
    // Repeated submit requests are a no-op (no duplicate event, no second status change).
    if (task.status === 'submitted_for_review' || task.status === 'review') return task;

    const now = new Date();
    // A resubmission answers the latest rework request that has not been resubmitted yet. The task is normally
    // 'in_progress' again by then (staff resumed work), so this is detected from the revision record, not the status.
    const openRevision = await tx.taskRevision.findFirst({
      where: { taskId, outcome: 'pending', resubmittedAt: null },
      orderBy: { revisionNumber: 'desc' },
      select: { id: true },
    });
    const isResubmission = !!openRevision;

    // ── Close any open TaskTimeSegment for this task by this staff ────────────
    const openSegments = await tx.taskTimeSegment.findMany({
      where: {
        taskId,
        endTime: null,
        session: { userId: ctx.userId }
      }
    });
    for (const seg of openSegments) {
      const durationMinutes = Math.floor(
        (now.getTime() - new Date(seg.startTime).getTime()) / 60000
      );
      await tx.taskTimeSegment.update({
        where: { id: seg.id },
        data: { endTime: now, durationMinutes }
      });
    }

    // Stop active work: persist the end timestamp and duration of every open work session.
    const ended = await closeTaskSessionsTx(tx, ctx, taskId, 'submitted', 'submitted_for_review', now);

    // The first submission time is never overwritten by a resubmission.
    const updatedTask = await tx.task.update({
      where: { id: taskId },
      data: {
        status: 'submitted_for_review',
        firstSubmittedAt: task.firstSubmittedAt ?? now,
        lastSubmittedAt: now,
      }
    });

    if (openRevision) {
      // Stamp the revision cycle being answered. Never touches older cycles.
      await tx.taskRevision.update({ where: { id: openRevision.id }, data: { resubmittedAt: now } });
    }

    await tx.activityLog.create({
      data: {
        firmId: task.firmId,
        userId: ctx.userId,
        projectId: task.projectId,
        entity: 'task',
        entityId: taskId,
        action: isResubmission ? 'resubmitted_for_review' : 'submitted_for_review',
        description: isResubmission ? 'Task resubmitted for review after rework' : 'Task submitted for review',
        metadata: {
          fromStatus: task.status, toStatus: 'submitted_for_review', actorRole: ctx.role,
          revisionCount: task.revisionCount, sessionIds: ended.closedIds, sessionSeconds: ended.closedSeconds,
        }
      }
    });

    return updatedTask;
  });
}

export async function requestTaskRevisionSequence(ctx: AuthContext, taskId: string, remark: string, newDueDate?: Date | null) {
  const feedback = typeof remark === 'string' ? remark.trim() : '';
  if (!feedback) throw httpError('Feedback is required to request rework', 400);
  if (newDueDate && Number.isNaN(newDueDate.getTime())) throw httpError('Invalid due date', 400);

  return withAuthTx(ctx, async (tx) => {
    const task = await lockTaskForReviewDecision(tx, ctx, taskId);
    const now = new Date();
    const revisionNumber = task.revisionCount + 1;
    const parsedNewDue = newDueDate ? toDateTime(newDueDate) : undefined;

    // The previous cycle (if the submission answered one) ends with this decision.
    await decideOpenRevisionTx(tx, taskId, 'revision_requested', ctx, now);

    await tx.taskRevision.create({
      data: {
        firmId: task.firmId, taskId, revisionNumber, reviewerId: ctx.userId, assigneeId: task.assigneeId,
        reason: 'Rework requested', feedback, requestedAt: now, outcome: 'pending',
      },
    });

    await tx.taskReviewCycle.create({
      data: {
        taskId,
        reviewerId: ctx.userId,
        revisionNumber,
        remark: feedback,
        statusRequested: 'revision_requested',
        previousDueDate: task.dueDate,
        requestedDueDate: parsedNewDue ?? null
      }
    });

    const updatedTask = await tx.task.update({
      where: { id: taskId },
      data: {
        status: 'revision_requested',
        revisionCount: revisionNumber,
        ...(parsedNewDue ? { dueDate: parsedNewDue } : {}),
        approvalStatus: 'revision_requested',
        approvalNote: feedback,
        approvedById: ctx.userId
      }
    });

    await tx.activityLog.create({
      data: {
        firmId: task.firmId,
        userId: ctx.userId,
        projectId: task.projectId,
        entity: 'task',
        entityId: taskId,
        action: 'revision_requested',
        description: `Rework requested (revision ${revisionNumber})`,
        metadata: {
          fromStatus: task.status, toStatus: 'revision_requested', actorRole: ctx.role,
          revisionNumber, feedback, assigneeId: task.assigneeId,
        }
      }
    });

    return updatedTask;
  });
}

export async function approveTaskSequence(ctx: AuthContext, taskId: string) {
  return withAuthTx(ctx, async (tx) => {
    const task = await lockTaskForReviewDecision(tx, ctx, taskId);
    const now = new Date();

    await decideOpenRevisionTx(tx, taskId, 'approved', ctx, now);

    await tx.taskReviewCycle.create({
      data: {
        taskId,
        reviewerId: ctx.userId,
        revisionNumber: task.revisionCount, // approval never increments the revision count
        remark: 'Approved',
        statusRequested: 'approved',
        previousDueDate: task.dueDate,
        requestedDueDate: null
      }
    });

    const updatedTask = await tx.task.update({
      where: { id: taskId },
      data: {
        status: 'completed',
        completedAt: now,
        approvedAt: now,
        approvalStatus: 'approved',
        approvalNote: 'Approved',
        approvedById: ctx.userId
      }
    });

    await tx.activityLog.create({
      data: {
        firmId: task.firmId,
        userId: ctx.userId,
        projectId: task.projectId,
        entity: 'task',
        entityId: taskId,
        action: 'approved',
        description: 'Task approved and completed',
        metadata: { fromStatus: task.status, toStatus: 'completed', actorRole: ctx.role, revisionCount: task.revisionCount }
      }
    });

    await activateNextTask(ctx, tx, task.projectId);

    return updatedTask;
  });
}

async function activateNextTask(ctx: AuthContext, tx: any, projectId: string) {
  const stages = await tx.projectStage.findMany({
    where: { projectId, isArchived: false },
    orderBy: { order: 'asc' },
    include: {
      tasks: {
        where: { isArchived: false },
        orderBy: { order: 'asc' }
      }
    }
  });

  let nextTaskToActivate = null;
  let currentActiveStageId = null;

  for (const stage of stages) {
    let stageAllCompleted = true;
    for (const task of stage.tasks) {
      if (task.status !== 'completed' && task.status !== 'cancelled') {
        stageAllCompleted = false;
        if (!nextTaskToActivate) {
          nextTaskToActivate = task;
          currentActiveStageId = stage.id;
        }
      }
    }
    
    if (stageAllCompleted && stage.status !== 'completed') {
       await tx.projectStage.update({
         where: { id: stage.id },
         data: { status: 'completed', actualEndDate: new Date() }
       });
    } else if (!stageAllCompleted && stage.id === currentActiveStageId && stage.status === 'pending') {
       await tx.projectStage.update({
         where: { id: stage.id },
         data: { status: 'in_progress', startDate: new Date() }
       });
    }
  }

  if (nextTaskToActivate && nextTaskToActivate.status === 'future') {
    await tx.task.update({
      where: { id: nextTaskToActivate.id },
      data: { status: 'active' }
    });
    
    // Auto-assign if single staff project
    await applySingleStaffAutoAssignment(tx, projectId, ctx.firmId);
  }
}







// ─── TASK HISTORY & WORK-TIME SUMMARY ────────────────────────────────────────

/**
 * Chronological task history (existing ActivityLog) + work sessions + a timing summary.
 * Authorized: Admin, the project's Team Lead (or a lead who is a project member), the assignee. Tenant scoped.
 * Historical tasks are returned as they are: no start time or session is ever invented for them.
 */
export async function getTaskHistory(ctx: AuthContext, taskId: string) {
  return withAuthTx(ctx, async (tx) => {
    const task = await tx.task.findFirst({
      where: { id: taskId, firmId: ctx.firmId },
      include: { project: { select: { teamLeadId: true, staffMembers: { select: { userId: true, status: true } } } } },
    });
    const isAdmin = ctx.role === 'admin' || ctx.role === 'super_admin' || ctx.role === 'accounts';
    const isLead = ctx.role === 'team_lead' && !!task &&
      (isLeadOfProject(task.project, ctx.userId));
    const isAssignee = ctx.role === 'staff' && !!task && task.assigneeId === ctx.userId;
    // Staff assigned to a post-completion CLIENT REVISION of this task (but not its original assignee) may open it, and
    // see only the client-revision events of the revisions they are/were assigned to (never the original task's history).
    const myRevisionIds = ctx.role === 'staff' && !!task
      ? (await tx.taskClientRevision.findMany({
          where: { firmId: ctx.firmId, taskId, OR: [{ assigneeId: ctx.userId }, { events: { some: { assigneeId: ctx.userId } } }] },
          select: { id: true },
        })).map((r) => r.id)
      : [];
    const revisionOnlyViewer = !isAssignee && myRevisionIds.length > 0;
    if (!task || (!isAdmin && !isLead && !isAssignee && !revisionOnlyViewer)) {
      throw Object.assign(new Error('Task not found'), { statusCode: 404 });
    }

    const [allLogs, sessions, revisionRowsAll] = await Promise.all([
      tx.activityLog.findMany({ where: { firmId: ctx.firmId, entity: 'task', entityId: taskId }, orderBy: { createdAt: 'asc' } }),
      // ORIGINAL task work only: revision work sessions (clientRevisionId set) are reported by the client-revision API, never merged here.
      revisionOnlyViewer ? Promise.resolve([]) : tx.taskWorkSession.findMany({ where: { firmId: ctx.firmId, taskId, clientRevisionId: null }, orderBy: { startedAt: 'asc' } }),
      revisionOnlyViewer ? Promise.resolve([]) : tx.taskRevision.findMany({ where: { firmId: ctx.firmId, taskId }, orderBy: { revisionNumber: 'asc' } }),
    ]);
    const revisionRows = revisionRowsAll;
    // Client-revision events are visible to admins/leads; to staff only for the revisions they were assigned to.
    const seesAllRevisions = isAdmin || isLead;
    const logs = allLogs.filter((l) => {
      if (!l.action.startsWith('client_revision_')) return !revisionOnlyViewer;
      if (seesAllRevisions) return true;
      const rid = (l.metadata as { clientRevisionId?: string } | null)?.clientRevisionId;
      return !!rid && myRevisionIds.includes(rid);
    });
    const userIds = Array.from(new Set([
      ...logs.map((l) => l.userId), ...sessions.map((x) => x.userId), ...sessions.map((x) => x.startedById),
      ...revisionRows.flatMap((r) => [r.reviewerId, r.assigneeId, r.decidedById]),
    ].filter((v): v is string => !!v)));
    const users = userIds.length
      ? await tx.user.findMany({ where: { id: { in: userIds }, firmId: ctx.firmId }, select: { id: true, name: true } })
      : [];
    const nameOf = new Map(users.map((u) => [u.id, u.name]));

    const serverNow = new Date();
    const events = logs.map((l) => {
      const meta = (l.metadata ?? {}) as { fromStatus?: string; toStatus?: string; actorRole?: string; revisionNumber?: number; feedback?: string };
      return {
        id: l.id, action: l.action, description: l.description,
        userId: l.userId, userName: l.userId ? nameOf.get(l.userId) ?? null : null,
        at: l.createdAt, fromStatus: meta.fromStatus ?? null, toStatus: meta.toStatus ?? null,
        actorRole: meta.actorRole ?? null, revisionNumber: meta.revisionNumber ?? null, feedback: meta.feedback ?? null,
      };
    });
    // Template-generated tasks log no per-task 'created' row: show a derived one without writing anything.
    if (!revisionOnlyViewer && !events.some((e) => e.action === 'created')) {
      events.unshift({ id: 'derived-created', action: 'created', description: 'Task created', userId: null, userName: null, at: task.createdAt, fromStatus: null, toStatus: null, actorRole: null, revisionNumber: null, feedback: null });
    }
    events.sort((a, b) => a.at.getTime() - b.at.getTime());

    const sessionRows = sessions.map((x) => ({
      id: x.id, userId: x.userId, userName: nameOf.get(x.userId) ?? null, startedById: x.startedById,
      startedAt: x.startedAt, endedAt: x.endedAt, durationSeconds: x.durationSeconds,
      startEvent: x.startEvent, endReason: x.endReason, open: x.endedAt === null,
    }));
    const closedSeconds = sessions.reduce((n, x) => n + (x.endedAt ? x.durationSeconds ?? 0 : 0), 0);
    const openSeconds = sessions.reduce((n, x) => n + (x.endedAt ? 0 : Math.max(0, Math.round((serverNow.getTime() - x.startedAt.getTime()) / 1000))), 0);
    const last = (actions: string[]) => [...events].reverse().find((e) => actions.includes(e.action))?.at ?? null;

    return {
      taskId,
      status: task.status,
      serverNow,
      events,
      sessions: sessionRows,
      revisionCount: task.revisionCount,
      firstSubmittedAt: task.firstSubmittedAt,
      lastSubmittedAt: task.lastSubmittedAt,
      approvedAt: task.approvedAt,
      revisions: revisionRows.map((r) => ({
        id: r.id, revisionNumber: r.revisionNumber,
        reviewerId: r.reviewerId, reviewerName: nameOf.get(r.reviewerId) ?? null,
        assigneeId: r.assigneeId, assigneeName: r.assigneeId ? nameOf.get(r.assigneeId) ?? null : null,
        reason: r.reason, feedback: r.feedback, requestedAt: r.requestedAt,
        resumedAt: r.resumedAt, resubmittedAt: r.resubmittedAt,
        decidedAt: r.decidedAt, decidedById: r.decidedById, decidedByName: r.decidedById ? nameOf.get(r.decidedById) ?? null : null,
        outcome: r.outcome,
      })),
      summary: {
        assignedAt: last(['assigned', 'reassigned']),
        firstStartedAt: task.startedAt,
        lastResumedAt: sessions.length > 1 ? sessions[sessions.length - 1].startedAt : null,
        submittedAt: task.lastSubmittedAt ?? last(['submitted_for_review', 'resubmitted_for_review']),
        completedAt: task.completedAt,
        sessionCount: sessions.length,
        totalSeconds: closedSeconds + openSeconds,
        closedSeconds,
        hasOpenSession: sessions.some((x) => !x.endedAt),
      },
    };
  });
}


// ─── REVIEW QUEUE & REVISION METRICS ─────────────────────────────────────────

const REVIEW_QUEUE_STATUSES = ['submitted_for_review', 'review'];

function assertReviewerRole(ctx: AuthContext) {
  if (ctx.role !== 'admin' && ctx.role !== 'super_admin' && ctx.role !== 'team_lead') {
    throw httpError('Unauthorized', 403);
  }
}

/** Project scope of a reviewer: admins see the whole firm, team leads only projects they lead. */
function reviewerProjectScope(ctx: AuthContext) {
  return ctx.role === 'team_lead' ? { project: { teamLeadId: ctx.userId } } : {};
}

/**
 * Tasks awaiting a review decision that the caller is authorized to decide.
 * Waiting time is computed from the persisted submission timestamp; for tasks submitted before this feature the
 * last real submission log entry is used, and if none exists it stays null (never invented).
 */
export async function getReviewQueue(ctx: AuthContext) {
  assertReviewerRole(ctx);
  return withAuthTx(ctx, async (tx) => {
    const tasks = await tx.task.findMany({
      where: { firmId: ctx.firmId, isArchived: false, status: { in: REVIEW_QUEUE_STATUSES }, ...reviewerProjectScope(ctx) },
      include: {
        project: { select: { id: true, name: true } },
        stage: { select: { id: true, name: true } },
        assignee: { select: { id: true, name: true } },
        revisions: { orderBy: { revisionNumber: 'desc' }, take: 1 },
      },
    });
    const ids = tasks.map((t) => t.id);
    const logs = ids.length
      ? await tx.activityLog.findMany({
          where: { firmId: ctx.firmId, entity: 'task', entityId: { in: ids }, action: { in: ['submitted_for_review', 'resubmitted_for_review'] } },
          orderBy: { createdAt: 'desc' },
          select: { entityId: true, createdAt: true },
        })
      : [];
    const lastLog = new Map<string, Date>();
    for (const l of logs) if (!lastLog.has(l.entityId)) lastLog.set(l.entityId, l.createdAt);
    const serverNow = new Date();
    const isAdmin = ctx.role === 'admin' || ctx.role === 'super_admin';
    const items = tasks.map((t) => {
      const submittedAt = t.lastSubmittedAt ?? lastLog.get(t.id) ?? null;
      return {
        id: t.id, title: t.title, priority: t.priority, status: t.status, dueDate: t.dueDate,
        project: t.project, stage: t.stage, assignee: t.assignee,
        submittedAt, waitingSeconds: submittedAt ? Math.max(0, Math.round((serverNow.getTime() - submittedAt.getTime()) / 1000)) : null,
        revisionCount: t.revisionCount,
        latestFeedback: t.revisions[0]?.feedback ?? null,
        canDecide: isAdmin || t.assigneeId !== ctx.userId,
      };
    });
    items.sort((a, b) => (a.submittedAt?.getTime() ?? Infinity) - (b.submittedAt?.getTime() ?? Infinity));
    return { serverNow, items };
  });
}

/** Revision / review metrics from persisted TaskRevision rows and tasks only. Same scope as the review queue. */
export async function getRevisionMetrics(ctx: AuthContext) {
  assertReviewerRole(ctx);
  return withAuthTx(ctx, async (tx) => {
    const scope = reviewerProjectScope(ctx);
    const base = { firmId: ctx.firmId, isArchived: false, ...scope };
    const [totalRevisions, awaitingRework, multi, completedTracked, top, pending] = await Promise.all([
      tx.taskRevision.count({ where: { firmId: ctx.firmId, task: { isArchived: false, ...scope } } }),
      tx.task.count({ where: { ...base, status: 'revision_requested' } }),
      tx.task.count({ where: { ...base, revisionCount: { gte: 2 } } }),
      // Only completed tasks that went through the tracked submission flow; older tasks have no revision data.
      tx.task.findMany({ where: { ...base, status: 'completed', firstSubmittedAt: { not: null } }, select: { revisionCount: true } }),
      tx.task.findMany({
        where: { ...base, revisionCount: { gt: 0 } }, orderBy: { revisionCount: 'desc' }, take: 5,
        select: { id: true, title: true, revisionCount: true, project: { select: { id: true, name: true } } },
      }),
      tx.task.count({ where: { ...base, status: { in: REVIEW_QUEUE_STATUSES } } }),
    ]);
    const avgRevisionsPerCompleted = completedTracked.length
      ? completedTracked.reduce((n, t) => n + t.revisionCount, 0) / completedTracked.length : null;
    return {
      totalRevisions, awaitingRework, tasksWithMultipleRevisions: multi, pendingReviews: pending,
      avgRevisionsPerCompleted, completedTrackedCount: completedTracked.length, topRevised: top,
    };
  });
}


// ─── PROJECT WORK TIME ───────────────────────────────────────────────────────
/**
 * Total tracked work time of a project and the per-person breakdown: the sum of every task work session of its tasks (the
 * same TaskWorkSession data the per-task history uses). Closed sessions use their stored duration; a still-open session counts
 * up to now, EXCEPT a stale / ambiguous open session, which credits nothing until it is resolved (same rule as the staff
 * workspace and every other work-time view, via work-time.service). Work on post-completion client revisions is reported
 * separately and included in the total.
 * byUser lists everyone who logged time PLUS every current member and the team lead with 0 s, so "who has not worked here" is
 * visible; its seconds add up to totalSeconds exactly.
 * Authorized: Admin / Accounts, and Team Leads who lead or belong to the project. Staff get 403. Tenant scoped.
 */
export async function getProjectWorkTime(ctx: AuthContext, projectId: string) {
  return withAuthTx(ctx, async (tx) => {
    const isAdmin = ctx.role === "admin" || ctx.role === "super_admin" || ctx.role === "accounts";
    const isLeadRole = ctx.role === "team_lead";
    if (!isAdmin && !isLeadRole) throw Object.assign(new Error("Forbidden"), { statusCode: 403 });

    const project = await tx.project.findFirst({
      where: { id: projectId, firmId: ctx.firmId },
      select: { id: true, teamLeadId: true, staffMembers: { select: { userId: true, status: true } } },
    });
    if (!project) throw Object.assign(new Error("Project not found"), { statusCode: 404 });
    if (isLeadRole && !isLeadOfProject(project, ctx.userId)) {
      throw Object.assign(new Error("Project not found"), { statusCode: 404 });
    }

    const sessions = await tx.taskWorkSession.findMany({
      where: { firmId: ctx.firmId, task: { projectId } },
      select: { id: true, firmId: true, taskId: true, userId: true, startedAt: true, endedAt: true, durationSeconds: true, clientRevisionId: true },
    });
    const staleIds = await staleOpenSessionIds(tx, ctx, sessions);
    const now = Date.now();
    let taskSeconds = 0;
    let revisionSeconds = 0;
    const taskIds = new Set<string>();
    const perUser = new Map<string, number>();
    for (const s of sessions) {
      const secs = creditedSeconds(s, staleIds, now);
      if (s.clientRevisionId) revisionSeconds += secs; else taskSeconds += secs;
      taskIds.add(s.taskId);
      perUser.set(s.userId, (perUser.get(s.userId) ?? 0) + secs);
    }

    const memberIds = new Set<string>(project.staffMembers.filter((m: { status: string }) => m.status === "active").map((m: { userId: string }) => m.userId));
    if (project.teamLeadId) memberIds.add(project.teamLeadId);
    const everyone = new Set<string>([...perUser.keys(), ...memberIds]);
    const users: { id: string; name: string }[] = await tx.user.findMany({ where: { id: { in: Array.from(everyone) }, firmId: ctx.firmId }, select: { id: true, name: true } });

    return {
      projectId,
      totalSeconds: taskSeconds + revisionSeconds,
      taskSeconds,
      revisionSeconds,
      sessionCount: sessions.length,
      taskCount: taskIds.size,
      // A LIVE timer only: a stale open session is not a running timer.
      hasOpenSession: sessions.some((s) => !s.endedAt && !staleIds.has(s.id)),
      // Stale / ambiguous open sessions left out of every number above (they need a declaration or an Admin resolution).
      ignoredStaleSessions: sessions.filter((s) => !s.endedAt && staleIds.has(s.id)).length,
      byUser: users
        .map((u) => ({ userId: u.id, name: u.name, seconds: perUser.get(u.id) ?? 0, isMember: memberIds.has(u.id) }))
        .sort((a, b) => b.seconds - a.seconds || a.name.localeCompare(b.name)),
      serverNow: new Date(now),
    };
  });
}
