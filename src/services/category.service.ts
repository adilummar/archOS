import { Prisma } from "@prisma/client";
import { withAuthTx } from "@/lib/db-tx";
import type { AuthContext } from "./auth.service";

export const DEFAULT_PROJECT_CATEGORIES = [
  "Residential",
  "Commercial",
  "Interior",
  "Hospitality",
  "Institutional",
  "Renovation",
  "Mixed-use",
  "Industrial",
  "Healthcare",
  "Educational",
  "Religious",
  "Landscape & Exterior",
  "Other",
] as const;

export function slugifyCategory(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

/**
 * Idempotently seed default categories for a firm inside a transaction.
 * Preserves customized names and existing categories.
 */
export async function seedDefaultCategoriesIfEmpty(tx: any, firmId: string) {
  const existingCount = await tx.projectCategory.count({
    where: { firmId },
  });

  if (existingCount === 0) {
    const records = DEFAULT_PROJECT_CATEGORIES.map((name) => ({
      firmId,
      name,
      slug: slugifyCategory(name),
      isActive: true,
    }));

    await tx.projectCategory.createMany({
      data: records,
      skipDuplicates: true,
    });
  }
}

/**
 * Get all categories for the authenticated firm.
 * Staff and Team Leads only see active categories unless includeInactive is specified.
 */
export async function getCategories(
  ctx: AuthContext,
  options: { includeInactive?: boolean; hasProjects?: boolean } = {}
) {
  return withAuthTx(ctx, async (tx) => {
    // Ensure default categories exist if firm is fresh
    await seedDefaultCategoriesIfEmpty(tx, ctx.firmId);

    const where: any = { firmId: ctx.firmId };
    
    // Non-admin roles by default only see active categories unless viewing all
    if (!options.includeInactive && ctx.role !== "admin" && ctx.role !== "super_admin") {
      where.isActive = true;
    } else if (options.includeInactive === false) {
      where.isActive = true;
    }

    if (options.hasProjects) {
      where.projects = {
        some: {
          firmId: ctx.firmId,
          ...(ctx.role === "staff"
            ? {
                OR: [
                  { staffMembers: { some: { userId: ctx.userId } } },
                  { teamLeadId: ctx.userId },
                ],
              }
            : ctx.role === "team_lead"
            ? {
                OR: [
                  { teamLeadId: ctx.userId },
                  { staffMembers: { some: { userId: ctx.userId } } },
                ],
              }
            : {}),
        },
      };
    }

    const categories = await tx.projectCategory.findMany({
      where,
      include: {
        _count: {
          select: {
            projects: true,
          },
        },
      },
      orderBy: {
        name: "asc",
      },
    });

    return categories;
  });
}

/**
 * Create a new project category for the authenticated firm. (Admin only)
 */
export async function createCategory(
  ctx: AuthContext,
  data: { name: string; description?: string; isActive?: boolean }
) {
  if (ctx.role !== "admin" && ctx.role !== "super_admin") {
    throw new Error("Unauthorized: Only Admins can create project categories");
  }

  const trimmedName = data.name?.trim();
  if (!trimmedName) {
    throw new Error("Category name is required.");
  }
  if (trimmedName.length > 80) {
    throw new Error("Category name cannot exceed 80 characters.");
  }

  return withAuthTx(ctx, async (tx) => {
    // Case-insensitive duplicate check within firm
    const existing = await tx.projectCategory.findFirst({
      where: {
        firmId: ctx.firmId,
        name: {
          equals: trimmedName,
          mode: "insensitive",
        },
      },
    });

    if (existing) {
      throw new Error(`A category named "${trimmedName}" already exists in this firm.`);
    }

    const slug = slugifyCategory(trimmedName);

    const category = await tx.projectCategory.create({
      data: {
        firmId: ctx.firmId,
        name: trimmedName,
        slug,
        description: data.description?.trim() || null,
        isActive: data.isActive !== undefined ? Boolean(data.isActive) : true,
      },
      include: {
        _count: {
          select: {
            projects: true,
          },
        },
      },
    });

    return category;
  });
}

/**
 * Update a project category (rename, description, or toggle active). (Admin only)
 */
export async function updateCategory(
  ctx: AuthContext,
  categoryId: string,
  data: { name?: string; description?: string | null; isActive?: boolean }
) {
  if (ctx.role !== "admin" && ctx.role !== "super_admin") {
    throw new Error("Unauthorized: Only Admins can update project categories");
  }

  return withAuthTx(ctx, async (tx) => {
    const existing = await tx.projectCategory.findFirst({
      where: {
        id: categoryId,
        firmId: ctx.firmId,
      },
    });

    if (!existing) {
      throw new Error("Category not found in your firm.");
    }

    const updateData: any = {};

    if (data.name !== undefined) {
      const trimmedName = data.name.trim();
      if (!trimmedName) {
        throw new Error("Category name cannot be empty.");
      }
      if (trimmedName.length > 80) {
        throw new Error("Category name cannot exceed 80 characters.");
      }

      // Check duplicate name in same firm (excluding self)
      const duplicate = await tx.projectCategory.findFirst({
        where: {
          firmId: ctx.firmId,
          id: { not: categoryId },
          name: {
            equals: trimmedName,
            mode: "insensitive",
          },
        },
      });

      if (duplicate) {
        throw new Error(`A category named "${trimmedName}" already exists in this firm.`);
      }

      updateData.name = trimmedName;
      updateData.slug = slugifyCategory(trimmedName);
    }

    if (data.description !== undefined) {
      updateData.description = data.description ? data.description.trim() : null;
    }

    if (data.isActive !== undefined) {
      updateData.isActive = Boolean(data.isActive);
    }

    const updated = await tx.projectCategory.update({
      where: { id: categoryId },
      data: updateData,
      include: {
        _count: {
          select: {
            projects: true,
          },
        },
      },
    });

    return updated;
  });
}

/**
 * Safely delete a category.
 * If projects reference this category, replacementCategoryId is required.
 * Reassignment and deletion are executed atomically within a single transaction. (Admin only)
 */
export async function deleteCategory(
  ctx: AuthContext,
  categoryId: string,
  replacementCategoryId?: string
) {
  if (ctx.role !== "admin" && ctx.role !== "super_admin") {
    throw new Error("Unauthorized: Only Admins can delete project categories");
  }

  return withAuthTx(ctx, async (tx) => {
    const target = await tx.projectCategory.findFirst({
      where: {
        id: categoryId,
        firmId: ctx.firmId,
      },
      include: {
        _count: {
          select: {
            projects: true,
          },
        },
      },
    });

    if (!target) {
      throw new Error("Category not found in your firm.");
    }

    const projectCount = target._count.projects;

    if (projectCount > 0) {
      if (!replacementCategoryId) {
        throw new Error(
          `Cannot delete category "${target.name}": It is used by ${projectCount} project(s). A replacement category is required.`
        );
      }

      if (replacementCategoryId === categoryId) {
        throw new Error("Replacement category cannot be the same category being deleted.");
      }

      // Validate replacement category belongs to same firm and is active
      const replacement = await tx.projectCategory.findFirst({
        where: {
          id: replacementCategoryId,
          firmId: ctx.firmId,
          isActive: true,
        },
      });

      if (!replacement) {
        throw new Error("Replacement category must be an active category belonging to your firm.");
      }

      // Atomically reassign all referencing projects to the replacement category
      await tx.project.updateMany({
        where: {
          firmId: ctx.firmId,
          categoryId,
        },
        data: {
          categoryId: replacementCategoryId,
        },
      });
    }

    // Now delete the category record
    await tx.projectCategory.delete({
      where: { id: categoryId },
    });

    return {
      success: true,
      deletedCategoryId: categoryId,
      reassignedProjectsCount: projectCount,
      replacementCategoryId: replacementCategoryId || null,
    };
  });
}
