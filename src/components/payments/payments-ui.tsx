"use client";
import type { ReactNode } from "react";
import { C } from "@/components/events/EventDialogs";
import { card, day } from "@/components/crm/crm-ui";
import type { MilestoneState } from "@/lib/payments";

export function StatusTag({ p }: { p: MilestoneState & { billing?: "billed" | "draft" | null; paid?: boolean } }) {
  const [text, color] = p.paid ? ["Paid", C.green] : p.billing === "billed" ? ["Billed", C.blue] : p.billing === "draft" ? ["In a draft invoice", C.amber] : p.status === "ready" ? ["Ready to bill", C.green] : p.needsPlan ? ["Needs a stage or date", C.red] : p.late ? ["Late", C.amber] : ["Upcoming", C.muted];
  return <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600, color, whiteSpace: "nowrap" }}><span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: 99, background: color }} />{text}</span>;
}

/** When a payment can be billed, in words. */
export function whenText(p: { stageName: string | null; expectedDate: string | null }): string {
  if (p.stageName) return `When "${p.stageName}" is finished${p.expectedDate ? `, expected ${day(p.expectedDate, "d MMM yyyy")}` : ""}`;
  return p.expectedDate ? `On ${day(p.expectedDate)}` : "Not decided";
}

export function Figure({ label, value, note, color = C.text }: { label: string; value: ReactNode; note?: ReactNode; color?: string }) {
  return (
    <div style={{ ...card, padding: "14px 16px", minWidth: 0 }}>
      <div style={{ fontSize: 12, color: C.muted }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 600, color, marginTop: 4, overflowWrap: "anywhere" }}>{value}</div>
      {note && <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{note}</div>}
    </div>
  );
}
export const figures = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(150px, 100%), 1fr))", gap: 12 } as const;
