/** GST invoices: money, numbers and checks. Pure, so every rule is unit-tested. Amounts are worked out in whole paise. */
import { inputError, parseEmail, parseText } from "./platform-firm-input";
import { isDay, SUBSCRIPTION_KINDS, type SubscriptionKind } from "./subscription";

/** GST state codes: the first two digits of a GSTIN. */
export const GST_STATES: Record<string, string> = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand", "06": "Haryana", "07": "Delhi",
  "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur",
  "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha",
  "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat", "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra",
  "29": "Karnataka", "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry",
  "35": "Andaman and Nicobar Islands", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh",
};

export const PAYMENT_METHODS = { bank: "Bank transfer", upi: "UPI", cheque: "Cheque", cash: "Cash", card: "Card", other: "Other" } as const;
export type PaymentMethod = keyof typeof PAYMENT_METHODS;

export interface Seller { legalName: string; address: string; stateCode: string; gstin: string; email: string; phone: string; sacCode: string; paymentNote: string }
export interface Buyer { name: string; address: string; gstin: string; stateCode: string }
export interface SellerSettings extends Seller { gstRate: number; invoicePrefix: string }

const GSTIN_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
/** Shape, state code and the check character at the end, so a mistyped GSTIN is caught. */
export function isGstin(v: string): boolean {
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v) || !GST_STATES[v.slice(0, 2)]) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = GSTIN_CHARS.indexOf(v[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36] === v[14];
}

export function parseGstin(value: unknown, label: string): string {
  const v = parseText(value, label, 20, false).toUpperCase().replace(/\s/g, "");
  if (v && !isGstin(v)) throw inputError(`${label} is not a valid GSTIN. Please check each letter and number`);
  return v;
}

function parseState(value: unknown, gstin: string, label: string): string {
  const code = parseText(value, label, 2, false);
  if (code && !GST_STATES[code]) throw inputError(`${label}: choose a state`);
  if (gstin && code && gstin.slice(0, 2) !== code) throw inputError(`${label} does not match the GSTIN, which is for ${GST_STATES[gstin.slice(0, 2)]}`);
  return code || gstin.slice(0, 2);
}

const asObject = (body: unknown): Record<string, unknown> => {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw inputError("Invalid request");
  return body as Record<string, unknown>;
};

const num = (value: unknown): number => (typeof value === "string" && value.trim() ? Number(value) : typeof value === "number" ? value : NaN);

/** A rupee amount with at most two decimals. */
export function parseAmount(value: unknown, label: string): number {
  const n = num(value);
  if (!Number.isFinite(n) || n < 0 || n > 100_000_000 || Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) throw inputError(`${label} must be an amount in rupees, with at most two decimals`);
  return Math.round(n * 100) / 100;
}

export function parseDay(value: unknown, label: string): string {
  if (!isDay(value) || value < "2020-01-01" || value > "2100-12-31") throw inputError(`${label} is not a valid date`);
  return value;
}

export function parseSellerSettings(body: unknown): SellerSettings {
  const b = asObject(body);
  const gstin = parseGstin(b.gstin, "Your GSTIN");
  const prefix = parseText(b.invoicePrefix, "Invoice prefix", 4, true).toUpperCase();
  if (!/^[A-Z0-9]{1,4}$/.test(prefix)) throw inputError("The invoice prefix may use up to 4 letters and numbers");
  const gstRate = num(b.gstRate);
  if (!Number.isFinite(gstRate) || gstRate < 0 || gstRate > 50) throw inputError("The GST rate must be a percentage from 0 to 50");
  const sacCode = parseText(b.sacCode, "SAC code", 8, false);
  if (sacCode && !/^\d{4,8}$/.test(sacCode)) throw inputError("The SAC code has 4 to 8 digits");
  if (gstin && !sacCode) throw inputError("A GST invoice needs a SAC code. Your accountant can tell you the right one");
  const stateCode = parseState(b.stateCode, gstin, "Your state");
  if (!stateCode) throw inputError("Choose your state");
  return {
    legalName: parseText(b.legalName, "Business name", 120, true),
    address: parseText(b.address, "Business address", 500, true),
    stateCode, gstin, sacCode, gstRate: Math.round(gstRate * 100) / 100, invoicePrefix: prefix,
    email: b.email ? parseEmail(b.email, "Billing email") : "",
    phone: parseText(b.phone, "Phone", 40, false),
    paymentNote: parseText(b.paymentNote, "How to pay", 600, false),
  };
}

export interface PaymentInput { paidOn: string; method: PaymentMethod; reference: string; amountReceived: number | null }

export function parsePayment(body: unknown, today: string): PaymentInput {
  const b = asObject(body);
  const paidOn = parseDay(b.paidOn, "Payment date");
  if (paidOn > today) throw inputError("The payment date cannot be in the future");
  if (typeof b.method !== "string" || !Object.hasOwn(PAYMENT_METHODS, b.method)) throw inputError("Choose how the payment was made");
  return {
    paidOn, method: b.method as PaymentMethod, reference: parseText(b.reference, "Payment reference", 120, false),
    amountReceived: b.amountReceived === undefined || b.amountReceived === null || b.amountReceived === "" ? null : parseAmount(b.amountReceived, "Amount received"),
  };
}

export interface InvoiceInput { planKey: string; months: number; startsOn: string; taxable: number; buyer: Buyer; payment: PaymentInput | null }

export function parseInvoice(body: unknown, today: string): InvoiceInput {
  const b = asObject(body);
  if (typeof b.planKey !== "string" || !b.planKey || b.planKey === "trial") throw inputError("Choose a paid plan");
  const months = num(b.months);
  if (!Number.isInteger(months) || months < 1 || months > 36) throw inputError("The period must be 1 to 36 months");
  const buyer = asObject(b.buyer);
  const gstin = parseGstin(buyer.gstin, "The customer's GSTIN");
  return {
    planKey: b.planKey, months, startsOn: parseDay(b.startsOn, "Start date"), taxable: parseAmount(b.taxable, "The amount before GST"),
    buyer: {
      name: parseText(buyer.name, "The customer's name", 160, true), address: parseText(buyer.address, "The customer's address", 500, true),
      gstin, stateCode: parseState(buyer.stateCode, gstin, "The customer's state"),
    },
    payment: b.payment ? parsePayment(b.payment, today) : null,
  };
}

export interface SubscriptionChange { kind: SubscriptionKind; endsOn: string | null; cancelled: boolean; reason: string }

export function parseSubscriptionChange(body: unknown): SubscriptionChange {
  const b = asObject(body);
  if (!SUBSCRIPTION_KINDS.includes(b.kind as SubscriptionKind)) throw inputError("Choose the type of subscription");
  const kind = b.kind as SubscriptionKind;
  return {
    kind, endsOn: kind === "open" ? null : parseDay(b.endsOn, "Last day"), cancelled: kind === "paid" && b.cancelled === true,
    reason: parseText(b.reason, "Reason", 200, true),
  };
}

export interface Tax { gstRate: number; cgst: number; sgst: number; igst: number; total: number }

/** CGST + SGST inside the seller's state, IGST otherwise. No GSTIN = not registered = no GST. An unknown buyer state counts as the seller's. */
export function taxOn(taxable: number, seller: Pick<Seller, "gstin" | "stateCode"> & { gstRate: number }, buyerState: string): Tax {
  const base = Math.round(taxable * 100);
  const gstRate = seller.gstin ? seller.gstRate : 0;
  const part = (rate: number) => Math.round((base * Math.round(rate * 1000)) / 100_000);
  const local = !buyerState || buyerState === seller.stateCode;
  const half = local ? part(gstRate / 2) : 0;
  const igst = local ? 0 : part(gstRate);
  return { gstRate, cgst: half / 100, sgst: half / 100, igst: igst / 100, total: (base + 2 * half + igst) / 100 };
}

/** The Indian financial year a day falls in: 2026 for April 2026 to March 2027. */
export function financialYear(day: string): number {
  const [y, m] = day.split("-").map(Number);
  return m >= 4 ? y : y - 1;
}

/** At most 16 characters, as GST rules ask: ARC/26-27/0001. */
export function invoiceNumber(prefix: string, fy: number, sequence: number): string {
  const yy = (n: number) => String(n % 100).padStart(2, "0");
  return `${prefix}/${yy(fy)}-${yy(fy + 1)}/${String(sequence).padStart(4, "0")}`;
}

export const rupees = (n: number): string => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
