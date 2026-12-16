/**
 * Proposals to leads (docs/FIRM_BUSINESS_PLAN.md step 4, migration 20261229, owner decisions 2026-12-16). Admin and Accounts only: the fee and
 * the schedule are never sent to anybody else. The lead's own page shows everybody who sees the lead only "Proposal R1 sent on 12 Dec".
 * A draft changes freely. Sending R0 gives it the next number of the firm's series (PR/26-27/0001) under a lock and freezes the firm's details;
 * the database then refuses changes. A revision is a new draft with the same number; sending it replaces the one before. Accepting one marks
 * the lead won, and the project made from the lead starts with its fee and (in the payment schedule editor) its schedule.
 */
import type { AuthContext } from "./auth.service";
import type { Prisma } from "@prisma/client";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { httpError } from "./event.service";
import { firmOf, n } from "./invoice.service";
import { addDays } from "@/lib/staff-calendar";
import { getDateInTimezone } from "@/lib/timezone";
import { financialYear } from "@/lib/billing";
import { dayLabel } from "@/lib/alerts";
import { clientLabel, STAGE_LABEL, type LeadStage } from "@/lib/crm";
import {
  ACCEPTED_HOW, canChangeProposalTexts, canPropose, gstOn, parseAccept, parseProposal, parseProposalSettings, proposalLabel, proposalNumber,
  scheduleAmounts, sendProblems, shownStatus, titleFromLead,
  type AcceptedHow, type FeeType, type ProposalSettingsInput, type ProposalStatus, type SchedulePart, type ShownStatus,
} from "@/lib/proposals";

export interface ProposalSeller { legalName: string; address: string; stateCode: string; gstin: string; pan: string; email: string; phone: string }
export interface ProposalSettingsView { canEdit: boolean; settings: ProposalSettingsInput }
export interface ProposalRow {
  id: string; label: string; leadId: string; leadName: string; title: string; status: ProposalStatus; shown: ShownStatus;
  fee: number; proposalDate: string; validUntil: string;
}
export interface ProposalList {
  today: string; proposals: ProposalRow[];
  /** Leads a new proposal can be written for: no proposal yet, not lost, no project. */
  leads: Array<{ id: string; label: string }>;
}
export interface ProposalView extends ProposalRow {
  number: string | null; revision: number; version: string; today: string;
  client: { name: string; company: string; address: string };
  scope: string; included: string; excluded: string; terms: string;
  feeType: FeeType; constructionCost: number | null; feePercent: number | null; gstRate: number; gst: number;
  schedule: Array<SchedulePart & { amount: number }>;
  /** Frozen when sent; a draft shows today's Company Details. */
  seller: ProposalSeller;
  sent: { at: string; by: string } | null;
  accepted: { on: string; how: AcceptedHow; note: string; by: string } | null;
  /** Every revision of this proposal, newest first. */
  revisions: Array<{ id: string; label: string; shown: ShownStatus; proposalDate: string }>;
  /** Draft only: what still stops "Mark as sent". */
  problems: string[];
  canRevise: boolean; canAccept: boolean;
  lead: { stage: LeadStage; projectId: string | null };
}
/** What anybody who sees the lead may see of its proposals (no money). */
export interface LeadProposalNote { id: string; label: string; shown: ShownStatus; sentDay: string | null; acceptedOn: string | null }

function requirePropose(ctx: AuthContext) {
  if (!canPropose(ctx.role)) throw httpError("Only an Admin or Accounts can work with proposals", 403);
}
/** One lock per firm for proposal numbers (not shared with invoices). */
const lockSeries = (tx: AuthTx, firmId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`archos_proposal:${firmId}`}))`;
const lockRow = (tx: AuthTx, firmId: string, id: string) => tx.$queryRaw`SELECT "id" FROM "Proposal" WHERE "id" = ${id} AND "firmId" = ${firmId} FOR UPDATE`;
const lockLead = (tx: AuthTx, firmId: string, id: string) => tx.$queryRaw`SELECT "id" FROM "Lead" WHERE "id" = ${id} AND "firmId" = ${firmId} FOR UPDATE`;

const sellerOf = (s: Awaited<ReturnType<typeof firmOf>>["seller"]): ProposalSeller => ({
  legalName: s.legalName, address: s.address, stateCode: s.stateCode, gstin: s.gstin, pan: s.pan, email: s.email, phone: s.phone,
});
/** GST is added at the invoice settings' rate; a firm without a GSTIN charges none. */
const rateOf = (f: Awaited<ReturnType<typeof firmOf>>) => (f.seller.gstin ? f.settings.gstRate : 0);
const scheduleOf = (v: Prisma.JsonValue): SchedulePart[] =>
  Array.isArray(v) ? v.flatMap((p) => (p && typeof p === "object" && !Array.isArray(p) ? [{ name: String(p.name ?? ""), percent: Number(p.percent ?? 0) }] : [])) : [];

const proposalInclude = {
  lead: { select: { name: true, company: true, stage: true, projectId: true } },
  sentBy: { select: { name: true } }, acceptedBy: { select: { name: true } },
} satisfies Prisma.ProposalInclude;
type Full = Prisma.ProposalGetPayload<{ include: typeof proposalInclude }>;

const rowOf = (p: Pick<Full, "id" | "number" | "revision" | "leadId" | "title" | "status" | "fee" | "proposalDate" | "validUntil"> & { lead: { name: string; company: string } }, today: string): ProposalRow => ({
  id: p.id, label: proposalLabel(p), leadId: p.leadId, leadName: clientLabel({ name: p.lead.name, company: p.lead.company }), title: p.title,
  status: p.status as ProposalStatus, shown: shownStatus(p.status as ProposalStatus, p.validUntil, today), fee: n(p.fee),
  proposalDate: p.proposalDate, validUntil: p.validUntil,
});

async function settingsOf(tx: AuthTx, firmId: string): Promise<ProposalSettingsInput> {
  const s = await tx.proposalSettings.findUnique({ where: { firmId } });
  return s ? { scope: s.scope, included: s.included, excluded: s.excluded, terms: s.terms, validDays: s.validDays } : { scope: "", included: "", excluded: "", terms: "", validDays: 30 };
}

// ── Standard texts ──────────────────────────────────────────────────────────────────────────────

export async function getProposalSettings(ctx: AuthContext): Promise<ProposalSettingsView> {
  requirePropose(ctx);
  return withAuthTx(ctx, async (tx) => ({ canEdit: canChangeProposalTexts(ctx.role), settings: await settingsOf(tx, ctx.firmId) }));
}

export async function saveProposalSettings(ctx: AuthContext, body: unknown): Promise<ProposalSettingsView> {
  if (!canChangeProposalTexts(ctx.role)) throw httpError("Only an Admin can change the standard proposal texts", 403);
  const input = parseProposalSettings(body);
  return withAuthTx(ctx, async (tx) => {
    await tx.proposalSettings.upsert({ where: { firmId: ctx.firmId }, create: { firmId: ctx.firmId, ...input }, update: input });
    return { canEdit: true, settings: input };
  });
}

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────

export async function listProposals(ctx: AuthContext): Promise<ProposalList> {
  requirePropose(ctx);
  return withAuthTx(ctx, async (tx) => {
    const f = await firmOf(tx, ctx.firmId);
    const [rows, leads] = await Promise.all([
      tx.proposal.findMany({
        where: { firmId: ctx.firmId, status: { not: "superseded" } }, take: 500,
        orderBy: [{ financialYear: { sort: "desc", nulls: "first" } }, { sequence: "desc" }, { revision: "desc" }, { createdAt: "desc" }],
        select: { id: true, number: true, revision: true, leadId: true, title: true, status: true, fee: true, proposalDate: true, validUntil: true, lead: { select: { name: true, company: true } } },
      }),
      tx.lead.findMany({
        where: { firmId: ctx.firmId, stage: { not: "lost" }, projectId: null, proposals: { none: {} } }, orderBy: { createdAt: "desc" }, take: 300,
        select: { id: true, name: true, company: true },
      }),
    ]);
    // A lead's draft revision and its sent one are both listed; the list shows each proposal once, the newest revision.
    const seen = new Set<string>();
    const proposals = rows.filter((r) => { const key = r.number ? `n:${r.number}` : `d:${r.id}`; if (seen.has(key)) return false; seen.add(key); return true; });
    return { today: f.today, proposals: proposals.map((p) => rowOf(p, f.today)), leads: leads.map((l) => ({ id: l.id, label: clientLabel(l) })) };
  });
}

async function view(tx: AuthTx, ctx: AuthContext, id: string): Promise<ProposalView> {
  const p = await tx.proposal.findFirst({ where: { id, firmId: ctx.firmId }, include: proposalInclude });
  if (!p) throw httpError("Proposal not found", 404);
  const f = await firmOf(tx, ctx.firmId);
  const tz = (await tx.firm.findUnique({ where: { id: ctx.firmId }, select: { timezone: true } }))?.timezone || "Asia/Kolkata";
  const revisions = await tx.proposal.findMany({
    where: { firmId: ctx.firmId, leadId: p.leadId }, orderBy: [{ revision: "desc" }, { createdAt: "desc" }],
    select: { id: true, number: true, revision: true, status: true, proposalDate: true, validUntil: true },
  });
  const draft = p.status === "draft";
  const fee = n(p.fee);
  const gstRate = draft ? rateOf(f) : n(p.gstRate);
  const schedule = scheduleOf(p.schedule);
  const amounts = scheduleAmounts(fee, schedule);
  const leadOpen = !p.lead.projectId && p.lead.stage !== "lost";
  const hasDraft = revisions.some((r) => r.status === "draft");
  return {
    ...rowOf(p, f.today), number: p.number, revision: p.revision, version: p.updatedAt.toISOString(), today: f.today,
    client: { name: p.clientName, company: p.clientCompany, address: p.clientAddress },
    scope: p.scope, included: p.included, excluded: p.excluded, terms: p.terms,
    feeType: p.feeType as FeeType, constructionCost: p.constructionCost === null ? null : n(p.constructionCost), feePercent: p.feePercent === null ? null : n(p.feePercent),
    gstRate, gst: gstOn(fee, gstRate), schedule: schedule.map((s, i) => ({ ...s, amount: amounts[i] })),
    seller: draft ? sellerOf(f.seller) : (p.seller as unknown as ProposalSeller),
    sent: p.sentAt ? { at: getDateInTimezone(p.sentAt, tz), by: p.sentBy?.name ?? "" } : null,
    accepted: p.acceptedAt ? { on: p.acceptedOn ?? "", how: p.acceptedHow as AcceptedHow, note: p.acceptedNote, by: p.acceptedBy?.name ?? "" } : null,
    revisions: revisions.map((r) => ({ id: r.id, label: proposalLabel(r), shown: shownStatus(r.status as ProposalStatus, r.validUntil, f.today), proposalDate: r.proposalDate })),
    problems: draft ? sendProblems({ scope: p.scope, fee, schedule, validUntil: p.validUntil }, f.seller.legalName, f.today) : [],
    canRevise: p.status === "sent" && leadOpen && !hasDraft,
    canAccept: p.status === "sent" && leadOpen,
    lead: { stage: p.lead.stage as LeadStage, projectId: p.lead.projectId },
  };
}

export async function getProposal(ctx: AuthContext, id: string): Promise<ProposalView> {
  requirePropose(ctx);
  return withAuthTx(ctx, (tx) => view(tx, ctx, id));
}

// ── Writing ─────────────────────────────────────────────────────────────────────────────────────

const noteTx = (tx: AuthTx, ctx: AuthContext, leadId: string, text: string) =>
  tx.leadNote.create({ data: { firmId: ctx.firmId, leadId, kind: "change", text, createdById: ctx.userId } });

/** A new draft (R0) for a lead without proposals, filled in from the lead and the firm's standard texts. Body { leadId }. */
export async function createProposal(ctx: AuthContext, body: unknown): Promise<ProposalView> {
  requirePropose(ctx);
  const leadId = (body as { leadId?: unknown } | null)?.leadId;
  if (typeof leadId !== "string" || !leadId) throw httpError("Choose a lead", 422);
  return withAuthTx(ctx, async (tx) => {
    await lockLead(tx, ctx.firmId, leadId);
    const lead = await tx.lead.findFirst({
      where: { id: leadId, firmId: ctx.firmId },
      include: { client: { select: { name: true, company: true, address: true } }, _count: { select: { proposals: true } } },
    });
    if (!lead) throw httpError("Lead not found", 404);
    if (lead.projectId) throw httpError("This lead already became a project", 409);
    if (lead.stage === "lost") throw httpError("This lead is marked as lost. Open it again first", 409);
    if (lead._count.proposals) throw httpError("This lead already has a proposal. Open it and make a revision", 409);
    const [f, s] = await Promise.all([firmOf(tx, ctx.firmId), settingsOf(tx, ctx.firmId)]);
    const fee = lead.expectedFee === null ? 0 : n(lead.expectedFee);
    const created = await tx.proposal.create({
      data: {
        firmId: ctx.firmId, leadId, title: titleFromLead(lead), proposalDate: f.today, validUntil: addDays(f.today, s.validDays),
        clientName: lead.client?.name ?? lead.name, clientCompany: lead.client?.company ?? lead.company, clientAddress: lead.client?.address ?? "",
        scope: s.scope, included: s.included, excluded: s.excluded, terms: s.terms, fee, gstRate: rateOf(f), createdById: ctx.userId,
      },
    });
    return view(tx, ctx, created.id);
  });
}

/** Saves a draft. Body: the whole proposal (lib/proposals parseProposal) and the version that was read. */
export async function updateProposal(ctx: AuthContext, id: string, body: unknown): Promise<ProposalView> {
  requirePropose(ctx);
  const input = parseProposal(body);
  const version = (body as { version?: unknown } | null)?.version;
  return withAuthTx(ctx, async (tx) => {
    await lockRow(tx, ctx.firmId, id);
    const p = await tx.proposal.findFirst({ where: { id, firmId: ctx.firmId }, select: { status: true, updatedAt: true } });
    if (!p) throw httpError("Proposal not found", 404);
    if (p.status !== "draft") throw httpError("A sent proposal cannot change. Make a revision instead", 409);
    if (typeof version === "string" && version !== p.updatedAt.toISOString()) throw httpError("Somebody else changed this proposal. Open it again to see their change", 409);
    const f = await firmOf(tx, ctx.firmId);
    await tx.proposal.update({
      where: { id },
      data: { ...input, schedule: input.schedule as unknown as Prisma.InputJsonValue, gstRate: rateOf(f) },
    });
    return view(tx, ctx, id);
  });
}

export async function deleteProposal(ctx: AuthContext, id: string): Promise<void> {
  requirePropose(ctx);
  return withAuthTx(ctx, async (tx) => {
    await lockRow(tx, ctx.firmId, id);
    const p = await tx.proposal.findFirst({ where: { id, firmId: ctx.firmId }, select: { status: true } });
    if (!p) throw httpError("Proposal not found", 404);
    if (p.status !== "draft") throw httpError("A sent proposal stays in the records", 409);
    await tx.proposal.delete({ where: { id } });
  });
}

/**
 * Marks a draft as sent: R0 gets the next number of the year (from the proposal date), a revision keeps its number. The firm's details and the
 * GST rate are frozen, the revision before is marked replaced, and a new or contacted lead moves to "Proposal sent".
 */
export async function sendProposal(ctx: AuthContext, id: string): Promise<ProposalView> {
  requirePropose(ctx);
  return withAuthTx(ctx, async (tx) => {
    await lockSeries(tx, ctx.firmId);
    await lockRow(tx, ctx.firmId, id);
    const p = await tx.proposal.findFirst({ where: { id, firmId: ctx.firmId }, include: proposalInclude });
    if (!p) throw httpError("Proposal not found", 404);
    if (p.status !== "draft") throw httpError("This proposal was already sent", 409);
    if (p.lead.projectId) throw httpError("This lead already became a project", 409);
    if (p.lead.stage === "lost") throw httpError("This lead is marked as lost. Open it again first", 409);
    const f = await firmOf(tx, ctx.firmId);
    const problems = sendProblems({ scope: p.scope, fee: n(p.fee), schedule: scheduleOf(p.schedule), validUntil: p.validUntil }, f.seller.legalName, f.today);
    if (problems.length) throw httpError(problems.join(". "), 422);

    let numbering: { number: string; financialYear: number; sequence: number };
    if (p.number) {
      numbering = { number: p.number, financialYear: p.financialYear!, sequence: p.sequence! };
    } else {
      const fy = financialYear(p.proposalDate);
      const last = await tx.proposal.findFirst({ where: { firmId: ctx.firmId, financialYear: fy, sequence: { not: null } }, orderBy: { sequence: "desc" }, select: { sequence: true } });
      const sequence = (last?.sequence ?? 0) + 1;
      numbering = { number: proposalNumber(p.proposalDate, sequence), financialYear: fy, sequence };
    }
    await tx.proposal.updateMany({ where: { firmId: ctx.firmId, leadId: p.leadId, status: "sent" }, data: { status: "superseded" } });
    await tx.proposal.update({
      where: { id },
      data: { status: "sent", ...numbering, gstRate: rateOf(f), seller: sellerOf(f.seller) as unknown as Prisma.InputJsonValue, sentAt: new Date(), sentById: ctx.userId },
    });
    const label = proposalLabel({ number: numbering.number, revision: p.revision });
    await lockLead(tx, ctx.firmId, p.leadId);
    if (p.lead.stage === "new" || p.lead.stage === "contacted") {
      await tx.lead.update({ where: { id: p.leadId }, data: { stage: "proposal_sent" } });
      await noteTx(tx, ctx, p.leadId, `Proposal ${label} sent. ${STAGE_LABEL[p.lead.stage as LeadStage]} to ${STAGE_LABEL.proposal_sent}`);
    } else {
      await noteTx(tx, ctx, p.leadId, `Proposal ${label} sent`);
    }
    return view(tx, ctx, id);
  });
}

/** The next revision of a sent proposal: a draft copy with the same number, dated today. */
export async function reviseProposal(ctx: AuthContext, id: string): Promise<ProposalView> {
  requirePropose(ctx);
  return withAuthTx(ctx, async (tx) => {
    await lockRow(tx, ctx.firmId, id);
    const p = await tx.proposal.findFirst({ where: { id, firmId: ctx.firmId }, include: proposalInclude });
    if (!p) throw httpError("Proposal not found", 404);
    if (p.status !== "sent") throw httpError(p.status === "draft" ? "Change the draft itself" : "Only the latest sent proposal can be revised", 409);
    if (p.lead.projectId) throw httpError("This lead already became a project", 409);
    if (p.lead.stage === "lost") throw httpError("This lead is marked as lost. Open it again first", 409);
    const existing = await tx.proposal.findFirst({ where: { firmId: ctx.firmId, leadId: p.leadId, status: "draft" }, select: { id: true } });
    if (existing) throw httpError("There is already a draft revision. Open it", 409);
    const [f, s] = await Promise.all([firmOf(tx, ctx.firmId), settingsOf(tx, ctx.firmId)]);
    const created = await tx.proposal.create({
      data: {
        firmId: ctx.firmId, leadId: p.leadId, number: p.number, financialYear: p.financialYear, sequence: p.sequence, revision: p.revision + 1,
        title: p.title, proposalDate: f.today, validUntil: addDays(f.today, s.validDays),
        clientName: p.clientName, clientCompany: p.clientCompany, clientAddress: p.clientAddress,
        scope: p.scope, included: p.included, excluded: p.excluded, terms: p.terms,
        feeType: p.feeType, constructionCost: p.constructionCost, feePercent: p.feePercent, fee: p.fee, gstRate: rateOf(f),
        schedule: p.schedule as Prisma.InputJsonValue, createdById: ctx.userId,
      },
    });
    return view(tx, ctx, created.id);
  });
}

/** The client accepted: the day, how (signed copy, email, WhatsApp), an optional note. The lead becomes won. */
export async function acceptProposal(ctx: AuthContext, id: string, body: unknown): Promise<ProposalView> {
  requirePropose(ctx);
  return withAuthTx(ctx, async (tx) => {
    await lockRow(tx, ctx.firmId, id);
    const p = await tx.proposal.findFirst({ where: { id, firmId: ctx.firmId }, include: proposalInclude });
    if (!p) throw httpError("Proposal not found", 404);
    if (p.status !== "sent") throw httpError(p.status === "accepted" ? "This proposal is already accepted" : "Only the latest sent proposal can be accepted", 409);
    if (p.lead.projectId) throw httpError("This lead already became a project", 409);
    if (p.lead.stage === "lost") throw httpError("This lead is marked as lost. Open it again first", 409);
    const f = await firmOf(tx, ctx.firmId);
    const input = parseAccept(body, p.proposalDate, f.today);
    // A draft revision written after this one is no longer needed.
    await tx.proposal.deleteMany({ where: { firmId: ctx.firmId, leadId: p.leadId, status: "draft" } });
    await tx.proposal.update({
      where: { id },
      data: { status: "accepted", acceptedOn: input.acceptedOn, acceptedHow: input.how, acceptedNote: input.note, acceptedAt: new Date(), acceptedById: ctx.userId },
    });
    await lockLead(tx, ctx.firmId, p.leadId);
    const label = `Proposal ${proposalLabel(p)} accepted (${ACCEPTED_HOW[input.how].toLowerCase()}) on ${dayLabel(input.acceptedOn)}`;
    if (p.lead.stage !== "won") {
      await tx.lead.update({ where: { id: p.leadId }, data: { stage: "won", lostReason: "", closedAt: new Date(), followUpDate: null, followUpNote: "" } });
      await noteTx(tx, ctx, p.leadId, `${label}. ${STAGE_LABEL[p.lead.stage as LeadStage]} to ${STAGE_LABEL.won}`);
    } else {
      await noteTx(tx, ctx, p.leadId, label);
    }
    return view(tx, ctx, id);
  });
}

// ── Used by leads, projects and payments ────────────────────────────────────────────────────────

/** The lead's proposals without money, for anybody who may see the lead. */
export async function leadProposalNotesTx(tx: AuthTx, firmId: string, leadId: string, today: string): Promise<LeadProposalNote[]> {
  const rows = await tx.proposal.findMany({
    where: { firmId, leadId }, orderBy: [{ revision: "desc" }, { createdAt: "desc" }],
    select: { id: true, number: true, revision: true, status: true, validUntil: true, sentAt: true, acceptedOn: true },
  });
  const tz = rows.length ? (await tx.firm.findUnique({ where: { id: firmId }, select: { timezone: true } }))?.timezone || "Asia/Kolkata" : "Asia/Kolkata";
  return rows.map((r) => ({
    id: r.id, label: proposalLabel(r), shown: shownStatus(r.status as ProposalStatus, r.validUntil, today),
    sentDay: r.sentAt ? getDateInTimezone(r.sentAt, tz) : null, acceptedOn: r.acceptedOn,
  }));
}

/** The lead's accepted proposal, for the project made from it: fee, schedule and construction cost. */
export async function acceptedProposalTx(tx: AuthTx, firmId: string, leadId: string) {
  const p = await tx.proposal.findFirst({
    where: { firmId, leadId, status: "accepted" },
    select: { number: true, revision: true, fee: true, schedule: true, feeType: true, constructionCost: true },
  });
  if (!p) return null;
  return {
    label: proposalLabel(p), fee: n(p.fee), schedule: scheduleOf(p.schedule),
    constructionCost: p.feeType === "percent" && p.constructionCost !== null ? n(p.constructionCost) : null,
  };
}

/** Before a lead is deleted: drafts go with it, a sent proposal keeps the lead. */
export async function clearLeadProposalsTx(tx: AuthTx, firmId: string, leadId: string) {
  if (await tx.proposal.count({ where: { firmId, leadId, status: { not: "draft" } } })) {
    throw httpError("This lead has a sent proposal, so it stays in the records. Mark it as lost instead", 409);
  }
  await tx.proposal.deleteMany({ where: { firmId, leadId, status: "draft" } });
}
