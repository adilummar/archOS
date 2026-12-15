"use client";
/**
 * TasksOverview — compact, read-only summary above the Tasks filters.
 * Presentational only: all numbers come from computeTasksOverview().
 */
import type { TasksOverviewMetrics } from "@/lib/task-overview";

interface Props {
  metrics: TasksOverviewMetrics;
  /** Short scope caption, e.g. "All projects" */
  scopeLabel?: string;
}

const SEGMENTS: { key: "todo" | "inProgress" | "blocked" | "inReview" | "rework" | "completed"; label: string; color: string }[] = [
  { key: "todo", label: "Not Started", color: "#4A4743" },
  { key: "inProgress", label: "In Progress", color: "#6B6762" },
  { key: "blocked", label: "Blocked", color: "#C97B7B" },
  { key: "inReview", label: "In Review", color: "#9A958D" },
  { key: "rework", label: "Rework Required", color: "#D9A15B" },
  { key: "completed", label: "Completed", color: "#6FDC95" },
];

export function TasksOverview({ metrics, scopeLabel }: Props) {
  const cards: { label: string; value: number; accent?: "green" | "warn" }[] = [
    { label: "Total Tasks", value: metrics.total },
    { label: "Not Started", value: metrics.todo },
    { label: "In Progress", value: metrics.inProgress },
    { label: "Blocked", value: metrics.blocked, accent: metrics.blocked > 0 ? "warn" : undefined },
    { label: "In Review (reviewer)", value: metrics.inReview },
    { label: "Rework (staff)", value: metrics.rework },
    { label: "Completed", value: metrics.completed, accent: "green" },
    { label: "Overdue", value: metrics.overdue, accent: metrics.overdue > 0 ? "warn" : undefined },
    // Overlay, not part of the total: completed tasks that currently have an open client revision.
    ...(metrics.underClientRevision > 0 ? [{ label: "Under client revision", value: metrics.underClientRevision }] : []),
  ];

  return (
    <section
      aria-label="Tasks overview"
      className="staff-card"
      style={{ padding: "16px 18px", display: "flex", flexDirection: "column", gap: 14 }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
        <span className="staff-label-caps">Tasks Overview</span>
        {scopeLabel && <span style={{ fontSize: 11, color: "#8C877D" }}>{scopeLabel}</span>}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 10 }}>
        {cards.map((c) => (
          <div
            key={c.label}
            style={{
              background: "#111111",
              border: "1px solid #2B2B2B",
              borderRadius: 10,
              padding: "10px 12px",
              minWidth: 0,
            }}
          >
            <div style={{ fontSize: 11, color: "#8C877D", marginBottom: 4, whiteSpace: "nowrap" }}>{c.label}</div>
            <div
              className="staff-mono"
              style={{
                fontSize: 22,
                fontWeight: 500,
                lineHeight: 1.1,
                color: c.accent === "green" ? "#9FE8B5" : c.accent === "warn" ? "#FF9A8F" : "#F5F2EB",
              }}
            >
              {c.value}
            </div>
          </div>
        ))}
      </div>

      {metrics.total === 0 ? (
        <div style={{ fontSize: 12, color: "#8C877D" }}>No tasks in scope.</div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div
            role="img"
            aria-label={SEGMENTS.map((s) => `${s.label} ${metrics[s.key]}`).join(", ")}
            style={{ display: "flex", height: 8, borderRadius: 99, overflow: "hidden", background: "#0D0D0D", gap: 2 }}
          >
            {SEGMENTS.map((s) =>
              metrics[s.key] > 0 ? (
                <div
                  key={s.key}
                  title={`${s.label}: ${metrics[s.key]}`}
                  style={{ width: `${(metrics[s.key] / metrics.total) * 100}%`, background: s.color }}
                />
              ) : null
            )}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 16px" }}>
            {SEGMENTS.map((s) => (
              <span key={s.key} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11, color: "#CFCAC4" }}>
                <span style={{ width: 8, height: 8, borderRadius: 2, background: s.color }} />
                {s.label}
                <span className="staff-mono" style={{ color: "#8C877D" }}>
                  {metrics[s.key]} · {Math.round((metrics[s.key] / metrics.total) * 100)}%
                </span>
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
