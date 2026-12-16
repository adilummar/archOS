/**
 * Payment schedules (docs/FIRM_BUSINESS_PLAN.md step 2). Amounts leave the server for Admin and Accounts only; a Team Lead gets the schedule of the
 * projects they lead without them, Staff get nothing. A saved schedule always adds up to the agreed fee, so once there is one the fee changes only
 * here, together with it. A completed or cancelled project stays open for money.
 */
import type { AuthContext } from "./auth.service";
import type { Prisma } from "@prisma/client";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { httpError } from "./event.service";
import { addDays } from "@/lib/staff-calendar";
import { getDateInTimezone, getTodayInTimezone } from "@/lib/timezone";
import { canChangeFee, canMarkPaid, canReleaseHold, canSeeMoney, canSeeSchedule, holdsStage, milestoneState, parsePaymentAction, parseSchedule, sumAmounts, type MilestoneState } from "@/lib/payments";
import { addMoney, invoiceBalance } from "@/lib/receipts";
import { acceptedProposalTx } from "./proposal.service";

export interface PaymentRow extends MilestoneState {
  id: string; name: string; stageId: string | null; stageName: string | null; expectedDate: string | null;
  /** On an issued invoice ("billed"), on a draft, or on none (cancelled invoices do not count). */
  billing: "billed" | "draft" | null;
  /** Paid: its invoice is fully settled by receipts (money received, TDS and credit notes; step 3b), or Admin / Accounts marked it paid. */
  paid: boolean;
  /** How it became paid. */
  paidBy: "receipts" | "marked" | null;
  paidMark: { on: string; by: string; note: string } | null;
  /** The stage this payment holds back until it is paid, and whether it is holding it now. */
  releasesStageId: string | null; releasesStageName: string | null; holding: boolean;
  holdRelease: { at: string; by: string; reason: string } | null;
  /** Absent for people who may not see money. */
  amount?: number;
  invoice?: { id: string; number: string | null };
}
export interface ProjectPayments {
  today: string; canEdit: boolean; canChangeFee: boolean; canReleaseHold: boolean; payments: PaymentRow[];
  /** Only for people who may see money. */
  money?: {
    version: string; fee: number | null;
    /** What was written on the lead this project came from. */
    leadFee: number | null;
    stages: Array<{ id: string; name: string }>;
    /** A start for a project without a schedule: the accepted proposal's payments (step 4), else the template's payment stages. */
    suggested: Array<{ name: string; percent: number; stageId: string }>;
    suggestedFrom: "proposal" | "template" | null;
    /** "PR/26-27/0001 R1" when the project came from a lead with an accepted proposal. */
    proposal: string | null;
    history: Array<{ id: string; at: string; by: string; from: number | null; to: number; reason: string }>;
  };
}
export interface OverviewPayment { id: string; name: string; amount: number; inDraft: boolean; expectedDate: string | null; stageName: string | null; late: boolean; projectCompleted: boolean; projectId: string; projectName: string; clientName: string | null }
export interface PaymentsOverview {
  today: string; ready: OverviewPayment[];
  /** Not ready yet, expected within 30 days or already late. */
  soon: OverviewPayment[];
  projects: Array<{ id: string; name: string; code: string | null; clientName: string | null; status: string; fee: number | null; payments: number; ready: number; needsPlan: number }>;
}

const milestoneSelect = {
  id: true, name: true, amount: true, stageId: true, expectedDate: true, updatedAt: true, releasesStageId: true,
  paidMarkedOn: true, paidMarkedAt: true, paidMarkNote: true, paidMarkedBy: { select: { name: true } },
  holdReleasedAt: true, holdReleaseReason: true, holdReleasedBy: { select: { name: true } },
  invoiceLines: {
    where: { invoice: { status: { not: "cancelled" } } }, take: 1,
    select: {
      invoice: {
        select: {
          id: true, number: true, status: true, total: true,
          allocations: { where: { receipt: { status: "issued" } }, select: { amount: true } }, creditNotes: { select: { total: true } },
        },
      },
    },
  },
} satisfies Prisma.PaymentMilestoneSelect;
type MilestoneRecord = Prisma.PaymentMilestoneGetPayload<{ select: typeof milestoneSelect }>;

/** Paid, and how: receipts that settle its (issued) invoice, or marked by hand. */
function paidState(m: MilestoneRecord): { paid: boolean; paidBy: "receipts" | "marked" | null } {
  const inv = m.invoiceLines[0]?.invoice ?? null;
  const byReceipts = !!inv && inv.status === "issued"
    && invoiceBalance(Number(inv.total), addMoney(...inv.allocations.map((a) => Number(a.amount))), addMoney(...inv.creditNotes.map((c) => Number(c.total)))).state === "paid";
  if (byReceipts) return { paid: true, paidBy: "receipts" };
  return m.paidMarkedAt ? { paid: true, paidBy: "marked" } : { paid: false, paidBy: null };
}
const isHolding = (m: MilestoneRecord) => holdsStage({ releasesStageId: m.releasesStageId, paid: paidState(m).paid, holdReleased: !!m.holdReleasedAt });

const scheduleSelect = {
  id: true, name: true, status: true,
  stages: { orderBy: { order: "asc" }, select: { id: true, name: true, order: true, status: true, isArchived: true, actualEndDate: true, _count: { select: { tasks: { where: { isArchived: false } } } } } },
  paymentMilestones: { orderBy: [{ order: "asc" }, { id: "asc" }], select: milestoneSelect },
} satisfies Prisma.ProjectSelect;
type ScheduleProject = Prisma.ProjectGetPayload<{ select: typeof scheduleSelect }>;

function rowsOf(p: ScheduleProject, today: string) {
  const project = { status: p.status, stages: p.stages.map((s) => ({ ...s, tasks: s._count.tasks })) };
  return p.paymentMilestones.map((m) => {
    const stage = p.stages.find((s) => s.id === m.stageId);
    const inv = m.invoiceLines[0]?.invoice ?? null;
    const { paid, paidBy } = paidState(m);
    const released = m.releasesStageId ? p.stages.find((s) => s.id === m.releasesStageId) : undefined;
    return {
      id: m.id, name: m.name, stageId: m.stageId, stageName: stage?.name ?? null, expectedDate: m.expectedDate, amount: Number(m.amount), ...milestoneState(m, project, today),
      stageEnd: stage?.actualEndDate ?? null, billing: inv ? (inv.status === "draft" ? "draft" as const : "billed" as const) : null, paid, invoice: inv ? { id: inv.id, number: inv.number } : null,
      paidBy, paidMark: m.paidMarkedAt ? { on: m.paidMarkedOn ?? "", by: m.paidMarkedBy?.name ?? "", note: m.paidMarkNote } : null,
      releasesStageId: m.releasesStageId, releasesStageName: released?.name ?? null, holding: isHolding(m),
      holdRelease: m.holdReleasedAt ? { at: m.holdReleasedAt.toISOString(), by: m.holdReleasedBy?.name ?? "", reason: m.holdReleaseReason } : null,
    };
  });
}

async function firmTz(tx: AuthTx, firmId: string) {
  return (await tx.firm.findUnique({ where: { id: firmId }, select: { timezone: true } }))?.timezone || "Asia/Kolkata";
}
/** 403 for Staff; other people's projects do not exist for a Team Lead. */
function projectWhere(ctx: AuthContext, projectId: string): Prisma.ProjectWhereInput {
  if (!canSeeSchedule(ctx.role)) throw httpError("You cannot see payments", 403);
  return { id: projectId, firmId: ctx.firmId, ...(canSeeMoney(ctx.role) ? {} : { teamLeadId: ctx.userId }) };
}
const rupee = (v: number | null): number | null => (v === null ? null : Math.round(v * 100) / 100);
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** Changes with every save, so that a page left open cannot overwrite somebody else's change. */
const versionOf = (fee: number | null, rows: ScheduleProject["paymentMilestones"]) => [fee ?? "-", rows.length, Math.max(0, ...rows.map((r) => r.updatedAt.getTime()))].join(":");

async function load(tx: AuthTx, ctx: AuthContext, projectId: string): Promise<ProjectPayments> {
  const tz = await firmTz(tx, ctx.firmId);
  const today = getTodayInTimezone(tz);
  const p = await tx.project.findFirst({ where: projectWhere(ctx, projectId), select: { ...scheduleSelect, feeAgreed: true, templateId: true } });
  if (!p) throw httpError("Project not found", 404);
  const money = canSeeMoney(ctx.role);
  const payments = rowsOf(p, today).map(({ amount, invoice, stageEnd: _s, ...m }): PaymentRow => { void _s; return money ? { ...m, amount, ...(invoice ? { invoice } : {}) } : m; });
  const base = { today, canEdit: money, canChangeFee: canChangeFee(ctx.role), canReleaseHold: canReleaseHold(ctx.role), payments };
  if (!money) return base;

  const stages = p.stages.filter((s) => !s.isArchived);
  const [lead, history, template] = await Promise.all([
    tx.lead.findFirst({ where: { projectId, firmId: ctx.firmId }, select: { id: true, expectedFee: true } }),
    tx.projectFeeChange.findMany({ where: { projectId, firmId: ctx.firmId }, include: { createdBy: { select: { name: true } } }, orderBy: [{ createdAt: "desc" }, { id: "asc" }] }),
    p.templateId && !payments.length ? tx.templateStage.findMany({ where: { templateId: p.templateId, isPaymentMilestone: true }, orderBy: { order: "asc" }, select: { name: true, paymentPercentage: true } }) : [],
  ]);
  const fee = rupee(p.feeAgreed);
  const offer = lead ? await acceptedProposalTx(tx, ctx.firmId, lead.id) : null;
  const fromTemplate = template.flatMap((t) => {
    const stage = stages.find((s) => sameName(s.name, t.name));
    return stage && (t.paymentPercentage ?? 0) > 0 ? [{ name: t.name, percent: t.paymentPercentage!, stageId: stage.id }] : [];
  });
  // The proposal's payments link to a stage of the same name, when there is one.
  const fromProposal = !payments.length && offer ? offer.schedule.map((s) => ({ name: s.name, percent: s.percent, stageId: stages.find((st) => sameName(st.name, s.name))?.id ?? "" })) : [];
  const suggested = fromProposal.length ? fromProposal : fromTemplate;
  return {
    ...base,
    money: {
      version: versionOf(fee, p.paymentMilestones), fee, leadFee: lead?.expectedFee == null ? null : Number(lead.expectedFee),
      stages: stages.map((s) => ({ id: s.id, name: s.name })),
      suggested, suggestedFrom: fromProposal.length ? "proposal" : fromTemplate.length ? "template" : null, proposal: offer?.label ?? null,
      history: history.map((h) => ({ id: h.id, at: h.createdAt.toISOString(), by: h.createdBy.name, from: h.oldFee === null ? null : Number(h.oldFee), to: Number(h.newFee), reason: h.reason })),
    },
  };
}

export const getProjectPayments = (ctx: AuthContext, projectId: string): Promise<ProjectPayments> => withAuthTx(ctx, (tx) => load(tx, ctx, projectId));

/** Keeps the history of the agreed fee. 0 and "not entered" are the same. */
export async function recordFeeChangeTx(tx: AuthTx, ctx: AuthContext, projectId: string, before: number | null, after: number, reason: string) {
  const oldFee = rupee(before) || null;
  if ((oldFee ?? 0) === after) return;
  await tx.projectFeeChange.create({ data: { firmId: ctx.firmId, projectId, oldFee, newFee: after, reason, createdById: ctx.userId } });
}

/** The whole schedule and the fee in one save. Payments keep their id, because invoices will point at them. */
export async function saveProjectPayments(ctx: AuthContext, projectId: string, body: unknown): Promise<ProjectPayments> {
  if (!canSeeMoney(ctx.role)) throw httpError("Only an Admin or Accounts can change the payment schedule", 403);
  const input = parseSchedule(body);
  return withAuthTx(ctx, async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Project" WHERE "id" = ${projectId} AND "firmId" = ${ctx.firmId} FOR UPDATE`;
    const p = await tx.project.findFirst({ where: projectWhere(ctx, projectId), select: { ...scheduleSelect, feeAgreed: true } });
    if (!p) throw httpError("Project not found", 404);
    const oldFee = rupee(p.feeAgreed);
    if (input.version !== versionOf(oldFee, p.paymentMilestones)) throw httpError("Somebody else changed these payments in the meantime. Close this and look at the latest version first.", 409);

    if (input.fee !== (oldFee ?? 0)) {
      if (!canChangeFee(ctx.role)) throw httpError("Only an Admin can change the agreed fee", 403);
      if (oldFee && !input.reason) throw httpError("Write why the agreed fee changes", 422);
      await tx.project.update({ where: { id: projectId }, data: { feeAgreed: input.fee } });
      await recordFeeChangeTx(tx, ctx, projectId, oldFee, input.fee, input.reason);
    }

    const old = new Map(p.paymentMilestones.map((m) => [m.id, m]));
    const keep = input.milestones.flatMap((m) => m.id ?? []);
    if (keep.some((id) => !old.has(id))) throw httpError("Payment not found", 404);
    // A payment on an invoice (draft or issued) keeps its amount and cannot be removed: change or delete the invoice first.
    for (const m of p.paymentMilestones) {
      const next = input.milestones.find((x) => x.id === m.id);
      if (m.paidMarkedAt && (!next || Math.round(next.amount * 100) !== Math.round(Number(m.amount) * 100))) {
        throw httpError(`"${m.name}" is marked paid, so it cannot be removed or change its amount. Undo "paid" first.`, 409);
      }
      const inv = m.invoiceLines[0]?.invoice;
      if (!inv) continue;
      const where = inv.number ? `invoice ${inv.number}` : "a draft invoice";
      if (!next) throw httpError(`"${m.name}" is on ${where}, so it cannot be removed`, 409);
      if (Math.round(next.amount * 100) !== Math.round(Number(m.amount) * 100)) throw httpError(`"${m.name}" is on ${where}, so its amount cannot change`, 409);
    }
    for (const m of input.milestones) {
      const stage = m.stageId ? p.stages.find((s) => s.id === m.stageId) : null;
      // A payment may stay on a stage that was archived later, but a new one cannot be put there.
      if (m.stageId && (!stage || (stage.isArchived && !(m.id && old.get(m.id)!.stageId === m.stageId)))) throw httpError(`The stage of "${m.name}" is not part of this project any more. Choose another stage or a date.`, 422);
      const held = m.releasesStageId ? p.stages.find((s) => s.id === m.releasesStageId) : null;
      if (m.releasesStageId && (!held || (held.isArchived && !(m.id && old.get(m.id)!.releasesStageId === m.releasesStageId)))) throw httpError(`The stage "${m.name}" releases is not part of this project any more. Choose another stage.`, 422);
    }
    await tx.paymentMilestone.deleteMany({ where: { projectId, firmId: ctx.firmId, id: { notIn: keep } } });
    for (const [order, { id, ...data }] of input.milestones.entries()) {
      if (id) await tx.paymentMilestone.update({ where: { id }, data: { ...data, order } });
      else await tx.paymentMilestone.create({ data: { ...data, order, firmId: ctx.firmId, projectId, createdById: ctx.userId } });
    }
    // Everybody on the project can read the activity log, so it carries no amounts.
    await tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, projectId, entity: "project", entityId: projectId, action: "updated", description: "The payment schedule was updated" } });
    return load(tx, ctx, projectId);
  });
}

/** Every project with its schedule: Admin and Accounts only. */
export async function getPaymentsOverview(ctx: AuthContext): Promise<PaymentsOverview> {
  if (!canSeeMoney(ctx.role)) throw httpError("Only an Admin or Accounts can see payments", 403);
  return withAuthTx(ctx, async (tx) => {
    const today = getTodayInTimezone(await firmTz(tx, ctx.firmId));
    const until = addDays(today, 30);
    const projects = await tx.project.findMany({
      where: { firmId: ctx.firmId }, orderBy: { createdAt: "desc" },
      select: { ...scheduleSelect, code: true, feeAgreed: true, clientName: true, client: { select: { name: true } } },
    });
    const out: PaymentsOverview = { today, ready: [], soon: [], projects: [] };
    for (const p of projects) {
      const clientName = p.client?.name ?? p.clientName ?? null;
      const rows = rowsOf(p, today);
      for (const m of rows) {
        if (m.billing === "billed") continue;
        const item: OverviewPayment = { id: m.id, name: m.name, amount: m.amount, inDraft: m.billing === "draft", expectedDate: m.expectedDate, stageName: m.stageName, late: m.late, projectCompleted: p.status === "completed", projectId: p.id, projectName: p.name, clientName };
        if (m.status === "ready") out.ready.push(item);
        else if (p.status !== "cancelled" && m.expectedDate && m.expectedDate <= until) out.soon.push(item);
      }
      if (p.status === "cancelled" && !rows.length) continue;
      out.projects.push({
        id: p.id, name: p.name, code: p.code, clientName, status: p.status, fee: rupee(p.feeAgreed) || null, payments: rows.length,
        ready: sumAmounts(rows.filter((m) => m.status === "ready" && m.billing !== "billed").map((m) => m.amount)), needsPlan: rows.filter((m) => m.needsPlan && !m.billing).length,
      });
    }
    out.soon.sort((a, b) => (a.expectedDate! < b.expectedDate! ? -1 : 1));
    return out;
  });
}

/** For the Alert Centre: what can be billed now, without amounts. A Team Lead gets only the projects they lead, Staff nothing. */
export async function readyPaymentsTx(tx: AuthTx, ctx: AuthContext, today: string, tz: string) {
  if (!canSeeSchedule(ctx.role)) return [];
  const projects = await tx.project.findMany({
    where: { firmId: ctx.firmId, paymentMilestones: { some: {} }, ...(canSeeMoney(ctx.role) ? {} : { teamLeadId: ctx.userId }) }, select: scheduleSelect,
  });
  return projects.flatMap((p) => rowsOf(p, today).filter((m) => m.status === "ready" && m.billing !== "billed").map((m) => ({
    id: m.id, name: m.name, projectId: p.id, projectName: p.name, stageName: m.stageName,
    // Since when: the day the stage was finished, or the planned date.
    readyDay: m.stageEnd ? getDateInTimezone(m.stageEnd, tz) : !m.stageId && m.expectedDate && m.expectedDate <= today ? m.expectedDate : null,
  })));
}

// ── Payment hold ────────────────────────────────────────────────────────────────────────────────

/**
 * Stages of these projects (or these stages) that are held back by an unpaid payment. Read with the caller's own transaction, so it works for
 * every role (RLS keeps it to the firm). Says only WHICH stages are held: no payment, no amount.
 */
export async function heldStageIdsTx(tx: AuthTx, firmId: string, scope: { projectIds?: string[]; stageIds?: string[] }): Promise<Set<string>> {
  if (!scope.projectIds?.length && !scope.stageIds?.length) return new Set();
  const rows = await tx.paymentMilestone.findMany({
    where: {
      firmId, releasesStageId: scope.stageIds ? { in: scope.stageIds } : { not: null }, holdReleasedAt: null,
      ...(scope.projectIds ? { projectId: { in: scope.projectIds } } : {}),
    },
    select: milestoneSelect,
  });
  return new Set(rows.filter(isHolding).map((m) => m.releasesStageId!));
}

/** Thrown when somebody starts work on a task of a held stage (work-session-coordinator). */
export const PAYMENT_HOLD_MESSAGE = "This stage is waiting for a client payment. It opens when Admin or Accounts mark the payment as paid.";

/** Mark paid / undo / release a held stage before payment. Recorded in the activity log without amounts. */
export async function setPaymentState(ctx: AuthContext, projectId: string, milestoneId: string, body: unknown): Promise<ProjectPayments> {
  const a = parsePaymentAction(body);
  if (a.action === "release_hold" ? !canReleaseHold(ctx.role) : !canMarkPaid(ctx.role)) {
    throw httpError(a.action === "release_hold" ? "Only an Admin can release a stage before payment" : "Only an Admin or Accounts can mark payments paid", 403);
  }
  return withAuthTx(ctx, async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "PaymentMilestone" WHERE "id" = ${milestoneId} AND "firmId" = ${ctx.firmId} FOR UPDATE`;
    const m = await tx.paymentMilestone.findFirst({ where: { id: milestoneId, projectId, firmId: ctx.firmId }, select: { ...milestoneSelect, releasesStage: { select: { name: true } } } });
    if (!m) throw httpError("Payment not found", 404);
    const today = getTodayInTimezone(await firmTz(tx, ctx.firmId));
    let what: string;
    if (a.action === "mark_paid") {
      if (m.paidMarkedAt) throw httpError(`"${m.name}" is already marked paid`, 409);
      if (paidState(m).paid) throw httpError(`"${m.name}" is already paid through its invoice`, 409);
      if (a.on > today) throw httpError("The day it was paid cannot be in the future", 422);
      await tx.paymentMilestone.update({ where: { id: m.id }, data: { paidMarkedOn: a.on, paidMarkedAt: new Date(), paidMarkedById: ctx.userId, paidMarkNote: a.note } });
      what = `Payment "${m.name}" was marked paid`;
    } else if (a.action === "unmark_paid") {
      if (!m.paidMarkedAt) throw httpError(`"${m.name}" is not marked paid`, 409);
      await tx.paymentMilestone.update({ where: { id: m.id }, data: { paidMarkedOn: null, paidMarkedAt: null, paidMarkedById: null, paidMarkNote: "" } });
      what = `"Paid" was taken back from payment "${m.name}" (${a.reason})`;
    } else {
      if (!m.releasesStageId) throw httpError(`"${m.name}" does not hold any stage`, 409);
      if (!isHolding(m)) throw httpError(`"${m.name}" is not holding its stage any more`, 409);
      await tx.paymentMilestone.update({ where: { id: m.id }, data: { holdReleasedAt: new Date(), holdReleasedById: ctx.userId, holdReleaseReason: a.reason } });
      what = `Stage "${m.releasesStage?.name ?? ""}" was released before payment (${a.reason})`;
    }
    // Everybody on the project can read the activity log: never an amount here.
    await tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, projectId, entity: "project", entityId: projectId, action: "updated", description: what } });
    return load(tx, ctx, projectId);
  });
}
