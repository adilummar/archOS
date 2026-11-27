"use client";
/**
 * MyWorkUpcoming — the lower blocks of the My Work panel. Summary counts of the caller's own tasks; upcoming and related blocks
 * are added in the next commit.
 */
import type { MyWorkSummary, MyWorkTask } from "@/lib/my-work";

export interface MyWorkUpcomingProps {
  firmId: string;
  meId: string;
  tz: string;
  today: string;
  flags: string[];
  tasks: MyWorkTask[];
  summary: MyWorkSummary;
  onOpenTask: (id: string) => void;
}

export function MyWorkUpcoming({ summary }: MyWorkUpcomingProps) {
  return (
    <section data-testid="mywork-summary" style={{ borderTop: "1px solid #2B2B2B", padding: "14px 16px" }}>
      <div className="staff-label-caps" style={{ color: "#8C877D", marginBottom: 10 }}>My numbers</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
        {[
          { id: "active", label: "Active", value: String(summary.active) },
          { id: "done-week", label: "Done this week", value: String(summary.doneThisWeek) },
          { id: "pct", label: "Completion", value: summary.completionPct === null ? "—" : `${summary.completionPct}%` },
        ].map((c) => (
          <div key={c.id} style={{ background: "#111111", border: "1px solid #2B2B2B", borderRadius: 10, padding: "8px 10px" }}>
            <div style={{ fontSize: 10.5, color: "#8C877D" }}>{c.label}</div>
            <div data-testid={`mywork-sum-${c.id}`} className="staff-mono" style={{ fontSize: 18, color: "#F5F2EB", marginTop: 2 }}>{c.value}</div>
          </div>
        ))}
      </div>
    </section>
  );
}
