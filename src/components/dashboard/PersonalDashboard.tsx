"use client";

/**
 * Team Lead and Staff dashboard cards (owner mockup 2026-12-12):
 *   row 1: Open tasks (Done vs Due line chart) · Notifications · Target completed
 *   row 2: Timer · Active project · This week / This month activity
 * Every number comes from GET /api/v1/dashboard/summary (role-scoped, server computed) or the Alert Centre; nothing is invented.
 */
import { activateProps } from "@/lib/a11y";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Coffee, LogOut, Play } from "lucide-react";
import type { DashboardSummary } from "@/hooks/useDashboard";
import { useAlertCentre } from "@/hooks/useAlerts";
import { useStaffWorkspace, useStaffWorkspaceMutations } from "@/hooks/useStaffWorkspace";
import { CheckInControl } from "@/components/workspace/CheckInControl";
import { clockInTimezone } from "@/lib/timezone";
import { useAuthStore } from "@/lib/store/auth.store";

const GREEN = "#6FDC95";
const ORANGE = "#FFA64D";
const RED = "#FF6B5E";
const MUTED = "#CFCAC4";
const SEV_DOT: Record<string, string> = { critical: RED, warning: ORANGE, update: ORANGE, done: "#8C877D" };

const cardTitle: React.CSSProperties = { fontSize: 15, color: "#F3F1EE", fontWeight: 500 };
const overline: React.CSSProperties = { fontSize: 11, letterSpacing: "0.04em", textTransform: "uppercase", opacity: 0.75 };
const bigNum: React.CSSProperties = { fontSize: 34, fontWeight: 400, lineHeight: 1.1 };
const chip: React.CSSProperties = { padding: "4px 10px", fontSize: 11, borderRadius: 99, background: "rgba(255,255,255,0.12)", color: "#F3F1EE", border: "none", cursor: "pointer" };

/** "14:30" -> "2:30pm" */
export function formatAgendaTime(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  if (Number.isNaN(h)) return hhmm;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m || 0).padStart(2, "0")}${h < 12 ? "am" : "pm"}`;
}

/** Header lines: today's and tomorrow's meetings and site visits (falls back to deadlines when nothing is scheduled). */
export function agendaLines(summary: DashboardSummary): Array<{ head: string; rest: string }> {
  const p = summary.personal;
  if (!p) return [];
  const lines: Array<{ head: string; rest: string }> = [];
  const describe = (items: typeof p.agenda.today, when: string) => {
    const meetings = items.filter((i) => i.kind === "meeting");
    const visits = items.filter((i) => i.kind === "siteVisit");
    if (meetings.length) {
      lines.push({
        head: `${meetings.length === 1 ? "1 meeting" : `${meetings.length} meetings`} ${when}`,
        rest: meetings.slice(0, 3).map((m) => `${formatAgendaTime(m.time)} ${m.title}`).join(" · "),
      });
    }
    if (visits.length) {
      lines.push({
        head: `${visits.length === 1 ? "Site visit" : `${visits.length} site visits`} ${when}`,
        rest: visits.slice(0, 3).map((v) => `${formatAgendaTime(v.time)} ${v.projectName}`).join(" · "),
      });
    }
  };
  describe(p.agenda.today, "today");
  describe(p.agenda.tomorrow, "tomorrow");
  if (lines.length === 0) {
    const due = summary.tasks.dueToday;
    lines.push({ head: "Nothing scheduled today", rest: `${due} deadline${due === 1 ? "" : "s"} today` });
  }
  return lines.slice(0, 3);
}

// ── Open tasks: smooth Done (green area) vs Due (orange dashed) lines ─────────────────────────────────────────────────

function smoothPath(points: Array<[number, number]>): string {
  if (points.length === 0) return "";
  let d = `M ${points[0][0]} ${points[0][1]}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    const c1: [number, number] = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2: [number, number] = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C ${c1[0].toFixed(1)} ${c1[1].toFixed(1)}, ${c2[0].toFixed(1)} ${c2[1].toFixed(1)}, ${p2[0]} ${p2[1].toFixed(1)}`;
  }
  return d;
}

function DoneDueChart({ days }: { days: Array<{ day: string; done: number; due: number }> }) {
  const W = 300, H = 70, PAD = 6;
  const max = Math.max(1, ...days.map((d) => Math.max(d.done, d.due)));
  const x = (i: number) => (days.length <= 1 ? W / 2 : (i / (days.length - 1)) * W);
  const y = (n: number) => H - PAD - (n / max) * (H - PAD * 2);
  const done = days.map((d, i) => [x(i), y(d.done)] as [number, number]);
  const due = days.map((d, i) => [x(i), y(d.due)] as [number, number]);
  const donePath = smoothPath(done);
  const empty = days.every((d) => d.done === 0 && d.due === 0);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0, flex: 1 }}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ width: "100%", height: 72, overflow: "visible" }}
        role="img" aria-label={`Tasks done versus due this week: ${days.map((d) => `${d.day} ${d.done} done, ${d.due} due`).join("; ")}`}>
        <defs>
          <linearGradient id="pd-done-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={GREEN} stopOpacity="0.35" />
            <stop offset="100%" stopColor={GREEN} stopOpacity="0" />
          </linearGradient>
        </defs>
        <line x1="0" x2={W} y1={H - PAD} y2={H - PAD} stroke="rgba(255,255,255,0.12)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        {!empty && <path d={`${donePath} L ${W} ${H - PAD} L 0 ${H - PAD} Z`} fill="url(#pd-done-fill)" />}
        <path d={donePath} fill="none" stroke={GREEN} strokeWidth="2" vectorEffect="non-scaling-stroke" />
        <path d={smoothPath(due)} fill="none" stroke={ORANGE} strokeWidth="2" strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
      </svg>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: MUTED }}>
        {days.map((d) => <span key={d.day}>{d.day}</span>)}
      </div>
      {empty && <div className="s" style={{ fontSize: 11, opacity: 0.7 }}>Nothing due or completed this week</div>}
    </div>
  );
}

function OpenTasksCard({ summary, slug, role, wide }: { summary: DashboardSummary | undefined; slug: string; role: string; wide: boolean }) {
  const router = useRouter();
  const T = summary?.tasks;
  const weekDays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const days = summary?.chart?.length ? summary.chart : weekDays.map((day) => ({ day, done: 0, due: 0 }));
  const go = (path: string) => (e: React.MouseEvent) => { e.stopPropagation(); router.push(path); };
  return (
    <article className={`t cursor-pointer col-span-1 md:col-span-2 ${wide ? "lg:col-span-3" : ""} flex flex-col`} data-testid="pd-open-tasks"
      {...activateProps(() => router.push(`/${slug}/tasks`))} style={{ padding: "18px 20px", gap: 12, minHeight: 236 }}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div style={overline}>open tasks</div>
          <div style={{ ...bigNum, marginTop: 2 }}>{T ? T.active : "—"}</div>
          <div className="s" style={{ fontSize: 11, marginTop: 3 }}>Done vs Due · This week</div>
        </div>
        <div className="flex flex-col items-end gap-2">
          <div className="flex gap-2 flex-wrap justify-end">
            <button type="button" style={chip} onClick={go(`/${slug}/tasks?filter=due_today`)}>Due today {T ? T.dueToday : "—"}</button>
            <button type="button" style={chip} onClick={go(`/${slug}/tasks${role === "staff" ? "?filter=in_review" : "?section=approvals"}`)}>In review {T ? T.inReview : "—"}</button>
          </div>
          <div className="flex gap-3" style={{ fontSize: 11, color: MUTED }}>
            <span className="inline-flex items-center gap-1"><span style={{ width: 12, height: 2, background: GREEN, display: "inline-block" }} /> Done</span>
            <span className="inline-flex items-center gap-1"><span style={{ width: 12, height: 0, borderTop: `2px dashed ${ORANGE}`, display: "inline-block" }} /> Due</span>
          </div>
        </div>
      </div>
      <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-4 mt-auto">
        <DoneDueChart days={days} />
        <div className="flex items-end gap-6 justify-end shrink-0">
          <div onClick={go(`/${slug}/tasks?filter=overdue`)} className="text-right cursor-pointer hover:opacity-80">
            <div style={{ fontSize: 30, lineHeight: 1, color: ORANGE }}>{T ? T.overdue : "—"}</div>
            <div style={{ fontSize: 11, color: "var(--color-status-overdue-text)", marginTop: 4 }}>overdue tasks</div>
          </div>
          <div onClick={go(`/${slug}/tasks?filter=priority`)} className="text-right cursor-pointer hover:opacity-80">
            <div style={{ fontSize: 30, lineHeight: 1 }}>{T ? T.priority : "—"}</div>
            <div style={{ fontSize: 11, color: MUTED, marginTop: 4 }}>priority tasks</div>
          </div>
        </div>
      </div>
    </article>
  );
}

// ── Notifications: unread Alert Centre items addressed to me ─────────────────────────────────────────────────────────

function NotificationsCard({ firmId, slug }: { firmId: string; slug: string }) {
  const router = useRouter();
  const { data, isError } = useAlertCentre(firmId, true);
  const mine = (data?.alerts ?? []).filter((a) => a.toMe && !a.snoozed);
  const unread = mine.filter((a) => !a.read).sort((a, b) => b.firedAt.localeCompare(a.firedAt));
  const shown = (unread.length ? unread : mine.sort((a, b) => b.firedAt.localeCompare(a.firedAt))).slice(0, 4);
  return (
    <article className="t cursor-pointer col-span-1 flex flex-col" data-testid="pd-notifications"
      {...activateProps(() => router.push(`/${slug}/notifications`))} style={{ padding: "18px 20px", minHeight: 236 }}>
      <div style={{ ...cardTitle, textAlign: "right" }}>Notifications</div>
      {isError ? (
        <div className="s" style={{ marginTop: 10, textAlign: "right" }}>Alerts could not be loaded.</div>
      ) : (
        <>
          <div style={{ marginTop: 6, textAlign: "right", fontSize: 12, color: ORANGE }}>
            {data ? (unread.length ? `${unread.length} new for you` : "Nothing new for you") : "Loading…"}
          </div>
          <ul style={{ listStyle: "none", margin: "12px 0 0", padding: 0, display: "flex", flexDirection: "column", gap: 7 }}>
            {shown.map((a) => (
              <li key={a.key} style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8, fontSize: 12, color: a.read ? MUTED : "#E8E5E1", minWidth: 0 }}>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={a.title}>{a.title}</span>
                <span aria-hidden style={{ flex: "none", width: 6, height: 6, borderRadius: "50%", background: a.read ? "#8C877D" : SEV_DOT[a.severity] ?? ORANGE }} />
              </li>
            ))}
          </ul>
          <div style={{ ...bigNum, textAlign: "right", marginTop: "auto" }}>{data ? unread.length : "—"}</div>
        </>
      )}
    </article>
  );
}

// ── Target completed: my tasks due this week, and my hours against a full office week ────────────────────────────────

function TargetCard({ summary }: { summary: DashboardSummary | undefined }) {
  const t = summary?.personal?.target;
  const pct = t && t.tasksDue > 0 ? Math.round((t.tasksDone / t.tasksDue) * 100) : null;
  const hoursPct = t && t.minutesExpected ? Math.min(100, Math.round(((t.minutesTracked ?? 0) / t.minutesExpected) * 100)) : null;
  const r1 = 38, r2 = 29, c1 = 2 * Math.PI * r1, c2 = 2 * Math.PI * r2;
  const hrs = (m: number | null) => (m === null ? "—" : `${Math.round(m / 60)}`);
  const bar = (v: number | null, color: string) => (
    <div style={{ height: 4, borderRadius: 99, background: "rgba(255,255,255,0.12)", overflow: "hidden", marginTop: 5 }}>
      <div style={{ width: `${v ?? 0}%`, height: "100%", background: color, borderRadius: 99 }} />
    </div>
  );
  return (
    <article className="t col-span-1 flex flex-col" data-testid="pd-target" style={{ padding: "18px 20px", minHeight: 236 }}
      title="Tasks: your tasks due Monday to Sunday that are done. Hours: tracked work time against a full office week.">
      <div className="flex justify-between items-baseline">
        <span style={cardTitle}>Target completed</span>
        <span className="s" style={{ fontSize: 11, whiteSpace: "nowrap" }}>this week</span>
      </div>
      <div className="flex items-center gap-4 my-auto">
        <svg width="96" height="96" viewBox="0 0 100 100" role="img" aria-label={pct === null ? "No tasks due this week" : `${pct} percent of this week's tasks done`} style={{ flex: "none" }}>
          <circle cx="50" cy="50" r={r1} fill="none" stroke="rgba(255,255,255,.12)" strokeWidth="7" />
          <circle cx="50" cy="50" r={r1} fill="none" stroke={GREEN} strokeWidth="7" strokeLinecap="round"
            strokeDasharray={`${((pct ?? 0) / 100) * c1} ${c1}`} transform="rotate(-90 50 50)" />
          <circle cx="50" cy="50" r={r2} fill="none" stroke="rgba(255,255,255,.08)" strokeWidth="5" />
          {hoursPct !== null && (
            <circle cx="50" cy="50" r={r2} fill="none" stroke={ORANGE} strokeWidth="5" strokeLinecap="round"
              strokeDasharray={`${(hoursPct / 100) * c2} ${c2}`} transform="rotate(-90 50 50)" />
          )}
          <text x="50" y="56" textAnchor="middle" fontSize="18" fill="#F3F1EE" fontFamily="var(--font-sans)">{pct === null ? "—" : `${pct}%`}</text>
        </svg>
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 12 }}>
          <div>
            <div style={{ fontSize: 12 }}>Tasks · {t ? `${t.tasksDone} of ${t.tasksDue}` : "—"}</div>
            {bar(pct, GREEN)}
          </div>
          <div>
            <div style={{ fontSize: 12 }}>Hours · {t && t.minutesExpected !== null ? `${hrs(t.minutesTracked)} of ${hrs(t.minutesExpected)}h` : "—"}</div>
            {t && t.minutesExpected === null ? <div className="s" style={{ fontSize: 11, marginTop: 3 }}>Attendance is off</div> : bar(hoursPct, ORANGE)}
          </div>
        </div>
      </div>
    </article>
  );
}

// ── Timer: the workday (same server data and actions as the old workday card) ────────────────────────────────────────

function useTick(active: boolean, anchor: number): number {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [active]);
  return active ? Math.max(0, (Date.now() - anchor) / 1000) : 0;
}
const hm = (sec: number) => { const s = Math.max(0, Math.floor(sec)); return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}`; };
// Firm time (India time by default), not the browser's zone (DASH-05).
const clock = (iso: string | null) => clockInTimezone(iso, useAuthStore.getState().firm?.timezone || "Asia/Kolkata");
const timerBtn = (primary = false): React.CSSProperties => ({
  display: "inline-flex", alignItems: "center", justifyContent: "flex-start", gap: 6, width: "100%", minHeight: 40, padding: "0 14px", borderRadius: 8,
  fontSize: 13, fontWeight: 500, cursor: "pointer", color: "#FFFFFF", textAlign: "left",
  background: primary ? "rgba(0,0,0,0.28)" : "transparent", border: "1px solid rgba(255,255,255,0.18)",
});

function TimerCard() {
  const { data, isError, dataUpdatedAt } = useStaffWorkspace();
  const m = useStaffWorkspaceMutations();
  const workday = data?.workday;
  const status = workday?.status ?? "not_checked_in";
  const drift = useTick(status === "working", dataUpdatedAt);
  const active = data?.activeTaskSession ?? null;
  const sessionId = workday?.attendanceSessionId ?? null;
  const subtitle: Record<string, string> = {
    not_checked_in: "Check in to start your day",
    working: `Working · in at ${clock(workday?.checkInTime ?? null)}`,
    on_break: "On break · timer paused",
    interim_away: "Away · check in when you are back",
    checked_out: `Workday complete · out at ${clock(workday?.checkOutTime ?? null)}`,
  };
  return (
    <article className="t-accent col-span-1 flex flex-col" data-testid="pd-timer" style={{ padding: "18px 20px", minHeight: 236, gap: 10 }}>
      <div>
        <div style={{ ...cardTitle, color: "#FFFFFF" }}>Timer</div>
        <div style={{ fontSize: 12, color: "rgba(255,255,255,0.8)", marginTop: 2 }}>
          {isError ? "Timer unavailable right now" : !data ? "Loading…" : subtitle[status] ?? status}
        </div>
      </div>
      <div style={{ fontSize: 34, lineHeight: 1.1, fontVariantNumeric: "tabular-nums" }} aria-label="Work time today">
        {workday ? hm(workday.accumulatedWorkSeconds + drift) : "0:00"}
      </div>
      {active && !active.isStale && status === "working" && (
        <div style={{ fontSize: 12, color: "rgba(255,255,255,0.85)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={active.taskTitle}>
          On: {active.taskTitle}
        </div>
      )}
      <div style={{ marginTop: "auto", display: "flex", flexDirection: "column", gap: 8 }}>
        {data && status === "not_checked_in" && (
          <CheckInControl tasks={data.assignedTasks} isPending={m.isCheckingIn} buttonStyle={timerBtn(true)} onCheckIn={(taskId) => m.checkInAsync(taskId ? { taskId } : {})} />
        )}
        {data && status === "interim_away" && (
          <CheckInControl tasks={data.assignedTasks} isPending={m.isCheckingIn} buttonStyle={timerBtn(true)} buttonLabel="Check in (return)" onCheckIn={(taskId) => m.checkInAsync(taskId ? { taskId } : {})} />
        )}
        {status === "working" && (
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" style={timerBtn(true)} disabled={!sessionId || m.isStartingBreak} onClick={() => sessionId && m.startBreak(sessionId)}><Coffee size={15} /> Break</button>
            <button type="button" style={timerBtn()} disabled={!sessionId || m.isCheckingOut}
              onClick={() => { if (sessionId && window.confirm("Check out for the day? Any running task timer will be stopped.")) m.checkOut(sessionId); }}>
              <LogOut size={15} /> Check out
            </button>
          </div>
        )}
        {status === "on_break" && (
          <button type="button" style={timerBtn(true)} disabled={!sessionId || m.isEndingBreak} onClick={() => sessionId && m.endBreak(sessionId)}><Play size={15} /> End break</button>
        )}
      </div>
    </article>
  );
}

// ── Active project ───────────────────────────────────────────────────────────────────────────────────────────────────

function ProjectCard({ summary, slug, wide }: { summary: DashboardSummary | undefined; slug: string; wide: boolean }) {
  const router = useRouter();
  const p = summary?.projects;
  return (
    <article className={`t cursor-pointer col-span-1 ${wide ? "lg:col-span-2" : ""} flex flex-col`} data-testid="pd-projects" {...activateProps(() => router.push(`/${slug}/projects`))}
      style={{ padding: "18px 20px", minHeight: 236 }} title="At risk = the project has an overdue open task">
      <div className="s">active project</div>
      <div style={{ ...bigNum, marginTop: 2 }}>{p ? p.active : "—"}</div>
      <div style={{ display: "flex", height: 6, borderRadius: 99, overflow: "hidden", gap: 2, marginTop: 10, background: "rgba(255,255,255,.1)" }}>
        {p && p.onTrack > 0 && <div style={{ flex: p.onTrack, background: GREEN }} />}
        {p && p.atRisk > 0 && <div style={{ flex: p.atRisk, background: RED }} />}
      </div>
      <div className="s" style={{ marginTop: 6 }}>
        {!p ? "—" : p.active === 0 ? "No active projects" : <>{p.onTrack} on track · <span style={{ color: "#FF9A8F" }}>{p.atRisk} at risk</span></>}
      </div>
      <div style={{ ...cardTitle, marginTop: "auto" }}>Project</div>
    </article>
  );
}

// ── This week / This month: what I did ───────────────────────────────────────────────────────────────────────────────

function ActivityCard({ summary }: { summary: DashboardSummary | undefined }) {
  const [period, setPeriod] = useState<"week" | "month">("week");
  const a = summary?.personal?.activity;
  const cur = a?.[period];
  const rows = cur
    ? [
        { label: "Tasks", value: cur.tasks, unit: "done" },
        ...(cur.meetings !== null ? [{ label: "Meetings", value: cur.meetings, unit: "held" }] : []),
        ...(cur.siteVisits !== null ? [{ label: "Site visits", value: cur.siteVisits, unit: "done" }] : []),
        { label: "Reviews", value: cur.reviews, unit: a.reviewsLabel === "given" ? "given" : "sent" },
      ]
    : [];
  const max = Math.max(1, ...rows.map((r) => r.value));
  const tab = (key: "week" | "month", label: string) => (
    <button type="button" role="tab" aria-selected={period === key} onClick={() => setPeriod(key)}
      style={{ padding: "4px 12px", borderRadius: 99, fontSize: 12, border: "none", cursor: "pointer",
        background: period === key ? "#F3F1EE" : "transparent", color: period === key ? "#1A1917" : MUTED, fontWeight: period === key ? 600 : 400 }}>
      {label}
    </button>
  );
  return (
    <article className="t col-span-1 md:col-span-2 flex flex-col" data-testid="pd-activity" style={{ padding: "16px 18px", minHeight: 236, gap: 10 }}>
      <div className="flex items-center justify-between gap-3">
        <span style={cardTitle}>{period === "week" ? "This week" : "This month"}</span>
        <div role="tablist" aria-label="Period" style={{ display: "inline-flex", padding: 3, borderRadius: 99, background: "rgba(0,0,0,0.25)" }}>
          {tab("week", "This week")}
          {tab("month", "This month")}
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {!cur && <div className="s">Loading…</div>}
        {rows.map((r) => (
          <div key={r.label} style={{ display: "grid", gridTemplateColumns: "92px 1fr 76px", alignItems: "center", gap: 12, padding: "7px 10px", borderRadius: 6, background: "rgba(0,0,0,0.18)" }}>
            <span style={{ fontSize: 12, fontWeight: 500 }}>{r.label}</span>
            <div style={{ height: 4, borderRadius: 99, background: "rgba(255,255,255,0.1)", overflow: "hidden" }}>
              <div style={{ width: `${r.value === 0 ? 0 : Math.max(4, Math.round((r.value / max) * 100))}%`, height: "100%", background: ORANGE, borderRadius: 99 }} />
            </div>
            <span style={{ fontSize: 11, color: MUTED, textAlign: "right" }}>{r.value} {r.unit}</span>
          </div>
        ))}
      </div>
      <div className="s" style={{ fontSize: 11, marginTop: "auto" }}>
        Activity logged by you: tasks completed, meetings and site visits attended, and {a?.reviewsLabel === "given" ? "reviews you gave" : "tasks you submitted for review"}.
      </div>
    </article>
  );
}

/**
 * Cards for a module whose feature flag is off are left out, and the card beside them widens so the 4-column rows stay full:
 * no ALERTS = no Notifications card; no ATTENDANCE = no Timer card (check-in is an Attendance endpoint).
 */
export function PersonalDashboardGrid({ summary, firmId, slug, role, alertsOn, attendanceOn }: {
  summary: DashboardSummary | undefined; firmId: string; slug: string; role: string; alertsOn: boolean; attendanceOn: boolean;
}) {
  return (
    <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 md:gap-3.5" data-testid="personal-dashboard" style={{ gridAutoRows: "minmax(236px, auto)" }}>
      <OpenTasksCard summary={summary} slug={slug} role={role} wide={!alertsOn} />
      {alertsOn && <NotificationsCard firmId={firmId} slug={slug} />}
      <TargetCard summary={summary} />
      {attendanceOn && <TimerCard />}
      <ProjectCard summary={summary} slug={slug} wide={!attendanceOn} />
      <ActivityCard summary={summary} />
    </section>
  );
}
