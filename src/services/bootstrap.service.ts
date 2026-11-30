import { AuthContext } from "./auth.service";
import { leadProjectScope } from "@/lib/lead-scope";
import { withAuthTx } from "@/lib/db-tx";
import { redactProjectFinance } from "@/lib/project-finance";

export type BootstrapData = {
  firm: Awaited<ReturnType<typeof getFirmBySlug>>;
  staff: Awaited<ReturnType<typeof getStaffByFirm>>;
  projects: Awaited<ReturnType<typeof getProjectsByFirm>>;
};

export async function getFirmBySlug(ctx: AuthContext, firmSlug: string) {
  return withAuthTx(ctx, async (tx) => {
    const bySlug = await tx.firm.findUnique({ where: { slug: firmSlug } });
    if (bySlug && bySlug.id === ctx.firmId) return bySlug;
    return tx.firm.findUnique({ where: { id: ctx.firmId } });
  });
}

export async function getStaffByFirm(ctx: AuthContext, firmId: string) {
  return withAuthTx(ctx, async (tx) => {
    return tx.user.findMany({
      where: { firmId, status: "active" },
      orderBy: { name: "asc" },
    });
  });
}

export async function getProjectsByFirm(ctx: AuthContext, firmId: string) {
  return withAuthTx(ctx, async (tx) => {
    let where: any = { firmId };
    if (ctx.role !== "admin") {
      where.OR = [
        ...leadProjectScope(ctx.userId).OR // an assigned task alone does not give the project: the person keeps the task, not the project
      ];
    }
    const rows = await tx.project.findMany({
      where,
      include: {
        client: { select: { id: true, name: true, company: true } },
        teamLead: {
          select: { id: true, name: true, avatarInitials: true, avatarColor: true },
        },
        staffMembers: {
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
        stages: { orderBy: { order: "asc" } },
        _count: { select: { tasks: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    // Project money is Admin-only.
    return rows.map((p) => redactProjectFinance(ctx.role, p));
  });
}

export async function getProjectWithTasks(ctx: AuthContext, projectId: string) {
  return withAuthTx(ctx, async (tx) => {
    let where: any = { id: projectId, firmId: ctx.firmId };
    if (ctx.role !== "admin") {
      where.OR = [
        ...leadProjectScope(ctx.userId).OR // an assigned task alone does not give the project: the person keeps the task, not the project
      ];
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
            role: true,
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
                designation: true,
              },
            },
          },
        },
        stages: { orderBy: { order: "asc" } },
        tasks: {
          include: {
            assignee: {
              select: {
                id: true,
                name: true,
                avatarInitials: true,
                avatarColor: true,
              },
            },
            subtasks: { orderBy: { createdAt: "asc" } },
            stage: { select: { id: true, name: true } },
          },
          orderBy: { createdAt: "desc" },
        },
      },
    });
    // Project money is Admin-only.
    return redactProjectFinance(ctx.role, found);
  });
}
