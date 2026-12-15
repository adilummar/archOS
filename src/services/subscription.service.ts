import { platformPrisma } from "@/lib/platform-db";
import { subscriptionStatus, todayInIndia, type SubscriptionFacts, type SubscriptionKind, type SubscriptionStatus } from "@/lib/subscription";

/** What to select from a Firm to know its state. */
export const SUBSCRIPTION_SELECT = { kind: true, endsOn: true, cancelledAt: true } as const;

export interface SubscriptionRow { kind: string; endsOn: Date | null; cancelledAt: Date | null }

export const dayOf = (d: Date): string => d.toISOString().slice(0, 10);
export const toDate = (day: string): Date => new Date(`${day}T00:00:00Z`);

export function factsOf(row: SubscriptionRow | null): SubscriptionFacts | null {
  return row && { kind: row.kind as SubscriptionKind, endsOn: row.endsOn && dayOf(row.endsOn), cancelled: !!row.cancelledAt };
}

export function firmStatusOf(firm: { status: string; subscription: SubscriptionRow | null }, today = todayInIndia()): SubscriptionStatus {
  return subscriptionStatus(factsOf(firm.subscription), firm.status, today);
}

/** Who the firm's Admin can reach about paying (from the billing details the Super Admin entered). */
export async function billingContact() {
  const s = await platformPrisma.billingSettings.findUnique({ where: { id: 1 }, select: { legalName: true, email: true, phone: true } });
  return s && (s.email || s.phone) ? { name: s.legalName, email: s.email, phone: s.phone } : null;
}
