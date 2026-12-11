/**
 * Clients and leads: lists, checks and figures. Pure, so every rule is unit-tested (test_crm.ts). Plan: docs/FIRM_BUSINESS_PLAN.md step 1.
 */
import { inputError, parseEmail, parseText } from "./platform-firm-input";
import { GST_STATES, isGstin, parseAmount, parseDay } from "./billing";

export const OPEN_STAGES = ["new", "contacted", "proposal_sent", "negotiation"] as const;
export const LEAD_STAGES = [...OPEN_STAGES, "won", "lost"] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];
export const STAGE_LABEL: Record<LeadStage, string> = {
  new: "New", contacted: "Contacted", proposal_sent: "Proposal sent", negotiation: "Negotiation", won: "Won", lost: "Lost",
};
export const isOpenStage = (s: string): boolean => (OPEN_STAGES as readonly string[]).includes(s);

export const LEAD_SOURCES = { referral: "Referral", walk_in: "Walk-in", social_media: "Social media", website: "Website", cold_call: "Cold call", other: "Other" } as const;
export type LeadSource = keyof typeof LEAD_SOURCES;

/** What a person can write on a lead; "change" lines are written by the app. */
export const NOTE_KINDS = { call: "Call", meeting: "Meeting", message: "Message", note: "Note" } as const;
export type NoteKind = keyof typeof NOTE_KINDS;

export const LOST_REASONS = ["Fee too high", "Chose another architect", "Project dropped", "No reply", "Not our kind of work"] as const;

/** A lead's expected fee is money: Admin and Accounts only (owner, 2026-12-11). Others never receive it and cannot set it. */
export const canSeeLeadFee = (role: string): boolean => role === "admin" || role === "super_admin" || role === "accounts";
/** The client directory (addresses, GSTIN). Team Leads keep the name picker of the New project form. */
export const canUseClients = canSeeLeadFee;

const asObject = (body: unknown): Record<string, unknown> => {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw inputError("Invalid request");
  return body as Record<string, unknown>;
};
const optionalEmail = (v: unknown) => (v === undefined || v === null || (typeof v === "string" && !v.trim()) ? "" : parseEmail(v));

// ── Leads ───────────────────────────────────────────────────────────────────────────────────────

export interface LeadInput {
  name: string; company: string; phone: string; email: string; projectType: string; location: string; source: LeadSource;
  /** undefined = the caller may not set it. */
  expectedFee?: number | null;
}

export function parseLead(body: unknown, role: string): LeadInput {
  const b = asObject(body);
  if (typeof b.source !== "string" || !Object.hasOwn(LEAD_SOURCES, b.source)) throw inputError("Choose where the lead came from");
  const lead: LeadInput = {
    name: parseText(b.name, "Name", 120, true), company: parseText(b.company, "Company", 120, false), phone: parseText(b.phone, "Phone", 40, false),
    email: optionalEmail(b.email), projectType: parseText(b.projectType, "Project type", 80, false), location: parseText(b.location, "Location", 200, false),
    source: b.source as LeadSource,
  };
  if (!lead.phone && !lead.email) throw inputError("Enter a phone number or an email, so that somebody can follow up");
  if (canSeeLeadFee(role)) lead.expectedFee = b.expectedFee === undefined || b.expectedFee === null || b.expectedFee === "" ? null : parseAmount(b.expectedFee, "Expected fee");
  return lead;
}

export interface FollowUp { followUpDate: string | null; followUpNote: string }
/** A follow-up can be planned for today or later. An unchanged old date may stay. */
export function parseFollowUp(body: unknown, today: string, current: string | null = null): FollowUp {
  const b = asObject(body);
  const followUpNote = parseText(b.followUpNote, "What to do", 200, false);
  if (b.followUpDate === undefined || b.followUpDate === null || b.followUpDate === "") return { followUpDate: null, followUpNote: "" };
  const followUpDate = parseDay(b.followUpDate, "Follow-up date");
  if (followUpDate < today && followUpDate !== current) throw inputError("The follow-up date cannot be in the past");
  return { followUpDate, followUpNote };
}

export function parseStage(body: unknown): { stage: LeadStage; lostReason: string } {
  const b = asObject(body);
  if (!(LEAD_STAGES as readonly unknown[]).includes(b.stage)) throw inputError("Choose a stage");
  const stage = b.stage as LeadStage;
  return { stage, lostReason: stage === "lost" ? parseText(b.lostReason, "The reason the lead was lost", 200, true) : "" };
}

export function parseNote(body: unknown): { kind: NoteKind; text: string } {
  const b = asObject(body);
  if (typeof b.kind !== "string" || !Object.hasOwn(NOTE_KINDS, b.kind)) throw inputError("Choose what it was: a call, a meeting, a message or a note");
  return { kind: b.kind as NoteKind, text: parseText(b.text, "The note", 2000, true) };
}

export type DueState = "overdue" | "today" | "later" | null;
export const dueState = (followUpDate: string | null, today: string): DueState =>
  !followUpDate ? null : followUpDate < today ? "overdue" : followUpDate === today ? "today" : "later";

export interface LeadFigures {
  open: number;
  /** Sum of the expected fees of open leads, and how many of them have none. */
  expected: number; withoutFee: number;
  due: number; wonThisMonth: number; lostThisMonth: number;
  /** Closed leads per source, most won first. */
  sources: Array<{ source: LeadSource; won: number; closed: number }>;
}
/** closedDay: the firm's calendar day on which the lead was won or lost. */
export function leadFigures(leads: ReadonlyArray<{ stage: string; source: string; expectedFee?: number | null; followUpDate: string | null; closedDay: string | null }>, today: string): LeadFigures {
  const out: LeadFigures = { open: 0, expected: 0, withoutFee: 0, due: 0, wonThisMonth: 0, lostThisMonth: 0, sources: [] };
  const by = new Map<LeadSource, { won: number; closed: number }>();
  for (const l of leads) {
    if (isOpenStage(l.stage)) {
      out.open++;
      if (l.expectedFee) out.expected += l.expectedFee; else out.withoutFee++;
      const d = dueState(l.followUpDate, today);
      if (d === "overdue" || d === "today") out.due++;
      continue;
    }
    if (l.closedDay?.slice(0, 7) === today.slice(0, 7)) { if (l.stage === "won") out.wonThisMonth++; else out.lostThisMonth++; }
    const s = by.get(l.source as LeadSource) ?? { won: 0, closed: 0 };
    s.closed++;
    if (l.stage === "won") s.won++;
    by.set(l.source as LeadSource, s);
  }
  out.sources = [...by].map(([source, v]) => ({ source, ...v })).sort((a, b) => b.won - a.won || b.closed - a.closed);
  return out;
}

// ── Clients ─────────────────────────────────────────────────────────────────────────────────────

export interface ClientInput { name: string; company: string; phone: string; email: string; address: string; stateCode: string; gstin: string; notes: string }

/** Everything except the name is optional here: an invoice asks for what it needs later (step 3). */
export function parseClient(body: unknown): ClientInput {
  const b = asObject(body);
  const gstin = parseText(b.gstin, "GSTIN", 20, false).toUpperCase().replace(/\s/g, "");
  if (gstin && !isGstin(gstin)) throw inputError("The GSTIN is not valid. Please check each letter and number");
  const stateCode = parseText(b.stateCode, "State", 2, false);
  if (stateCode && !GST_STATES[stateCode]) throw inputError("Choose a state from the list");
  if (gstin && stateCode && gstin.slice(0, 2) !== stateCode) throw inputError(`The state does not match the GSTIN, which is for ${GST_STATES[gstin.slice(0, 2)]}`);
  return {
    name: parseText(b.name, "Name", 120, true), company: parseText(b.company, "Company", 120, false), phone: parseText(b.phone, "Phone", 40, false),
    email: optionalEmail(b.email), address: parseText(b.address, "Address", 500, false), gstin, stateCode: stateCode || gstin.slice(0, 2),
    notes: parseText(b.notes, "Notes", 1000, false),
  };
}

/** The last ten digits, so "+91 98470 11111" and "098470-11111" are the same number. Short numbers are not compared. */
export function phoneKey(phone: string | null | undefined): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 7 ? digits.slice(-10) : "";
}

export interface ContactLike { phone?: string | null; email?: string | null; gstin?: string | null }
/** What makes two records look like the same client, or null. Names alone do not count: many people share one. */
export function sameContact(a: ContactLike, b: ContactLike): "GSTIN" | "phone number" | "email" | null {
  if (a.gstin && a.gstin === b.gstin) return "GSTIN";
  const p = phoneKey(a.phone);
  if (p && p === phoneKey(b.phone)) return "phone number";
  if (a.email && a.email.toLowerCase() === (b.email ?? "").toLowerCase()) return "email";
  return null;
}
export const clientLabel = (c: { name: string; company?: string | null }): string => (c.company ? `${c.name} (${c.company})` : c.name);
