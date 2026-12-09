"use client";
/**
 * Alert Centre (sidebar icon and header bell). Firms with the ALERTS feature get the real Alert Centre
 * (src/components/alerts/AlertCentre.tsx). Firms without it keep the "coming soon" placeholder below.
 */
import Link from "next/link";
import { useParams } from "next/navigation";
import { Bell, CalendarClock, CheckCircle2, ClipboardCheck, Users } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { AlertCentre } from "@/components/alerts/AlertCentre";

const C = { card: "#141414", line: "#2B2B2B", text: "#F5F2EB", muted: "#8C877D", green: "#6FDC95", amber: "#FFC38A" };

const PLANNED = [
  { Icon: ClipboardCheck, title: "Approvals and review requests", hint: "Tasks waiting for your review, and the outcome of what you submitted." },
  { Icon: CheckCircle2, title: "Task assignments and updates", hint: "New work assigned to you and changes to tasks you follow." },
  { Icon: CalendarClock, title: "Deadline reminders", hint: "Due-today and overdue items, before they slip." },
  { Icon: Users, title: "Meetings and site visits", hint: "Invitations, reschedules and cancellations." },
];

export default function NotificationCenterPage() {
  const params = useParams<{ firmSlug: string }>();
  const firmSlug = params?.firmSlug ?? "";
  const firm = useAuthStore((s) => s.firm);
  if (firm?.enabledFeatures?.includes("ALERTS")) return <AlertCentre firmId={firm.id} firmSlug={firmSlug} />;
  return <ComingSoon firmSlug={firmSlug} />;
}

function ComingSoon({ firmSlug }: { firmSlug: string }) {

  return (
    <div style={{ padding: "24px clamp(16px, 3vw, 40px)", maxWidth: 760, margin: "0 auto" }} data-testid="notification-center">
      <div style={{ marginBottom: 20 }}>
        <h1 style={{ fontSize: 22, fontWeight: 700, color: C.text, margin: 0 }}>Notification Center</h1>
        <div style={{ fontSize: 13, color: C.muted, marginTop: 4 }}>Approvals, assignments and reminders in one place.</div>
      </div>

      <section
        aria-label="Notification Center is coming soon"
        data-testid="notification-center-coming-soon"
        style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 12, padding: "36px clamp(18px, 4vw, 40px)", textAlign: "center" }}
      >
        <div style={{ width: 64, height: 64, borderRadius: "50%", margin: "0 auto", display: "grid", placeItems: "center", background: "rgba(111,220,149,0.10)", border: "1px solid rgba(111,220,149,0.28)" }}>
          <Bell size={28} color={C.green} strokeWidth={1.7} aria-hidden="true" />
        </div>

        <div style={{ marginTop: 16 }}>
          <span style={{ display: "inline-flex", alignItems: "center", padding: "3px 12px", borderRadius: 99, fontSize: 12, fontWeight: 700, letterSpacing: "0.02em", color: C.amber, border: `1px solid ${C.amber}55`, background: `${C.amber}18` }}>
            Coming soon
          </span>
        </div>

        <h2 style={{ margin: "14px 0 0", fontSize: 18, fontWeight: 600, color: C.text }}>We are building your notification center</h2>
        <p style={{ margin: "8px auto 0", maxWidth: 480, fontSize: 13.5, lineHeight: 1.55, color: C.muted }}>
          This page is under development and does not show any notifications yet. Nothing is lost in the meantime: approvals and tasks stay available in Tasks.
        </p>

        <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap", marginTop: 22 }}>
          <Link href={`/${firmSlug}/dashboard`} style={{ minHeight: 38, padding: "0 16px", borderRadius: 8, display: "inline-flex", alignItems: "center", background: C.green, color: "#0B0B0B", fontWeight: 700, fontSize: 13, textDecoration: "none" }}>
            Back to dashboard
          </Link>
          <Link href={`/${firmSlug}/tasks?view=inbox`} style={{ minHeight: 38, padding: "0 16px", borderRadius: 8, display: "inline-flex", alignItems: "center", background: "transparent", color: C.text, fontWeight: 600, fontSize: 13, textDecoration: "none", border: `1px solid ${C.line}` }}>
            Go to my tasks
          </Link>
        </div>
      </section>

      <section aria-label="Planned notifications" style={{ marginTop: 22 }}>
        <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: C.muted, marginBottom: 10 }}>Planned</div>
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
          {PLANNED.map(({ Icon, title, hint }) => (
            <li key={title} style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", background: C.card, border: `1px solid ${C.line}`, borderRadius: 10, opacity: 0.85 }}>
              <span style={{ width: 34, height: 34, borderRadius: 8, display: "grid", placeItems: "center", flexShrink: 0, background: "rgba(255,255,255,0.05)" }}>
                <Icon size={17} color={C.muted} strokeWidth={1.8} aria-hidden="true" />
              </span>
              <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                <span style={{ fontSize: 13.5, fontWeight: 600, color: C.text }}>{title}</span>
                <span style={{ fontSize: 12, color: C.muted }}>{hint}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
