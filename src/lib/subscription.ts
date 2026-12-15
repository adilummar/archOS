/**
 * A firm's subscription state, worked out from dates on every request (docs/SAAS_PLAN.md step 3), so nothing has to run at midnight.
 * Pure: used by the server, the Super Admin screens and the firm's banner. All dates are "YYYY-MM-DD" days in India.
 */
export const TRIAL_DAYS = 14;
export const GRACE_DAYS = 7; // late payment only: a trial or a cancelled subscription has no grace
export const READ_ONLY_DAYS = 30;
/** The firm's Admin is told this many days before the end. */
export const NOTICE_DAYS = 7;

export const SUBSCRIPTION_KINDS = ["open", "trial", "paid"] as const;
export type SubscriptionKind = (typeof SUBSCRIPTION_KINDS)[number];
export type SubscriptionState = "open" | "trial" | "active" | "grace" | "read_only" | "suspended";

export interface SubscriptionFacts {
  kind: SubscriptionKind;
  endsOn: string | null;
  cancelled: boolean;
}

export interface SubscriptionStatus extends SubscriptionFacts {
  state: SubscriptionState;
  /** Last day of the present state; null when it has no end. */
  until: string | null;
  /** Suspended by hand by the Super Admin, whatever the dates say. */
  byHand: boolean;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const toUtc = (day: string) => Date.parse(`${day}T00:00:00Z`);

export function isDay(value: unknown): value is string {
  return typeof value === "string" && DAY.test(value) && !Number.isNaN(toUtc(value)) && new Date(toUtc(value)).toISOString().slice(0, 10) === value;
}

const indiaDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });
export const todayInIndia = (now: Date = new Date()): string => indiaDay.format(now);

export const addDays = (day: string, n: number): string => new Date(toUtc(day) + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string): number => Math.round((toUtc(to) - toUtc(from)) / 86_400_000);

/** The last day of a period of whole months that starts on `start` (1 Jan + 1 month = 31 Jan; 31 Jan + 1 month = 27 or 28 Feb). */
export function periodEnd(start: string, months: number): string {
  const [y, m, d] = start.split("-").map(Number);
  const lastOfTarget = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return addDays(new Date(Date.UTC(y, m - 1 + months, Math.min(d, lastOfTarget))).toISOString().slice(0, 10), -1);
}

/** "2026-12-25" as "25 Dec 2026". */
export function dayText(day: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(toUtc(day));
}

export function subscriptionStatus(facts: SubscriptionFacts | null, firmStatus: string, today: string): SubscriptionStatus {
  const f: SubscriptionFacts = facts ?? { kind: "open", endsOn: null, cancelled: false };
  const at = (state: SubscriptionState, until: string | null, byHand = false): SubscriptionStatus => ({ ...f, state, until, byHand });
  if (firmStatus === "SUSPENDED") return at("suspended", null, true);
  if (f.kind === "open" || !f.endsOn) return at("open", null);
  if (today <= f.endsOn) return at(f.kind === "trial" ? "trial" : "active", f.endsOn);
  const graceEnd = addDays(f.endsOn, f.kind === "paid" && !f.cancelled ? GRACE_DAYS : 0);
  if (today <= graceEnd) return at("grace", graceEnd);
  const readOnlyEnd = addDays(graceEnd, READ_ONLY_DAYS);
  return today <= readOnlyEnd ? at("read_only", readOnlyEnd) : at("suspended", null);
}

/**
 * Where the next paid period starts: straight after the running one (days in the grace period are paid for), or today when the
 * firm had no full access or no end date. Never inside a period that already has an invoice.
 */
export function nextPeriodStart(s: SubscriptionStatus, lastInvoicedDay: string | null, today: string): string {
  const running = (s.state === "trial" || s.state === "active" || s.state === "grace") && s.endsOn;
  const start = running ? addDays(running, 1) : today;
  return lastInvoicedDay && lastInvoicedDay >= start ? addDays(lastInvoicedDay, 1) : start;
}

export const STATE_LABELS: Record<SubscriptionState, string> = {
  open: "No end date", trial: "Free trial", active: "Paid", grace: "Payment due", read_only: "Read-only", suspended: "Suspended",
};

/** One line for the Super Admin. */
export function statusText(s: SubscriptionStatus): string {
  if (s.byHand) return "Suspended by you";
  switch (s.state) {
    case "open": return "Full access, no end date";
    case "trial": return `Free trial until ${dayText(s.until!)}`;
    case "active": return s.cancelled ? `Cancelled, full access until ${dayText(s.until!)}` : `Paid until ${dayText(s.until!)}`;
    case "grace": return `Payment due. Full access until ${dayText(s.until!)}`;
    case "read_only": return `Read-only until ${dayText(s.until!)}, then suspended`;
    case "suspended": return `Suspended. ${s.kind === "trial" ? "The trial ended" : "Paid"} ${s.kind === "trial" ? "on" : "until"} ${dayText(s.endsOn!)}`;
  }
}

const inDays = (n: number) => (n <= 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`);

/** What the firm's own people are told, or null. Staff hear only about what stops them working. */
export function firmNotice(s: SubscriptionStatus, isAdmin: boolean, today: string): { tone: "info" | "warning" | "danger"; text: string } | null {
  if (s.state === "read_only") {
    const why = s.kind === "trial" ? "The free trial has ended" : s.cancelled ? "The subscription has ended" : "The subscription has not been renewed";
    return { tone: "danger", text: isAdmin
      ? `${why}, so your workspace is read-only: you can see everything but change nothing. It closes after ${dayText(s.until!)}. Nothing is deleted.`
      : `${why}, so this workspace is read-only for now. Please speak to your Admin.` };
  }
  if (!isAdmin) return null;
  if (s.state === "grace") return { tone: "warning", text: `Payment is due. You have full access until ${dayText(s.until!)}, then your workspace becomes read-only.` };
  if (s.state !== "trial" && s.state !== "active") return null;
  const left = daysBetween(today, s.until!);
  if (left > NOTICE_DAYS) return null;
  const end = `${inDays(left)} (${dayText(s.until!)})`;
  if (s.state === "trial") return { tone: "info", text: `Your free trial ends ${end}. After that your workspace becomes read-only until you choose a plan.` };
  return { tone: "info", text: s.cancelled ? `Your subscription ends ${end}.` : `Your subscription is due for renewal ${end}.` };
}

export const READ_ONLY_MESSAGE = "This workspace is read-only because its subscription has ended. Your Admin can renew it.";
export const SUSPENDED_MESSAGE = "This workspace is suspended. Please contact ARCH OS.";
