"use client";
/**
 * StaffWorkloadSummary: compact, read-only workload counts per team member.
 * Counts only. No scores, ranks or productivity measures. Rows are listed
 * alphabetically (sorted by the caller) and selecting one activates the Staff filter.
 */
import { Avatar } from "@/components/shared/Avatar";

export interface WorkloadDisplayRow {
  id: string;
  name: string;
  avatarInitials?: string;
  avatarColor?: string;
  total: number;
  completed: number;
  inProgress: number;
  overdue: number;
}

interface Props {
  rows: WorkloadDisplayRow[];
  onSelect: (staffId: string) => void;
}

const COLS = "minmax(140px, 1fr) 64px 84px 84px 72px";

export function StaffWorkloadSummary({ rows, onSelect }: Props) {
  if (rows.length === 0) return null;
  const head = { fontSize: 11, color: "#8C877D", textAlign: "right" as const };
  return (
    <section aria-label="Staff workload" className="staff-card" style={{ padding: "14px 18px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 8 }}>
        <span className="staff-label-caps">Staff Workload</span>
        <span style={{ fontSize: 11, color: "#8C877D" }}>Select a person to filter</span>
      </div>
      <div style={{ overflowX: "auto", maxHeight: 280, overflowY: "auto" }}>
        <div style={{ minWidth: 460 }}>
          <div style={{ display: "grid", gridTemplateColumns: COLS, gap: 8, padding: "0 8px 6px" }}>
            <div style={{ fontSize: 11, color: "#8C877D" }}>Team</div>
            <div style={head}>Total</div>
            <div style={head}>Completed</div>
            <div style={head}>In Progress</div>
            <div style={head}>Overdue</div>
          </div>
          {rows.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => onSelect(r.id)}
              aria-label={`Filter tasks by ${r.name}`}
              className="hover:bg-white/[0.03]"
              style={{
                display: "grid",
                gridTemplateColumns: COLS,
                gap: 8,
                alignItems: "center",
                width: "100%",
                padding: "8px",
                background: "transparent",
                border: "none",
                borderTop: "1px solid #2B2B2B",
                borderRadius: 0,
                cursor: "pointer",
                color: "#F5F2EB",
                textAlign: "left",
              }}
            >
              <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, fontSize: 13 }}>
                <Avatar name={r.name} color={r.avatarColor} initials={r.avatarInitials} size="sm" />
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.name}</span>
              </span>
              <span className="staff-mono" style={{ textAlign: "right", fontSize: 13 }}>{r.total}</span>
              <span className="staff-mono" style={{ textAlign: "right", fontSize: 13, color: r.completed > 0 ? "#9FE8B5" : "#8C877D" }}>{r.completed}</span>
              <span className="staff-mono" style={{ textAlign: "right", fontSize: 13 }}>{r.inProgress}</span>
              <span className="staff-mono" style={{ textAlign: "right", fontSize: 13, color: r.overdue > 0 ? "#FF9A8F" : "#8C877D" }}>{r.overdue}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
