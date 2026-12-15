/**
 * A firm's own list of site visit types or meeting types (two separate lists with the same rules).
 * Anyone in the firm who works on projects (Admin, Team Lead, Staff) may list them and add one; other firms never see them
 * (RLS firm_isolation + explicit firm filters). A name whose key matches an existing type is refused with 409 DUPLICATE and
 * the existing type, so the picker can offer it. Renaming and archiving are Admin-only. A firm without any type (created after
 * the migration) gets the standard list on first use.
 */
import type { AuthContext } from "./auth.service";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { httpError } from "./event.service";
import { typeKey } from "@/lib/site-visit-types";

const isAdmin = (ctx: AuthContext) => ctx.role === "admin" || ctx.role === "super_admin";
const mayUse = (ctx: AuthContext) => isAdmin(ctx) || ctx.role === "team_lead" || ctx.role === "staff";
export interface EventTypeRecord { id: string; name: string; archived: boolean }
const out = (t: { id: string; name: string; archivedAt: Date | null }): EventTypeRecord => ({ id: t.id, name: t.name, archived: !!t.archivedAt });

interface TypeConfig { model: "siteVisitType" | "meetingType"; entity: string; label: string; defaults: readonly string[] }

export function makeEventTypeService(cfg: TypeConfig) {
  // one of two Prisma delegates with the same shape (siteVisitType / meetingType)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const m = (tx: AuthTx) => (tx as any)[cfg.model];

  function cleanName(v: unknown): { name: string; key: string } {
    const name = typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "";
    if (!name || name.length > 80) throw httpError(`A ${cfg.label} needs a name of 1 to 80 characters`, 422);
    const key = typeKey(name);
    if (!key) throw httpError(`A ${cfg.label} name needs letters or digits`, 422);
    return { name, key };
  }

  async function ensureDefaults(tx: AuthTx, firmId: string) {
    if ((await m(tx).count({ where: { firmId } })) > 0) return;
    await m(tx).createMany({ data: cfg.defaults.map((name) => ({ firmId, name, nameKey: typeKey(name) })), skipDuplicates: true });
  }

  async function list(ctx: AuthContext, opts: { includeArchived?: boolean } = {}): Promise<EventTypeRecord[]> {
    if (!mayUse(ctx)) throw httpError("Forbidden", 403);
    return withAuthTx(ctx, async (tx) => {
      if (!ctx.readOnly) await ensureDefaults(tx, ctx.firmId); // a read-only firm just sees an empty list
      const rows = await m(tx).findMany({ where: { firmId: ctx.firmId, ...(opts.includeArchived ? {} : { archivedAt: null }) }, orderBy: { name: "asc" } });
      return rows.map(out);
    });
  }

  async function create(ctx: AuthContext, input: Record<string, unknown>): Promise<EventTypeRecord> {
    if (!mayUse(ctx)) throw httpError("Forbidden", 403);
    const { name, key } = cleanName(input.name);
    return withAuthTx(ctx, async (tx) => {
      await ensureDefaults(tx, ctx.firmId);
      const existing = await m(tx).findFirst({ where: { firmId: ctx.firmId, nameKey: key } });
      if (existing) {
        throw Object.assign(httpError(`"${existing.name}" is already in the list${existing.archivedAt ? " (archived)" : ""}`, 409, "DUPLICATE"), { existing: out(existing) });
      }
      const row = await m(tx).create({ data: { firmId: ctx.firmId, name, nameKey: key, createdById: ctx.userId } });
      await tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, entity: cfg.entity, entityId: row.id, action: "created", description: `${cap(cfg.label)} added: ${name}`, metadata: {} } });
      return out(row);
    });
  }

  async function update(ctx: AuthContext, id: string, input: Record<string, unknown>): Promise<EventTypeRecord> {
    if (!isAdmin(ctx)) throw httpError(`Forbidden: only an Admin can rename or archive ${cfg.label}s`, 403);
    return withAuthTx(ctx, async (tx) => {
      const row = await m(tx).findFirst({ where: { id, firmId: ctx.firmId } });
      if (!row) throw httpError(`${cap(cfg.label)} not found`, 404);
      const data: Record<string, unknown> = {};
      if (input.name !== undefined) {
        const { name, key } = cleanName(input.name);
        const clash = await m(tx).findFirst({ where: { firmId: ctx.firmId, nameKey: key, id: { not: id } } });
        if (clash) throw Object.assign(httpError(`"${clash.name}" is already in the list`, 409, "DUPLICATE"), { existing: out(clash) });
        data.name = name; data.nameKey = key;
      }
      if (input.archived !== undefined) data.archivedAt = input.archived === true ? new Date() : null;
      if (!Object.keys(data).length) throw httpError("Nothing to update", 422);
      const updated = await m(tx).update({ where: { id }, data });
      await tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, entity: cfg.entity, entityId: id, action: "updated", description: `${cap(cfg.label)} updated: ${updated.name}`, metadata: { fields: Object.keys(data) } } });
      return out(updated);
    });
  }

  return { list, create, update };
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
