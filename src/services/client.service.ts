/**
 * The firm's client directory: Admin and Accounts (docs/FIRM_BUSINESS_PLAN.md step 1). Team Leads only have the name picker of the New
 * project form (project.service listClientsForPicker). A record that looks like an existing client is refused once with DUPLICATE_CLIENT;
 * the person can save it anyway.
 */
import type { AuthContext } from "./auth.service";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { httpError } from "./event.service";
import { canUseClients, clientLabel, parseClient, sameContact, type ClientInput } from "@/lib/crm";

const SELECT = { id: true, name: true, company: true, phone: true, email: true, address: true, stateCode: true, gstin: true, notes: true, createdAt: true } as const;
type Row = { id: string; name: string; company: string | null; phone: string | null; email: string; address: string | null; stateCode: string; gstin: string | null; notes: string | null; createdAt: Date };
export interface ClientRecord extends ClientInput { id: string; createdAt: string }
export interface ClientListItem extends ClientRecord { projects: number; liveProjects: number }
export interface ClientDetail extends ClientRecord { projects: Array<{ id: string; name: string; code: string | null; status: string }>; leads: number }

const out = (c: Row): ClientRecord => ({
  id: c.id, name: c.name, company: c.company ?? "", phone: c.phone ?? "", email: c.email, address: c.address ?? "", stateCode: c.stateCode, gstin: c.gstin ?? "",
  notes: c.notes ?? "", createdAt: c.createdAt.toISOString(),
});
const toRow = ({ company, phone, address, gstin, notes, ...rest }: ClientInput) =>
  ({ ...rest, company: company || null, phone: phone || null, address: address || null, gstin: gstin || null, notes: notes || null });

function requireAccess(ctx: AuthContext) {
  if (!canUseClients(ctx.role)) throw httpError("Forbidden: only an Admin or Accounts can open the client list", 403);
}

/** Clients that look like the same person or company. */
export async function matchingClientsTx(tx: AuthTx, firmId: string, who: { phone?: string; email?: string; gstin?: string }, exceptId?: string) {
  const all = await tx.client.findMany({
    where: { firmId, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true, name: true, company: true, phone: true, email: true, gstin: true }, orderBy: { name: "asc" },
  });
  return all.flatMap((c) => {
    const same = sameContact(who, c);
    return same ? [{ id: c.id, label: clientLabel(c), same }] : [];
  });
}

async function refuseDuplicate(tx: AuthTx, firmId: string, who: { phone?: string; email?: string; gstin?: string }, exceptId?: string) {
  const [m] = await matchingClientsTx(tx, firmId, who, exceptId);
  if (m) throw httpError(`${m.label} has the same ${m.same}. Is it the same client?`, 409, "DUPLICATE_CLIENT");
}

const wantsDuplicate = (body: unknown) => (body as { allowDuplicate?: unknown } | null)?.allowDuplicate === true;

/** One activity line. The firm's log is read widely, so it names the client and nothing else. */
const log = (tx: AuthTx, ctx: AuthContext, id: string, action: string, description: string) =>
  tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, entity: "client", entityId: id, action, description } });

export async function createClientTx(tx: AuthTx, ctx: AuthContext, input: ClientInput, allowDuplicate: boolean) {
  if (!allowDuplicate) await refuseDuplicate(tx, ctx.firmId, input);
  const c = await tx.client.create({ data: { firmId: ctx.firmId, ...toRow(input) } });
  await log(tx, ctx, c.id, "created", `Client added: ${c.name}`);
  return c;
}

export async function listClients(ctx: AuthContext): Promise<ClientListItem[]> {
  requireAccess(ctx);
  return withAuthTx(ctx, async (tx) => {
    const [clients, counts] = await Promise.all([
      tx.client.findMany({ where: { firmId: ctx.firmId }, select: SELECT, orderBy: { name: "asc" } }),
      tx.project.groupBy({ by: ["clientId", "status"], where: { firmId: ctx.firmId, clientId: { not: null } }, _count: { _all: true } }),
    ]);
    const by = new Map<string, { projects: number; liveProjects: number }>();
    for (const r of counts) {
      const c = by.get(r.clientId!) ?? { projects: 0, liveProjects: 0 };
      c.projects += r._count._all;
      if (r.status === "active" || r.status === "on_hold") c.liveProjects += r._count._all;
      by.set(r.clientId!, c);
    }
    return clients.map((c) => ({ ...out(c), ...(by.get(c.id) ?? { projects: 0, liveProjects: 0 }) }));
  });
}

export async function getClient(ctx: AuthContext, id: string): Promise<ClientDetail> {
  requireAccess(ctx);
  return withAuthTx(ctx, async (tx) => {
    const c = await tx.client.findFirst({
      where: { id, firmId: ctx.firmId },
      select: { ...SELECT, projects: { select: { id: true, name: true, code: true, status: true }, orderBy: { createdAt: "desc" } }, _count: { select: { leads: true } } },
    });
    if (!c) throw httpError("Client not found", 404);
    return { ...out(c), projects: c.projects, leads: c._count.leads };
  });
}

export async function createClient(ctx: AuthContext, body: unknown) {
  requireAccess(ctx);
  const input = parseClient(body);
  return withAuthTx(ctx, (tx) => createClientTx(tx, ctx, input, wantsDuplicate(body)));
}

export async function updateClient(ctx: AuthContext, id: string, body: unknown): Promise<ClientRecord> {
  requireAccess(ctx);
  const input = parseClient(body);
  return withAuthTx(ctx, async (tx) => {
    const old = await tx.client.findFirst({ where: { id, firmId: ctx.firmId }, select: SELECT });
    if (!old) throw httpError("Client not found", 404);
    // Only a changed phone, email or GSTIN is compared, so that correcting an address never asks about a known twin.
    if (!wantsDuplicate(body)) {
      await refuseDuplicate(tx, ctx.firmId, {
        phone: input.phone === (old.phone ?? "") ? "" : input.phone, email: input.email === old.email ? "" : input.email, gstin: input.gstin === (old.gstin ?? "") ? "" : input.gstin,
      }, id);
    }
    const c = await tx.client.update({ where: { id }, data: toRow(input), select: SELECT });
    await log(tx, ctx, id, "updated", `Client details changed: ${c.name}`);
    return out(c);
  });
}

export async function deleteClient(ctx: AuthContext, id: string) {
  if (ctx.role !== "admin") throw httpError("Forbidden: only an Admin can delete a client", 403);
  return withAuthTx(ctx, async (tx) => {
    const c = await tx.client.findFirst({ where: { id, firmId: ctx.firmId }, select: { name: true, _count: { select: { projects: true, leads: true, invoices: true } } } });
    if (!c) throw httpError("Client not found", 404);
    if (c._count.projects) throw httpError("This client has projects, so it cannot be deleted", 409);
    if (c._count.leads) throw httpError("This client came from a lead, so it cannot be deleted", 409);
    if (c._count.invoices) throw httpError("This client has invoices, so it cannot be deleted", 409);
    await tx.client.delete({ where: { id } });
    await log(tx, ctx, id, "deleted", `Client deleted: ${c.name}`);
  });
}
