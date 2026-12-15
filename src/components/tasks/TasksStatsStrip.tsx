"use client";
/**
 * TasksStatsStrip — compact statistics at the top of the Tasks page, shown for every section.
 * Presentational only: every number comes from computeTasksOverview() (same definitions as the Team Workload overview and the
 * pills). Admin / Team Lead get the full strip; Staff get a smaller personal one with nothing about other people.
 * Cards that map to a pill filter are buttons; "In review" is a button only when `canOpenApprovals` (Admin / Team Lead).
 */
import type { TasksOverviewMetrics } from "@/lib/task-overview";

export type StripTarget = "all" | "in_progress" | "overdue" | "done" | "review";

interface Props {
  metrics: TasksOverviewMetrics;
  scopeLabel: string;
  isStaff: boolean;
  canOpenApprovals: boolean;
  onSelect: (target: StripTarget) => void;
}

interface Card {
  id: string;
  label: string;
  value: string | number;
  sub?: string;
  accent?: "green" | "warn";
  target?: StripTarget;
  hint?: string;
}

export function TasksStatsStrip({ metrics: m, scopeLabel, isStaff, canOpenApprovals, onSelect }: Props) {
  const cards: Card[] = [
    { id: "active", label: isStaff ? "My active" : "Active", value: m.active, target: "all", hint: "Show the working list" },
    { id: "progress", label: "In progress", value: m.inProgress, target: "in_progress", hint: "Show tasks in progress" },
    ...(isStaff
      ? []
      : [{ id: "review", label: "In review", value: m.inReview, target: canOpenApprovals ? ("review" as const) : undefined, hint: canOpenApprovals ? "Open Approvals" : undefined }]),
    { id: "overdue", label: "Overdue", value: m.overdue, accent: m.overdue > 0 ? "warn" : undefined, target: "overdue", hint: "Show overdue tasks" },
    { id: "today", label: "Due today", value: m.dueToday, hint: "Not completed, due today" },
    { id: "week", label: "This week", value: m.dueThisWeek, hint: "Due from today to Sunday (today included)" },
    { id: "done", label: "Done", value: m.completed, sub: m.completionPct === null ? "—" : `${m.completionPct}%`, accent: "green", target: "done", hint: "Show completed tasks" },
  ];
  const chips: { label: string; value: number }[] = [
    ...(m.blocked > 0 ? [{ label: "Blocked", value: m.blocked }] : []),
    ...(m.rework > 0 ? [{ label: "Rework", value: m.rework }] : []),
    ...(isStaff && m.inReview > 0 ? [{ label: "In review", value: m.inReview }] : []),
  ];

  return (
    <section aria-label={isStaff ? "My task statistics" : "Task statistics"} data-testid="tasks-stats-strip" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "grid", gridTemplateColumns: `repeat(auto-fit, minmax(72px, 1fr))`, gap: 8 }}>
        {cards.map((c) => {
          const inner = (
            <>
              <div style={{ fontSize: 10.5, color: "#8C877D", lineHeight: 1.2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{c.label}</div>
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", columnGap: 6, marginTop: 3 }}>
                <span
                  className="staff-mono"
                  data-testid={`stat-${c.id}`}
                  style={{ fontSize: 20, fontWeight: 500, lineHeight: 1.1, color: c.accent === "green" ? "#9FE8B5" : c.accent === "warn" ? "#FF9A8F" : "#F5F2EB" }}
                >
                  {c.value}
                </span>
                {c.sub && (
                  <span className="staff-mono" data-testid={`stat-${c.id}-pct`} style={{ fontSize: 11, color: "#8C877D" }}>
                    {c.sub}
                  </span>
                )}
              </div>
            </>
          );
          const base = { background: "#111111", border: "1px solid #2B2B2B", borderRadius: 10, padding: "7px 9px", minWidth: 0, textAlign: "left" as const, font: "inherit", color: "inherit" };
          return c.target ? (
            <button
              key={c.id}
              type="button"
              title={c.hint}
              data-testid={`card-${c.id}`}
              onClick={() => onSelect(c.target!)}
              style={{ ...base, cursor: "pointer" }}
            >
              {inner}
            </button>
          ) : (
            <div key={c.id} data-testid={`card-${c.id}`} style={base}>
              {inner}
            </div>
          );
        })}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 12px", fontSize: 11, color: "#8C877D" }}>
        <span data-testid="stats-scope" title="Numbers follow Project and Team Member, not search, priority or the pills">{isStaff ? "My tasks" : scopeLabel}</span>
        {chips.map((c) => (
          <span key={c.label} style={{ color: "#CFCAC4" }}>
            {c.label} <span className="staff-mono" data-testid={`chip-${c.label.toLowerCase().replace(" ", "-")}`}>{c.value}</span>
          </span>
        ))}
      </div>
    </section>
  );
}
