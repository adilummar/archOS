/**
 * Proposals (docs/FIRM_BUSINESS_PLAN.md step 4, owner decisions 2026-12-16): rules shared by the server and the screens.
 * Admin and Accounts write and see proposals; the person a lead is given to sees only "Proposal R1 sent on 12 Dec", never the fee.
 * Drafts have no number. "Mark as sent" gives R0 the next number of the firm's series (PR/26-27/0001) and locks it; a change makes R1, same number.
 * The fee is a fixed amount or a percentage of the estimated construction cost; GST is shown on top at the invoice settings' rate.
 */
import { financialYear, invoiceNumber } from "./billing";

export const canPropose = (role: string | null | undefined): boolean => role === "admin" || role === "super_admin" || role === "accounts";
export const canChangeProposalTexts = (role: string | null | undefined): boolean => role === "admin" || role === "super_admin";

export type ProposalStatus = "draft" | "sent" | "superseded" | "accepted";
export type FeeType = "fixed" | "percent";
export const ACCEPTED_HOW = { signed: "Signed copy", email: "Email", whatsapp: "WhatsApp", other: "Other" } as const;
export type AcceptedHow = keyof typeof ACCEPTED_HOW;

export const PROPOSAL_PREFIX = "PR";
export const MAX_PAYMENTS = 20;
export const MAX_TEXT = 8000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface SchedulePart { name: string; percent: number }
export interface ProposalTexts { scope: string; included: string; excluded: string; terms: string }
export interface ProposalSettingsInput extends ProposalTexts { validDays: number }
export interface ProposalInput extends ProposalTexts {
  title: string; proposalDate: string; validUntil: string; clientName: string; clientCompany: string; clientAddress: string;
  feeType: FeeType; fee: number; constructionCost: number | null; feePercent: number | null; schedule: SchedulePart[];
}

const bad = (message: string) => Object.assign(new Error(message), { statusCode: 422 });
const round2 = (n: number) => Math.round(n * 100) / 100;

function text(v: unknown, name: string, max: number, required = false): string {
  if (v === undefined || v === null) v = "";
  if (typeof v !== "string") throw bad(`${name} must be text`);
  const s = v.replace(/\r\n/g, "\n").trim();
  if (required && !s) throw bad(`Enter ${name.toLowerCase()}`);
  if (s.length > max) throw bad(`${name} is too long (at most ${max} characters)`);
  return s;
}
/** "" and missing are null; anything else must be a number of rupees, more than 0. */
function amount(v: unknown, name: string, max: number): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/,/g, "").trim());
  if (!Number.isFinite(n) || n <= 0) throw bad(`${name} must be more than 0`);
  if (n > max) throw bad(`${name} is too large`);
  return round2(n);
}
function dayOf(v: unknown, name: string): string {
  // Round trip: 2026-02-30 would otherwise slip into March.
  if (typeof v !== "string" || !DAY.test(v) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) throw bad(`Choose ${name}`);
  return v;
}

export function parseProposalSettings(body: unknown): ProposalSettingsInput {
  const b = (body ?? {}) as Record<string, unknown>;
  const validDays = Number(b.validDays ?? 30);
  if (!Number.isInteger(validDays) || validDays < 1 || validDays > 365) throw bad("A proposal is valid for 1 to 365 days");
  return {
    scope: text(b.scope, "Scope", MAX_TEXT), included: text(b.included, "What is included", MAX_TEXT),
    excluded: text(b.excluded, "What is not included", MAX_TEXT), terms: text(b.terms, "Terms", MAX_TEXT), validDays,
  };
}

export function parseSchedule(v: unknown): SchedulePart[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw bad("The payment schedule must be a list");
  if (v.length > MAX_PAYMENTS) throw bad(`At most ${MAX_PAYMENTS} payments`);
  return v.map((p, i) => {
    const r = (p ?? {}) as Record<string, unknown>;
    const name = text(r.name, `Name of payment ${i + 1}`, 80, true);
    const percent = Number(r.percent);
    if (!Number.isFinite(percent) || percent <= 0 || percent > 100) throw bad(`${name}: the share must be more than 0% and at most 100%`);
    return { name, percent: round2(percent) };
  });
}

export const scheduleTotal = (s: readonly SchedulePart[]): number => round2(s.reduce((n, p) => n + p.percent, 0));

/** A draft may be unfinished; sending checks the rest (sendProblems). */
export function parseProposal(body: unknown): ProposalInput {
  const b = (body ?? {}) as Record<string, unknown>;
  const feeType: FeeType = b.feeType === "percent" ? "percent" : "fixed";
  const proposalDate = dayOf(b.proposalDate, "the proposal date");
  const validUntil = dayOf(b.validUntil, "the date it is valid until");
  if (validUntil < proposalDate) throw bad("It must be valid until the proposal date or later");
  const constructionCost = feeType === "percent" ? amount(b.constructionCost, "The construction cost", 1e11) : null;
  const feePercent = feeType === "percent" ? amount(b.feePercent, "The fee percentage", 100) : null;
  const fee = feeType === "percent"
    ? (constructionCost && feePercent ? round2((constructionCost * feePercent) / 100) : 0)
    : amount(b.fee, "The fee", 1e10) ?? 0;
  if (fee > 1e10) throw bad("The fee is too large");
  return {
    title: text(b.title, "Title", 160, true), proposalDate, validUntil,
    clientName: text(b.clientName, "Client name", 120, true), clientCompany: text(b.clientCompany, "Company", 120), clientAddress: text(b.clientAddress, "Address", 500),
    scope: text(b.scope, "Scope", MAX_TEXT), included: text(b.included, "What is included", MAX_TEXT), excluded: text(b.excluded, "What is not included", MAX_TEXT),
    terms: text(b.terms, "Terms", MAX_TEXT), feeType, fee, constructionCost, feePercent, schedule: parseSchedule(b.schedule),
  };
}

/** Why a draft cannot be sent yet (empty = it can). */
export function sendProblems(p: { scope: string; fee: number; schedule: readonly SchedulePart[]; validUntil: string }, sellerName: string, today: string): string[] {
  const out: string[] = [];
  if (!sellerName.trim()) out.push("Enter your registered name in Settings > Company Details");
  if (!p.scope.trim()) out.push("Write the scope of work");
  if (!(p.fee > 0)) out.push("Enter the fee");
  if (!p.schedule.length) out.push("Add the payment schedule");
  else if (scheduleTotal(p.schedule) !== 100) out.push(`The payment schedule adds up to ${scheduleTotal(p.schedule)}%, not 100%`);
  if (p.validUntil < today) out.push("The date it is valid until has passed");
  return out;
}

/** The amounts of a schedule; the last payment takes the rounding, so they add up to the fee exactly. */
export function scheduleAmounts(fee: number, schedule: readonly SchedulePart[]): number[] {
  const amounts = schedule.map((p) => round2((fee * p.percent) / 100));
  if (amounts.length && scheduleTotal(schedule) === 100) amounts[amounts.length - 1] = round2(fee - amounts.slice(0, -1).reduce((n, a) => n + a, 0));
  return amounts;
}
export const gstOn = (fee: number, rate: number): number => round2((fee * rate) / 100);

export const proposalNumber = (proposalDate: string, sequence: number): string => invoiceNumber(PROPOSAL_PREFIX, financialYear(proposalDate), sequence);
/** "PR/26-27/0001 R1", or "Draft R0" before it has a number. */
export const proposalLabel = (p: { number: string | null; revision: number }): string => `${p.number ?? "Draft"} R${p.revision}`;

export type ShownStatus = ProposalStatus | "expired";
/** A sent proposal whose valid-until day has passed shows as expired; it can still be marked accepted. */
export const shownStatus = (status: ProposalStatus, validUntil: string, today: string): ShownStatus => (status === "sent" && validUntil < today ? "expired" : status);
export const STATUS_LABEL: Record<ShownStatus, string> = { draft: "Draft", sent: "Sent", superseded: "Replaced", accepted: "Accepted", expired: "Valid date passed" };

export interface AcceptInput { acceptedOn: string; how: AcceptedHow; note: string }
export function parseAccept(body: unknown, proposalDate: string, today: string): AcceptInput {
  const b = (body ?? {}) as Record<string, unknown>;
  const acceptedOn = dayOf(b.acceptedOn, "the day it was accepted");
  if (acceptedOn > today) throw bad("The day it was accepted cannot be in the future");
  if (acceptedOn < proposalDate) throw bad("The day it was accepted cannot be before the proposal date");
  if (typeof b.how !== "string" || !(b.how in ACCEPTED_HOW)) throw bad("Choose how the client accepted");
  return { acceptedOn, how: b.how as AcceptedHow, note: text(b.note, "Note", 300) };
}

/** A title from the lead: "Villa at Kakkanad", or the lead's name. */
export function titleFromLead(l: { name: string; projectType: string; location: string }): string {
  const t = [l.projectType.trim(), l.location.trim() && `at ${l.location.trim()}`].filter(Boolean).join(" ");
  return (t || `Proposal for ${l.name}`).slice(0, 160);
}
