/** Ready-written payment reminders for the Super Admin to send from their own email or WhatsApp. Pure text; nothing is sent from here. */
import { rupees } from "./billing";
import { dayText, NOTICE_DAYS, daysBetween, type SubscriptionStatus } from "./subscription";

export interface Reminder { to: string; subject: string; body: string }
export interface ReminderInput {
  firmName: string;
  to: string;
  status: SubscriptionStatus;
  /** The oldest unpaid invoice, if there is one. */
  unpaid: { number: string; total: number } | null;
  seller: { legalName: string; email: string; phone: string; paymentNote: string };
  today: string;
}

/** Why there is something to write about, or null. */
function reason({ status: s, unpaid, firmName, today }: ReminderInput): { subject: string; text: string } | null {
  const soon = s.until !== null && daysBetween(today, s.until) <= NOTICE_DAYS;
  if (s.state === "read_only") {
    const what = s.kind === "trial" ? "free trial of ARCH OS" : "ARCH OS subscription";
    return { subject: `${firmName}: your ARCH OS workspace is read-only`, text: `The ${what} for ${firmName} ended on ${dayText(s.endsOn!)}, so the workspace is read-only now. You can still see everything. It closes after ${dayText(s.until!)}; no data is deleted. Full access comes back as soon as your payment is recorded.` };
  }
  if (s.state === "grace") {
    return { subject: `${firmName}: ARCH OS payment is due`, text: `The ARCH OS payment for ${firmName} is due. You have full access until ${dayText(s.until!)}. After that the workspace becomes read-only until the payment arrives.` };
  }
  if (s.state === "trial" && soon) {
    return { subject: `${firmName}: your ARCH OS trial ends on ${dayText(s.until!)}`, text: `The free trial of ARCH OS for ${firmName} ends on ${dayText(s.until!)}. After that the workspace becomes read-only. Tell us which plan suits you, and you can continue without a break.` };
  }
  if (s.state === "active" && soon && !s.cancelled) {
    return { subject: `${firmName}: ARCH OS renewal on ${dayText(s.until!)}`, text: `The ARCH OS subscription for ${firmName} is paid until ${dayText(s.until!)} and is due for renewal.` };
  }
  if (unpaid && s.state !== "suspended") return { subject: `${firmName}: ARCH OS invoice ${unpaid.number}`, text: `A friendly reminder about your ARCH OS invoice for ${firmName}.` };
  return null;
}

export function reminderFor(input: ReminderInput): Reminder | null {
  const why = reason(input);
  if (!why) return null;
  const { unpaid, seller } = input;
  const parts = [
    "Hello,",
    why.text,
    unpaid && `Invoice ${unpaid.number}: ${rupees(unpaid.total)}`,
    seller.paymentNote && `How to pay:\n${seller.paymentNote}`,
    ["Thank you,", seller.legalName || "ARCH OS", seller.phone, seller.email].filter(Boolean).join("\n"),
  ];
  return { to: input.to, subject: why.subject, body: parts.filter(Boolean).join("\n\n") };
}

export const mailtoLink = (r: Reminder): string => `mailto:${encodeURIComponent(r.to)}?subject=${encodeURIComponent(r.subject)}&body=${encodeURIComponent(r.body.replace(/\n/g, "\r\n"))}`;
