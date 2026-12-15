import type { ReactNode } from "react";
import type { SubscriptionState } from "@/lib/subscription";

/** What the newer Super Admin screens share: one request helper and the form styles. */
export async function platformRequest<T>(url: string, method = "GET", body?: object): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  } catch {
    throw new Error("Network error. Please check your connection.");
  }
  const d = await res.json().catch(() => null);
  if (!res.ok) throw new Error(d?.error ?? "Something went wrong. Please try again.");
  return d.data as T;
}

export const primaryButton = "px-4 py-2 bg-accent text-white rounded font-medium hover:bg-accent-muted transition-colors disabled:opacity-50";
export const plainButton = "px-4 py-2 border border-border rounded font-medium text-primary hover:bg-canvas transition-colors disabled:opacity-50";
export const inputClass = "p-2 border border-border rounded bg-canvas text-primary text-sm font-normal w-full";

export function Field({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return <label className={`flex flex-col gap-1 text-sm text-secondary font-medium ${wide ? "col-span-2" : ""}`}>{label}{children}</label>;
}

export function ErrorBox({ text }: { text: string }) {
  return text ? <div role="alert" className="mb-4 p-3 bg-danger/10 text-danger rounded border border-danger/20">{text}</div> : null;
}

const TONE: Record<SubscriptionState, string> = {
  open: "bg-surface text-muted border border-border",
  trial: "bg-blue-500/10 text-blue-400",
  active: "bg-green-500/10 text-green-500",
  grace: "bg-amber-500/10 text-amber-400",
  read_only: "bg-red-500/10 text-red-400",
  suspended: "bg-red-500/10 text-red-400",
};
export const stateBadge = (s: SubscriptionState) => `px-2 py-1 text-xs rounded-full font-medium whitespace-nowrap ${TONE[s]}`;

export const invoiceStatus = {
  unpaid: { label: "Unpaid", tone: "text-amber-400" },
  paid: { label: "Paid", tone: "text-green-500" },
  cancelled: { label: "Cancelled", tone: "text-muted" },
} as const;
export type InvoiceStatusKey = keyof typeof invoiceStatus;
