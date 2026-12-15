"use client";

import type { CSSProperties, ReactNode } from "react";
import { Building2 } from "lucide-react";

/**
 * The one sign-in design, shared by the firm sign-in and the Platform Admin sign-in so they cannot drift apart.
 * Labels use the secondary text colour (not the muted one) so they stay readable on the dark card.
 */
export const authLabelStyle: CSSProperties = {
  display: "block",
  fontSize: "var(--text-sm)",
  fontWeight: 500,
  color: "var(--color-text-secondary)",
  marginBottom: 6,
};

export const authInputStyle: CSSProperties = {
  width: "100%",
  padding: "9px 12px",
  borderRadius: "var(--radius-sm)",
  border: "1px solid var(--color-border)",
  background: "var(--color-bg-input)",
  color: "var(--color-text-primary)",
  fontSize: "var(--text-base)",
  outline: "none",
  boxSizing: "border-box",
};

export const authButtonStyle = (busy: boolean): CSSProperties => ({
  marginTop: 4,
  width: "100%",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  padding: "11px 20px",
  borderRadius: "var(--radius-md)",
  background: busy ? "var(--color-bg-card-hover)" : "var(--color-accent)",
  color: busy ? "var(--color-text-muted)" : "white",
  border: "none",
  fontSize: "var(--text-base)",
  fontWeight: 600,
  cursor: busy ? "not-allowed" : "pointer",
});

export function AuthError({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      style={{
        padding: "10px 14px",
        background: "rgba(239,68,68,0.1)",
        border: "1px solid rgba(239,68,68,0.3)",
        borderRadius: "var(--radius-sm)",
        color: "#f87171",
        fontSize: "var(--text-sm)",
        marginBottom: 20,
      }}
    >
      {children}
    </div>
  );
}

export function AuthCard({ title, eyebrow = "Arch OS", children }: { title: string; eyebrow?: string; children: ReactNode }) {
  return (
    <div style={{ minHeight: "100vh", background: "var(--color-bg-canvas)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <div style={{ width: "100%", maxWidth: 420 }}>
        <div style={{ background: "var(--color-bg-card)", border: "1px solid var(--color-border)", borderRadius: "var(--radius-lg)", padding: "36px 32px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 32 }}>
            <div style={{ width: 40, height: 40, borderRadius: "var(--radius-md)", background: "var(--color-accent-muted)", border: "1px solid var(--color-accent-strong)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--color-accent)", flexShrink: 0 }}>
              <Building2 size={18} strokeWidth={1.5} />
            </div>
            <div>
              <p style={{ fontSize: "var(--text-xs)", color: "var(--color-text-secondary)", margin: 0, textTransform: "uppercase", letterSpacing: "0.05em" }}>{eyebrow}</p>
              <h1 style={{ fontSize: "var(--text-xl)", fontFamily: "var(--font-display)", fontWeight: 700, color: "var(--color-text-primary)", margin: 0, letterSpacing: "-0.02em" }}>{title}</h1>
            </div>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}
