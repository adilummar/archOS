/**
 * What invoices still ask for and what receipts still hold (step 3b). Shared by the invoice, receipt and payment services, inside the caller's
 * transaction. Only money of receipts that are not cancelled counts; credit notes always count.
 */
import type { Prisma } from "@prisma/client";
import type { AuthTx } from "@/lib/db-tx";
import { addMoney, invoiceBalance, type InvoiceBalance } from "@/lib/receipts";

const n = (v: Prisma.Decimal | number | null | undefined): number => (v === null || v === undefined ? 0 : Math.round(Number(v) * 100) / 100);

/** For each issued invoice asked for: total, received (TDS included), credited, balance and state. Drafts and cancelled ones are left out. */
export async function invoiceBalances(tx: AuthTx, firmId: string, invoiceIds: readonly string[]): Promise<Map<string, InvoiceBalance>> {
  if (!invoiceIds.length) return new Map();
  const rows = await tx.invoice.findMany({
    where: { firmId, id: { in: [...invoiceIds] }, status: "issued" },
    select: {
      id: true, total: true,
      allocations: { where: { receipt: { status: "issued" } }, select: { amount: true } },
      creditNotes: { select: { total: true } },
    },
  });
  return new Map(rows.map((i) => [i.id, invoiceBalance(n(i.total), addMoney(...i.allocations.map((a) => n(a.amount))), addMoney(...i.creditNotes.map((c) => n(c.total))))]));
}

export interface HeldReceipt { id: string; number: string; receivedOn: string; worth: number; used: number; left: number }

/** The receipts of a project that are not cancelled, oldest first, with what each still holds (its advance). */
export async function projectReceipts(tx: AuthTx, firmId: string, projectId: string): Promise<HeldReceipt[]> {
  const rows = await tx.receipt.findMany({
    where: { firmId, projectId, status: "issued" },
    orderBy: [{ financialYear: "asc" }, { sequence: "asc" }],
    select: { id: true, number: true, receivedOn: true, amount: true, tds: true, allocations: { select: { amount: true } } },
  });
  return rows.map((r) => {
    const worth = addMoney(n(r.amount), n(r.tds));
    const used = addMoney(...r.allocations.map((a) => n(a.amount)));
    return { id: r.id, number: r.number, receivedOn: r.receivedOn, worth, used, left: addMoney(worth, -used) };
  });
}

/** Money held as advances, per project, over the whole firm. */
export async function advancesByProject(tx: AuthTx, firmId: string): Promise<Map<string, number>> {
  const rows = await tx.receipt.findMany({
    where: { firmId, status: "issued" },
    select: { projectId: true, amount: true, tds: true, allocations: { select: { amount: true } } },
  });
  const out = new Map<string, number>();
  for (const r of rows) {
    const left = addMoney(n(r.amount), n(r.tds), ...r.allocations.map((a) => -n(a.amount)));
    if (left > 0) out.set(r.projectId, addMoney(out.get(r.projectId) ?? 0, left));
  }
  return out;
}

/** The issued invoices of a project that still ask for money, oldest first. */
export async function openInvoices(tx: AuthTx, firmId: string, projectId: string) {
  const rows = await tx.invoice.findMany({
    where: { firmId, projectId, status: "issued" },
    orderBy: [{ financialYear: "asc" }, { sequence: "asc" }],
    select: { id: true, number: true, invoiceDate: true, dueDate: true },
  });
  const balances = await invoiceBalances(tx, firmId, rows.map((r) => r.id));
  return rows.flatMap((r) => {
    const b = balances.get(r.id);
    return b && b.balance > 0 ? [{ id: r.id, number: r.number!, invoiceDate: r.invoiceDate, dueDate: r.dueDate, total: b.total, balance: b.balance }] : [];
  });
}
