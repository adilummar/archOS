/**
 * Extra work (variation orders) on a project (docs/FIRM_BUSINESS_PLAN.md step 6, owner decisions 2026-12-16): rules shared by the server and
 * the screens. Admin and Accounts write them and see the fee. The project's team sees approved extra work (number, title, days) without it.
 */
import { ACCEPTED_HOW, type AcceptedHow } from "./proposals";

export const canWriteVo = (role: string | null | undefined): boolean => role === "admin" || role === "super_admin" || role === "accounts";
export type VoStatus = "draft" | "sent" | "approved" | "rejected" | "withdrawn";
export const VO_STATUS_LABEL: Record<VoStatus, string> = { draft: "Draft", sent: "Sent, waiting for the client", approved: "Approved", rejected: "Rejected by the client", withdrawn: "Withdrawn" };
export const DECIDED_HOW = ACCEPTED_HOW;
export type DecidedHow = AcceptedHow;
export const MAX_SCOPE = 8000;
export const MAX_DAYS = 3650;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const bad = (message: string) => Object.assign(new Error(message), { statusCode: 422 });
const round2 = (n: number) => Math.round(n * 100) / 100;

function text(v: unknown, name: string, max: number, required = false): string {
  if (v === undefined || v === null) v = "";
  if (typeof v !== "string") throw bad(`${name} must be text`);
  const s = v.trim();
  if (required && !s) throw bad(`Enter ${name.toLowerCase()}`);
  if (s.length > max) throw bad(`${name} is too long (at most ${max} characters)`);
  return s;
}
function dayOf(v: unknown, name: string): string {
  if (typeof v !== "string" || !DAY.test(v) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) throw bad(`Choose ${name}`);
  return v;
}

export interface VoInput {
  title: string; voDate: string; clientName: string; clientCompany: string; clientAddress: string; scope: string; fee: number; extraDays: number;
}
export function parseVo(body: unknown): VoInput {
  const b = (body ?? {}) as Record<string, unknown>;
  const feeRaw = b.fee === "" || b.fee === null || b.fee === undefined ? 0 : typeof b.fee === "number" ? b.fee : Number(String(b.fee).replace(/,/g, "").trim());
  if (!Number.isFinite(feeRaw) || feeRaw < 0) throw bad("The fee cannot be below 0");
  if (feeRaw > 1e9) throw bad("The fee is too large");
  const daysRaw = b.extraDays === "" || b.extraDays === null || b.extraDays === undefined ? 0 : Number(b.extraDays);
  if (!Number.isInteger(daysRaw) || daysRaw < 0 || daysRaw > MAX_DAYS) throw bad(`Extra days must be a whole number from 0 to ${MAX_DAYS}`);
  return {
    title: text(b.title, "A title", 160, true), voDate: dayOf(b.voDate, "the date"),
    clientName: text(b.clientName, "The client's name", 160), clientCompany: text(b.clientCompany, "The company", 160), clientAddress: text(b.clientAddress, "The address", 500),
    scope: text(b.scope, "The extra work", MAX_SCOPE), fee: round2(feeRaw), extraDays: daysRaw,
  };
}

/** What still stops "Mark as sent". */
export function sendProblems(v: { title: string; scope: string; fee: number; extraDays: number; clientName: string }, sellerName: string): string[] {
  const out: string[] = [];
  if (!sellerName.trim()) out.push("Enter your registered name in Settings > Company Details");
  if (!v.clientName.trim()) out.push("Enter the client's name");
  if (!v.scope.trim()) out.push("Describe the extra work");
  if (!(v.fee > 0) && !(v.extraDays > 0)) out.push("Enter the extra fee or the extra days (or both)");
  return out;
}

export const voNumber = (sequence: number): string => `VO-${String(sequence).padStart(2, "0")}`;
export const voLabel = (v: { number: string | null }): string => v.number ?? "Draft";
/** The payment the approved extra work adds to the schedule (at most 120 characters, like every payment name). */
export const paymentName = (number: string, title: string): string => `Extra work ${number}: ${title}`.slice(0, 120);

export interface DecisionInput { approved: boolean; decidedOn: string; how: DecidedHow; note: string }
/** The client's answer: approved or rejected, on a day from the VO date to today, and how it came. */
export function parseDecision(body: unknown, voDate: string, today: string): DecisionInput {
  const b = (body ?? {}) as Record<string, unknown>;
  if (b.outcome !== "approved" && b.outcome !== "rejected") throw bad("Choose whether the client approved or rejected it");
  const decidedOn = dayOf(b.decidedOn, "the day of the client's answer");
  if (decidedOn > today) throw bad("The day of the client's answer cannot be in the future");
  if (decidedOn < voDate) throw bad("The day of the client's answer cannot be before the extra work's date");
  if (typeof b.how !== "string" || !(b.how in DECIDED_HOW)) throw bad("Choose how the client answered");
  return { approved: b.outcome === "approved", decidedOn, how: b.how as DecidedHow, note: text(b.note, "Note", 300) };
}
export function parseWithdraw(body: unknown, today: string): { decidedOn: string; note: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  return { decidedOn: today, note: text(b.reason, "The reason", 300, true) };
}

/** An end date moved by whole days (dates kept at midnight UTC, as the project form saves them). */
export const addDaysTo = (d: Date, days: number): Date => new Date(d.getTime() + days * 86_400_000);
