"use client";
import { firmNotice, SUSPENDED_MESSAGE, todayInIndia } from "@/lib/subscription";
import type { Firm } from "@/lib/store/types";

const TONE = {
  info: { border: "var(--color-border-strong)", background: "rgba(96, 165, 250, 0.10)", color: "#93C5FD" },
  warning: { border: "var(--color-border-strong)", background: "rgba(255, 195, 138, 0.10)", color: "var(--color-status-high-text)" },
  danger: { border: "rgba(248, 113, 113, 0.4)", background: "rgba(248, 113, 113, 0.10)", color: "#FCA5A5" },
} as const;

function Contact({ contact }: { contact: Firm["billingContact"] }) {
  if (!contact) return null;
  return (
    <span>
      {" "}To pay or ask a question:{" "}
      {contact.email && <a href={`mailto:${contact.email}`} style={{ textDecoration: "underline" }}>{contact.email}</a>}
      {contact.email && contact.phone && ", "}
      {contact.phone && <a href={`tel:${contact.phone.replace(/[^\d+]/g, "")}`} style={{ textDecoration: "underline" }}>{contact.phone}</a>}
    </span>
  );
}

/** Trial ending, payment due or read-only. It cannot be dismissed; most of the time it shows nothing. */
export function SubscriptionBanner({ firm, isAdmin }: { firm: Firm; isAdmin: boolean }) {
  const notice = firm.subscription && firmNotice(firm.subscription, isAdmin, todayInIndia());
  if (!notice) return null;
  const t = TONE[notice.tone];
  return (
    <div role="status" data-testid="subscription-banner"
      style={{ margin: "12px 16px 0", padding: "10px 14px", borderRadius: 8, border: `1px solid ${t.border}`, background: t.background, color: t.color, fontSize: 13, lineHeight: 1.4 }}>
      {notice.text}<Contact contact={firm.billingContact} />
    </div>
  );
}

/** Takes the place of the whole app while the firm is suspended: every request would be refused anyway. */
export function SuspendedScreen({ firm, onSignOut }: { firm: Firm; onSignOut: () => void }) {
  return (
    <div style={{ minHeight: "100vh", background: "var(--color-bg-canvas)", color: "var(--color-text-primary)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <div data-testid="suspended-screen" style={{ maxWidth: 460, textAlign: "center", display: "grid", gap: 12 }}>
        <h1 style={{ fontSize: 22, fontWeight: 600, margin: 0 }}>{firm.name}</h1>
        <p style={{ margin: 0 }}>{SUSPENDED_MESSAGE} Your data is kept.<Contact contact={firm.billingContact} /></p>
        <button type="button" onClick={onSignOut} style={{ justifySelf: "center", padding: "8px 16px", borderRadius: 8, border: "1px solid var(--color-border-strong)", background: "transparent", color: "inherit", cursor: "pointer" }}>Sign out</button>
      </div>
    </div>
  );
}
