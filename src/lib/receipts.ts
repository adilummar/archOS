/**
 * Money received, TDS, advances and credit notes (docs/FIRM_BUSINESS_PLAN.md step 3b, migration 20261225): checks and sums. Pure, so every
 * rule is unit-tested (test_receipts.ts). Amounts are rupees with two decimals; sums are done in paise so they never drift.
 */
import { inputError, parseText } from "./platform-firm-input";
import { parseAmount, parseDay, taxOn, type Tax } from "./billing";

export const METHODS = { bank: "Bank transfer", upi: "UPI", cheque: "Cheque", cash: "Cash", card: "Card", other: "Other" } as const;
export type Method = keyof typeof METHODS;
export const MAX_ALLOCATIONS = 40;

const paise = (n: number) => Math.round(n * 100);
const rupee = (p: number) => p / 100;
export const addMoney = (...xs: number[]): number => rupee(xs.reduce((s, x) => s + paise(x), 0));

const asObject = (body: unknown): Record<string, unknown> => {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw inputError("Invalid request");
  return body as Record<string, unknown>;
};

/** RC/26-27/0001 for receipts, CN/26-27/0001 for credit notes: one series each per firm and financial year, 13 characters. */
export function docNumber(kind: "RC" | "CN", fy: number, sequence: number): string {
  const yy = (n: number) => String(n % 100).padStart(2, "0");
  return `${kind}/${yy(fy)}-${yy(fy + 1)}/${String(sequence).padStart(4, "0")}`;
}

// ── A receipt ───────────────────────────────────────────────────────────────────────────────────

export interface AllocationInput { invoiceId: string; amount: number }
export interface ReceiptInput {
  projectId: string; receivedOn: string; amount: number; tds: number; method: Method; reference: string; note: string; payerName: string;
  allocations: AllocationInput[];
}

/** One payment by the client. Received and TDS kept back are entered together; both settle invoices. */
export function parseReceipt(body: unknown): ReceiptInput {
  const b = asObject(body);
  const projectId = typeof b.projectId === "string" ? b.projectId : "";
  if (!projectId) throw inputError("Choose the project the money is for");
  const receivedOn = parseDay(b.receivedOn, "The date received");
  const amount = parseAmount(b.amount ?? 0, "The amount received");
  const tds = parseAmount(b.tds ?? 0, "The TDS deducted");
  if (amount + tds <= 0) throw inputError("Enter the amount received, or the TDS deducted");
  const method = typeof b.method === "string" && b.method in METHODS ? (b.method as Method) : null;
  if (!method) throw inputError("Choose how the money came: bank transfer, UPI, cheque, cash, card or other");
  if (!Array.isArray(b.allocations ?? [])) throw inputError("Invalid request");
  const raw = (b.allocations ?? []) as unknown[];
  if (raw.length > MAX_ALLOCATIONS) throw inputError(`One receipt can settle up to ${MAX_ALLOCATIONS} invoices`);
  const allocations = raw.map((x): AllocationInput => {
    const a = asObject(x ?? {});
    const invoiceId = typeof a.invoiceId === "string" ? a.invoiceId : "";
    if (!invoiceId) throw inputError("Invalid request");
    return { invoiceId, amount: parseAmount(a.amount, "The amount for an invoice") };
  }).filter((a) => a.amount > 0);
  if (new Set(allocations.map((a) => a.invoiceId)).size !== allocations.length) throw inputError("An invoice can be in the receipt only once");
  if (paise(addMoney(...allocations.map((a) => a.amount))) > paise(amount) + paise(tds)) throw inputError("The invoices add up to more than was received with the TDS");
  return {
    projectId, receivedOn, amount, tds, method,
    reference: parseText(b.reference, "The reference", 80, false),
    note: parseText(b.note, "The note", 300, false),
    payerName: parseText(b.payerName, "Received from", 160, false),
    allocations,
  };
}

/** A receipt is dated today or earlier, and not before the last receipt of the same financial year (the numbers follow the dates). */
export function receiptDateProblem(day: string, today: string, lastOfYear: string | null): string {
  if (day > today) return "The date received cannot be in the future";
  if (lastOfYear && day < lastOfYear) return `The date cannot be before your last receipt of this year, dated ${lastOfYear}`;
  return "";
}

// ── What an invoice still asks for ──────────────────────────────────────────────────────────────

export type PayState = "unpaid" | "part" | "paid";
export interface InvoiceBalance { total: number; received: number; credited: number; balance: number; state: PayState }

/** received = money of receipts that are not cancelled (TDS included), credited = its credit notes. */
export function invoiceBalance(total: number, received: number, credited: number): InvoiceBalance {
  const balance = Math.max(0, rupee(paise(total) - paise(received) - paise(credited)));
  const state: PayState = balance === 0 ? "paid" : received > 0 || credited > 0 ? "part" : "unpaid";
  return { total, received, credited, balance, state };
}

/** Oldest open invoice first, as much as each still asks for, until the money runs out. */
export function suggestAllocations(money: number, open: ReadonlyArray<{ id: string; balance: number }>): AllocationInput[] {
  let left = paise(money);
  const out: AllocationInput[] = [];
  for (const i of open) {
    if (left <= 0) break;
    const take = Math.min(left, paise(i.balance));
    if (take > 0) { out.push({ invoiceId: i.id, amount: rupee(take) }); left -= take; }
  }
  return out;
}

// ── A credit note ───────────────────────────────────────────────────────────────────────────────

export interface CreditNoteInput { noteDate: string; taxable: number; reason: string }

export function parseCreditNote(body: unknown): CreditNoteInput {
  const b = asObject(body);
  const taxable = parseAmount(b.taxable, "The amount to take off");
  if (taxable <= 0) throw inputError("Enter the amount to take off the invoice, before tax");
  return { noteDate: parseDay(b.noteDate, "The date"), taxable, reason: parseText(b.reason, "The reason", 300, true) };
}

export interface InvoiceTax { taxable: number; gstRate: number; cgst: number; sgst: number; igst: number }

/**
 * The tax of a credit note: the invoice's own rate and kind (CGST + SGST, IGST or none). The note that takes off all that is left of the
 * invoice also takes off exactly the tax that is left, so rounding never leaves a few paise behind.
 */
export function creditNoteTax(taxable: number, invoice: InvoiceTax, before: Omit<InvoiceTax, "gstRate">): Tax & { taxable: number } {
  const leftTaxable = paise(invoice.taxable) - paise(before.taxable);
  if (paise(taxable) > leftTaxable) throw inputError(`You can take off at most ${rupee(leftTaxable).toFixed(2)} before tax on this invoice`);
  if (paise(taxable) === leftTaxable) {
    const cgst = rupee(paise(invoice.cgst) - paise(before.cgst)), sgst = rupee(paise(invoice.sgst) - paise(before.sgst)), igst = rupee(paise(invoice.igst) - paise(before.igst));
    return { taxable, gstRate: invoice.gstRate, cgst, sgst, igst, total: addMoney(taxable, cgst, sgst, igst) };
  }
  const taxed = invoice.cgst + invoice.sgst + invoice.igst > 0;
  const t = taxOn(taxable, { gstin: taxed ? "registered" : "", stateCode: "A", gstRate: invoice.gstRate }, invoice.igst > 0 ? "B" : "A");
  return { taxable, ...t };
}

/** A credit note is dated on or after its invoice, today or earlier, and not before the last credit note of the same year. */
export function creditDateProblem(day: string, invoiceDate: string, today: string, lastOfYear: string | null): string {
  if (day > today) return "The date cannot be in the future";
  if (day < invoiceDate) return "A credit note cannot be dated before its invoice";
  if (lastOfYear && day < lastOfYear) return `The date cannot be before your last credit note of this year, dated ${lastOfYear}`;
  return "";
}
