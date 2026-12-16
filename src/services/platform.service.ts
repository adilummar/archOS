import crypto from "crypto";
import type { Prisma } from "@prisma/client";
import { platformPrisma } from "@/lib/platform-db";
import { assertPassword } from "@/lib/password-policy";
import { invalidateFirmCaches, invalidateUserCaches } from "@/lib/tenant-cache";
import { getPlatformSession } from "@/lib/session";
import bcrypt from "bcryptjs";
import { headers } from "next/headers";
import { clientIp } from "@/lib/client-ip";
import { recordPlatformAudit, type PlatformActor } from "./platform-audit.service";
import { effectiveLimit, liveProjectsText, NON_LIVE_STATUSES } from "@/lib/project-usage";
import { inputError, isReservedSlug, normalizeFirmName, parseEmail, parseFirmPatch, parsePhone, parseText, slugifyFirmName, type NewFirmInput } from "@/lib/platform-firm-input";
import { addDays, dayText, todayInIndia, TRIAL_DAYS } from "@/lib/subscription";
import { deletableFrom, mayDelete } from "@/lib/firm-archive";
import { purgeFirm } from "./firm-data";
import { seedLeaveTypesTx } from "./leave-policy.service";
import { firmStatusOf, SUBSCRIPTION_SELECT, toDate } from "./subscription.service";

// Utility to verify platform authorization
export async function requirePlatformAuth() {
  const session = await getPlatformSession();
  if (!session.platformAdminId) {
    throw new Error("UNAUTHORIZED");
  }
  const admin = await platformPrisma.platformAdmin.findUnique({
    where: { id: session.platformAdminId },
  });
  if (!admin || !admin.active || session.sessionVersion !== admin.sessionVersion) {
    throw new Error("UNAUTHORIZED");
  }
  return admin;
}

/** The signed-in Super Admin as the audit log records them. Every change below needs one. */
export async function requirePlatformActor(): Promise<PlatformActor & { id: string }> {
  const admin = await requirePlatformAuth();
  return { id: admin.id, email: admin.email, ip: clientIp(await headers()) };
}

const notFound = () => Object.assign(new Error("Firm not found"), { statusCode: 404, safe: true });

/** A firm may be put only on a plan that is still offered (it keeps one that was retired later). */
async function assertPlanOffered(tx: Pick<Prisma.TransactionClient, "plan">, key: string) {
  const plan = await tx.plan.findUnique({ where: { key }, select: { name: true, isActive: true } });
  if (!plan) throw inputError("Unknown plan");
  if (!plan.isActive) throw inputError(`The ${plan.name} plan is no longer offered`);
}

/** Two firms may not share a name (case and spacing ignored). `exceptId` is the firm being renamed. Archived firms count too. */
async function assertFirmNameFree(tx: Pick<Prisma.TransactionClient, "firm">, name: string, exceptId?: string) {
  const wanted = normalizeFirmName(name);
  const same = await tx.firm.findFirst({
    where: { name: { equals: name.trim(), mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
  if (same) throw inputError("A firm with this name already exists", 409);
  // Spacing differences ("Acme  Studio" vs "Acme Studio"): compare the normalised form of the near matches.
  const near = await tx.firm.findMany({
    where: { name: { contains: wanted.split(" ")[0], mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { name: true },
    take: 200,
  });
  if (near.some((f) => normalizeFirmName(f.name) === wanted)) throw inputError("A firm with this name already exists", 409);
}

export const PlatformService = {
  // FIRM PROVISIONING
  async createFirmWithAdmin(actor: PlatformActor, input: NewFirmInput) {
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

      await assertPlanOffered(tx, input.planType);
      await assertFirmNameFree(tx, input.name);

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

      // The five leave types every firm starts with (Annual = 21 days, the rest no limit), as the leave-policy migration seeded.
      await seedLeaveTypesTx(tx, firm.id, firm.annualLeaveQuota, firm.timezone);

      // A trial runs from today. Any other plan starts with the first payment due: full access for the grace period, then read-only.
      const today = todayInIndia();
      await tx.subscription.create({
        data: { firmId: firm.id, ...(input.planType === "trial" ? { kind: "trial", endsOn: toDate(addDays(today, TRIAL_DAYS)) } : { kind: "paid", endsOn: toDate(addDays(today, -1)) }) },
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
          passwordHash,
          mustChangePassword: true
        }
      });

      await recordPlatformAudit(tx, actor, "firm_created", { firm, detail: `Plan ${firm.planType}, web address /${firm.slug}, first admin ${input.adminEmail}` });

      return { ...firm, _tempAdminPassword: tempPassword };
    });
  },

  /** Without `page`: every firm (older callers). With it: one page of `pageSize` firms, matching `q` (name, web address or admin email), archived or not. */
  async listFirms() {
    return (await PlatformService.listFirmsPage()).rows;
  },

  async listFirmsPage(opts: { q?: string; archived?: boolean; page?: number; pageSize?: number } = {}) {
    const paged = opts.page !== undefined;
    const pageSize = Math.min(100, Math.max(1, Math.floor(opts.pageSize ?? 25) || 25));
    const page = Math.max(1, Math.floor(opts.page ?? 1) || 1);
    const q = opts.q?.trim().slice(0, 100);
    const where: Prisma.FirmWhereInput | undefined = paged
      ? {
          archivedAt: opts.archived ? { not: null } : null,
          ...(q ? { OR: [
            { name: { contains: q, mode: "insensitive" } },
            { slug: { contains: q, mode: "insensitive" } },
            { users: { some: { role: "admin", email: { contains: q, mode: "insensitive" } } } },
          ] } : {}),
        }
      : undefined;
    const [total, archivedCount] = paged
      ? await Promise.all([platformPrisma.firm.count({ where }), platformPrisma.firm.count({ where: { archivedAt: { not: null } } })])
      : [0, 0];
    const firms = await platformPrisma.firm.findMany({
      where,
      ...(paged ? { skip: (page - 1) * pageSize, take: pageSize } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        archivedAt: true,
        planType: true,
        projectLimitOverride: true,
        plan: { select: { name: true, projectLimit: true } },
        onboardingState: true,
        createdAt: true,
        subscription: { select: SUBSCRIPTION_SELECT },
        users: {
          where: { role: 'admin' },
          select: { name: true, email: true },
          take: 1
        },
        _count: { select: { projects: { where: { status: { notIn: [...NON_LIVE_STATUSES] } } } } }
      }
    });
    const today = todayInIndia();
    const rows = firms.map(({ _count, plan, projectLimitOverride, subscription, ...f }) => ({
      ...f, subscription: firmStatusOf({ status: f.status, subscription }, today), planName: plan.name, liveProjects: _count.projects, projectLimit: effectiveLimit(plan.projectLimit, projectLimitOverride),
    }));
    return { rows, meta: { total, archivedCount, page, pageSize } };
  },

  async updateFirm(actor: PlatformActor, id: string, body: unknown) {
    // Only the fields parseFirmPatch knows can change here; status and modules have their own routes.
    const data = parseFirmPatch(body);
    const updated = await platformPrisma.$transaction(async (tx) => {
      const before = await tx.firm.findUnique({ where: { id } });
      if (!before) throw notFound();
      if (data.planType && data.planType !== before.planType) await assertPlanOffered(tx, data.planType);
      if (data.name && normalizeFirmName(data.name) !== normalizeFirmName(before.name)) await assertFirmNameFree(tx, data.name, id);
      if (data.email !== undefined && data.email !== before.email) parseEmail(data.email, "Contact email");
      if (data.phone !== undefined && data.phone !== before.phone) parsePhone(data.phone, "Phone");
      const after = await tx.firm.update({ where: { id }, data });
      const { planType, projectLimitOverride, ...details } = data;
      const changed = (Object.keys(details) as (keyof typeof details)[]).filter((k) => before[k] !== after[k]);
      if (changed.length > 0) {
        await recordPlatformAudit(tx, actor, "firm_updated", { firm: after, detail: changed.map((k) => `${k}: "${before[k]}" to "${after[k]}"`).join("; ") });
      }
      if (planType && before.planType !== planType) {
        await recordPlatformAudit(tx, actor, "plan_changed", { firm: after, detail: `${before.planType} to ${planType}` });
      }
      if (projectLimitOverride !== undefined && before.projectLimitOverride !== projectLimitOverride) {
        const say = (n: number | null) => (n === null ? "plan limit" : liveProjectsText(n));
        await recordPlatformAudit(tx, actor, "project_limit_changed", { firm: after, detail: `${say(before.projectLimitOverride)} to ${say(projectLimitOverride)}` });
      }
      return after;
    });
    invalidateFirmCaches(id);
    return updated;
  },

  async updateFirmFeatures(actor: PlatformActor, id: string, enabledFeatures: string[]) {
    const firm = await platformPrisma.firm.findUnique({ where: { id } });
    if (!firm) throw notFound();

    const oldFeatures = firm.enabledFeatures.join(", ");
    const newFeatures = enabledFeatures.join(", ");

    const updatedFirm = await platformPrisma.$transaction(async (tx) => {
      const after = await tx.firm.update({ where: { id }, data: { enabledFeatures } });
      // The firm's own activity log keeps its entry too; the platform log is the one that outlives the firm.
      await tx.activityLog.create({
        data: {
          firmId: id,
          userId: null,
          entity: "firm",
          entityId: id,
          action: "updated_features",
          description: `PlatformAdmin (${actor.id}) updated features from [${oldFeatures}] to [${newFeatures}]`
        }
      });
      const added = enabledFeatures.filter((f) => !firm.enabledFeatures.includes(f));
      const removed = firm.enabledFeatures.filter((f) => !enabledFeatures.includes(f));
      if (added.length || removed.length) {
        await recordPlatformAudit(tx, actor, "features_changed", {
          firm: after,
          detail: [added.length && `on: ${added.join(", ")}`, removed.length && `off: ${removed.join(", ")}`].filter(Boolean).join("; "),
        });
      }
      return after;
    });

    invalidateFirmCaches(id);

    return updatedFirm;
  },

  /** Closes the firm and takes it off the lists. Nothing is deleted; it can be restored at any time. */
  async archiveFirm(actor: PlatformActor, id: string, reason: unknown) {
    const why = parseText(reason, "Reason", 200, true);
    await platformPrisma.$transaction(async (tx) => {
      const firm = await tx.firm.findUnique({ where: { id }, select: { id: true, name: true, archivedAt: true } });
      if (!firm) throw notFound();
      if (firm.archivedAt) throw inputError("This firm is already archived", 409);
      await tx.firm.update({ where: { id }, data: { archivedAt: new Date(), status: "SUSPENDED" } });
      await recordPlatformAudit(tx, actor, "firm_archived", { firm, detail: `Reason: ${why}` });
    });
    invalidateFirmCaches(id);
  },

  /** Back on the lists, still suspended: opening it again is a decision of its own (Activate). */
  async restoreFirm(actor: PlatformActor, id: string) {
    await platformPrisma.$transaction(async (tx) => {
      const firm = await tx.firm.findUnique({ where: { id }, select: { id: true, name: true, archivedAt: true } });
      if (!firm) throw notFound();
      if (!firm.archivedAt) throw inputError("This firm is not archived", 409);
      await tx.firm.update({ where: { id }, data: { archivedAt: null } });
      await recordPlatformAudit(tx, actor, "firm_restored", { firm });
    });
    invalidateFirmCaches(id);
  },

  /** For good. Only an archived firm, only after ARCHIVE_DAYS, and only with its name typed. Invoices and the platform log stay. */
  async deleteFirm(actor: PlatformActor, id: string, confirmName: unknown, today = todayInIndia()) {
    await platformPrisma.$transaction(async (tx) => {
      const firm = await tx.firm.findUnique({ where: { id }, select: { id: true, name: true, slug: true, archivedAt: true, _count: { select: { users: true, projects: true } } } });
      if (!firm) throw notFound();
      if (!firm.archivedAt) throw inputError("Archive the firm first", 409);
      if (!mayDelete(firm.archivedAt, today)) throw inputError(`This firm can be deleted from ${dayText(deletableFrom(firm.archivedAt))}`, 409);
      if (confirmName !== firm.name) throw inputError("The name does not match");
      await recordPlatformAudit(tx, actor, "firm_deleted", { firm, detail: `/${firm.slug}, ${firm._count.users} users, ${firm._count.projects} projects` });
      await purgeFirm(tx, id);
    }, { timeout: 60000 });
    invalidateFirmCaches(id);
  },

  async getFirm(id: string) {
    const firm = await platformPrisma.firm.findUnique({
      where: { id },
      include: {
        plan: { select: { name: true, projectLimit: true } },
        _count: { select: { projects: { where: { status: { notIn: [...NON_LIVE_STATUSES] } } } } },
        // Named fields only: never send the password hash (or cost rates) to the browser.
        users: {
          where: { role: 'admin' },
          select: { id: true, name: true, email: true, role: true, status: true },
          orderBy: { joinedAt: 'asc' }
        }
      }
    });
    if (!firm) return null;
    const { _count, ...rest } = firm;
    return { ...rest, liveProjects: _count.projects };
  },

  async setFirmStatus(actor: PlatformActor, id: string, status: "ACTIVE" | "SUSPENDED") {
    const updated = await platformPrisma.$transaction(async (tx) => {
      const before = await tx.firm.findUnique({ where: { id }, select: { status: true, archivedAt: true } });
      if (!before) throw notFound();
      if (before.archivedAt) throw inputError("This firm is archived. Restore it first", 409);
      const after = await tx.firm.update({ where: { id }, data: { status } });
      if (before.status !== status) await recordPlatformAudit(tx, actor, status === "SUSPENDED" ? "firm_suspended" : "firm_activated", { firm: after });
      return after;
    });
    invalidateFirmCaches(id);
    return updated;
  },

  /** Give a firm's user a temporary password. They must choose their own before anything else works, also where they are signed in now. */
  async resetUserPassword(actor: PlatformActor, firmId: string, userId: string, newPassword: string) {
    const passwordHash = await bcrypt.hash(assertPassword(newPassword), 10);
    await platformPrisma.$transaction(async (tx) => {
      const user = await tx.user.findFirst({ where: { id: userId, firmId }, select: { id: true, email: true, firm: { select: { id: true, name: true } } } });
      if (!user) throw Object.assign(new Error("User not found in this firm"), { statusCode: 404, safe: true });
      await tx.user.update({ where: { id: user.id }, data: { passwordHash, mustChangePassword: true, sessionVersion: { increment: 1 } } });
      await recordPlatformAudit(tx, actor, "user_password_reset", { firm: user.firm, detail: user.email });
    });
    invalidateUserCaches(userId);
  }
};
