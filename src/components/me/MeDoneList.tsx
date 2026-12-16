"use client";
/**
 * MeDoneList — the "Done" half of the Me page's My Work tab: the caller's own tasks finished in a period (this week, this month,
 * or a custom range of firm days), each with project, completed date, on time or late and times sent back. Data: GET
 * /api/v1/me/work (own tasks only; rules in src/lib/my-done.ts). On-time % and rework tiles for the same period appear only when
 * the firm has the MY_PERFORMANCE module, turned on after the owner signs off the formulas (docs/ME_TAB_PLAN.md step 6; formulas
 * in src/lib/my-performance.ts, data from GET /api/v1/me/performance).
 */
import { useState } from "react";
import Link from "next/link";
import { useMyDoneWork, type DoneQuery, type DoneTaskRow } from "@/hooks/useMyDoneWork";
import { useMyPerformance, type MyPerformance } from "@/hooks/useMyPerformance";
import { projectTasksHref } from "@/lib/project-links";
import { rangeProblem } from "@/lib/my-done";

const C = { card: "#111111", border: "#2B2B2B", text: "#F5F2EB", muted: "#8C877D", sub: "#CFCAC4", green: "#6FDC95", warn: "#FF9A8F", amber: "#D9A15B" };
const field: React.CSSProperties = {
  padding: "8px 10px", minHeight: 40, borderRadius: 8, border: "1px solid #2B2B2B", background: "#0D0D0D", color: "#FFFFFF",
  fontSize: 13, fontFamily: "var(--font-sans)", boxSizing: "border-box", colorScheme: "dark",
};
const fmt = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const fmtShort = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

type Mode = "week" | "month" | "custom";

function Pill({ on, onClick, children, testId }: { on: boolean; onClick: () => void; children: React.ReactNode; testId: string }) {
  return (
    <button type="button" data-testid={testId} aria-pressed={on} onClick={onClick}
      style={{ padding: "6px 12px", minHeight: 36, borderRadius: 99, cursor: "pointer", fontSize: 12.5, border: `1px solid ${on ? "#2F7556" : C.border}`, background: on ? "#16241C" : "transparent", color: on ? "#6FC08F" : C.sub }}>
      {children}
    </button>
  );
}

function Timeliness({ t }: { t: DoneTaskRow }) {
  if (t.timeliness === "on_time") return <span data-testid="me-done-ontime" style={{ color: C.green }}>on time</span>;
  if (t.timeliness === "late") return <span data-testid="me-done-late" style={{ color: C.warn }}>{t.daysLate} {t.daysLate === 1 ? "day" : "days"} late</span>;
  return <span style={{ color: C.muted }}>no due date</span>;
}

function Tile({ label, value, sub, testId, color }: { label: string; value: string; sub: string; testId: string; color?: string }) {
  return (
    <div data-testid={testId} style={{ flex: "1 1 140px", minWidth: 0, background: C.card, border: `1px solid ${C.border}`, borderRadius: 10, padding: "10px 12px" }}>
      <div style={{ fontSize: 11, color: C.muted, textTransform: "uppercase", letterSpacing: 0.4 }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 600, color: color ?? C.text, marginTop: 2 }}>{value}</div>
      <div style={{ fontSize: 11.5, color: C.sub, marginTop: 2 }}>{sub}</div>
    </div>
  );
}

function PerformanceTiles({ p }: { p: MyPerformance }) {
  if (p.finished === 0) return null;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return (
    <div data-testid="me-perf" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
      <Tile testId="me-perf-ontime" label="On time" value={p.onTimePct === null ? "–" : `${p.onTimePct}%`} color={p.onTimePct === null ? C.muted : C.green}
        sub={p.withDueDate === 0 ? "no task had a due date" : `${p.onTime} of ${plural(p.withDueDate, "task", "tasks")} with a due date${p.noDueDate ? ` · ${p.noDueDate} without` : ""}`} />
      <Tile testId="me-perf-late" label="Late" value={String(p.late)} color={p.late ? C.warn : C.text}
        sub={p.averageDaysLate === null ? "none late" : `${p.averageDaysLate} ${p.averageDaysLate === 1 ? "day" : "days"} late on average`} />
      <Tile testId="me-perf-rework" label="Sent back" value={p.sentBackPct === null ? "–" : `${p.sentBackPct}%`} color={p.tasksSentBack ? C.amber : C.text}
        sub={p.tasksSentBack === 0 ? "nothing sent back" : `${plural(p.tasksSentBack, "task", "tasks")}, ${plural(p.timesSentBack, "time", "times")} in all`} />
    </div>
  );
}

export function MeDoneList({ firmId, firmSlug, onOpenTask, canOpenProject, showPerformance = false }: { firmId: string; firmSlug: string; onOpenTask: (id: string) => void; canOpenProject: (id: string) => boolean; showPerformance?: boolean }) {
  const [mode, setMode] = useState<Mode>("week");
  const [draft, setDraft] = useState({ from: "", to: "" });
  const [custom, setCustom] = useState<{ from: string; to: string } | null>(null);
  const query: DoneQuery = mode === "custom" && custom ? custom : { preset: mode === "month" ? "month" : "week" };
  const enabled = mode !== "custom" || !!custom;
  const { data, isLoading, isError } = useMyDoneWork(firmId, query, enabled);
  const perf = useMyPerformance(firmId, query, enabled && showPerformance);
  const draftProblem = draft.from || draft.to ? rangeProblem(draft.from, draft.to) : null;

  const pick = (m: Mode) => {
    setMode(m);
    if (m === "custom" && !draft.from && data) setDraft({ from: data.from, to: data.to }); // start from the period on screen
  };

  return (
    <section data-testid="me-done" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <Pill testId="me-done-week" on={mode === "week"} onClick={() => pick("week")}>This week</Pill>
        <Pill testId="me-done-month" on={mode === "month"} onClick={() => pick("month")}>This month</Pill>
        <Pill testId="me-done-custom" on={mode === "custom"} onClick={() => pick("custom")}>Date range</Pill>
      </div>

      {mode === "custom" && (
        <form
          onSubmit={(e) => { e.preventDefault(); if (!draftProblem && draft.from && draft.to) setCustom({ ...draft }); }}
          style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-end" }}
        >
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11, color: C.sub }}>From
            <input data-testid="me-done-from" type="date" value={draft.from} max={draft.to || undefined} onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))} style={field} />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11, color: C.sub }}>To
            <input data-testid="me-done-to" type="date" value={draft.to} min={draft.from || undefined} onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))} style={field} />
          </label>
          <button type="submit" data-testid="me-done-apply" disabled={!!draftProblem || !draft.from || !draft.to}
            style={{ padding: "8px 14px", minHeight: 40, borderRadius: 8, border: 0, cursor: draftProblem || !draft.from || !draft.to ? "not-allowed" : "pointer", background: "#2F7556", color: "#fff", fontSize: 13, opacity: draftProblem || !draft.from || !draft.to ? 0.5 : 1 }}>
            Show
          </button>
          {draftProblem && <div role="alert" style={{ flexBasis: "100%", fontSize: 12, color: C.warn }}>{draftProblem}</div>}
        </form>
      )}

      {!enabled ? (
        <div style={{ fontSize: 12.5, color: C.muted }}>Choose the first and last day, then Show.</div>
      ) : isLoading ? (
        <div style={{ fontSize: 12, color: C.muted }}>Loading…</div>
      ) : isError || !data ? (
        <div style={{ fontSize: 13, color: C.warn }}>Could not load your finished tasks. Refresh to try again.</div>
      ) : (
        <>
          <div data-testid="me-done-summary" style={{ fontSize: 12.5, color: C.sub }}>
            {data.tasks.length} {data.tasks.length === 1 ? "task" : "tasks"} finished · {data.from === data.to ? fmt(data.from) : `${fmtShort(data.from)} – ${fmt(data.to)}`}
            {data.tasks.length >= 1000 && <span style={{ color: C.amber }}> · showing the latest 1,000: choose a shorter period</span>}
          </div>
          {showPerformance && perf.data && <PerformanceTiles p={perf.data} />}
          {data.tasks.length === 0 ? (
            <div data-testid="me-done-empty" style={{ fontSize: 13, color: C.muted }}>Nothing of yours was finished in this period.</div>
          ) : (
            <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 10, padding: "2px 14px" }}>
              {data.tasks.map((t) => {
                const href = canOpenProject(t.projectId) ? projectTasksHref(firmSlug, t.projectId) : null;
                return (
                  <div key={t.id} data-testid="me-done-task" style={{ display: "flex", flexDirection: "column", gap: 2, padding: "8px 0", borderBottom: `1px solid ${C.border}` }}>
                    <button type="button" onClick={() => onOpenTask(t.id)} style={{ all: "unset", cursor: "pointer", color: C.text, fontSize: 13.5, lineHeight: 1.3 }} title="Open task">{t.title}</button>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 10px", fontSize: 11.5, color: C.muted }}>
                      {t.projectName && (href ? <Link href={href} style={{ color: C.sub, textDecoration: "none" }}>{t.projectName}</Link> : <span>{t.projectName}</span>)}
                      <span>done {fmtShort(t.completedOn)}</span>
                      {t.dueOn && <span>due {fmtShort(t.dueOn)}</span>}
                      <Timeliness t={t} />
                      {t.sentBack > 0 && <span data-testid="me-done-sentback" style={{ color: C.amber }}>sent back {t.sentBack}×</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <div style={{ fontSize: 11, color: C.muted }}>On time = handed in on or before the due date (for reviewed tasks, the day you last sent it for review).</div>
        </>
      )}
    </section>
  );
}
