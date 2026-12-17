/**
 * Leads (docs/FIRM_BUSINESS_PLAN.md step 1). Admin sees and gives out every lead; everybody else sees only the leads given to them (owner,
 * 2026-12-11). The expected fee goes to Admin and Accounts only. Every change is kept as a note on the lead; the firm's activity log is read
 * more widely, so leads are not written there.
 */
import type { AuthContext } from "./auth.service";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { httpError } from "./event.service";
import { createClientTx, matchingClientsTx } from "./client.service";
import { clearLeadProposalsTx, leadProposalNotesTx, type LeadProposalNote } from "./proposal.service";
import { getDateInTimezone, getTodayInTimezone } from "@/lib/timezone";
import { canUseCrm } from "@/lib/crm-access";
import { dayLabel } from "@/lib/alerts";
import {
  canSeeLeadFee, clientLabel, isOpenStage, parseClient, parseFollowUp, parseLead, parseNote, parseStage, STAGE_LABEL,
  type LeadSource, type LeadStage,
} from "@/lib/crm";

const isAdmin = (ctx: AuthContext) => ctx.role === "admin" || ctx.role === "super_admin";
/** Leads are for Admins and the people an Admin gave access to (owner 2026-12-17, ROLE-05). */
function requireCrm(ctx: AuthContext) {
  if (!canUseCrm(ctx.role, ctx.crmAccess)) throw httpError("Forbidden: ask an Admin for access to Leads", 403);
}
const visible = (ctx: AuthContext) => (isAdmin(ctx) ? { firmId: ctx.firmId } : { firmId: ctx.firmId, ownerId: ctx.userId });

export interface LeadRecord {
  id: string; name: string; company: string; phone: string; email: string; projectType: string; location: string; source: LeadSource; stage: LeadStage;
  /** Absent for people who may not see money. */
  expectedFee?: number | null;
  ownerId: string; ownerName: string; followUpDate: string | null; followUpNote: string; lostReason: string; closedDay: string | null;
  clientId: string | null; projectId: string | null; createdDay: string;
}
export interface LeadList {
  today: string;
  leads: LeadRecord[];
  /** Admin only: who a lead can be given to. */
  people: Array<{ id: string; name: string }>;
}
export interface LeadDetail extends LeadRecord {
  notes: Array<{ id: string; kind: string; text: string; at: string; by: string }>;
  client: { id: string; label: string } | null;
  project: { id: string; name: string; code: string | null } | null;
  /** Existing clients with the same phone or email (won leads without a client). */
  matches: Array<{ id: string; label: string; same: string }>;
  /** Its proposals (step 4), newest first, without the fee: everybody who sees the lead may see that one was sent or accepted. */
  proposals: LeadProposalNote[];
}

const findRow = (tx: AuthTx, ctx: AuthContext, id: string) =>
  tx.lead.findFirst({ where: { id, ...visible(ctx) }, include: { owner: { select: { name: true } } } });
type Row = NonNullable<Awaited<ReturnType<typeof findRow>>>;

function out(ctx: AuthContext, l: Row, tz: string): LeadRecord {
  return {
    id: l.id, name: l.name, company: l.company, phone: l.phone, email: l.email, projectType: l.projectType, location: l.location,
    source: l.source as LeadSource, stage: l.stage as LeadStage, ownerId: l.ownerId, ownerName: l.owner.name, followUpDate: l.followUpDate,
    followUpNote: l.followUpNote, lostReason: l.lostReason, closedDay: l.closedAt && getDateInTimezone(l.closedAt, tz), clientId: l.clientId,
    projectId: l.projectId, createdDay: getDateInTimezone(l.createdAt, tz),
    ...(canSeeLeadFee(ctx.role) ? { expectedFee: l.expectedFee === null ? null : Number(l.expectedFee) } : {}),
  };
}

async function firmTz(tx: AuthTx, firmId: string) {
  return (await tx.firm.findUnique({ where: { id: firmId }, select: { timezone: true } }))?.timezone || "Asia/Kolkata";
}

/** The lead, locked until the transaction ends; 404 when it is not there or not the caller's. */
async function lockLead(tx: AuthTx, ctx: AuthContext, id: string): Promise<Row> {
  await tx.$queryRaw`SELECT "id" FROM "Lead" WHERE "id" = ${id} AND "firmId" = ${ctx.firmId} FOR UPDATE`;
  const row = await findRow(tx, ctx, id);
  if (!row) throw httpError("Lead not found", 404);
  return row;
}

const addNoteTx = (tx: AuthTx, ctx: AuthContext, leadId: string, text: string, kind = "change") =>
  tx.leadNote.create({ data: { firmId: ctx.firmId, leadId, kind, text, createdById: ctx.userId } });

/** Only an Admin can give a lead to somebody else. `name` is set when it changes hands. */
async function ownerFor(tx: AuthTx, ctx: AuthContext, body: unknown, current: string): Promise<{ id: string; name: string | null }> {
  const wanted = (body as { ownerId?: unknown }).ownerId;
  if (!isAdmin(ctx) || wanted === undefined || wanted === current) return { id: current, name: null };
  const user = typeof wanted === "string" ? await tx.user.findFirst({ where: { id: wanted, firmId: ctx.firmId, status: "active" }, select: { id: true, name: true } }) : null;
  if (!user) throw httpError("Choose an active person of your team", 422);
  return user;
}

export async function listLeads(ctx: AuthContext): Promise<LeadList> {
  requireCrm(ctx);
  return withAuthTx(ctx, async (tx) => {
    const tz = await firmTz(tx, ctx.firmId);
    const [rows, people] = await Promise.all([
      tx.lead.findMany({ where: visible(ctx), include: { owner: { select: { name: true } } }, orderBy: { createdAt: "desc" } }),
      isAdmin(ctx) ? tx.user.findMany({ where: { firmId: ctx.firmId, status: "active" }, select: { id: true, name: true }, orderBy: { name: "asc" } }) : [],
    ]);
    return { today: getTodayInTimezone(tz), leads: rows.map((l) => out(ctx, l, tz)), people };
  });
}

async function detail(tx: AuthTx, ctx: AuthContext, id: string): Promise<LeadDetail> {
  const tz = await firmTz(tx, ctx.firmId);
  const row = await findRow(tx, ctx, id);
  if (!row) throw httpError("Lead not found", 404);
  const [notes, client, project, matches, proposals] = await Promise.all([
    tx.leadNote.findMany({ where: { leadId: id, firmId: ctx.firmId }, include: { createdBy: { select: { name: true } } }, orderBy: [{ createdAt: "desc" }, { id: "asc" }] }),
    row.clientId ? tx.client.findFirst({ where: { id: row.clientId, firmId: ctx.firmId }, select: { id: true, name: true, company: true } }) : null,
    row.projectId ? tx.project.findFirst({ where: { id: row.projectId, firmId: ctx.firmId }, select: { id: true, name: true, code: true } }) : null,
    row.stage === "won" && !row.clientId ? matchingClientsTx(tx, ctx.firmId, row) : [],
    leadProposalNotesTx(tx, ctx.firmId, id, getTodayInTimezone(tz)),
  ]);
  return {
    ...out(ctx, row, tz), project, matches, proposals, client: client && { id: client.id, label: clientLabel(client) },
    notes: notes.map((n) => ({ id: n.id, kind: n.kind, text: n.text, at: n.createdAt.toISOString(), by: n.createdBy.name })),
  };
}

export const getLead = (ctx: AuthContext, id: string): Promise<LeadDetail> => {
  requireCrm(ctx);
  return withAuthTx(ctx, (tx) => detail(tx, ctx, id));
};

export async function createLead(ctx: AuthContext, body: unknown): Promise<LeadDetail> {
  requireCrm(ctx);
  const input = parseLead(body, ctx.role);
  return withAuthTx(ctx, async (tx) => {
    const follow = parseFollowUp(body, getTodayInTimezone(await firmTz(tx, ctx.firmId)));
    const owner = await ownerFor(tx, ctx, body, ctx.userId);
    const lead = await tx.lead.create({ data: { firmId: ctx.firmId, ...input, ...follow, ownerId: owner.id, createdById: ctx.userId } });
    await addNoteTx(tx, ctx, lead.id, owner.name ? `Lead added and given to ${owner.name}` : "Lead added");
    return detail(tx, ctx, lead.id);
  });
}

/** The details and who has it. The follow-up is changed with a note (addLeadNote). */
export async function updateLead(ctx: AuthContext, id: string, body: unknown): Promise<LeadDetail> {
  requireCrm(ctx);
  const input = parseLead(body, ctx.role);
  return withAuthTx(ctx, async (tx) => {
    const old = await lockLead(tx, ctx, id);
    const owner = await ownerFor(tx, ctx, body, old.ownerId);
    await tx.lead.update({ where: { id }, data: { ...input, ownerId: owner.id } });
    await addNoteTx(tx, ctx, id, owner.name ? `Given to ${owner.name}` : "Details changed");
    return detail(tx, ctx, id);
  });
}

export async function setLeadStage(ctx: AuthContext, id: string, body: unknown): Promise<LeadDetail> {
  requireCrm(ctx);
  const { stage, lostReason } = parseStage(body);
  return withAuthTx(ctx, async (tx) => {
    const old = await lockLead(tx, ctx, id);
    if (old.projectId) throw httpError("This lead already became a project, so its stage cannot change", 409);
    if (old.stage === stage && old.lostReason === lostReason) return detail(tx, ctx, id);
    const open = isOpenStage(stage);
    await tx.lead.update({ where: { id }, data: { stage, lostReason, closedAt: open ? null : new Date(), ...(open ? {} : { followUpDate: null, followUpNote: "" }) } });
    const text = stage === "lost" ? `Lost: ${lostReason}`
      : open && !isOpenStage(old.stage) ? `Opened again: ${STAGE_LABEL[stage]}`
      : `${STAGE_LABEL[old.stage as LeadStage]} to ${STAGE_LABEL[stage]}`;
    await addNoteTx(tx, ctx, id, text);
    return detail(tx, ctx, id);
  });
}

/** What happened (optional), and when to get in touch next. */
export async function addLeadNote(ctx: AuthContext, id: string, body: unknown): Promise<LeadDetail> {
  requireCrm(ctx);
  const b = (body ?? {}) as { text?: unknown; followUpDate?: unknown };
  const setsFollowUp = b.followUpDate !== undefined;
  // Only the next date may be changed without writing anything.
  const note = setsFollowUp && (b.text === undefined || b.text === "") ? null : parseNote(body);
  return withAuthTx(ctx, async (tx) => {
    const lead = await lockLead(tx, ctx, id);
    if (note) await addNoteTx(tx, ctx, id, note.text, note.kind);
    if (setsFollowUp && isOpenStage(lead.stage)) {
      const follow = parseFollowUp(body, getTodayInTimezone(await firmTz(tx, ctx.firmId)), lead.followUpDate);
      if (follow.followUpDate !== lead.followUpDate || follow.followUpNote !== lead.followUpNote) {
        await tx.lead.update({ where: { id }, data: follow });
        await addNoteTx(tx, ctx, id, follow.followUpDate ? `Next follow-up: ${dayLabel(follow.followUpDate)}${follow.followUpNote ? `, ${follow.followUpNote}` : ""}` : "No follow-up planned");
      }
    }
    return detail(tx, ctx, id);
  });
}

export async function deleteLead(ctx: AuthContext, id: string) {
  requireCrm(ctx);
  if (!isAdmin(ctx)) throw httpError("Forbidden: only an Admin can delete a lead", 403);
  return withAuthTx(ctx, async (tx) => {
    const lead = await lockLead(tx, ctx, id);
    if (lead.projectId) throw httpError("This lead became a project, so it stays in the records", 409);
    await clearLeadProposalsTx(tx, ctx.firmId, id);
    await tx.lead.delete({ where: { id } });
    await tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, entity: "lead", entityId: id, action: "deleted", description: "A lead was deleted" } });
  });
}

// ── A won lead becomes a client and a project ───────────────────────────────────────────────────

/** Converting makes a project, so it is for the people who may make one. */
function requireConvert(ctx: AuthContext) {
  if (!isAdmin(ctx) && ctx.role !== "team_lead") throw httpError("Forbidden: an Admin or Team Lead makes the project", 403);
}

/** Links the won lead to an existing client ({ clientId }) or makes one from the lead's own details ({ newClient: true }). */
export async function setLeadClient(ctx: AuthContext, id: string, body: unknown): Promise<LeadDetail> {
  requireCrm(ctx);
  requireConvert(ctx);
  const b = (body ?? {}) as { clientId?: unknown; newClient?: unknown; allowDuplicate?: unknown };
  return withAuthTx(ctx, async (tx) => {
    const lead = await lockLead(tx, ctx, id);
    if (lead.projectId) throw httpError("This lead already became a project", 409);
    if (lead.stage !== "won") throw httpError("Mark the lead as won first", 409);
    let client: { id: string; name: string; company: string | null } | null = null;
    if (b.newClient === true) {
      if (lead.clientId) throw httpError("This lead already has a client", 409);
      client = await createClientTx(tx, ctx, parseClient({ name: lead.name, company: lead.company, phone: lead.phone, email: lead.email }), b.allowDuplicate === true);
    } else if (typeof b.clientId === "string") {
      client = await tx.client.findFirst({ where: { id: b.clientId, firmId: ctx.firmId }, select: { id: true, name: true, company: true } });
    }
    if (!client) throw httpError("Choose a client", 422);
    if (client.id !== lead.clientId) {
      await tx.lead.update({ where: { id }, data: { clientId: client.id } });
      await addNoteTx(tx, ctx, id, `${b.newClient === true ? "New client" : "Client"}: ${clientLabel(client)}`);
    }
    return detail(tx, ctx, id);
  });
}

/** Called while the project is being made (project.service), in the same transaction. Returns the step that links the two. */
export async function claimLeadTx(tx: AuthTx, ctx: AuthContext, leadId: string, clientId: string | undefined) {
  requireConvert(ctx);
  const lead = await lockLead(tx, ctx, leadId);
  if (lead.projectId) throw httpError("This lead already became a project", 409);
  if (lead.stage !== "won" || !lead.clientId) throw httpError("Mark the lead as won and choose its client first", 409);
  if (clientId !== lead.clientId) throw httpError("The project must be for the lead's own client", 409);
  return async (project: { id: string; name: string }) => {
    await tx.lead.update({ where: { id: leadId }, data: { projectId: project.id } });
    await addNoteTx(tx, ctx, leadId, `Became the project ${project.name}`);
  };
}
