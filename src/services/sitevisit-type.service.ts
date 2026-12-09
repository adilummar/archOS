/**
 * The firm's list of site visit types. Anyone in the firm who works on projects (Admin, Team Lead, Staff) may list them and add
 * one; a name whose key matches an existing type is refused with 409 DUPLICATE and the existing type, so the picker can offer it.
 * Renaming and archiving are Admin-only. A firm without any type (created after the migration) gets the standard ten on first use.
 */
import type { AuthContext } from "./auth.service";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { httpError } from "./event.service";
import { DEFAULT_VISIT_TYPES, typeKey } from "@/lib/site-visit-types";

const isAdmin = (ctx: AuthContext) => ctx.role === "admin" || ctx.role === "super_admin";
const mayUse = (ctx: AuthContext) => isAdmin(ctx) || ctx.role === "team_lead" || ctx.role === "staff";
export interface VisitTypeRecord { id: string; name: string; archived: boolean }
const out = (t: { id: string; name: string; archivedAt: Date | null }): VisitTypeRecord => ({ id: t.id, name: t.name, archived: !!t.archivedAt });

function cleanName(v: unknown): { name: string; key: string } {
  const name = typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "";
  if (!name || name.length > 80) throw httpError("A visit type needs a name of 1 to 80 characters", 422);
  const key = typeKey(name);
  if (!key) throw httpError("A visit type name needs letters or digits", 422);
  return { name, key };
}

async function ensureDefaults(tx: AuthTx, firmId: string) {
  if ((await tx.siteVisitType.count({ where: { firmId } })) > 0) return;
  await tx.siteVisitType.createMany({ data: DEFAULT_VISIT_TYPES.map((name) => ({ firmId, name, nameKey: typeKey(name) })), skipDuplicates: true });
}

export async function listVisitTypes(ctx: AuthContext, opts: { includeArchived?: boolean } = {}): Promise<VisitTypeRecord[]> {
  if (!mayUse(ctx)) throw httpError("Forbidden", 403);
  return withAuthTx(ctx, async (tx) => {
    await ensureDefaults(tx, ctx.firmId);
    const rows = await tx.siteVisitType.findMany({ where: { firmId: ctx.firmId, ...(opts.includeArchived ? {} : { archivedAt: null }) }, orderBy: { name: "asc" } });
    return rows.map(out);
  });
}

export async function createVisitType(ctx: AuthContext, input: Record<string, unknown>): Promise<VisitTypeRecord> {
  if (!mayUse(ctx)) throw httpError("Forbidden", 403);
  const { name, key } = cleanName(input.name);
  return withAuthTx(ctx, async (tx) => {
    await ensureDefaults(tx, ctx.firmId);
    const existing = await tx.siteVisitType.findFirst({ where: { firmId: ctx.firmId, nameKey: key } });
    if (existing) {
      throw Object.assign(httpError(`"${existing.name}" is already in the list${existing.archivedAt ? " (archived)" : ""}`, 409, "DUPLICATE"), { existing: out(existing) });
    }
    const row = await tx.siteVisitType.create({ data: { firmId: ctx.firmId, name, nameKey: key, createdById: ctx.userId } });
    await tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, entity: "site_visit_type", entityId: row.id, action: "created", description: `Visit type added: ${name}`, metadata: {} } });
    return out(row);
  });
}

export async function updateVisitType(ctx: AuthContext, id: string, input: Record<string, unknown>): Promise<VisitTypeRecord> {
  if (!isAdmin(ctx)) throw httpError("Forbidden: only an Admin can rename or archive visit types", 403);
  return withAuthTx(ctx, async (tx) => {
    const row = await tx.siteVisitType.findFirst({ where: { id, firmId: ctx.firmId } });
    if (!row) throw httpError("Visit type not found", 404);
    const data: Record<string, unknown> = {};
    if (input.name !== undefined) {
      const { name, key } = cleanName(input.name);
      const clash = await tx.siteVisitType.findFirst({ where: { firmId: ctx.firmId, nameKey: key, id: { not: id } } });
      if (clash) throw Object.assign(httpError(`"${clash.name}" is already in the list`, 409, "DUPLICATE"), { existing: out(clash) });
      data.name = name; data.nameKey = key;
    }
    if (input.archived !== undefined) data.archivedAt = input.archived === true ? new Date() : null;
    if (!Object.keys(data).length) throw httpError("Nothing to update", 422);
    const updated = await tx.siteVisitType.update({ where: { id }, data });
    await tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, entity: "site_visit_type", entityId: id, action: "updated", description: `Visit type updated: ${updated.name}`, metadata: { fields: Object.keys(data) } } });
    return out(updated);
  });
}
