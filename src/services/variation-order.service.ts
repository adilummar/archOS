/**
 * Extra work (variation orders) on a project (docs/FIRM_BUSINESS_PLAN.md step 6, migration 20261231, owner decisions 2026-12-16).
 * Admin and Accounts write them and see the fee; the project's team sees approved extra work (number, title, days) only. A draft changes
 * freely. "Mark as sent" gives it the next number of its project (VO-01) under the project's row lock and freezes the firm's details; the
 * database then refuses changes. The client's answer is recorded once: approved adds the fee to the agreed fee (fee history) and one payment
 * to the schedule, and moves the expected end date by the extra days. The activity log carries no amounts.
 */
import type { AuthContext } from "./auth.service";
import type { Prisma } from "@prisma/client";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { httpError } from "./event.service";
import { firmOf, n } from "./invoice.service";
import { recordFeeChangeTx } from "./payment.service";
import { gstOn } from "@/lib/proposals";
import {
  addDaysTo, canWriteVo, paymentName, parseDecision, parseVo, parseWithdraw, sendProblems, voLabel, voNumber,
  type DecidedHow, type VoStatus,
} from "@/lib/variation-orders";

export interface VoSeller { legalName: string; address: string; stateCode: string; gstin: string; pan: string; email: string; phone: string }
export interface VoRow {
  id: string; label: string; projectId: string; projectName: string; title: string; status: VoStatus; fee: number; extraDays: number;
  voDate: string; decidedOn: string | null;
}
export interface VoList { today: string; rows: VoRow[]; projects: Array<{ id: string; name: string }> }
export interface VoView extends VoRow {
  number: string | null; version: string; today: string;
  client: { name: string; company: string; address: string };
  scope: string; gstRate: number; gst: number;
  /** Frozen when sent; a draft shows today's Company Details. */
  seller: VoSeller;
  sent: { at: string; by: string } | null;
  decided: { on: string; how: DecidedHow | null; note: string; by: string } | null;
  /** The payment approval added to the schedule (null when it had no fee or the payment was removed later). */
  payment: { id: string; name: string } | null;
  /** Draft only: what still stops "Mark as sent". */
  problems: string[];
}
/** What the project's team may see of its extra work: approved only, no money. */
export interface TeamVo { id: string; label: string; title: string; extraDays: number; decidedOn: string }
export interface ProjectVos { canWrite: boolean; rows: VoRow[]; team: TeamVo[] }

function requireWrite(ctx: AuthContext) {
  if (!canWriteVo(ctx.role)) throw httpError("Only an Admin or Accounts can work with extra work", 403);
}
const lockProject = (tx: AuthTx, firmId: string, id: string) => tx.$queryRaw`SELECT "id" FROM "Project" WHERE "id" = ${id} AND "firmId" = ${firmId} FOR UPDATE`;
const lockRow = (tx: AuthTx, firmId: string, id: string) => tx.$queryRaw`SELECT "id" FROM "VariationOrder" WHERE "id" = ${id} AND "firmId" = ${firmId} FOR UPDATE`;
const rateOf = (f: Awaited<ReturnType<typeof firmOf>>) => (f.seller.gstin ? f.settings.gstRate : 0);
const sellerOf = (s: Awaited<ReturnType<typeof firmOf>>["seller"]): VoSeller => ({
  legalName: s.legalName, address: s.address, stateCode: s.stateCode, gstin: s.gstin, pan: s.pan, email: s.email, phone: s.phone,
});

const rowSelect = {
  id: true, number: true, projectId: true, title: true, status: true, fee: true, extraDays: true, voDate: true, decidedOn: true,
  project: { select: { name: true } },
} satisfies Prisma.VariationOrderSelect;
const rowOf = (v: Prisma.VariationOrderGetPayload<{ select: typeof rowSelect }>): VoRow => ({
  id: v.id, label: voLabel(v), projectId: v.projectId, projectName: v.project.name, title: v.title, status: v.status as VoStatus, fee: n(v.fee),
  extraDays: v.extraDays, voDate: v.voDate, decidedOn: v.decidedOn,
});
/** Newest first: drafts, then by number. */
const order: Prisma.VariationOrderOrderByWithRelationInput[] = [{ sequence: { sort: "desc", nulls: "first" } }, { createdAt: "desc" }];

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────

export async function listVariationOrders(ctx: AuthContext): Promise<VoList> {
  requireWrite(ctx);
  return withAuthTx(ctx, async (tx) => {
    const f = await firmOf(tx, ctx.firmId);
    const [rows, projects] = await Promise.all([
      tx.variationOrder.findMany({ where: { firmId: ctx.firmId }, orderBy: [{ createdAt: "desc" }], take: 1000, select: rowSelect }),
      tx.project.findMany({ where: { firmId: ctx.firmId, status: { not: "cancelled" } }, orderBy: { name: "asc" }, take: 1000, select: { id: true, name: true } }),
    ]);
    return { today: f.today, rows: rows.map(rowOf), projects };
  });
}

/** Admin and Accounts: every extra work of the project. The project's Team Lead and team: approved ones, without the fee. */
export async function getProjectVariationOrders(ctx: AuthContext, projectId: string): Promise<ProjectVos> {
  return withAuthTx(ctx, async (tx) => {
    const write = canWriteVo(ctx.role);
    const mine: Prisma.ProjectWhereInput = write ? {} : { OR: [{ teamLeadId: ctx.userId }, { staffMembers: { some: { userId: ctx.userId } } }] };
    const p = await tx.project.findFirst({ where: { id: projectId, firmId: ctx.firmId, ...mine }, select: { id: true } });
    if (!p) throw httpError("Project not found", 404);
    const rows = await tx.variationOrder.findMany({ where: { firmId: ctx.firmId, projectId, ...(write ? {} : { status: "approved" }) }, orderBy: order, select: rowSelect });
    const team = rows.filter((r) => r.status === "approved").map((r) => ({ id: r.id, label: voLabel(r), title: r.title, extraDays: r.extraDays, decidedOn: r.decidedOn ?? "" }));
    return { canWrite: write, rows: write ? rows.map(rowOf) : [], team };
  });
}

async function view(tx: AuthTx, ctx: AuthContext, id: string): Promise<VoView> {
  const v = await tx.variationOrder.findFirst({
    where: { id, firmId: ctx.firmId },
    include: { project: { select: { name: true } }, sentBy: { select: { name: true } }, decidedBy: { select: { name: true } }, milestone: { select: { id: true, name: true } } },
  });
  if (!v) throw httpError("Extra work not found", 404);
  const f = await firmOf(tx, ctx.firmId);
  const draft = v.status === "draft";
  const fee = n(v.fee);
  const gstRate = draft ? rateOf(f) : n(v.gstRate);
  return {
    ...rowOf(v), number: v.number, version: v.updatedAt.toISOString(), today: f.today,
    client: { name: v.clientName, company: v.clientCompany, address: v.clientAddress }, scope: v.scope, gstRate, gst: gstOn(fee, gstRate),
    seller: draft ? sellerOf(f.seller) : (v.seller as unknown as VoSeller),
    sent: v.sentAt ? { at: v.sentAt.toISOString(), by: v.sentBy?.name ?? "" } : null,
    decided: v.decidedAt ? { on: v.decidedOn ?? "", how: (v.decidedHow as DecidedHow | null) ?? null, note: v.decisionNote, by: v.decidedBy?.name ?? "" } : null,
    payment: v.milestone, problems: draft ? sendProblems({ ...v, fee, clientName: v.clientName }, f.seller.legalName) : [],
  };
}

export async function getVariationOrder(ctx: AuthContext, id: string): Promise<VoView> {
  requireWrite(ctx);
  return withAuthTx(ctx, (tx) => view(tx, ctx, id));
}

// ── Drafts ──────────────────────────────────────────────────────────────────────────────────────

/** Body { projectId }. The client's details come from the project; the date is today. */
export async function createVariationOrder(ctx: AuthContext, body: unknown): Promise<VoView> {
  requireWrite(ctx);
  const projectId = typeof (body as { projectId?: unknown } | null)?.projectId === "string" ? (body as { projectId: string }).projectId : "";
  return withAuthTx(ctx, async (tx) => {
    const p = await tx.project.findFirst({
      where: { id: projectId, firmId: ctx.firmId },
      select: { id: true, status: true, clientName: true, client: { select: { name: true, company: true, address: true } } },
    });
    if (!p) throw httpError("Project not found", 404);
    if (p.status === "cancelled") throw httpError("This project is cancelled", 409);
    const f = await firmOf(tx, ctx.firmId);
    const c = p.client;
    const v = await tx.variationOrder.create({
      data: {
        firmId: ctx.firmId, projectId, title: "Extra work", voDate: f.today, createdById: ctx.userId,
        clientName: (c?.name ?? p.clientName ?? "").trim(), clientCompany: c?.company ?? "", clientAddress: c?.address ?? "",
      },
      select: { id: true },
    });
    return view(tx, ctx, v.id);
  });
}

async function lockedDraft(tx: AuthTx, ctx: AuthContext, id: string) {
  await lockRow(tx, ctx.firmId, id);
  const v = await tx.variationOrder.findFirst({ where: { id, firmId: ctx.firmId }, select: { id: true, status: true, updatedAt: true, projectId: true } });
  if (!v) throw httpError("Extra work not found", 404);
  if (v.status !== "draft") throw httpError("This extra work was sent, so it cannot change any more", 409);
  return v;
}

export async function updateVariationOrder(ctx: AuthContext, id: string, body: unknown): Promise<VoView> {
  requireWrite(ctx);
  const input = parseVo(body);
  const version = (body as { version?: unknown } | null)?.version;
  return withAuthTx(ctx, async (tx) => {
    const v = await lockedDraft(tx, ctx, id);
    if (version !== v.updatedAt.toISOString()) throw httpError("Somebody else changed this draft in the meantime. Close it and open it again.", 409);
    await tx.variationOrder.update({ where: { id }, data: input });
    return view(tx, ctx, id);
  });
}

export async function deleteVariationOrder(ctx: AuthContext, id: string): Promise<void> {
  requireWrite(ctx);
  await withAuthTx(ctx, async (tx) => {
    await lockedDraft(tx, ctx, id);
    await tx.variationOrder.delete({ where: { id } });
  });
}

// ── Sending, the client's answer, withdrawing ───────────────────────────────────────────────────

export async function sendVariationOrder(ctx: AuthContext, id: string): Promise<VoView> {
  requireWrite(ctx);
  return withAuthTx(ctx, async (tx) => {
    const d = await lockedDraft(tx, ctx, id);
    await lockProject(tx, ctx.firmId, d.projectId);
    const v = await tx.variationOrder.findUniqueOrThrow({ where: { id } });
    const f = await firmOf(tx, ctx.firmId);
    const problems = sendProblems({ ...v, fee: n(v.fee) }, f.seller.legalName);
    if (problems.length) throw httpError(`Before sending: ${problems.join(". ")}.`, 422);
    const last = await tx.variationOrder.aggregate({ where: { projectId: d.projectId, firmId: ctx.firmId }, _max: { sequence: true } });
    const sequence = (last._max.sequence ?? 0) + 1;
    await tx.variationOrder.update({
      where: { id },
      data: {
        status: "sent", sequence, number: voNumber(sequence), gstRate: rateOf(f), seller: sellerOf(f.seller) as unknown as Prisma.InputJsonValue,
        sentAt: new Date(), sentById: ctx.userId,
      },
    });
    await tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, projectId: d.projectId, entity: "project", entityId: d.projectId, action: "updated", description: `Extra work ${voNumber(sequence)} "${v.title}" sent to the client` } });
    return view(tx, ctx, id);
  });
}

async function lockedSent(tx: AuthTx, ctx: AuthContext, id: string) {
  await lockRow(tx, ctx.firmId, id);
  const v = await tx.variationOrder.findFirst({ where: { id, firmId: ctx.firmId } });
  if (!v) throw httpError("Extra work not found", 404);
  if (v.status === "draft") throw httpError("Mark it as sent first", 409);
  if (v.status !== "sent") throw httpError("The client's answer is already recorded", 409);
  return v;
}

/** Body { outcome: approved | rejected, decidedOn, how, note }. Approved: fee, one payment and the end date, in the same transaction. */
export async function decideVariationOrder(ctx: AuthContext, id: string, body: unknown): Promise<VoView> {
  requireWrite(ctx);
  return withAuthTx(ctx, async (tx) => {
    const v = await lockedSent(tx, ctx, id);
    const f = await firmOf(tx, ctx.firmId);
    const input = parseDecision(body, v.voDate, f.today);
    const number = v.number!;
    const decided = { decidedOn: input.decidedOn, decidedHow: input.how, decisionNote: input.note, decidedAt: new Date(), decidedById: ctx.userId };
    if (!input.approved) {
      await tx.variationOrder.update({ where: { id }, data: { status: "rejected", ...decided } });
      await tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, projectId: v.projectId, entity: "project", entityId: v.projectId, action: "updated", description: `Extra work ${number} "${v.title}" rejected by the client` } });
      return view(tx, ctx, id);
    }
    await lockProject(tx, ctx.firmId, v.projectId);
    const p = await tx.project.findUniqueOrThrow({ where: { id: v.projectId }, select: { feeAgreed: true, expectedEndDate: true } });
    const fee = n(v.fee);
    let milestoneId: string | null = null;
    if (fee > 0) {
      const oldFee = p.feeAgreed == null ? null : Math.round(p.feeAgreed * 100) / 100;
      const newFee = Math.round(((oldFee ?? 0) + fee) * 100) / 100;
      await tx.project.update({ where: { id: v.projectId }, data: { feeAgreed: newFee } });
      await recordFeeChangeTx(tx, ctx, v.projectId, oldFee, newFee, `Extra work ${number} approved`);
      const last = await tx.paymentMilestone.aggregate({ where: { projectId: v.projectId, firmId: ctx.firmId }, _max: { order: true } });
      const m = await tx.paymentMilestone.create({
        data: { firmId: ctx.firmId, projectId: v.projectId, name: paymentName(number, v.title), order: (last._max.order ?? -1) + 1, amount: fee, expectedDate: input.decidedOn, createdById: ctx.userId },
        select: { id: true },
      });
      milestoneId = m.id;
    }
    let moved = "";
    if (v.extraDays > 0 && p.expectedEndDate) {
      const end = addDaysTo(p.expectedEndDate, v.extraDays);
      await tx.project.update({ where: { id: v.projectId }, data: { expectedEndDate: end } });
      moved = `, expected end moved to ${end.toISOString().slice(0, 10)}`;
    }
    await tx.variationOrder.update({ where: { id }, data: { status: "approved", ...decided, milestoneId } });
    const days = v.extraDays ? `: ${v.extraDays} extra day${v.extraDays === 1 ? "" : "s"}${moved}` : "";
    await tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, projectId: v.projectId, entity: "project", entityId: v.projectId, action: "updated", description: `Extra work ${number} "${v.title}" approved by the client${days}` } });
    return view(tx, ctx, id);
  });
}

/** Body { reason }. A sent extra work the client never answered, or that is replaced by a new one. */
export async function withdrawVariationOrder(ctx: AuthContext, id: string, body: unknown): Promise<VoView> {
  requireWrite(ctx);
  return withAuthTx(ctx, async (tx) => {
    const v = await lockedSent(tx, ctx, id);
    const f = await firmOf(tx, ctx.firmId);
    const input = parseWithdraw(body, f.today);
    await tx.variationOrder.update({ where: { id }, data: { status: "withdrawn", decidedOn: input.decidedOn, decisionNote: input.note, decidedAt: new Date(), decidedById: ctx.userId } });
    await tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, projectId: v.projectId, entity: "project", entityId: v.projectId, action: "updated", description: `Extra work ${v.number} "${v.title}" withdrawn` } });
    return view(tx, ctx, id);
  });
}

/** Before a project is deleted: sent extra work keeps it; drafts go with it. */
export async function clearProjectVariationOrdersTx(tx: AuthTx, firmId: string, projectId: string) {
  if (await tx.variationOrder.findFirst({ where: { firmId, projectId, status: { not: "draft" } }, select: { id: true } })) {
    throw httpError("This project has extra work that was sent to the client, so it cannot be deleted. Cancel the project instead.", 409);
  }
  await tx.variationOrder.deleteMany({ where: { firmId, projectId, status: "draft" } });
}
