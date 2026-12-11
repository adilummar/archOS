import crypto from "crypto";
import { platformPrisma } from "@/lib/platform-db";
import { invalidateFirmCaches } from "@/lib/tenant-cache";
import { getPlatformSession } from "@/lib/session";
import bcrypt from "bcryptjs";
import { isReservedSlug, parseFirmPatch, slugifyFirmName, type NewFirmInput } from "@/lib/platform-firm-input";

// Utility to verify platform authorization
export async function requirePlatformAuth() {
  const session = await getPlatformSession();
  if (!session.platformAdminId) {
    throw new Error("UNAUTHORIZED");
  }
  const admin = await platformPrisma.platformAdmin.findUnique({
    where: { id: session.platformAdminId },
  });
  if (!admin || !admin.active) {
    throw new Error("UNAUTHORIZED");
  }
  return admin;
}

export const PlatformService = {
  // FIRM PROVISIONING
  async createFirmWithAdmin(input: NewFirmInput) {
    let finalSlug = input.slug;

    if (!finalSlug) {
      // Generate a unique web address; names the app itself uses (client, api, super-admin...) get a number like a taken one.
      const baseSlug = slugifyFirmName(input.name);
      finalSlug = baseSlug;
      let counter = 1;
      while (isReservedSlug(finalSlug) || (await platformPrisma.firm.findUnique({ where: { slug: finalSlug }, select: { id: true } }))) {
        finalSlug = `${baseSlug}-${counter}`;
        counter++;
      }
    } else if (await platformPrisma.firm.findUnique({ where: { slug: finalSlug }, select: { id: true } })) {
      throw new Error("DUPLICATE_FIRM_SLUG");
    }
    const slug = finalSlug;

    // Atomic transaction for provisioning
    return platformPrisma.$transaction(async (tx) => {
      // 1. Check if admin email already exists globally across users
      const existingUser = await tx.user.findUnique({ where: { email: input.adminEmail }, select: { id: true } });
      if (existingUser) {
        throw new Error("DUPLICATE_ADMIN_EMAIL");
      }

      // 2. Create Firm
      const firm = await tx.firm.create({
        data: {
          name: input.name,
          slug,
          address: input.address || "TBD",
          phone: input.phone || "TBD",
          email: input.email,
          planType: input.planType,
          status: "ACTIVE",
          onboardingState: "NOT_STARTED",
          enabledFeatures: ["DASHBOARD", "PROJECTS", "TASKS", "STAFF", "ATTENDANCE"]
        }
      });

      // 3. Create initial Firm Admin with temporary password
      const tempPassword = crypto.randomBytes(6).toString("hex"); // 12 char random password
      const passwordHash = await bcrypt.hash(tempPassword, 10);
      
      await tx.user.create({
        data: {
          firmId: firm.id,
          name: input.adminName,
          email: input.adminEmail,
          role: "admin",
          status: "active",
          passwordHash
        }
      });

      return { ...firm, _tempAdminPassword: tempPassword };
    });
  },

  async listFirms() {
    return platformPrisma.firm.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        planType: true,
        onboardingState: true,
        createdAt: true,
        users: {
          where: { role: 'admin' },
          select: { name: true, email: true },
          take: 1
        }
      }
    });
  },

  async updateFirm(id: string, body: unknown) {
    // Only the fields parseFirmPatch knows can change here; status and modules have their own routes.
    const data = parseFirmPatch(body);
    const updated = await platformPrisma.firm.update({
      where: { id },
      data
    });
    invalidateFirmCaches(id);
    return updated;
  },

  async updateFirmFeatures(id: string, enabledFeatures: string[], adminId: string) {
    const firm = await platformPrisma.firm.findUnique({ where: { id } });
    if (!firm) throw new Error("Not found");

    const oldFeatures = firm.enabledFeatures.join(", ");
    const newFeatures = enabledFeatures.join(", ");

    const updatedFirm = await platformPrisma.firm.update({
      where: { id },
      data: { enabledFeatures }
    });

    invalidateFirmCaches(id);

    await platformPrisma.activityLog.create({
      data: {
        firmId: id,
        userId: null,
        entity: "firm",
        entityId: id,
        action: "updated_features",
        description: `PlatformAdmin (${adminId}) updated features from [${oldFeatures}] to [${newFeatures}]`
      }
    });

    return updatedFirm;
  },

  async deleteFirm(id: string) {
    // Tenant offboarding is the ONLY path that may purge work-session history (task/revision FKs are RESTRICT and the
    // history tables are append-only). The purge flag is transaction-local and is honoured by the guard triggers only
    // for the platform role (migration 20261118_work_session_guards). Other related records rely on onDelete: Cascade.
    const deleted = await platformPrisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL archos.tenant_purge = 'on'`);
      await tx.$executeRaw`DELETE FROM "TaskWorkSessionAdjustment" WHERE "firmId" = ${id}`;
      await tx.$executeRaw`DELETE FROM "TaskWorkSessionDeclaration" WHERE "firmId" = ${id}`;
      await tx.$executeRaw`DELETE FROM "TaskWorkSession" WHERE "firmId" = ${id}`;
      return tx.firm.delete({ where: { id } });
    }, { timeout: 60000 });
    invalidateFirmCaches(id);
    return deleted;
  },

  async getFirm(id: string) {
    return platformPrisma.firm.findUnique({
      where: { id },
      include: {
        // Named fields only: never send the password hash (or cost rates) to the browser.
        users: {
          where: { role: 'admin' },
          select: { id: true, name: true, email: true, role: true, status: true },
          orderBy: { joinedAt: 'asc' }
        }
      }
    });
  },

  async setFirmStatus(id: string, status: "ACTIVE" | "SUSPENDED") {
    const updated = await platformPrisma.firm.update({
      where: { id },
      data: { status }
    });
    invalidateFirmCaches(id);
    return updated;
  }
};
