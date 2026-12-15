import type { Prisma } from "@prisma/client";
import { platformPrisma } from "@/lib/platform-db";

/** Who did it. `id` is null only for a failed sign-in, where nobody was identified. */
export interface PlatformActor {
  id: string | null;
  email: string;
  ip: string | null;
}

export type PlatformAuditAction =
  | "signed_in" | "sign_in_failed" | "sign_in_blocked" | "password_changed" | "two_step_enabled" | "two_step_disabled" | "recovery_code_used"
  | "firm_created" | "firm_updated" | "plan_changed" | "plan_created" | "plan_updated" | "project_limit_changed" | "features_changed" | "firm_suspended" | "firm_activated" | "firm_archived" | "firm_restored" | "firm_exported" | "firm_deleted" | "user_password_reset"
  | "subscription_changed" | "billing_details_changed" | "invoice_created" | "invoice_paid" | "invoice_cancelled";

/**
 * Write one audit row. Pass the transaction of the change itself, so a change is never saved without its record.
 * Never put a password, code or secret in `detail`.
 */
export async function recordPlatformAudit(
  db: Pick<Prisma.TransactionClient, "platformAuditLog">,
  actor: PlatformActor,
  action: PlatformAuditAction,
  about: { firm?: { id: string; name: string }; detail?: string } = {}
) {
  await db.platformAuditLog.create({
    data: {
      adminId: actor.id,
      adminEmail: actor.email.slice(0, 254),
      action,
      firmId: about.firm?.id,
      firmName: about.firm?.name,
      detail: (about.detail ?? "").slice(0, 1000),
      ip: actor.ip,
    },
  });
}

const PAGE = 50;

/** Newest first; pass the last row's id as `cursor` for the next page. */
export async function listPlatformAudit(opts: { cursor?: string; firmId?: string; q?: string; page?: number } = {}) {
  const q = opts.q?.trim().slice(0, 100);
  const where: Prisma.PlatformAuditLogWhereInput = {
    ...(opts.firmId ? { firmId: opts.firmId } : {}),
    ...(q ? { OR: [
      { adminEmail: { contains: q, mode: "insensitive" } },
      { firmName: { contains: q, mode: "insensitive" } },
      { detail: { contains: q, mode: "insensitive" } },
      { action: { contains: q.toLowerCase().replace(/\s+/g, "_") } },
    ] } : {}),
  };
  // Numbered pages (the Activity screen): a page and the total. Without `page`, the cursor behaviour the firm screen uses.
  if (opts.page !== undefined) {
    const page = Math.max(1, Math.floor(opts.page) || 1);
    const [rows, total] = await Promise.all([
      platformPrisma.platformAuditLog.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: PAGE, skip: (page - 1) * PAGE }),
      platformPrisma.platformAuditLog.count({ where }),
    ]);
    return { rows, nextCursor: null as string | null, total, page, pageSize: PAGE };
  }
  const rows = await platformPrisma.platformAuditLog.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: PAGE + 1,
    ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
  });
  const page = rows.slice(0, PAGE);
  return { rows: page, nextCursor: rows.length > PAGE ? page[page.length - 1].id : null, total: undefined as number | undefined, page: undefined as number | undefined, pageSize: PAGE };
}
