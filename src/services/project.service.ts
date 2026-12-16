import { Prisma } from "@prisma/client";
import { heldStageIdsTx } from "./payment.service";
import { clearProjectInvoicesTx } from "./invoice.service";
import { clearProjectCostsTx } from "./expense.service";
import { clearProjectVariationOrdersTx } from "./variation-order.service";
import { projectProgressFromCounts } from "@/lib/dashboard-stats";
import { leadProjectScope } from "@/lib/lead-scope";
import { cancelScheduledEventsForProjectTx, projectHasEventRecordsTx } from "./event.service";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { PROJECT_COMPLETED_MESSAGE } from "@/lib/project-usage";
import { assertProjectSlotTx, getProjectUsageTx } from "./project-limit.service";
import { claimLeadTx } from "./lead.service";
import { acceptedProposalTx } from "./proposal.service";
import { assertNoStaleOrAmbiguousSessionsTx, closeSpecificWorkSessionTx, closeOpenSessionsTx, assertNoOpenSessionsBlockingRemovalTx } from "@/lib/work-session-coordinator";
import { randomUUID } from "crypto";
import { createManyChunked, createdAtSequence } from "@/lib/batch-writes";
import { seedDefaultCategoriesIfEmpty } from "./category.service";
import { recordFeeChangeTx } from "./payment.service";
import { canViewProjectFinance, redactProjectFinance, redactTemplateFinance, stripProjectFinanceInput } from "@/lib/project-finance";
import { canManageTemplates } from "@/lib/template-permissions";
import {
  CREATE_STATUSES,
  PROJECT_CODE_PREFIX,
  formatProjectCode,
  normalizeContractors,
  normalizeMapsLink,
  normalizeShortText,
  projectCodeSeq,
  type CreateStatus,
} from "@/lib/project-setup";

async function validateTeamLead(tx: any, firmId: string, teamLeadId: string) {
  const lead = await tx.user.findFirst({
    where: { id: teamLeadId, firmId, status: "active", role: "team_lead" }
  });
  if (!lead) throw new Error("Invalid team lead: User must be an active Team Lead in your firm.");
}

async function validateStaffIds(tx: any, firmId: string, staffIds: string[]) {
  if (!staffIds || staffIds.length === 0) return;
  const staff = await tx.user.findMany({
    where: { id: { in: staffIds }, firmId, status: "active", role: "staff" }
  });
  if (staff.length !== staffIds.length) {
    throw new Error("Invalid staff: One or more selected users are not active Staff members in your firm.");
  }
}

async function validateCategory(tx: any, firmId: string, categoryId: string, allowInactive = false) {
  if (!categoryId) {
    throw new Error("Project category is required.");
  }
  const category = await tx.projectCategory.findFirst({
    where: { id: categoryId, firmId }
  });
  if (!category) {
    throw new Error("Invalid project category: Category does not exist in your firm.");
  }
  if (!allowInactive && !category.isActive) {
    throw new Error("Invalid project category: Selected category is inactive and cannot be assigned.");
  }
  return category;
}

import type { AuthContext } from "./auth.service";
import {
  mapTemplateRecord,
  parseDrawingTypes,
  parseFeeStructure,
  parseTaskPriority,
  type CreateTemplateInput,
  type TemplateRecord,
  type TemplateStageInput,
  type UpdateTemplateInput,
} from "@/lib/project-template";
import { applySingleStaffAutoAssignment } from "./task.service";
import type { ProjectTemplate } from "@/lib/store/types";

// â”€â”€ GET all projects for a firm â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
/** The stage fields the project list carries (PERF-01). updatedAt stays: the scope editor sends it back as its concurrency check. */
const PROJECT_LIST_STAGE_SELECT = {
  id: true,
  name: true,
  order: true,
  status: true,
  isClientApprovalRequired: true,
  clientApprovalStatus: true,
  clientApprovedAt: true,
  startDate: true,
  plannedEndDate: true,
  actualEndDate: true,
  isCustom: true,
  updatedAt: true,
} as const;

export async function getProjects(ctx: AuthContext, firmId: string) {
  return withAuthTx(ctx, async tx => {
    let where: any = { firmId };
    if (ctx.role === "team_lead") {
      where.OR = leadProjectScope(ctx.userId).OR;
    } else if (ctx.role === "staff") {
      where.staffMembers = { some: { userId: ctx.userId, status: "active" } };
    }
    const projects = await tx.project.findMany({
      where,
      include: {
        client: {
          select: {
            name: true,
            company: true
          }
        },
        teamLead: {
          select: {
            id: true,
            name: true,
            avatarInitials: true,
            avatarColor: true
          }
        },
        // PERF-01: only what the list and its consumers read. The full stage (description, approval note, ...) comes from the project page.
        staffMembers: {
          select: {
            userId: true,
            status: true,
            user: {
              select: {
                id: true,
                name: true,
                avatarInitials: true,
                avatarColor: true
              }
            }
          }
        },
        stages: {
          where: { isArchived: false },
          orderBy: {
            order: "asc"
          },
          select: PROJECT_LIST_STAGE_SELECT,
        },
        category: {
          select: {
            id: true,
            name: true,
            slug: true,
            isActive: true,
          },
        },
        _count: {
          select: {
            tasks: true
          }
        }
      },
      orderBy: {
        createdAt: "desc"
      }
    });
    // ONE progress definition (dashboard-stats.projectProgressFromCounts): completed / counted tasks of the project, unassigned counted,
    // cancelled + archived not. Counted in SQL for exactly the projects this caller may see (the list is already role-scoped above).
    const ids = projects.map((p) => p.id);
    const grouped = ids.length
      ? await tx.task.groupBy({ by: ["projectId", "status"], where: { firmId, isArchived: false, projectId: { in: ids } }, _count: { _all: true } })
      : [];
    const byProject = new Map<string, Record<string, number>>();
    for (const g of grouped) {
      const m = byProject.get(g.projectId) ?? {};
      m[g.status] = g._count._all;
      byProject.set(g.projectId, m);
    }
    // Project money (value, agreed fee, fee structure) is Admin-only: removed from every other role's rows.
    return projects.map((p) => redactProjectFinance(ctx.role, { ...p, taskStats: projectProgressFromCounts(byProject.get(p.id) ?? {}) }));
  });
}

// â”€â”€ GET a single project â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
export async function getProject(ctx: AuthContext, projectId: string) {
  return withAuthTx(ctx, async (tx) => {
    let where: Prisma.ProjectWhereInput = {
      id: projectId,
      firmId: ctx.firmId,
    };

    if (ctx.role === "admin" || ctx.role === "super_admin" || ctx.role === "accounts") {
      // Admin: firm-scoped access
    } else if (ctx.role === "team_lead") {
      where.OR = leadProjectScope(ctx.userId).OR;
    } else if (ctx.role === "staff") {
      where.staffMembers = { some: { userId: ctx.userId, status: "active" } };
    } else {
      return null;
    }

    const found = await tx.project.findFirst({
      where,
      include: {
        client: true,
        teamLead: {
          select: {
            id: true,
            name: true,
            avatarInitials: true,
            avatarColor: true,
          },
        },
        staffMembers: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                avatarInitials: true,
                avatarColor: true,
                role: true,
              },
            },
          },
        },
        stages: {
          where: { isArchived: false },
          orderBy: {
            order: "asc",
          },
        },
        tasks: {
          where: { isArchived: false },
          include: {
            assignee: {
              select: {
                id: true,
                name: true,
                avatarInitials: true,
                avatarColor: true,
              },
            },
            subtasks: true,
          },
          orderBy: {
            createdAt: "desc",
          },
        },
        activityLogs: {
          where: {
            firmId: ctx.firmId,
          },
          take: 50,
          orderBy: {
            createdAt: "desc",
          },
          include: {
            user: {
              select: {
                id: true,
                name: true,
                avatarInitials: true,
                avatarColor: true,
              },
            },
          },
        },
        category: {
          select: {
            id: true,
            name: true,
            slug: true,
            isActive: true,
            description: true,
          },
        },
        contractors: {
          select: { id: true, name: true, discipline: true },
          orderBy: { createdAt: "asc" },
        },
      },
    });
    if (!found) return redactProjectFinance(ctx.role, found);
    // "Waiting for payment" per stage (no payment, no amount): everybody on the project may know a stage is held back, not why in money terms.
    const held = await heldStageIdsTx(tx, ctx.firmId, { projectIds: [found.id] });
    const withHold = { ...found, stages: found.stages.map((s) => ({ ...s, waitingForPayment: held.has(s.id) })) };
    return redactProjectFinance(ctx.role, withHold);
  });
}

// NOTE: there is intentionally no blank-project creator. Every project is created from a template via
// instantiateProjectFromTemplate (see below).

// ─── PROJECT METADATA HELPERS ──────────────────────────────────────────────
export function extractProjectMeta(desc: string | null | undefined): {
  cleanDescription?: string;
  plotArea?: string;
  projectArea?: string;
  keyConstraints?: string;
  cancellationReason?: string;
  cancelledAt?: string;
  cancelledById?: string;
} {
  if (!desc) return { cleanDescription: undefined, plotArea: undefined, projectArea: undefined, keyConstraints: undefined };
  const match = desc.match(/<!--\s*meta:\s*(\{[\s\S]*?\})\s*-->/);
  if (!match) return { cleanDescription: desc, plotArea: undefined, projectArea: undefined, keyConstraints: undefined };
  try {
    const meta = JSON.parse(match[1]);
    const clean = desc.replace(/<!--\s*meta:\s*\{[\s\S]*?\}\s*-->\s*/, "").trim();
    return {
      cleanDescription: clean || undefined,
      plotArea: meta.plotArea || undefined,
      projectArea: meta.projectArea || undefined,
      keyConstraints: meta.keyConstraints || undefined,
      cancellationReason: meta.cancellationReason || undefined,
      cancelledAt: meta.cancelledAt || undefined,
      cancelledById: meta.cancelledById || undefined,
    };
  } catch {
    return { cleanDescription: desc, plotArea: undefined, projectArea: undefined, keyConstraints: undefined };
  }
}

export { briefWhenNoClean } from "@/lib/project-brief";

export function embedProjectMeta(
  desc: string | null | undefined,
  metaUpdates: {
    plotArea?: string | null;
    projectArea?: string | null;
    keyConstraints?: string | null;
    cancellationReason?: string | null;
    cancelledAt?: string | null;
    cancelledById?: string | null;
  }
): string | null {
  const currentClean = (desc || "").replace(/<!--\s*meta:\s*\{[\s\S]*?\}\s*-->\s*/, "").trim();
  const existingMeta = extractProjectMeta(desc);

  const merged = {
    plotArea:
      metaUpdates.plotArea !== undefined
        ? metaUpdates.plotArea?.trim() || undefined
        : existingMeta.plotArea,
    projectArea:
      metaUpdates.projectArea !== undefined
        ? metaUpdates.projectArea?.trim() || undefined
        : existingMeta.projectArea,
    keyConstraints:
      metaUpdates.keyConstraints !== undefined
        ? metaUpdates.keyConstraints?.trim() || undefined
        : existingMeta.keyConstraints,
    cancellationReason:
      metaUpdates.cancellationReason !== undefined
        ? metaUpdates.cancellationReason?.trim() || undefined
        : existingMeta.cancellationReason,
    cancelledAt:
      metaUpdates.cancelledAt !== undefined
        ? metaUpdates.cancelledAt?.trim() || undefined
        : existingMeta.cancelledAt,
    cancelledById:
      metaUpdates.cancelledById !== undefined
        ? metaUpdates.cancelledById?.trim() || undefined
        : existingMeta.cancelledById,
  };

  const hasMeta = Object.values(merged).some((v) => v !== undefined && v !== "");
  if (!hasMeta) {
    return currentClean || null;
  }

  const cleanObj: Record<string, string> = {};
  if (merged.plotArea) cleanObj.plotArea = merged.plotArea;
  if (merged.projectArea) cleanObj.projectArea = merged.projectArea;
  if (merged.keyConstraints) cleanObj.keyConstraints = merged.keyConstraints;
  if (merged.cancellationReason) cleanObj.cancellationReason = merged.cancellationReason;
  if (merged.cancelledAt) cleanObj.cancelledAt = merged.cancelledAt;
  if (merged.cancelledById) cleanObj.cancelledById = merged.cancelledById;

  const metaStr = `<!-- meta: ${JSON.stringify(cleanObj)} -->`;
  return currentClean ? `${metaStr}\n\n${currentClean}` : metaStr;
}

export const embedPlotArea = (desc: string | null | undefined, plotArea: string | undefined | null) =>
  embedProjectMeta(desc, { plotArea });
export const extractPlotArea = extractProjectMeta;

const conflict = (message: string, code: string, statusCode = 409) => Object.assign(new Error(message), { statusCode, code, safe: true });

/**
 * What a status change needs. Reopening takes a live-project slot; completing makes the project read-only, so nothing may be left
 * running in it; a completed project accepts no other change until it is reopened.
 */
async function assertStatusChangeTx(tx: AuthTx, ctx: AuthContext, project: { id: string; status: string }, next: unknown) {
  if (next === undefined || next === project.status) {
    if (project.status === "completed") throw conflict(PROJECT_COMPLETED_MESSAGE, "PROJECT_COMPLETED");
    return;
  }
  if (next === "cancelled") throw conflict("Use Cancel project, which asks for the reason.", "USE_CANCEL", 400);
  if (next !== "active" && next !== "on_hold" && next !== "completed") throw conflict("Unknown project status.", "INVALID_STATUS", 400);
  if (project.status === "cancelled") throw conflict("A cancelled project cannot be reopened.", "PROJECT_CANCELLED");
  if (next !== "completed") {
    if (project.status === "completed") await assertProjectSlotTx(tx, ctx.firmId);
    return;
  }
  const where = { firmId: ctx.firmId, projectId: project.id, status: "scheduled" };
  const [timers, meetings, visits, revisions] = await Promise.all([
    tx.taskWorkSession.count({ where: { firmId: ctx.firmId, endedAt: null, task: { projectId: project.id } } }),
    tx.meeting.count({ where }),
    tx.siteVisit.count({ where }),
    tx.taskClientRevision.count({ where: { firmId: ctx.firmId, status: { notIn: ["closed", "cancelled"] }, task: { projectId: project.id } } }),
  ]);
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const open = [timers && count(timers, "running task timer"), meetings && count(meetings, "scheduled meeting"), visits && count(visits, "scheduled site visit"), revisions && count(revisions, "open client revision")].filter(Boolean);
  if (open.length) throw conflict(`A completed project is read-only, and this one still has ${open.join(", ")}. Finish or cancel what is open first.`, "PROJECT_HAS_OPEN_WORK");
}

// ─── UPDATE project ──────────────────────────────────────────────────────────
export async function updateProject(ctx: AuthContext, projectId: string, input: Partial<any>) {
  if (ctx.role !== 'admin' && ctx.role !== 'team_lead') throw new Error('Unauthorized');
  // Only Admin may set or change project money (value, agreed fee, fee structure): a Team Lead's attempt is dropped, not an error.
  const data: Partial<any> = stripProjectFinanceInput(ctx.role, input);
  // Plain values only: an object here would be a Prisma nested write into other tables (payments, tasks, the client).
  for (const k of Object.keys(data)) if (data[k] && typeof data[k] === "object" && !Array.isArray(data[k]) && !(data[k] instanceof Date)) delete data[k];
  // Contractors: a list replaces the project's contractors; leaving the key out keeps them. Checked before any write.
  const contractorList = Array.isArray(input.contractors) ? normalizeContractors(input.contractors) : undefined;
  const holdSent = ["statusReason", "statusEffectiveDate", "expectedResumeDate", "statusNote"].some((k) => input[k] !== undefined);
  return withAuthTx(ctx, async (tx) => {
    const existing = await tx.project.findFirst({
      where: {
        id: projectId,
        firmId: ctx.firmId,
      },
      select: {
        id: true,
        teamLeadId: true,
        categoryId: true,
        clientId: true,
        description: true,
        status: true,
        feeAgreed: true,
      },
    });
    if (!existing) {
      throw new Error("Project not found");
    }

    if (ctx.role === "team_lead") {
      if (existing.teamLeadId !== ctx.userId) {
        throw new Error("Unauthorized: Only the designated Team Lead can mutate project metadata");
      }
    }

    await assertStatusChangeTx(tx, ctx, existing, data.status);

    // On-hold details are saved only while the project is (or is being put) on hold, checked like the create form.
    const hold =
      holdSent && (data.status ?? existing.status) === "on_hold"
        ? normalizeSetupInput({
            status: "on_hold",
            statusReason: input.statusReason,
            statusEffectiveDate: input.statusEffectiveDate,
            expectedResumeDate: input.expectedResumeDate,
            statusNote: input.statusNote,
          })
        : null;

    const newFee = data.feeAgreed === undefined ? undefined : Math.round(Number(data.feeAgreed ?? 0) * 100) / 100;
    if (newFee !== undefined && newFee !== Math.round((existing.feeAgreed ?? 0) * 100) / 100) {
      if (!(newFee >= 0 && newFee <= 100_000_000)) throw conflict("The agreed fee is not a valid amount.", "INVALID_FEE", 400);
      await tx.$queryRaw`SELECT "id" FROM "Project" WHERE "id" = ${projectId} FOR UPDATE`; // a schedule may be saved at the same moment
      if (await tx.paymentMilestone.count({ where: { projectId } })) throw conflict("This project has a payment schedule. Change the agreed fee in its Payments tab, together with the schedule.", "FEE_HAS_SCHEDULE");
      await recordFeeChangeTx(tx, ctx, projectId, existing.feeAgreed, newFee, "Changed in the project details");
    }

    if (data.categoryId !== undefined && data.categoryId !== null) {
      if (data.categoryId !== existing.categoryId) {
        await validateCategory(tx, ctx.firmId, data.categoryId, false);
      }
    }

    if (data.teamLeadId) { await validateTeamLead(tx, ctx.firmId, data.teamLeadId); }
    if (data.staffIds && Array.isArray(data.staffIds)) await validateStaffIds(tx, ctx.firmId, data.staffIds);

    // Edit Key Details sends only a name: that corrects the client's own record. A payload with a clientId picks a client (often another one),
    // so it must not rename the client the project had before.
    if (data.clientName && existing.clientId && data.clientId === undefined) {
      await tx.client.update({
        where: { id: existing.clientId },
        data: { name: data.clientName.trim() },
      }).catch(() => {
        // Silently continue if client row not found
      });
    }

    const project = await tx.project.update({
      where: {
        id: projectId,
      },
      data: (() => {
        const plotAreaVal = data.plotArea;
        const projectAreaVal = data.projectArea;
        const keyConstraintsVal = data.keyConstraints;
        const {
          staffIds,
          contractorIds,
          updatedAt,
          plotArea: _plotArea,
          projectArea: _projectArea,
          keyConstraints: _keyConstraints,
          // Handled separately: code is set only on create; contractors and on-hold details are validated above.
          code: _code,
          contractors: _contractors,
          statusReason: _statusReason,
          statusEffectiveDate: _statusEffectiveDate,
          expectedResumeDate: _expectedResumeDate,
          statusNote: _statusNote,
          ...rest
        } = data;
        const updateData = { ...rest };
        if (rest.mapsLink !== undefined) updateData.mapsLink = normalizeMapsLink(rest.mapsLink) ?? null;
        if (rest.floors !== undefined) updateData.floors = normalizeShortText(rest.floors, "Floors", 20) ?? null;
        // Leaving "on hold" clears the hold details so they never describe a project that is no longer paused.
        if (rest.status !== undefined && rest.status !== "on_hold") {
          updateData.statusReason = null;
          updateData.statusEffectiveDate = null;
          updateData.expectedResumeDate = null;
          updateData.statusNote = null;
        }
        if (hold) {
          updateData.statusReason = hold.statusReason ?? null;
          updateData.statusEffectiveDate = hold.statusEffectiveDate ?? null;
          updateData.expectedResumeDate = hold.expectedResumeDate ?? null;
          updateData.statusNote = hold.statusNote ?? null;
        }

        if (
          plotAreaVal !== undefined ||
          projectAreaVal !== undefined ||
          keyConstraintsVal !== undefined ||
          rest.description !== undefined
        ) {
          const baseDesc = rest.description !== undefined ? rest.description : existing.description;
          // A description from a form is plain text: the stored metadata (areas, constraints, the cancellation record) lives
          // only in the existing row, so carry it over for every key this call does not set.
          const prior = extractProjectMeta(existing.description);
          updateData.description = embedProjectMeta(baseDesc, {
            plotArea: plotAreaVal !== undefined ? plotAreaVal : prior.plotArea,
            projectArea: projectAreaVal !== undefined ? projectAreaVal : prior.projectArea,
            keyConstraints: keyConstraintsVal !== undefined ? keyConstraintsVal : prior.keyConstraints,
            cancellationReason: prior.cancellationReason,
            cancelledAt: prior.cancelledAt,
            cancelledById: prior.cancelledById,
          });
        }

        if (updateData.startDate === "" || updateData.startDate === null) {
          updateData.startDate = null;
        } else if (updateData.startDate && typeof updateData.startDate === 'string' && updateData.startDate.length === 10) {
          updateData.startDate = new Date(updateData.startDate + 'T00:00:00.000Z');
        }

        if (updateData.expectedEndDate === "" || updateData.expectedEndDate === null) {
          updateData.expectedEndDate = null;
        } else if (updateData.expectedEndDate && typeof updateData.expectedEndDate === 'string' && updateData.expectedEndDate.length === 10) {
          updateData.expectedEndDate = new Date(updateData.expectedEndDate + 'T00:00:00.000Z');
        }

        if (updateData.actualEndDate === "" || updateData.actualEndDate === null) {
          updateData.actualEndDate = null;
        } else if (updateData.actualEndDate && typeof updateData.actualEndDate === 'string' && updateData.actualEndDate.length === 10) {
          updateData.actualEndDate = new Date(updateData.actualEndDate + 'T00:00:00.000Z');
        }

        return updateData;
      })(),
      include: {
        category: {
          select: {
            id: true,
            name: true,
            slug: true,
            isActive: true,
            description: true,
          },
        },
      },
    });

    if (contractorList) {
      await tx.projectContractor.deleteMany({ where: { projectId, firmId: ctx.firmId } });
      if (contractorList.length) {
        await tx.projectContractor.createMany({
          data: contractorList.map((c) => ({ firmId: ctx.firmId, projectId, name: c.name, discipline: c.discipline, createdById: ctx.userId })),
        });
      }
    }

    if (Array.isArray(data.staffIds)) {
      const existingMembers = await tx.projectStaff.findMany({
        where: { projectId }
      });
      const existingMap = new Map(existingMembers.map((m: any) => [m.userId, m]));

      for (const uid of data.staffIds) {
        const existing = existingMap.get(uid);
        if (existing) {
          if (existing.status !== "active") {
            await tx.projectStaff.update({
              where: { projectId_userId: { projectId, userId: uid } },
              data: { status: "active", deactivatedAt: null }
            });
          }
        } else {
          await tx.projectStaff.create({
            data: {
              projectId,
              userId: uid,
              status: "active",
              assignedAt: new Date(),
              deactivatedAt: null
            }
          });
        }
      }

      for (const em of existingMembers) {
        if (!data.staffIds.includes(em.userId) && em.status === "active") {
          // D1 (Option B): ANY open work session of this member on the project blocks the removal (409, nothing closed).
          // Same lock-protected guard as removeStaffFromProject, so both removal paths behave identically.
          await assertNoOpenSessionsBlockingRemovalTx(tx, ctx, { projectId, userId: em.userId });

          await tx.projectStaff.update({
            where: { projectId_userId: { projectId, userId: em.userId } },
            data: { status: "inactive", deactivatedAt: new Date() }
          });
        }
      }

      await applySingleStaffAutoAssignment(tx, projectId, ctx.firmId);
    }

    let actionDesc = `Project "${project.name}" was updated`;
    if (data.status) {
      actionDesc = `Project status set to "${data.status}"`;
    }
    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        projectId: project.id,
        entity: "project",
        entityId: project.id,
        action: "updated",
        description: actionDesc,
      },
    });

    return redactProjectFinance(ctx.role, project);
  });
}

//── ADD staff to project ──────────────────────────────────────────────────
export async function addStaffToProject(ctx: AuthContext, projectId: string, userId: string) {
  if (ctx.role !== "admin" && ctx.role !== "team_lead") {
    throw new Error("Unauthorized: Only Admin or Team Lead can add project members");
  }
  return withAuthTx(ctx, async (tx) => {
    if (ctx.role === "team_lead") {
      const prj = await tx.project.findFirst({ where: { id: projectId, firmId: ctx.firmId } });
      if (prj?.teamLeadId !== ctx.userId) {
        throw new Error("Unauthorized: You do not lead this project");
      }
    }
    await validateStaffIds(tx, ctx.firmId, [userId]);
    const targetUser = await tx.user.findFirst({ where: { id: userId, firmId: ctx.firmId } });
    if (!targetUser || targetUser.status !== "active") {
      throw new Error("Cannot add inactive user to project: User firm account must be active");
    }

    const res = await tx.projectStaff.upsert({
      where: {
        projectId_userId: {
          projectId,
          userId,
        },
      },
      create: {
        projectId,
        userId,
        status: "active",
        assignedAt: new Date(),
        deactivatedAt: null,
      },
      update: {
        status: "active",
        deactivatedAt: null,
      },
    });

    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        projectId,
        entity: "project_staff",
        entityId: userId,
        action: "project_membership_added",
        description: `Added user ${targetUser.name || userId} to project`,
      },
    });

    await applySingleStaffAutoAssignment(tx, projectId, ctx.firmId);
    return res;
  });
}

// ── REMOVE (deactivate) staff from project ────────────────────────────────
export async function removeStaffFromProject(ctx: AuthContext, projectId: string, userId: string) {
  if (ctx.role !== "admin" && ctx.role !== "team_lead") {
    throw new Error("Unauthorized: Only Admin or Team Lead can deactivate project members");
  }
  return withAuthTx(ctx, async (tx) => {
    if (ctx.role === "team_lead") {
      const prj = await tx.project.findFirst({ where: { id: projectId, firmId: ctx.firmId } });
      if (prj?.teamLeadId !== ctx.userId) {
        throw new Error("Unauthorized: You do not lead this project");
      }
    }

    const existing = await tx.projectStaff.findUnique({
      where: {
        projectId_userId: {
          projectId,
          userId,
        },
      },
    });
    if (!existing) {
      throw new Error("Project membership not found");
    }

    // D1 (final decision, Option B): ANY open work session (live or stale) of this member on the project BLOCKS the removal
    // with a 409. Nothing is closed and no history is altered: the member must stop their own timer first.
    // (Project cancellation and user deactivation keep their separate approved close-at-server-time rules.)
    await assertNoOpenSessionsBlockingRemovalTx(tx, ctx, { projectId, userId });

    // Soft-deactivate membership without physical deletion
    const res = await tx.projectStaff.update({
      where: {
        projectId_userId: {
          projectId,
          userId,
        },
      },
      data: {
        status: "inactive",
        deactivatedAt: new Date(),
      },
    });

    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        projectId,
        entity: "project_staff",
        entityId: userId,
        action: "project_membership_deactivated",
        description: `Deactivated project membership for user ${userId}`,
      },
    });

    await applySingleStaffAutoAssignment(tx, projectId, ctx.firmId);
    return res;
  });
}

// ── REACTIVATE staff in project ───────────────────────────────────────────
export async function reactivateStaffInProject(ctx: AuthContext, projectId: string, userId: string) {
  if (ctx.role !== "admin" && ctx.role !== "team_lead") {
    throw new Error("Unauthorized: Only Admin or Team Lead can reactivate project members");
  }
  return withAuthTx(ctx, async (tx) => {
    if (ctx.role === "team_lead") {
      const prj = await tx.project.findFirst({ where: { id: projectId, firmId: ctx.firmId } });
      if (prj?.teamLeadId !== ctx.userId) {
        throw new Error("Unauthorized: You do not lead this project");
      }
    }

    // Effective Participation Rule: Firm account must be active!
    const targetUser = await tx.user.findFirst({ where: { id: userId, firmId: ctx.firmId } });
    if (!targetUser) {
      throw new Error("Staff member not found in firm");
    }
    if (targetUser.status !== "active") {
      throw new Error("Cannot reactivate project membership: User firm account is inactive/deactivated");
    }

    const res = await tx.projectStaff.upsert({
      where: {
        projectId_userId: {
          projectId,
          userId,
        },
      },
      create: {
        projectId,
        userId,
        status: "active",
        assignedAt: new Date(),
        deactivatedAt: null,
      },
      update: {
        status: "active",
        deactivatedAt: null,
      },
    });

    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        projectId,
        entity: "project_staff",
        entityId: userId,
        action: "project_membership_reactivated",
        description: `Reactivated project membership for user ${targetUser.name || userId}`,
      },
    });

    await applySingleStaffAutoAssignment(tx, projectId, ctx.firmId);
    return res;
  });
}

// ─── PROJECT SCOPE AUTHORIZATION HELPER ────────────────────────────────────
async function verifyProjectScopeAccess(tx: any, projectId: string, ctx: AuthContext) {
  if (ctx.role !== "admin" && ctx.role !== "team_lead") {
    throw new Error("Unauthorized: Only Admin or designated Team Lead can modify project scope");
  }

  const project = await tx.project.findFirst({
    where: { id: projectId, firmId: ctx.firmId },
    select: { id: true, firmId: true, teamLeadId: true, name: true },
  });
  if (!project) throw new Error("Project not found");

  if (ctx.role === "team_lead" && project.teamLeadId !== ctx.userId) {
    throw new Error("Unauthorized: Only the designated Team Lead can modify scope for this project");
  }

  return project;
}

// ─── GET PROJECT STAGES ───────────────────────────────────────────────────
export async function getProjectStages(ctx: AuthContext, projectId: string) {
  return withAuthTx(ctx, async (tx) => {
    let where: Prisma.ProjectWhereInput = {
      id: projectId,
      firmId: ctx.firmId,
    };

    if (ctx.role === "admin" || ctx.role === "super_admin" || ctx.role === "accounts") {
      // Admin: firm-scoped access
    } else if (ctx.role === "team_lead") {
      where.OR = leadProjectScope(ctx.userId).OR;
    } else if (ctx.role === "staff") {
      where.staffMembers = { some: { userId: ctx.userId, status: "active" } };
    } else {
      throw new Error("Project not found");
    }

    const project = await tx.project.findFirst({
      where,
      select: { id: true },
    });
    // ISO-02: the same 404 as every other project sub-route, never an empty list, for a project this caller cannot see.
    if (!project) throw new Error("Project not found");

    return tx.projectStage.findMany({
      where: {
        projectId,
        isArchived: false,
      },
      orderBy: {
        order: "asc",
      },
    });
  });
}

// ─── CREATE PROJECT STAGE ───────────────────────────────────────────────────
export async function createProjectStage(ctx: AuthContext, data: {
  projectId: string;
  name: string;
  order?: number;
  description?: string;
  isClientApprovalRequired?: boolean;
  plannedEndDate?: Date;
}) {
  return withAuthTx(ctx, async (tx) => {
    const project = await verifyProjectScopeAccess(tx, data.projectId, ctx);

    let stageOrder = data.order;
    if (stageOrder === undefined || stageOrder === null) {
      const maxOrderStage = await tx.projectStage.findFirst({
        where: { projectId: data.projectId, isArchived: false },
        orderBy: { order: "desc" },
        select: { order: true },
      });
      stageOrder = (maxOrderStage?.order ?? 0) + 1;
    }

    const stage = await tx.projectStage.create({
      data: {
        projectId: data.projectId,
        name: data.name.trim(),
        order: stageOrder,
        description: data.description,
        isClientApprovalRequired: data.isClientApprovalRequired ?? false,
        plannedEndDate: data.plannedEndDate,
        isCustom: true,
      },
    });

    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        projectId: project.id,
        entity: "stage",
        entityId: stage.id,
        action: "created",
        description: `Stage "${stage.name}" created`,
      },
    });

    return stage;
  });
}

// ─── UPDATE PROJECT STAGE ───────────────────────────────────────────────────
export async function updateProjectStage(
  ctx: AuthContext,
  stageId: string,
  data: {
    name?: string;
    description?: string;
    order?: number;
    isClientApprovalRequired?: boolean;
    expectedUpdatedAt?: string | Date;
  }
) {
  return withAuthTx(ctx, async (tx) => {
    const existing = await tx.projectStage.findFirst({
      where: { id: stageId },
      include: { project: { select: { id: true, firmId: true, teamLeadId: true } } },
    });
    if (!existing || existing.project.firmId !== ctx.firmId) {
      throw new Error("Stage not found");
    }

    await verifyProjectScopeAccess(tx, existing.projectId, ctx);

    // Optimistic concurrency check
    if (data.expectedUpdatedAt) {
      const expectedTime = new Date(data.expectedUpdatedAt).getTime();
      const actualTime = new Date(existing.updatedAt).getTime();
      if (!Number.isNaN(expectedTime) && actualTime > expectedTime) {
        throw new Error("Conflict: Stage was updated by another user. Please refresh.");
      }
    }

    const updateData: any = {};
    if (data.name !== undefined) updateData.name = data.name.trim();
    if (data.description !== undefined) updateData.description = data.description;
    if (data.order !== undefined) updateData.order = data.order;
    if (data.isClientApprovalRequired !== undefined) updateData.isClientApprovalRequired = data.isClientApprovalRequired;

    const updated = await tx.projectStage.update({
      where: { id: stageId },
      data: updateData,
    });

    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        projectId: existing.projectId,
        entity: "stage",
        entityId: stageId,
        action: "updated",
        description: `Stage "${updated.name}" updated`,
      },
    });

    return updated;
  });
}

// ─── REORDER PROJECT STAGES ─────────────────────────────────────────────────
export async function reorderProjectStages(ctx: AuthContext, projectId: string, orderedStageIds: string[]) {
  if (!orderedStageIds || orderedStageIds.length === 0) {
    throw new Error("orderedStageIds must be a non-empty array");
  }

  return withAuthTx(ctx, async (tx) => {
    await verifyProjectScopeAccess(tx, projectId, ctx);

    const stages = await tx.projectStage.findMany({
      where: { id: { in: orderedStageIds }, projectId, isArchived: false },
      select: { id: true },
    });
    if (stages.length !== orderedStageIds.length) {
      throw new Error("Invalid stage list: one or more stages do not belong to this project");
    }

    // Perf audit C6.3: ONE statement instead of 2n sequential updates (12 stages = 29 round trips). The old
    // temporary-offset pass is not needed: ProjectStage.order has no unique constraint. Rows are locked in id order
    // (no deadlock between concurrent reorders) and updatedAt keeps rising with the new order, as before.
    const orders = orderedStageIds.map((_, i) => i + 1);
    await tx.$executeRaw`
      WITH locked AS (
        SELECT id FROM "ProjectStage"
        WHERE id = ANY(${orderedStageIds}::text[]) AND "projectId" = ${projectId} AND "isArchived" = false
        ORDER BY id FOR UPDATE
      )
      UPDATE "ProjectStage" t
      SET "order" = v.ord, "updatedAt" = (clock_timestamp() AT TIME ZONE 'UTC') + (v.ord * interval '1 millisecond')
      FROM unnest(${orderedStageIds}::text[], ${orders}::int[]) AS v(id, ord)
      WHERE t.id = v.id AND t.id IN (SELECT id FROM locked)`;

    return tx.projectStage.findMany({ where: { id: { in: orderedStageIds } }, orderBy: { order: "asc" } });
  });
}

// ─── ARCHIVE PROJECT STAGE ──────────────────────────────────────────────────
export async function archiveProjectStage(ctx: AuthContext, stageId: string) {
  return withAuthTx(ctx, async (tx) => {
    const existing = await tx.projectStage.findFirst({
      where: { id: stageId },
      include: {
        project: { select: { id: true, firmId: true, teamLeadId: true } },
      },
    });
    if (!existing || existing.project.firmId !== ctx.firmId) {
      throw new Error("Stage not found");
    }

    await verifyProjectScopeAccess(tx, existing.projectId, ctx);

    if (existing.isArchived) return existing;

    // Inspect stage tasks and guard against stale/ambiguous work sessions (Decision D3)
    const stageTasks = await tx.task.findMany({ where: { stageId, isArchived: false }, select: { id: true } });
    for (const t of stageTasks) {
      const { activeSessions } = await assertNoStaleOrAmbiguousSessionsTx(tx, ctx, { taskId: t.id });
      const now = new Date();
      for (const sess of activeSessions) {
        await closeSpecificWorkSessionTx(tx, ctx, sess.id, { endReason: "stage_archived", now });
      }
    }

    // Archive all active/unarchived tasks in this stage
    await tx.task.updateMany({
      where: { stageId, isArchived: false },
      data: { isArchived: true, archivedAt: new Date() },
    });

    const archivedStage = await tx.projectStage.update({
      where: { id: stageId },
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
        entity: "stage",
        entityId: stageId,
        action: "archived",
        description: `Stage "${existing.name}" archived`,
      },
    });

    return archivedStage;
  });
}

// ─── DELETE PROJECT STAGE (HARD DELETE IF SAFE) ─────────────────────────────
export async function deleteProjectStage(ctx: AuthContext, stageId: string) {
  return withAuthTx(ctx, async (tx) => {
    const existing = await tx.projectStage.findFirst({
      where: { id: stageId },
      include: {
        project: { select: { id: true, firmId: true, teamLeadId: true } },
        tasks: {
          include: {
            reviewCycles: { select: { id: true }, take: 1 },
            assignmentOverrides: { select: { id: true }, take: 1 },
          },
        },
      },
    });
    if (!existing || existing.project.firmId !== ctx.firmId) {
      throw new Error("Stage not found");
    }

    await verifyProjectScopeAccess(tx, existing.projectId, ctx);

    // Safety checks against deleting stages with history
    if (existing.status === "completed") {
      throw new Error("Cannot hard-delete a completed stage; archive it instead.");
    }

    // Perf audit C6.4: which tasks have logged time, in ONE query (was one findFirst per task). The per-task checks
    // below keep their original order, so the first offending task still determines the error message.
    const taskIdsWithTime = new Set<string>(
      existing.tasks.length === 0
        ? []
        : (
            await tx.taskTimeSegment.findMany({
              where: { taskId: { in: existing.tasks.map((t) => t.id) } },
              select: { taskId: true },
              distinct: ["taskId"],
            })
          ).map((r) => r.taskId)
    );

    for (const task of existing.tasks) {
      if (task.status !== "future" && task.status !== "todo") {
        throw new Error(`Cannot hard-delete stage containing task in status '${task.status}'; archive it instead.`);
      }
      if (task.reviewCycles.length > 0 || task.assignmentOverrides.length > 0) {
        throw new Error("Cannot hard-delete stage containing tasks with review or assignment history; archive it instead.");
      }
      if (taskIdsWithTime.has(task.id)) {
        throw new Error("Cannot hard-delete stage containing tasks with logged time segments; archive it instead.");
      }

      const hasWorkSessions = await tx.taskWorkSession.findFirst({
        where: { taskId: task.id },
        select: { id: true },
      });
      if (hasWorkSessions) {
        throw new Error("Cannot hard-delete stage containing tasks with recorded work session history; archive it instead.");
      }
    }

    // Cascade delete subtasks and unstarted tasks (perf audit C6.4: two statements for all tasks, not two per task)
    if (existing.tasks.length > 0) {
      const taskIds = existing.tasks.map((t) => t.id);
      await tx.subtask.deleteMany({ where: { taskId: { in: taskIds } } });
      await tx.task.deleteMany({ where: { id: { in: taskIds } } });
    }

    await tx.projectStage.delete({ where: { id: stageId } });

    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        projectId: existing.projectId,
        entity: "stage",
        entityId: stageId,
        action: "deleted",
        description: `Stage "${existing.name}" deleted`,
      },
    });

    return { success: true, deleted: true };
  });
}

// ─── SAVE PROJECT AS TEMPLATE ───────────────────────────────────────────────
export async function saveProjectAsTemplate(
  ctx: AuthContext,
  projectId: string,
  options: {
    templateName: string;
    description?: string;
    feeStructure?: string;
    defaultFileRequestWindowDays?: number;
    isDefault?: boolean;
  }
): Promise<ProjectTemplate> {
  if (ctx.role !== "admin" && ctx.role !== "team_lead") {
    throw new Error("Unauthorized: Only Admin or designated Team Lead can save project scope as template");
  }
  if (!options.templateName?.trim()) {
    throw new Error("Template name is required");
  }

  return withAuthTx(ctx, async (tx) => {
    const project = await verifyProjectScopeAccess(tx, projectId, ctx);

    const fullProject = await tx.project.findFirst({
      where: { id: projectId, firmId: ctx.firmId },
      include: {
        stages: {
          where: { isArchived: false },
          orderBy: { order: "asc" },
          include: {
            tasks: {
              where: { isArchived: false },
              orderBy: { order: "asc" },
              include: {
                subtasks: {
                  orderBy: { createdAt: "asc" },
                },
              },
            },
          },
        },
      },
    });
    if (!fullProject) throw new Error("Project not found");

    const templateStages: TemplateStageInput[] = fullProject.stages.map((stage) => {
      let defaultDurationDays = 7;
      if (stage.startDate && stage.plannedEndDate) {
        const diffMs = new Date(stage.plannedEndDate).getTime() - new Date(stage.startDate).getTime();
        const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
        if (diffDays > 0) defaultDurationDays = diffDays;
      }

      return {
        name: stage.name,
        order: stage.order,
        defaultDurationDays,
        description: stage.description ?? undefined,
        isClientApprovalRequired: stage.isClientApprovalRequired,
        tasks: stage.tasks.map((task) => {
          let priority = "normal";
          if (task.priority === "high" || task.priority === "urgent") priority = "high";
          else if (task.priority === "low") priority = "low";

          return {
            title: task.title,
            description: task.description ?? undefined,
            order: task.order,
            priority,
            subtasks: task.subtasks.map((st, sIdx) => ({
              title: st.title,
              order: sIdx + 1,
            })),
          };
        }),
      };
    });

    const createdTemplate = await tx.projectTemplate.create({
      data: {
        firmId: ctx.firmId,
        name: options.templateName.trim(),
        description: options.description ?? fullProject.description,
        // A Team Lead saving a template never reads or copies the project's fee structure (Admin-only): the template gets the default.
        feeStructure: canViewProjectFinance(ctx.role) ? parseFeeStructure(options.feeStructure ?? fullProject.feeStructure ?? "per_stage") : parseFeeStructure("per_stage"),
        defaultFileRequestWindowDays: options.defaultFileRequestWindowDays ?? fullProject.fileRequestWindowDays ?? 7,
        isDefault: options.isDefault ?? false,
        stages: {
          create: nestedStageCreate(templateStages),
        },
      },
      include: templateInclude,
    });

    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        projectId: fullProject.id,
        entity: "project_template",
        entityId: createdTemplate.id,
        action: "created",
        description: `New master template "${createdTemplate.name}" created from project "${fullProject.name}"`,
      },
    });

    return redactTemplateFinance(ctx.role, mapTemplateRecord(toTemplateRecord(createdTemplate)));
  });
}

//â”€â”€ UPDATE stage status â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
export async function updateStageStatus(ctx: AuthContext, stageId: string, status: string, firmId: string, userId?: string) {
  return withAuthTx(ctx, async tx => {
    const stage = await tx.projectStage.update({
      where: {
        id: stageId
      },
      data: {
        status,
        actualEndDate: status === "completed" ? new Date() : undefined
      },
      include: {
        project: true
      }
    });
    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId,
        projectId: stage.projectId,
        entity: "stage",
        entityId: stageId,
        action: "status_changed",
        description: `Stage "${stage.name}" moved to ${status}`
      }
    });
    return stage;
  });
}

// â”€â”€â”€ INSTANTIATE PROJECT FROM TEMPLATE â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
/** Validate the optional "Complete setup" inputs of a new project. Throws a plain Error with a user-facing message. */
function normalizeSetupInput(data: {
  mapsLink?: unknown;
  floors?: unknown;
  status?: unknown;
  statusReason?: unknown;
  statusEffectiveDate?: unknown;
  expectedResumeDate?: unknown;
  statusNote?: unknown;
  contractors?: unknown;
}) {
  const status = data.status === undefined || data.status === null || data.status === "" ? "active" : data.status;
  if (!CREATE_STATUSES.includes(status as CreateStatus)) {
    throw new Error("A new project can only be created as Active or On hold.");
  }
  const parseDay = (v: unknown, label: string): Date | undefined => {
    if (v === undefined || v === null || v === "") return undefined;
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(v)) throw new Error(`${label} must be a date.`);
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) throw new Error(`${label} must be a date.`);
    return d;
  };
  const out = {
    status: status as CreateStatus,
    mapsLink: normalizeMapsLink(data.mapsLink),
    floors: normalizeShortText(data.floors, "Floors", 20),
    contractors: normalizeContractors(data.contractors),
    statusReason: undefined as string | undefined,
    statusEffectiveDate: undefined as Date | undefined,
    expectedResumeDate: undefined as Date | undefined,
    statusNote: undefined as string | undefined,
  };
  if (out.status === "on_hold") {
    out.statusReason = normalizeShortText(data.statusReason, "Reason", 120);
    if (!out.statusReason) throw new Error("Choose a reason for putting the project on hold.");
    out.statusEffectiveDate = parseDay(data.statusEffectiveDate, "Effective date") ?? new Date();
    out.expectedResumeDate = parseDay(data.expectedResumeDate, "Expected resume date");
    if (out.expectedResumeDate && out.expectedResumeDate < out.statusEffectiveDate) {
      throw new Error("Expected resume date cannot be before the effective date.");
    }
    out.statusNote = normalizeShortText(data.statusNote, "Note", 500);
  }
  return out;
}

/** Next free ARC-<year>-<nnn> for the firm. Serialised per firm with a transaction-scoped advisory lock. */
async function allocateProjectCodeTx(tx: any, firmId: string): Promise<string> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${"project_code:" + firmId}))::text AS locked`;
  return peekNextProjectCodeTx(tx, firmId);
}

async function peekNextProjectCodeTx(tx: any, firmId: string): Promise<string> {
  const year = new Date().getFullYear();
  const rows: { code: string | null }[] = await tx.project.findMany({
    where: { firmId, code: { startsWith: `${PROJECT_CODE_PREFIX}-${year}-` } },
    select: { code: true },
  });
  const max = rows.reduce((m, r) => Math.max(m, projectCodeSeq(r.code, year)), 0);
  return formatProjectCode(year, max + 1);
}

/**
 * Everything the New project form needs besides the lists it already loads: the code the next project will most
 * likely get (a preview; the real one is assigned on create), live-project counts per person for the workload
 * badges, and the caller's saved draft.
 */
export async function getProjectSetupContext(ctx: AuthContext) {
  if (ctx.role !== "admin" && ctx.role !== "team_lead") {
    throw Object.assign(new Error("Forbidden: Only Admin and Team Lead can create projects"), { statusCode: 403 });
  }
  return withAuthTx(ctx, async (tx) => {
    const nextCode = await peekNextProjectCodeTx(tx, ctx.firmId);
    const usage = await getProjectUsageTx(tx, ctx.firmId);
    const live = await tx.project.findMany({
      where: { firmId: ctx.firmId, status: "active" },
      select: { teamLeadId: true, staffMembers: { where: { status: "active" }, select: { userId: true } } },
    });
    const workload: Record<string, number> = {};
    for (const p of live) {
      const people = new Set<string>(p.staffMembers.map((s: { userId: string }) => s.userId));
      if (p.teamLeadId) people.add(p.teamLeadId);
      for (const id of people) workload[id] = (workload[id] ?? 0) + 1;
    }
    const draft = await tx.projectDraft.findFirst({
      where: { firmId: ctx.firmId, userId: ctx.userId },
      select: { data: true, updatedAt: true },
    });
    return { nextCode, usage, workload, draft: draft ? { data: draft.data, updatedAt: draft.updatedAt.toISOString() } : null };
  });
}

/** Save (replace) the caller's New project draft. */
export async function saveProjectDraft(ctx: AuthContext, data: unknown) {
  if (ctx.role !== "admin" && ctx.role !== "team_lead") {
    throw Object.assign(new Error("Forbidden: Only Admin and Team Lead can create projects"), { statusCode: 403 });
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw Object.assign(new Error("Draft must be an object"), { statusCode: 400 });
  }
  if (JSON.stringify(data).length > 60_000) {
    throw Object.assign(new Error("Draft is too large"), { statusCode: 400 });
  }
  return withAuthTx(ctx, async (tx) => {
    const saved = await tx.projectDraft.upsert({
      where: { firmId_userId: { firmId: ctx.firmId, userId: ctx.userId } },
      create: { firmId: ctx.firmId, userId: ctx.userId, data: data as Prisma.InputJsonValue },
      update: { data: data as Prisma.InputJsonValue },
      select: { updatedAt: true },
    });
    return { updatedAt: saved.updatedAt.toISOString() };
  });
}

/** Discard the caller's New project draft (no-op when there is none). */
export async function deleteProjectDraft(ctx: AuthContext) {
  return withAuthTx(ctx, async (tx) => {
    await tx.projectDraft.deleteMany({ where: { firmId: ctx.firmId, userId: ctx.userId } });
    return { ok: true };
  });
}

/** Two creates with the same name, client and template inside this window are one project (a double submit), not two. */
const DUPLICATE_PROJECT_WINDOW_MS = 20_000;

export async function instantiateProjectFromTemplate(ctx: AuthContext, data: {
  templateId: string;
  name: string;
  categoryId?: string;
  clientId?: string;
  clientName?: string;
  teamLeadId?: string;
  staffIds?: string[];
  location?: string;
  description?: string;
  plotArea?: string;
  projectArea?: string;
  keyConstraints?: string;
  startDate?: Date | string;
  expectedEndDate?: Date | string;
  feeAgreed?: number;
  projectValue?: number;
  mapsLink?: string;
  floors?: string;
  status?: string;
  statusReason?: string;
  statusEffectiveDate?: string;
  expectedResumeDate?: string;
  statusNote?: string;
  contractors?: { name: string; discipline: string }[];
  /** The won lead this project comes from (lead.service claimLeadTx). */
  leadId?: string;
}) {
  if (ctx.role !== "admin" && ctx.role !== "team_lead") {
    throw Object.assign(new Error("Forbidden: Only Admin and Team Lead can create projects"), { statusCode: 403 });
  }
  const bad = (msg: string) => Object.assign(new Error(msg), { statusCode: 400 });
  // "Complete setup" fields (all optional; validated before the transaction opens).
  let setup: ReturnType<typeof normalizeSetupInput>;
  try {
    setup = normalizeSetupInput(data);
  } catch (e: any) {
    throw bad(e?.message || "Invalid project setup details");
  }
  // Every new project must come from a template. This is the single creation path, so it is enforced here
  // (not only in the UI): the id must be a non-empty string, and the template must exist, belong to this firm
  // (RLS + firmId filter), not be archived, and define at least one stage.
  if (typeof data.templateId !== "string" || !data.templateId.trim()) throw new Error("Template is required");
  if (typeof data.name !== "string" || !data.name.trim()) throw new Error("Project name is required");

  return withAuthTx(ctx, async (tx) => {
    let finalCategoryId = data.categoryId;
    if (!finalCategoryId) {
      let defaultCat = await tx.projectCategory.findFirst({
        where: { firmId: ctx.firmId, isActive: true },
        orderBy: { createdAt: "asc" }
      });
      if (!defaultCat) {
        await seedDefaultCategoriesIfEmpty(tx, ctx.firmId);
        defaultCat = await tx.projectCategory.findFirst({
          where: { firmId: ctx.firmId, isActive: true },
          orderBy: { createdAt: "asc" }
        });
      }
      finalCategoryId = defaultCat?.id;
    } else {
      await validateCategory(tx, ctx.firmId, finalCategoryId);
    }

    const template = await tx.projectTemplate.findFirst({
      where: {
        id: data.templateId.trim(),
        firmId: ctx.firmId,
        isArchived: false,
      },
      include: {
        stages: {
          orderBy: { order: "asc" },
          include: {
            tasks: {
              orderBy: { order: "asc" },
              include: {
                subtasks: {
                  orderBy: { order: "asc" },
                },
              },
            },
          },
        },
      },
    });
    if (!template) throw new Error("Template not found");
    if (template.stages.length === 0) {
      throw new Error("Invalid template: it has no stages. Add at least one stage to the template before creating a project.");
    }

    if (data.clientId) {
      const client = await tx.client.findFirst({
        where: { id: data.clientId, firmId: ctx.firmId },
      });
      if (!client) throw new Error("Client not found");
    }

    let effectiveTeamLeadId: string | undefined = undefined;
    if (ctx.role === "team_lead") {
      effectiveTeamLeadId = ctx.userId;
      await validateTeamLead(tx, ctx.firmId, effectiveTeamLeadId);
    } else {
      if (data.teamLeadId) {
        effectiveTeamLeadId = data.teamLeadId;
        await validateTeamLead(tx, ctx.firmId, effectiveTeamLeadId);
      }
    }

    const staffIds = data.staffIds ?? [];
    if (staffIds.length > 0) { await validateStaffIds(tx, ctx.firmId, staffIds); }

    // A double click or a retry must not make a second identical project. Requests from one person for one firm queue up here, so the
    // second one sees the first one's project (committed) and answers with it instead of creating another.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${"project_create:" + ctx.firmId + ":" + ctx.userId}))::text AS locked`;
    const duplicate = await tx.project.findFirst({
      where: {
        firmId: ctx.firmId,
        name: { equals: data.name.trim(), mode: "insensitive" },
        clientId: data.clientId ?? null,
        templateId: template.id,
        createdAt: { gt: new Date(Date.now() - DUPLICATE_PROJECT_WINDOW_MS) },
      },
      select: { id: true },
    });
    if (duplicate) {
      const existing = await tx.project.findFirst({
        where: { id: duplicate.id, firmId: ctx.firmId },
        include: { stages: { orderBy: { order: "asc" }, include: { tasks: { orderBy: { order: "asc" } } } } },
      });
      if (existing) return redactProjectFinance(ctx.role, existing);
    }

    const linkLead = data.leadId ? await claimLeadTx(tx, ctx, String(data.leadId), data.clientId) : null;
    // Step 4: the accepted proposal sets the agreed fee (and the construction cost of a percentage fee) unless an Admin typed one.
    const offer = linkLead ? await acceptedProposalTx(tx, ctx.firmId, String(data.leadId)) : null;
    const typedFee = canViewProjectFinance(ctx.role) && data.feeAgreed ? data.feeAgreed : undefined;
    const feeAgreed = typedFee ?? offer?.fee ?? undefined;
    const projectValue = (canViewProjectFinance(ctx.role) ? data.projectValue : undefined) ?? offer?.constructionCost ?? undefined;
    await assertProjectSlotTx(tx, ctx.firmId); // every new project is live (active or on hold)
    const code = await allocateProjectCodeTx(tx, ctx.firmId);

    const project = await tx.project.create({
      data: {
        firmId: ctx.firmId,
        templateId: template.id,
        categoryId: finalCategoryId,
        code,
        mapsLink: setup.mapsLink,
        floors: setup.floors,
        status: setup.status,
        statusReason: setup.statusReason,
        statusEffectiveDate: setup.statusEffectiveDate,
        expectedResumeDate: setup.expectedResumeDate,
        statusNote: setup.statusNote,
        contractors: setup.contractors.length
          ? { create: setup.contractors.map((c) => ({ firmId: ctx.firmId, name: c.name, discipline: c.discipline, createdById: ctx.userId })) }
          : undefined,
        name: data.name.trim(),
        clientId: data.clientId,
        clientName: data.clientName,
        teamLeadId: effectiveTeamLeadId,
        location: data.location,
        description:
          data.plotArea !== undefined || data.projectArea !== undefined || data.keyConstraints !== undefined
            ? embedProjectMeta(data.description, {
                plotArea: data.plotArea,
                projectArea: data.projectArea,
                keyConstraints: data.keyConstraints,
              })
            : data.description,
        startDate: data.startDate ? new Date(data.startDate) : undefined,
        expectedEndDate: data.expectedEndDate ? new Date(data.expectedEndDate) : undefined,
        // Project money is Admin-only: a Team Lead creating a project cannot set it (any value sent is ignored).
        feeAgreed,
        projectValue,
        feeStructure: template.feeStructure,
        fileRequestWindowDays: template.defaultFileRequestWindowDays,
        staffMembers: {
          create: staffIds.map((userId) => ({ userId })),
        },
      },
    });

    await linkLead?.(project);
    if (offer && typedFee === undefined && offer.fee > 0) await recordFeeChangeTx(tx, ctx, project.id, null, offer.fee, `Accepted proposal ${offer.label}`);

    // Perf audit C6.1: build every row up front and insert stages -> tasks -> subtasks with createMany (3 statements
    // for the whole template) instead of one INSERT per row (96 tasks + 384 subtasks = ~510 round trips).
    const structure = buildProjectStructureRows(template.stages, project.id, ctx.firmId, ctx.userId);
    await createManyChunked(structure.stages, (data) => tx.projectStage.createMany({ data }));
    await createManyChunked(structure.tasks, (data) => tx.task.createMany({ data }));
    await createManyChunked(structure.subtasks, (data) => tx.subtask.createMany({ data }));

    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        projectId: project.id,
        entity: "project",
        entityId: project.id,
        action: "created",
        description:
          `Project "${project.name}" was instantiated from template "${template.name}"` +
          (setup.status === "on_hold" ? ` and put on hold (${setup.statusReason})` : ""),
      },
    });

    // Auto-assign first active task if single staff project
    await applySingleStaffAutoAssignment(tx, project.id, ctx.firmId);

    const created = await tx.project.findFirst({
      where: { id: project.id, firmId: ctx.firmId },
      include: {
        stages: {
          orderBy: { order: "asc" },
          include: {
            tasks: {
              orderBy: { order: "asc" },
            },
          },
        },
      },
    });
    if (!created) throw new Error("Project not found");
    return redactProjectFinance(ctx.role, created);
  });
}

/** The part of a template stage/task that becomes project rows (shared by instantiate and template switch). */
interface TemplateStageForRows {
  name: string;
  order: number;
  description: string | null;
  isClientApprovalRequired: boolean;
  tasks: Array<{
    title: string;
    description: string | null;
    priority: string;
    order: number;
    subtasks?: Array<{ title: string }>;
  }>;
}

/**
 * Turns template stages into the rows to insert (perf audit C6.1/C6.2). Same field mapping as the old per-row code:
 * the first stage is "in_progress", the others "pending"; the very first task is "active", all others "future"; tasks
 * start unassigned; subtasks (only when `subtaskCreatorId` is given) are created by that user and not completed.
 * Ids are generated here so parents and children can be inserted in separate statements, and createdAt is a strictly
 * increasing sequence (see createdAtSequence) so any "ORDER BY createdAt" keeps the template order.
 */
function buildProjectStructureRows(
  stages: readonly TemplateStageForRows[],
  projectId: string,
  firmId: string,
  subtaskCreatorId: string | null
) {
  const stageRows: Prisma.ProjectStageCreateManyInput[] = [];
  const taskRows: Prisma.TaskCreateManyInput[] = [];
  const subtaskRows: Prisma.SubtaskCreateManyInput[] = [];
  const taskTotal = stages.reduce((n, st) => n + st.tasks.length, 0);
  const subtaskTotal = subtaskCreatorId
    ? stages.reduce((n, st) => n + st.tasks.reduce((m, t) => m + (t.subtasks?.length ?? 0), 0), 0)
    : 0;
  const stageClock = createdAtSequence(stages.length);
  const taskClock = createdAtSequence(taskTotal);
  const subtaskClock = createdAtSequence(subtaskTotal);

  for (const [index, tStage] of stages.entries()) {
    const stageId = randomUUID();
    stageRows.push({
      id: stageId,
      projectId,
      name: tStage.name,
      order: tStage.order,
      description: tStage.description,
      isClientApprovalRequired: tStage.isClientApprovalRequired,
      status: index === 0 ? "in_progress" : "pending",
      createdAt: stageClock(),
    });
    for (const [tIndex, tTask] of tStage.tasks.entries()) {
      const isFirstTask = index === 0 && tIndex === 0;
      const taskId = randomUUID();
      taskRows.push({
        id: taskId,
        firmId,
        projectId,
        stageId,
        title: tTask.title,
        description: tTask.description,
        priority: tTask.priority,
        order: tTask.order,
        status: isFirstTask ? "active" : "future",
        // Assignee and assigner start as null until Team Lead sets due date
        assigneeId: null,
        assignerId: null,
        createdAt: taskClock(),
      });
      if (subtaskCreatorId && tTask.subtasks) {
        for (const sub of tTask.subtasks) {
          subtaskRows.push({
            id: randomUUID(),
            taskId,
            title: sub.title,
            createdById: subtaskCreatorId,
            completed: false,
            createdAt: subtaskClock(),
          });
        }
      }
    }
  }
  return { stages: stageRows, tasks: taskRows, subtasks: subtaskRows };
}

// ─── UPDATE PROJECT TEMPLATE ─────────────────────────────────────
export async function updateProjectTemplate(ctx: AuthContext, firmId: string, projectId: string, newTemplateId: string, actorId?: string) {
  return withAuthTx(ctx, async tx => {
    const project = await tx.project.findFirst({
          where: {
            id: projectId,
            firmId: ctx.firmId,
          },
          include: { template: true }
        });
        if (!project) throw new Error("Project not found");

        const startedTasks = await tx.task.count({
          where: {
            projectId,
            status: { notIn: ["future", "active"] },
          }
        });
        
        const timeLogs = await tx.timeLog.count({
          where: { projectId }
        });

        const completedStages = await tx.projectStage.count({
          where: { projectId, status: "completed" }
        });

        if (startedTasks > 0 || timeLogs > 0 || completedStages > 0) {
          throw new Error("Cannot change template: project already has active workflow history (started tasks, logged time, or completed stages).");
        }

        // Template replacement deletes every task of the project: never allowed over recorded work-session history.
        const projectSessionHistory = await tx.taskWorkSession.findFirst({ where: { task: { projectId } }, select: { id: true } });
        if (projectSessionHistory) {
          throw Object.assign(new Error("Cannot replace the project template: tasks have recorded work-session history."), { statusCode: 409 });
        }

        const template = await tx.projectTemplate.findFirst({
          where: {
            id: newTemplateId,
            firmId: ctx.firmId,
            isArchived: false,
          },
          include: {
            stages: {
              include: {
                tasks: true
              }
            }
          }
        });
        if (!template) throw new Error("Template not found");
        await Promise.all([tx.taskReviewCycle.deleteMany({
          where: {
            task: {
              projectId
            }
          }
        }), tx.subtask.deleteMany({
          where: {
            task: {
              projectId
            }
          }
        }), tx.task.deleteMany({
          where: {
            projectId
          }
        }), tx.projectStage.deleteMany({
          where: {
            projectId
          }
        }), tx.project.update({
          where: {
            id: projectId
          },
          data: {
            templateId: newTemplateId
          }
        })]);
        // Perf audit C6.2: same batching as instantiate (this path has never created subtasks - unchanged).
        const structure = buildProjectStructureRows(template.stages, projectId, ctx.firmId, null);
        await createManyChunked(structure.stages, (data) => tx.projectStage.createMany({ data }));
        await createManyChunked(structure.tasks, (data) => tx.task.createMany({ data }));

        await applySingleStaffAutoAssignment(tx, projectId, ctx.firmId);

        if (actorId) {
          await tx.activityLog.create({
            data: {
              firmId: ctx.firmId,
              userId: actorId,
              projectId,
              entity: "project",
              entityId: projectId,
              action: "updated",
              description: `Project template changed from "${project.template?.name || "None"}" to "${template.name}". All tasks were replaced.`
            }
          });
        }
        return true;
  });
}
const SORT_ASC: Prisma.SortOrder = "asc";

const templateInclude = Prisma.validator<Prisma.ProjectTemplateInclude>()({
  stages: {
    orderBy: { order: SORT_ASC },
    include: {
      tasks: {
        orderBy: { order: SORT_ASC },
        include: {
          subtasks: {
            orderBy: { order: SORT_ASC },
          },
        },
      },
    },
  },
});

function toTemplateRecord(template: {
  id: string;
  firmId: string;
  name: string;
  description: string | null;
  feeStructure: string;
  defaultFileRequestWindowDays: number;
  isDefault: boolean;
  isArchived?: boolean;
  archivedAt?: Date | string | null;
  stages: Array<{
    id: string;
    name: string;
    order: number;
    defaultDurationDays: number;
    description: string | null;
    isClientApprovalRequired: boolean;
    isPaymentMilestone: boolean;
    paymentPercentage: number | null;
    drawingTypesExpected: string[];
    tasks: Array<{
      id: string;
      stageId: string;
      title: string;
      description: string | null;
      order: number;
      priority: string;
      subtasks?: Array<{
        id: string;
        taskId: string;
        title: string;
        order: number;
      }>;
    }>;
  }>;
}): TemplateRecord {
  return template;
}

function nestedStageCreate(stages: TemplateStageInput[]) {
  return stages.map((stage) => ({
    name: stage.name,
    order: stage.order,
    defaultDurationDays: stage.defaultDurationDays ?? 7,
    description: stage.description,
    isClientApprovalRequired: stage.isClientApprovalRequired ?? false,
    isPaymentMilestone: stage.isPaymentMilestone ?? false,
    paymentPercentage: stage.paymentPercentage,
    drawingTypesExpected: parseDrawingTypes(stage.drawingTypesExpected ?? []),
    tasks: {
      create: (stage.tasks ?? []).map((task) => ({
        title: task.title,
        description: task.description,
        order: task.order,
        priority: parseTaskPriority(task.priority ?? "normal"),
        ...(task.subtasks && task.subtasks.length > 0
          ? {
              subtasks: {
                create: task.subtasks.map((st, sIdx) => ({
                  title: st.title,
                  order: st.order ?? sIdx + 1,
                })),
              },
            }
          : {}),
      })),
    },
  }));
}

export async function getTemplatesByFirm(ctx: AuthContext, _firmId?: string): Promise<ProjectTemplate[]> {
  return withAuthTx(ctx, async (tx) => {
    const templates = await tx.projectTemplate.findMany({
      where: { firmId: ctx.firmId, isArchived: false },
      include: templateInclude,
      orderBy: { createdAt: "desc" },
    });
    // Fee structure and per-stage payment milestones are Admin-only: removed for every other role (the template picker needs neither).
    return templates.map((template) => redactTemplateFinance(ctx.role, mapTemplateRecord(toTemplateRecord(template))));
  });
}

function templateForbidden(action: string): Error {
  const err = new Error(`Only an Admin can ${action} templates.`) as Error & { statusCode: number; safe: boolean };
  err.statusCode = 403;
  err.safe = true;
  return err;
}

export async function createTemplate(ctx: AuthContext, data: CreateTemplateInput): Promise<ProjectTemplate> {
  if (!canManageTemplates(ctx.role)) throw templateForbidden("create");
  if (!data.name?.trim()) throw new Error("Template name is required");

  return withAuthTx(ctx, async (tx) => {
    if (data.isDefault) {
      await tx.projectTemplate.updateMany({
        where: { firmId: ctx.firmId },
        data: { isDefault: false },
      });
    }

    const template = await tx.projectTemplate.create({
      data: {
        firmId: ctx.firmId,
        name: data.name.trim(),
        description: data.description,
        feeStructure: parseFeeStructure(data.feeStructure ?? "per_stage"),
        defaultFileRequestWindowDays: data.defaultFileRequestWindowDays ?? 7,
        isDefault: data.isDefault ?? false,
        isArchived: false,
        stages: {
          create: nestedStageCreate(data.stages ?? []),
        },
      },
      include: templateInclude,
    });
    return mapTemplateRecord(toTemplateRecord(template));
  });
}

export async function updateFirmTemplate(
  ctx: AuthContext,
  templateId: string,
  data: UpdateTemplateInput
): Promise<ProjectTemplate> {
  if (!canManageTemplates(ctx.role)) throw templateForbidden("update");

  return withAuthTx(ctx, async (tx) => {
    const existing = await tx.projectTemplate.findFirst({
      where: { id: templateId, firmId: ctx.firmId, isArchived: false },
    });
    if (!existing) throw new Error("Template not found");

    if (data.isDefault) {
      await tx.projectTemplate.updateMany({
        where: { firmId: ctx.firmId },
        data: { isDefault: false },
      });
    }

    if (data.stages) {
      await tx.templateStage.deleteMany({
        where: { templateId: existing.id },
      });
    }

    const template = await tx.projectTemplate.update({
      where: { id: existing.id },
      data: {
        name: data.name?.trim(),
        description: data.description,
        feeStructure: data.feeStructure ? parseFeeStructure(data.feeStructure) : undefined,
        defaultFileRequestWindowDays: data.defaultFileRequestWindowDays,
        isDefault: data.isDefault,
        ...(data.stages
          ? {
              stages: {
                create: nestedStageCreate(data.stages),
              },
            }
          : {}),
      },
      include: templateInclude,
    });
    return mapTemplateRecord(toTemplateRecord(template));
  });
}

export async function deleteTemplate(ctx: AuthContext, templateId: string): Promise<ProjectTemplate> {
  if (!canManageTemplates(ctx.role)) throw templateForbidden("delete");
  if (!templateId?.trim()) {
    throw new Error("Template ID is required");
  }

  return withAuthTx(ctx, async (tx) => {
    const existing = await tx.projectTemplate.findFirst({
      where: { id: templateId, firmId: ctx.firmId },
      include: templateInclude,
    });
    if (!existing) {
      throw new Error("Template not found");
    }

    // Repeated deletion requests are handled safely and idempotently
    if (existing.isArchived) {
      return mapTemplateRecord(toTemplateRecord(existing));
    }

    // Safe archival: marks template as archived so existing projects remain 100% attached and intact,
    // while excluding the template from future selection and instantiation.
    const archived = await tx.projectTemplate.update({
      where: { id: existing.id },
      data: {
        isArchived: true,
        archivedAt: new Date(),
        isDefault: false,
      },
      include: templateInclude,
    });

    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        entity: "template",
        entityId: existing.id,
        action: "ARCHIVE",
        description: `Template "${existing.name}" was deleted/archived`,
      },
    });

    return mapTemplateRecord(toTemplateRecord(archived));
  });
}
/** Firm clients for the project client picker (Admin / Team Lead): id and display names only. */
export async function listClientsForPicker(ctx: AuthContext) {
  if (ctx.role !== "admin" && ctx.role !== "team_lead") {
    throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
  }
  return withAuthTx(ctx, async (tx) =>
    tx.client.findMany({
      where: { firmId: ctx.firmId },
      select: { id: true, firmId: true, name: true, company: true, createdAt: true },
      orderBy: { name: "asc" },
    })
  );
}

export async function deleteProject(ctx: AuthContext, projectId: string) {
  if (ctx.role !== 'admin') throw new Error('Unauthorized');
  return withAuthTx(ctx, async (tx) => {
    const existing = await tx.project.findFirst({
      where: { id: projectId, firmId: ctx.firmId },
      select: { id: true },
    });
    if (!existing) throw new Error("Project not found");

    const hasWorkSessions = await tx.taskWorkSession.findFirst({
      where: { task: { projectId } },
      select: { id: true },
    });
    if (hasWorkSessions) {
      throw new Error("Cannot hard-delete project with recorded work session history; cancel it instead.");
    }
    if (await projectHasEventRecordsTx(tx, projectId)) {
      throw new Error("Cannot hard-delete a project that has meetings, site visits or site reports; cancel it instead.");
    }
    await clearProjectInvoicesTx(tx, ctx.firmId, projectId);
    await clearProjectCostsTx(tx, ctx.firmId, projectId);
    await clearProjectVariationOrdersTx(tx, ctx.firmId, projectId);

    return tx.project.delete({
      where: { id: projectId },
    });
  });
}


// ─── CANCEL project ────────────────────────────────────────────────────────
export async function cancelProject(
  ctx: AuthContext,
  projectId: string,
  reason: string
) {
  if (ctx.role !== "admin" && ctx.role !== "team_lead") {
    throw new Error("Unauthorized: Only Admin or Team Lead can cancel a project");
  }
  if (!reason || reason.trim().length < 10) {
    throw new Error("Cancellation reason must be at least 10 characters");
  }

  return withAuthTx(ctx, async (tx) => {
    const existing = await tx.project.findFirst({
      where: { id: projectId, firmId: ctx.firmId },
      select: {
        id: true,
        name: true,
        status: true,
        teamLeadId: true,
        description: true,
      },
    });
    if (!existing) {
      throw new Error("Project not found");
    }
    if (ctx.role === "team_lead" && existing.teamLeadId !== ctx.userId) {
      throw new Error("Unauthorized: Only the designated Team Lead can cancel this project");
    }
    if (existing.status === "cancelled") {
      throw new Error("Project is already cancelled");
    }
    if (existing.status === "completed") throw conflict("This project is completed. Reopen it before cancelling it.", "PROJECT_COMPLETED");

    // Guard against stale or ambiguous work sessions across project tasks (Decision D3)
    const { activeSessions } = await assertNoStaleOrAmbiguousSessionsTx(tx, ctx, { projectId });

    const trimmedReason = reason.trim();
    const now = new Date();
    const cancelledAtIso = now.toISOString();

    // Scheduled meetings and site visits of a cancelled project are cancelled with it (so scheduled counts do not linger).
    await cancelScheduledEventsForProjectTx(tx, ctx, projectId, trimmedReason);

    // Close live active sessions cleanly at now
    for (const sess of activeSessions) {
      await closeSpecificWorkSessionTx(tx, ctx, sess.id, {
        endReason: "project_cancelled",
        now,
      });
    }

    const updatedDescription = embedProjectMeta(existing.description, {
      cancellationReason: trimmedReason,
      cancelledAt: cancelledAtIso,
      cancelledById: ctx.userId,
    });

    const project = await tx.project.update({
      where: { id: projectId },
      data: {
        status: "cancelled",
        description: updatedDescription,
      },
      include: {
        category: true,
        client: { select: { name: true, company: true } },
        teamLead: { select: { id: true, name: true, avatarInitials: true, avatarColor: true } },
        staffMembers: {
          include: {
            user: { select: { id: true, name: true, avatarInitials: true, avatarColor: true } },
          },
        },
        stages: true,
      },
    });

    const actor = await tx.user.findUnique({
      where: { id: ctx.userId },
      select: { name: true },
    });
    const actorName = actor?.name || "User";

    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        projectId: existing.id,
        entity: "project",
        entityId: existing.id,
        action: "cancelled",
        description: `Project "${existing.name}" was cancelled by ${actorName}. Reason: ${trimmedReason}`,
      },
    });

    return redactProjectFinance(ctx.role, project);
  });
}
