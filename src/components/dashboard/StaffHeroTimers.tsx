"use client";

/**
 * StaffHeroTimers: workday + active-task timers for the Staff dashboard (the ONLY timer implementation).
 *
 * Sources of truth (nothing is computed from the browser clock alone, nothing is duplicated):
 *  - Workday: GET /api/v1/staff-workspace -> workday (server attendance data). Elapsed = server accumulatedWorkSeconds,
 *    advanced locally only for display between refetches (re-anchored on every server response, 15 s polling + refresh).
 *  - Active task: the same response -> activeTaskSession.elapsedSeconds, derived server-side from TaskWorkSession.startedAt.
 *    The task timer is never derived from workday time.
 *  - Actions reuse the existing endpoints through useStaffWorkspaceMutations. Check-in starts the workday AND the task chosen
 *    in the picker (CheckInControl; one server transaction). Break closes the task session and ending it never resumes;
 *    a later start is always an explicit choice of one eligible task.
 */

import { useEffect, useState } from "react";
import { LogOut, Coffee, Play, Pause, AlertTriangle, Send, Repeat, Footprints } from "lucide-react";
import { useStaffWorkspace, useStaffWorkspaceMutations, describeLate } from "@/hooks/useStaffWorkspace";
import { CheckInControl } from "@/components/workspace/CheckInControl";
import { clockInTimezone } from "@/lib/timezone";
import { useAuthStore } from "@/lib/store/auth.store";

function fmt(total: number): string {
  const t = Math.max(0, Math.floor(total));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

// Firm time (India time by default), not the browser's zone (DASH-05).
function fmtClock(iso: string | null): string {
  return clockInTimezone(iso, useAuthStore.getState().firm?.timezone || "Asia/Kolkata");
}

/** Seconds that passed on this device since the server value was received (display-only drift between refetches). */
function useSinceFetch(active: boolean, anchor: number): number {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [active]);
  return active ? Math.max(0, (Date.now() - anchor) / 1000) : 0;
}

const baseCard: React.CSSProperties = {
  flex: "1 1 100%",
  minWidth: 0,
  background: "rgba(0, 0, 0, 0.22)",
  border: "1px solid rgba(255, 255, 255, 0.12)",
  borderRadius: 12,
  padding: "14px 16px",
  display: "flex",
  flexDirection: "column",
  gap: 10,
  color: "#FFFFFF",
};
const label: React.CSSProperties = { fontSize: 11, letterSpacing: "0.06em", textTransform: "uppercase", color: "rgba(255,255,255,0.7)" };
const baseTimerStyle: React.CSSProperties = { fontFamily: "var(--font-sans)", fontSize: 32, fontWeight: 500, lineHeight: 1.1, fontVariantNumeric: "tabular-nums" };
const btn = (primary: boolean): React.CSSProperties => ({
  display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 14px", borderRadius: 8, fontSize: 13, fontWeight: 500,
  cursor: "pointer", border: primary ? "0" : "1px solid rgba(255,255,255,0.25)", background: primary ? "#FFFFFF" : "transparent",
  color: primary ? "#0B0B0B" : "#FFFFFF", minHeight: 40,
});

const STATUS_LABEL: Record<string, string> = {
  not_checked_in: "Not Checked In",
  working: "Working",
  on_break: "On Break",
  interim_away: "Away (interim departure)",
  checked_out: "Checked Out",
};
const STATUS_COLOR: Record<string, string> = {
  not_checked_in: "#CFCAC4", working: "#6FDC95", on_break: "#FFA64D", interim_away: "#5B9EFF", checked_out: "#CFCAC4",
};

export function StaffHeroTimers({ firmSlug: _firmSlug }: { firmSlug: string }) {
  void _firmSlug;
  const card: React.CSSProperties = baseCard;
  const timerStyle: React.CSSProperties = baseTimerStyle;
  const { data, isError, dataUpdatedAt } = useStaffWorkspace();
  const m = useStaffWorkspaceMutations();
  const [pick, setPick] = useState("");

  const workday = data?.workday;
  const active = data?.activeTaskSession ?? null;
  const dayTicking = workday?.status === "working";
  const taskTicking = !!active && !active.isStale;
  const dayDrift = useSinceFetch(dayTicking, dataUpdatedAt);
  const breakDrift = useSinceFetch(workday?.status === "on_break", dataUpdatedAt);
  const [switchTo, setSwitchTo] = useState("");
  const [switched, setSwitched] = useState<{ fromTitle: string; toId: string } | null>(null);
  const taskDrift = useSinceFetch(taskTicking, dataUpdatedAt);

  if (isError) {
    return <div style={{ ...card, flex: "1 1 100%" }}>Timers are unavailable right now. Refresh the page to try again.</div>;
  }
  if (!data || !workday) {
    return <div style={{ ...card, flex: "1 1 100%", minHeight: 96 }} aria-busy="true">Loading your workday...</div>;
  }

  const sessionId = workday.attendanceSessionId;
  const lateText = describeLate(workday.late);
  const eligible =data.assignedTasks.filter((t) => t.isEligibleToStart && !t.isCurrentlyActive);
  const status = workday.status;
  // A task is never started during a break or after checkout (ending a break must not resume work; start is explicit afterwards).
  const startBlocked = status === "on_break" || status === "checked_out";

  // One card, one column: the workday on top, the task below a divider. Before check-in there is no task section (Check In
  // already asks which task you start with), and after checkout there is nothing left to start.
  const showTaskSection = status !== "not_checked_in" && (status !== "checked_out" || !!active);
  const taskTimerStyle: React.CSSProperties = { ...timerStyle, fontSize: 22 };

  return (
    <section aria-label="Workday and task timers" style={{ display: "flex", marginTop: 4 }}>
      <div style={card}>
      {/* Workday timer */}
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <span style={label}>Workday</span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 500, color: STATUS_COLOR[status] }}>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: STATUS_COLOR[status] }} />
            {STATUS_LABEL[status] ?? status}
          </span>
        </div>
        {status === "not_checked_in" ? (
          <>
            <div style={{ ...timerStyle, color: "rgba(255,255,255,0.55)" }}>00:00:00</div>
            <CheckInControl tasks={data.assignedTasks} isPending={m.isCheckingIn} buttonStyle={btn(true)} onCheckIn={(taskId) => m.checkInAsync(taskId ? { taskId } : {})} />
          </>
        ) : status === "checked_out" ? (
          <>
            <div style={timerStyle}>{fmt(workday.accumulatedWorkSeconds)}</div>
            <div style={{ fontSize: 12, color: "rgba(255,255,255,0.75)" }}>
              Workday complete. In {fmtClock(workday.checkInTime)} · Out {fmtClock(workday.checkOutTime)} · Breaks {fmt(workday.accumulatedBreakSeconds)}
            </div>
          </>
        ) : (
          <>
            <div style={timerStyle}>{fmt(workday.accumulatedWorkSeconds + dayDrift)}</div>
            <div style={{ fontSize: 12, color: "rgba(255,255,255,0.75)" }}>
              Checked in at {fmtClock(workday.checkInTime)}{status === "on_break" ? ` · timer paused during break${workday.activeBreak ? ` (break ${fmt(workday.activeBreak.elapsedSeconds + breakDrift)})` : ""}` : ""}
              {lateText && (
                <span style={{ marginLeft: 8, padding: "1px 8px", borderRadius: 999, fontSize: 11, fontWeight: 600, background: "rgba(0,0,0,0.3)", color: workday.late?.status === "late" ? "#FFC38A" : workday.late?.status === "on_time" ? "#9FE8B5" : "rgba(255,255,255,0.75)" }}>
                  {lateText}
                </span>
              )}
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {status === "working" && (
                <>
                  <button type="button" style={btn(true)} disabled={!sessionId || m.isStartingBreak} onClick={() => sessionId && m.startBreak(sessionId)}><Coffee size={15} /> Start Break</button>
                  <button type="button" style={btn(false)} disabled={!sessionId || m.isInterimDeparting} onClick={() => sessionId && m.interimDeparture({ sessionId })}><Footprints size={15} /> Interim Departure</button>
                  <button
                    type="button" style={btn(false)} disabled={!sessionId || m.isCheckingOut}
                    onClick={() => {
                      if (sessionId && window.confirm("Check out for the day? Any running task timer will be stopped.")) m.checkOut(sessionId);
                    }}
                  ><LogOut size={15} /> Check Out</button>
                </>
              )}
              {status === "on_break" && (
                <button type="button" style={btn(true)} disabled={!sessionId || m.isEndingBreak} onClick={() => sessionId && m.endBreak(sessionId)}><Play size={15} /> End Break</button>
              )}
              {status === "interim_away" && (
                <CheckInControl tasks={data.assignedTasks} isPending={m.isCheckingIn} buttonStyle={btn(true)} buttonLabel="Check In (return)" onCheckIn={(taskId) => m.checkInAsync(taskId ? { taskId } : {})} />
              )}
            </div>
          </>
        )}
      </div>

      {/* Active task timer (TaskWorkSession, independent of the workday timer). */}
      {showTaskSection && (
      <div style={{ display: "flex", flexDirection: "column", gap: 8, borderTop: "1px solid rgba(255,255,255,0.12)", paddingTop: 12, marginTop: 2 }}>
        <span style={label}>Active task</span>
        {active && active.isStale ? (
          <>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, fontWeight: 500, color: "#FFA64D" }}><AlertTriangle size={16} /> Open session needs review</div>
            <div style={{ fontSize: 12, color: "rgba(255,255,255,0.75)" }}>A session from an earlier day was left open. It is not a running timer.</div>
            <div style={{ fontSize: 12, color: "rgba(255,255,255,0.9)" }}>See the notice at the top of this page for how to resolve it.</div>
          </>
        ) : active ? (
          <>
            <div style={{ display: "flex", alignItems: "baseline", gap: 12, minWidth: 0 }}>
              <div style={taskTimerStyle}>{fmt(active.elapsedSeconds + taskDrift)}</div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={active.taskTitle}>
                  {active.isClientRevision ? "Client revision · " : ""}{active.taskTitle}
                </div>
                <div style={{ fontSize: 12, color: "rgba(255,255,255,0.75)" }}>{active.projectName}</div>
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {active.isClientRevision && active.clientRevisionId ? (
                <button type="button" style={btn(true)} disabled={m.isPausingRevision} onClick={() => m.pauseRevision(active.clientRevisionId!)}><Pause size={15} /> Pause Revision</button>
              ) : (
                <>
                  <button type="button" style={btn(true)} disabled={m.isPausingTask} onClick={() => m.pauseTask(active.taskId)}><Pause size={15} /> Pause Task</button>
                  <button type="button" style={btn(false)} disabled={m.isSubmittingTask} onClick={() => m.submitTask(active.taskId)}><Send size={15} /> Submit for Review</button>
                </>
              )}
            </div>
            {/* Switch: start another eligible task (the server closes the running session and starts the new one in one step). Never during a break. */}
            {switched && switched.toId === active.taskId && (
              <div data-testid="switch-note" style={{ fontSize: 12, color: "#9FE8B5" }}>Switched from {switched.fromTitle}. That task stays in progress; its timer is stopped.</div>
            )}
            {eligible.length > 0 && !startBlocked && (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <select
                  aria-label="Switch to another task" value={switchTo} onChange={(e) => setSwitchTo(e.target.value)}
                  style={{ flex: "1 1 160px", minWidth: 0, minHeight: 40, borderRadius: 8, padding: "0 10px", background: "rgba(0,0,0,0.35)", color: "#FFFFFF", border: "1px solid rgba(255,255,255,0.25)" }}
                >
                  <option value="">Switch to...</option>
                  {eligible.map((t) => (<option key={t.id} value={t.id}>{t.title}</option>))}
                </select>
                <button type="button" style={{ ...btn(false), opacity: switchTo ? 1 : 0.5 }} disabled={!switchTo || m.isStartingTask} onClick={() => { setSwitched({ fromTitle: active.taskTitle, toId: switchTo }); m.startTask(switchTo); setSwitchTo(""); }}><Repeat size={15} /> Switch</button>
              </div>
            )}
          </>
        ) : (
          <>
            {eligible.length > 0 ? (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <select
                  aria-label="Choose a task to start" value={pick} disabled={startBlocked} onChange={(e) => setPick(e.target.value)}
                  style={{ flex: "1 1 160px", minWidth: 0, minHeight: 40, borderRadius: 8, padding: "0 10px", background: "rgba(0,0,0,0.35)", color: "#FFFFFF", border: "1px solid rgba(255,255,255,0.25)" }}
                >
                  <option value="">Choose a task...</option>
                  {eligible.map((t) => (<option key={t.id} value={t.id}>{t.title}</option>))}
                </select>
                {startBlocked && (
                  <span style={{ flex: "1 1 100%", fontSize: 12, color: "rgba(255,255,255,0.75)" }}>
                    {status === "on_break" ? "End your break, then choose a task to start." : "Your workday is complete."}
                  </span>
                )}
                <button type="button" style={{ ...btn(true), opacity: pick && !startBlocked ? 1 : 0.5 }} disabled={!pick || startBlocked || m.isStartingTask} onClick={() => { if (pick) { m.startTask(pick); setPick(""); } }}><Play size={15} /> Start Task</button>
              </div>
            ) : (
              <div style={{ fontSize: 12, color: "rgba(255,255,255,0.75)" }}>No task running. No eligible task is assigned to you right now.</div>
            )}
          </>
        )}
      </div>
      )}
      </div>
    </section>
  );
}
