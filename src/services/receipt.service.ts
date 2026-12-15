/**
 * Money received, TDS, advances and credit notes (docs/FIRM_BUSINESS_PLAN.md step 3b, migration 20261225). Admin and Accounts only: nothing
 * here is ever sent to a Team Lead or Staff. A receipt is numbered and locked when it is made; it can only be cancelled. The part of a receipt
 * that settles no invoice is the project's advance, used later with "Use advance". A credit note lowers an issued invoice; when that invoice
 * was already paid, the money it no longer needs goes back to its receipts as an advance. The database checks every sum again (the guards).
 */
import type { AuthContext } from "./auth.service";
import type { Prisma } from "@prisma/client";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { httpError } from "./event.service";
import { financialYear } from "@/lib/billing";
import { canInvoice, type SellerSnapshot } from "@/lib/invoices";
import { parseText } from "@/lib/platform-firm-input";
import {
  addMoney, creditDateProblem, creditNoteTax, docNumber, parseCreditNote, parseReceipt, receiptDateProblem, type Method,
} from "@/lib/receipts";
import { firmOf, lockFirm, n } from "./invoice.service";
import { advancesByProject, invoiceBalances, openInvoices, projectReceipts } from "./receipt-balances";

function requireMoney(ctx: AuthContext) {
  if (!canInvoice(ctx.role)) throw httpError("Only an Admin or Accounts can work with payments received", 403);
}
const log = (tx: AuthTx, ctx: AuthContext, projectId: string, description: string) =>
  // Everybody on the project can read the activity log, so it carries no amounts.
  tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, projectId, entity: "project", entityId: projectId, action: "updated", description } });

export interface ReceiptListRow {
  id: string; number: string; status: "issued" | "cancelled"; receivedOn: string; payerName: string; projectId: string; projectName: string;
  amount: number; tds: number; method: Method; left: number;
}
export interface ReceiptsOverview {
  rows: ReceiptListRow[];
  /** This calendar month, receipts that are not cancelled. */
  month: { received: number; tds: number; count: number };
  advances: { total: number; projects: Array<{ projectId: string; projectName: string; amount: number }> };
}
export interface ReceiptView extends ReceiptListRow {
  reference: string; note: string; tdsCertificate: boolean; seller: SellerSnapshot; createdBy: string; createdAt: string;
  cancelledAt: string | null; cancelledBy: string | null; cancelReason: string | null;
  allocations: Array<{ invoiceId: string; number: string; amount: number }>;
}
export interface ReceiptPrepare {
  project: { id: string; name: string; payerName: string };
  open: Array<{ id: string; number: string; invoiceDate: string; dueDate: string; total: number; balance: number }>;
  advance: number; today: string;
}
export interface CreditNoteView {
  id: string; number: string; noteDate: string; reason: string; projectId: string; projectName: string;
  invoice: { id: string; number: string; invoiceDate: string; total: number };
  buyer: { name: string; address: string; gstin: string; stateCode: string };
  totals: { taxable: number; gstRate: number; cgst: number; sgst: number; igst: number; total: number };
  seller: SellerSnapshot; createdBy: string; createdAt: string;
}
export interface TdsYear {
  fy: number; years: number[];
  clients: Array<{ payerName: string; total: number; missing: number; receipts: Array<{ id: string; number: string; receivedOn: string; projectName: string; tds: number; certificate: boolean }> }>;
}

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────

const listSelect = {
  id: true, number: true, status: true, receivedOn: true, payerName: true, projectId: true, amount: true, tds: true, method: true,
  project: { select: { name: true } }, allocations: { select: { amount: true } },
} satisfies Prisma.ReceiptSelect;
type ListRow = Prisma.ReceiptGetPayload<{ select: typeof listSelect }>;
const listRow = (r: ListRow): ReceiptListRow => ({
  id: r.id, number: r.number, status: r.status as ReceiptListRow["status"], receivedOn: r.receivedOn, payerName: r.payerName, projectId: r.projectId,
  projectName: r.project.name, amount: n(r.amount), tds: n(r.tds), method: r.method as Method,
  left: r.status === "issued" ? addMoney(n(r.amount), n(r.tds), ...r.allocations.map((a) => -n(a.amount))) : 0,
});

/** Newest first, with this month's money and the advances held. */
export async function listReceipts(ctx: AuthContext, opts: { projectId?: string | null } = {}): Promise<ReceiptsOverview> {
  requireMoney(ctx);
  return withAuthTx(ctx, async (tx) => {
    const f = await firmOf(tx, ctx.firmId);
    const rows = (await tx.receipt.findMany({
      where: { firmId: ctx.firmId, ...(opts.projectId ? { projectId: opts.projectId } : {}) }, select: listSelect,
      orderBy: [{ financialYear: "desc" }, { sequence: "desc" }], take: 500,
    })).map(listRow);
    const month = f.today.slice(0, 7);
    const live = rows.filter((r) => r.status === "issued" && r.receivedOn.startsWith(month));
    const held = await advancesByProject(tx, ctx.firmId);
    const names = new Map((await tx.project.findMany({ where: { firmId: ctx.firmId, id: { in: [...held.keys()] } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
    const projects = [...held].filter(([id]) => !opts.projectId || id === opts.projectId).map(([projectId, amount]) => ({ projectId, projectName: names.get(projectId) ?? "", amount }));
    return {
      rows,
      month: { received: addMoney(...live.map((r) => r.amount)), tds: addMoney(...live.map((r) => r.tds)), count: live.length },
      advances: { total: addMoney(...projects.map((p) => p.amount)), projects: projects.sort((a, b) => b.amount - a.amount) },
    };
  });
}

async function receiptView(tx: AuthTx, ctx: AuthContext, id: string): Promise<ReceiptView> {
  const r = await tx.receipt.findFirst({
    where: { id, firmId: ctx.firmId },
    select: {
      ...listSelect, reference: true, note: true, tdsCertificate: true, seller: true, createdAt: true, cancelledAt: true, cancelReason: true,
      createdBy: { select: { name: true } }, cancelledBy: { select: { name: true } },
      allocations: { orderBy: { createdAt: "asc" }, select: { amount: true, invoiceId: true, invoice: { select: { number: true } } } },
    },
  });
  if (!r) throw httpError("Receipt not found", 404);
  // Several rows for one invoice (money given back by a credit note) are shown as one line.
  const per = new Map<string, { invoiceId: string; number: string; amount: number }>();
  for (const a of r.allocations) {
    const cur = per.get(a.invoiceId) ?? { invoiceId: a.invoiceId, number: a.invoice.number ?? "", amount: 0 };
    per.set(a.invoiceId, { ...cur, amount: addMoney(cur.amount, n(a.amount)) });
  }
  return {
    ...listRow(r), reference: r.reference, note: r.note, tdsCertificate: r.tdsCertificate, seller: r.seller as unknown as SellerSnapshot,
    createdBy: r.createdBy.name, createdAt: r.createdAt.toISOString(),
    cancelledAt: r.cancelledAt?.toISOString() ?? null, cancelledBy: r.cancelledBy?.name ?? null, cancelReason: r.cancelReason,
    allocations: [...per.values()].filter((a) => a.amount !== 0),
  };
}

export async function getReceipt(ctx: AuthContext, id: string): Promise<ReceiptView> {
  requireMoney(ctx);
  return withAuthTx(ctx, (tx) => receiptView(tx, ctx, id));
}

/** What the "Record payment" form needs for a project: who pays, the invoices still open and the advance already held. */
export async function prepareReceipt(ctx: AuthContext, projectId: string): Promise<ReceiptPrepare> {
  requireMoney(ctx);
  return withAuthTx(ctx, async (tx) => {
    const p = await tx.project.findFirst({ where: { id: projectId, firmId: ctx.firmId }, select: { id: true, name: true, clientName: true, client: { select: { name: true, company: true } } } });
    if (!p) throw httpError("Project not found", 404);
    const f = await firmOf(tx, ctx.firmId);
    const held = await projectReceipts(tx, ctx.firmId, projectId);
    return {
      project: { id: p.id, name: p.name, payerName: (p.client ? p.client.company || p.client.name : p.clientName || "").trim() },
      open: await openInvoices(tx, ctx.firmId, projectId),
      advance: addMoney(...held.map((r) => r.left)), today: f.today,
    };
  });
}

// ── Recording and cancelling ────────────────────────────────────────────────────────────────────

/** Numbers the receipt, freezes the firm's details on it and puts its money on the chosen invoices. The rest stays as an advance. */
export async function createReceipt(ctx: AuthContext, body: unknown): Promise<ReceiptView> {
  requireMoney(ctx);
  const input = parseReceipt(body);
  return withAuthTx(ctx, async (tx) => {
    await lockFirm(tx, ctx.firmId);
    const p = await tx.project.findFirst({ where: { id: input.projectId, firmId: ctx.firmId }, select: { id: true, name: true, clientId: true, clientName: true, client: { select: { name: true, company: true } } } });
    if (!p) throw httpError("Project not found", 404);
    const f = await firmOf(tx, ctx.firmId);
    if (!f.seller.legalName || !f.seller.address) throw httpError("Fill in your Company Details in Settings first: a receipt carries your registered name and address", 422);
    const fy = financialYear(input.receivedOn);
    const last = await tx.receipt.findFirst({ where: { firmId: ctx.firmId, financialYear: fy }, orderBy: { sequence: "desc" }, select: { sequence: true, receivedOn: true } });
    const problem = receiptDateProblem(input.receivedOn, f.today, last?.receivedOn ?? null);
    if (problem) throw httpError(problem, 422);
    const open = new Map((await openInvoices(tx, ctx.firmId, p.id)).map((i) => [i.id, i]));
    for (const a of input.allocations) {
      const i = open.get(a.invoiceId);
      if (!i) throw httpError("One of these invoices is not open on this project any more. Reload the page and try again.", 409);
      if (a.amount > i.balance) throw httpError(`Invoice ${i.number} asks for ${i.balance.toFixed(2)} only`, 422);
    }
    const sequence = (last?.sequence ?? 0) + 1;
    const number = docNumber("RC", fy, sequence);
    const payerName = input.payerName || (p.client ? p.client.company || p.client.name : p.clientName || "").trim() || p.name;
    const r = await tx.receipt.create({
      data: {
        firmId: ctx.firmId, projectId: p.id, clientId: p.clientId, number, financialYear: fy, sequence, receivedOn: input.receivedOn, payerName,
        amount: input.amount, tds: input.tds, method: input.method, reference: input.reference, note: input.note,
        seller: f.seller as unknown as Prisma.InputJsonValue, createdById: ctx.userId,
      },
      select: { id: true },
    });
    for (const a of input.allocations) {
      await tx.receiptAllocation.create({ data: { firmId: ctx.firmId, receiptId: r.id, invoiceId: a.invoiceId, amount: a.amount, createdById: ctx.userId } });
    }
    await log(tx, ctx, p.id, `Payment ${number} was recorded`);
    return receiptView(tx, ctx, r.id);
  });
}

/** The receipt stays, with its number, marked cancelled. The invoices it paid ask for that money again. */
export async function cancelReceipt(ctx: AuthContext, id: string, body: unknown): Promise<ReceiptView> {
  requireMoney(ctx);
  const reason = parseText((body as { reason?: unknown } | null)?.reason, "The reason", 300, true);
  return withAuthTx(ctx, async (tx) => {
    await lockFirm(tx, ctx.firmId);
    const r = await tx.receipt.findFirst({ where: { id, firmId: ctx.firmId }, select: { status: true, number: true, projectId: true } });
    if (!r) throw httpError("Receipt not found", 404);
    if (r.status === "cancelled") throw httpError("This receipt is already cancelled", 409);
    await tx.receipt.update({ where: { id }, data: { status: "cancelled", cancelledAt: new Date(), cancelledById: ctx.userId, cancelReason: reason } });
    await log(tx, ctx, r.projectId, `Payment ${r.number} was cancelled`);
    return receiptView(tx, ctx, id);
  });
}

/** Ticks or unticks "TDS certificate received" (Form 16A). The only thing that changes on a receipt. */
export async function setTdsCertificate(ctx: AuthContext, id: string, body: unknown): Promise<ReceiptView> {
  requireMoney(ctx);
  const received = (body as { received?: unknown } | null)?.received;
  if (typeof received !== "boolean") throw httpError("Invalid request", 400);
  return withAuthTx(ctx, async (tx) => {
    const r = await tx.receipt.findFirst({ where: { id, firmId: ctx.firmId }, select: { tds: true } });
    if (!r) throw httpError("Receipt not found", 404);
    if (n(r.tds) <= 0) throw httpError("This receipt has no TDS", 409);
    await tx.receipt.update({ where: { id }, data: { tdsCertificate: received } });
    return receiptView(tx, ctx, id);
  });
}

/** Pays an issued invoice from the project's advances, oldest receipt first, as far as they reach. */
export async function useAdvance(ctx: AuthContext, invoiceId: string): Promise<{ used: number }> {
  requireMoney(ctx);
  return withAuthTx(ctx, async (tx) => {
    await lockFirm(tx, ctx.firmId);
    const i = await tx.invoice.findFirst({ where: { id: invoiceId, firmId: ctx.firmId }, select: { status: true, projectId: true, number: true } });
    if (!i) throw httpError("Invoice not found", 404);
    if (i.status !== "issued") throw httpError("Advances are used only on an issued invoice", 409);
    const balance = (await invoiceBalances(tx, ctx.firmId, [invoiceId])).get(invoiceId)?.balance ?? 0;
    if (balance <= 0) throw httpError("This invoice is already paid", 409);
    const held = (await projectReceipts(tx, ctx.firmId, i.projectId)).filter((r) => r.left > 0);
    if (!held.length) throw httpError("This project has no advance", 409);
    let need = balance;
    let used = 0;
    for (const r of held) {
      if (need <= 0) break;
      const take = Math.min(r.left, need);
      await tx.receiptAllocation.create({ data: { firmId: ctx.firmId, receiptId: r.id, invoiceId, amount: take, createdById: ctx.userId } });
      need = addMoney(need, -take);
      used = addMoney(used, take);
    }
    await log(tx, ctx, i.projectId, `An advance was used on invoice ${i.number}`);
    return { used };
  });
}

// ── TDS ─────────────────────────────────────────────────────────────────────────────────────────

/** The TDS clients kept back in one financial year, per client, with which certificates are still missing. */
export async function tdsYear(ctx: AuthContext, fyParam: string | null): Promise<TdsYear> {
  requireMoney(ctx);
  return withAuthTx(ctx, async (tx) => {
    const f = await firmOf(tx, ctx.firmId);
    const current = financialYear(f.today);
    const years = (await tx.receipt.findMany({ where: { firmId: ctx.firmId, status: "issued", tds: { gt: 0 } }, distinct: ["financialYear"], select: { financialYear: true } })).map((r) => r.financialYear);
    const all = [...new Set([current, ...years])].sort((a, b) => b - a);
    const fy = fyParam && all.includes(Number(fyParam)) ? Number(fyParam) : current;
    const rows = await tx.receipt.findMany({
      where: { firmId: ctx.firmId, status: "issued", financialYear: fy, tds: { gt: 0 } },
      orderBy: [{ payerName: "asc" }, { sequence: "asc" }],
      select: { id: true, number: true, receivedOn: true, payerName: true, tds: true, tdsCertificate: true, project: { select: { name: true } } },
    });
    const clients = new Map<string, TdsYear["clients"][number]>();
    for (const r of rows) {
      const c = clients.get(r.payerName) ?? { payerName: r.payerName, total: 0, missing: 0, receipts: [] };
      c.receipts.push({ id: r.id, number: r.number, receivedOn: r.receivedOn, projectName: r.project.name, tds: n(r.tds), certificate: r.tdsCertificate });
      c.total = addMoney(c.total, n(r.tds));
      if (!r.tdsCertificate) c.missing += 1;
      clients.set(r.payerName, c);
    }
    return { fy, years: all, clients: [...clients.values()] };
  });
}

// ── Credit notes ────────────────────────────────────────────────────────────────────────────────

async function creditNoteView(tx: AuthTx, ctx: AuthContext, id: string): Promise<CreditNoteView> {
  const c = await tx.creditNote.findFirst({
    where: { id, firmId: ctx.firmId },
    select: {
      id: true, number: true, noteDate: true, reason: true, projectId: true, taxable: true, gstRate: true, cgst: true, sgst: true, igst: true, total: true,
      seller: true, createdAt: true, createdBy: { select: { name: true } }, project: { select: { name: true } },
      invoice: { select: { id: true, number: true, invoiceDate: true, total: true, buyerName: true, buyerAddress: true, buyerGstin: true, buyerState: true } },
    },
  });
  if (!c) throw httpError("Credit note not found", 404);
  return {
    id: c.id, number: c.number, noteDate: c.noteDate, reason: c.reason, projectId: c.projectId, projectName: c.project.name,
    invoice: { id: c.invoice.id, number: c.invoice.number ?? "", invoiceDate: c.invoice.invoiceDate, total: n(c.invoice.total) },
    buyer: { name: c.invoice.buyerName, address: c.invoice.buyerAddress, gstin: c.invoice.buyerGstin, stateCode: c.invoice.buyerState },
    totals: { taxable: n(c.taxable), gstRate: n(c.gstRate), cgst: n(c.cgst), sgst: n(c.sgst), igst: n(c.igst), total: n(c.total) },
    seller: c.seller as unknown as SellerSnapshot, createdBy: c.createdBy.name, createdAt: c.createdAt.toISOString(),
  };
}

export async function getCreditNote(ctx: AuthContext, id: string): Promise<CreditNoteView> {
  requireMoney(ctx);
  return withAuthTx(ctx, (tx) => creditNoteView(tx, ctx, id));
}

/**
 * Takes an amount (before tax) off an issued invoice, with the invoice's own GST. When the invoice had already been paid beyond what it now
 * asks for, that money goes back to its receipts (newest first) and becomes the project's advance.
 */
export async function createCreditNote(ctx: AuthContext, invoiceId: string, body: unknown): Promise<CreditNoteView> {
  requireMoney(ctx);
  const input = parseCreditNote(body);
  return withAuthTx(ctx, async (tx) => {
    await lockFirm(tx, ctx.firmId);
    const i = await tx.invoice.findFirst({
      where: { id: invoiceId, firmId: ctx.firmId },
      select: { status: true, number: true, projectId: true, invoiceDate: true, seller: true, taxable: true, gstRate: true, cgst: true, sgst: true, igst: true, total: true, creditNotes: { select: { taxable: true, cgst: true, sgst: true, igst: true } } },
    });
    if (!i) throw httpError("Invoice not found", 404);
    if (i.status !== "issued") throw httpError("A credit note is made only for an issued invoice", 409);
    const f = await firmOf(tx, ctx.firmId);
    const fy = financialYear(input.noteDate);
    const last = await tx.creditNote.findFirst({ where: { firmId: ctx.firmId, financialYear: fy }, orderBy: { sequence: "desc" }, select: { sequence: true, noteDate: true } });
    const problem = creditDateProblem(input.noteDate, i.invoiceDate, f.today, last?.noteDate ?? null);
    if (problem) throw httpError(problem, 422);
    const sum = (k: "taxable" | "cgst" | "sgst" | "igst") => addMoney(...i.creditNotes.map((c) => n(c[k])));
    let tax;
    try {
      tax = creditNoteTax(input.taxable, { taxable: n(i.taxable), gstRate: n(i.gstRate), cgst: n(i.cgst), sgst: n(i.sgst), igst: n(i.igst) }, { taxable: sum("taxable"), cgst: sum("cgst"), sgst: sum("sgst"), igst: sum("igst") });
    } catch (e) { throw httpError((e as Error).message, 422); }
    const sequence = (last?.sequence ?? 0) + 1;
    const number = docNumber("CN", fy, sequence);
    // The paid part beyond the new total goes back first, so the database never sees an invoice settled beyond its total.
    const before = (await invoiceBalances(tx, ctx.firmId, [invoiceId])).get(invoiceId)!;
    let over = addMoney(before.received, before.credited, tax.total, -before.total);
    if (over > 0) {
      const pairs = await tx.receiptAllocation.groupBy({ by: ["receiptId"], where: { invoiceId, receipt: { status: "issued" } }, _sum: { amount: true } });
      const order = await tx.receipt.findMany({ where: { id: { in: pairs.map((p) => p.receiptId) } }, orderBy: [{ financialYear: "desc" }, { sequence: "desc" }], select: { id: true } });
      for (const { id: receiptId } of order) {
        if (over <= 0) break;
        const onIt = n(pairs.find((p) => p.receiptId === receiptId)?._sum.amount);
        const back = Math.min(onIt, over);
        if (back <= 0) continue;
        await tx.receiptAllocation.create({ data: { firmId: ctx.firmId, receiptId, invoiceId, amount: -back, createdById: ctx.userId } });
        over = addMoney(over, -back);
      }
    }
    const c = await tx.creditNote.create({
      data: {
        firmId: ctx.firmId, invoiceId, projectId: i.projectId, number, financialYear: fy, sequence, noteDate: input.noteDate, reason: input.reason,
        taxable: tax.taxable, gstRate: tax.gstRate, cgst: tax.cgst, sgst: tax.sgst, igst: tax.igst, total: tax.total,
        // The firm's details as on the invoice it corrects.
        seller: (i.seller ?? f.seller) as Prisma.InputJsonValue, createdById: ctx.userId,
      },
      select: { id: true },
    });
    await log(tx, ctx, i.projectId, `Credit note ${number} was made for invoice ${i.number}`);
    return creditNoteView(tx, ctx, c.id);
  });
}

