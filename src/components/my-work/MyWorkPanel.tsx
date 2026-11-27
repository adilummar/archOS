"use client";
/**
 * MyWorkPanel — Staff-only right-hand slide-over: the caller's own work at a glance. Mounted lazily by the app layout (only while
 * open), reads only existing role-scoped endpoints (own tasks, own workspace payload, own attendance history, own project stats),
 * adds no request of its own, never polls beyond what those hooks already do, and shows nothing where there is no real data.
 * Pure grouping / ordering lives in src/lib/my-work.ts.
 */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { X, Play, Clock, AlertCircle, ChevronRight, FolderKanban } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { useTasks } from "@/hooks/useTasks";
import { useProjects, useStaffProjectStats, formatWorkSeconds } from "@/hooks/useProjects";
import { useStaffWorkspace, describeLate } from "@/hooks/useStaffWorkspace";
import { useAttendanceHistory } from "@/hooks/useAttendance";
import { TaskDrawer } from "@/components/drawers/TaskDrawer";
import { getTodayInTimezone, getDateInTimezone } from "@/lib/timezone";
import { projectTasksHref } from "@/lib/project-links";
import { groupPendingTasks, pickNextUp, summarizeMyWork, sumWeekWorkMinutes, nextEventByProject, PENDING_GROUP_LABEL, type MyWorkTask, type PendingGroupId } from "@/lib/my-work";
import { MyWorkUpcoming, useMyUpcomingEvents } from "./MyWorkUpcoming";

const C = { bg: "#0D0D0D", card: "#111111", border: "#2B2B2B", text: "#F5F2EB", muted: "#8C877D", sub: "#CFCAC4", green: "#6FDC95", warn: "#FF9A8F", amber: "#D9A15B", blue: "#7DD3FC" };
const GROUP_COLOR: Record<PendingGroupId, string> = { overdue: C.warn, due_today: C.amber, rework: C.amber, blocked: C.warn, due_week: C.sub, in_progress: C.blue, in_review: C.muted, not_started: C.muted };
/** Groups that need the person's action open by default; the rest start collapsed. */
const OPEN_BY_DEFAULT: PendingGroupId[] = ["overdue", "due_today", "rework", "blocked"];

const STATUS_TEXT: Record<string, string> = { not_checked_in: "Not checked in", working: "Working", on_break: "On a break", interim_away: "Away (will return)", checked_out: "Checked out" };
const hm = (mins: number) => { const m = Math.max(0, Math.round(mins)); return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m` : `${m}m`; };
const clock = (iso: string | null, tz: string) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }) : "");
const dueLabel = (due: string | null | undefined, tz: string, today: string) => {
  if (!due) return "";
  const d = getDateInTimezone(due, tz);
  if (!d) return "";
  if (d === today) return "due today";
  return "due " + new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
};

function Section({ title, count, children, testId }: { title: string; count?: number | string; children: React.ReactNode; testId?: string }) {
  return (
    <section data-testid={testId} style={{ borderTop: `1px solid ${C.border}`, padding: "14px 16px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 10 }}>
        <span className="staff-label-caps" style={{ color: C.muted }}>{title}</span>
        {count !== undefined && <span style={{ fontSize: 11, color: C.muted }}>{count}</span>}
      </div>
      {children}
    </section>
  );
}

export function MyWorkPanel({ onClose }: { onClose: () => void }) {
  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const firmId = firm?.id ?? "";
  const tz = firm?.timezone || "Asia/Kolkata";
  const today = useMemo(() => getTodayInTimezone(tz), [tz]);
  const flags = firm?.enabledFeatures ?? [];
  const attendanceOn = flags.includes("ATTENDANCE");
  const meId = user?.id ?? "";
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());

  const { data: rawTasks, isLoading: tasksLoading, isError: tasksError } = useTasks(firmId, { enabled: !!firmId });
  const { data: projects = [] } = useProjects(firmId);
  const { data: ws, dataUpdatedAt: wsUpdatedAt } = useStaffWorkspace({ refetchInterval: 0 });
  const { data: history } = useAttendanceHistory(firmId, meId, { enabled: attendanceOn });
  const { data: stats } = useStaffProjectStats(firmId, meId);

  // 1s tick only while the panel is open, for the running timer
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !openTaskId) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, openTaskId]);

  // The list is already the caller's own (server-scoped); the filter is a belt-and-braces guard, never a widening.
  const myTasks: MyWorkTask[] = useMemo(
    () =>
      ((rawTasks ?? []) as unknown as Array<MyWorkTask & { assigneeId?: string; project?: { id: string; name: string } | null }>)
        .filter((t) => !t.assigneeId || t.assigneeId === meId)
        .map((t) => ({ ...t, projectId: t.projectId ?? t.project?.id ?? null, projectName: t.projectName ?? t.project?.name ?? null })),
    [rawTasks, meId]
  );
  const groups = useMemo(() => groupPendingTasks(myTasks, tz, today), [myTasks, tz, today]);
  const runningId = ws?.activeTaskSession && !ws.activeTaskSession.isStale ? ws.activeTaskSession.taskId : null;
  const nextUp = useMemo(() => pickNextUp(myTasks, tz, today, runningId), [myTasks, tz, today, runningId]);
  const summary = useMemo(() => summarizeMyWork(myTasks, tz, today), [myTasks, tz, today]);
  const weekMinutes = useMemo(() => (history ? sumWeekWorkMinutes(history as Array<{ date: string; effectiveWorkMinutes?: number }>, today) : null), [history, today]);
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const firmSlug = firm?.slug ?? "";
  const { events: upcomingEvents } = useMyUpcomingEvents(firmId, meId, flags);
  const nextEvent = useMemo(() => nextEventByProject(upcomingEvents), [upcomingEvents]);

  const projectLink = (id: string | null | undefined, name: string | null | undefined, stop = false) => {
    const href = id && projectById.has(id) ? projectTasksHref(firmSlug, id) : null; // a project I was removed from has no page for me
    if (!name) return null;
    return href ? (
      <Link href={href} onClick={(e) => { if (stop) e.stopPropagation(); onClose(); }} style={{ color: C.sub, textDecoration: "none" }}>{name}</Link>
    ) : (<span style={{ color: C.muted }}>{name}</span>);
  };

  const taskRow = (t: MyWorkTask, tone: string) => (
    <div key={t.id} data-testid="mywork-task" style={{ display: "flex", flexDirection: "column", gap: 2, padding: "7px 0", borderBottom: `1px solid ${C.border}` }}>
      <button type="button" onClick={() => setOpenTaskId(t.id)} style={{ all: "unset", cursor: "pointer", color: C.text, fontSize: 13, lineHeight: 1.3 }} title="Open task">{t.title}</button>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 10px", fontSize: 11, color: C.muted }}>
        {projectLink(t.projectId, t.projectName, true)}
        {t.dueDate && <span style={{ color: tone }}>{dueLabel(t.dueDate, tz, today)}</span>}
        {t.priority === "high" && <span style={{ color: C.amber }}>high priority</span>}
      </div>
    </div>
  );

  const running = ws?.activeTaskSession && !ws.activeTaskSession.isStale ? ws.activeTaskSession : null;
  const runningSeconds = running ? Math.max(0, Math.round((nowMs - new Date(running.startedAt).getTime()) / 1000)) : 0;
  const late = ws?.workday.late ? describeLate(ws.workday.late) : null;
  const wd = ws?.workday;
  // accumulated seconds were computed when the payload was fetched; add the time since then while the workday is running
  const workdaySecs = wd ? wd.accumulatedWorkSeconds + (wd.status === "working" ? Math.max(0, Math.round((nowMs - wsUpdatedAt) / 1000)) : 0) : 0;

  return (
    <>
      <div aria-hidden onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.45)", zIndex: 44, visibility: openTaskId ? "hidden" : "visible" }} />
      <aside
        role="dialog"
        aria-label="My Work"
        data-testid="mywork-panel"
        style={{ position: "fixed", top: 0, right: 0, bottom: 0, width: "min(420px, 100vw)", zIndex: 45, background: C.bg, borderLeft: `1px solid ${C.border}`, display: "flex", flexDirection: "column", visibility: openTaskId ? "hidden" : "visible", boxShadow: "-12px 0 32px rgba(0,0,0,0.45)" }}
      >
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "14px 16px", flexShrink: 0 }}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 500, color: C.text }}>My Work</div>
            <div style={{ fontSize: 11, color: C.muted }}>Only your own tasks, time and projects</div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close My Work" style={{ all: "unset", cursor: "pointer", color: C.muted, padding: 6 }}><X size={18} /></button>
        </header>

        <div style={{ overflowY: "auto", flex: 1 }}>
          {/* TODAY */}
          {(ws || attendanceOn) && (
            <Section title="Today" testId="mywork-today">
              {!ws ? <div style={{ fontSize: 12, color: C.muted }}>Loading…</div> : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {attendanceOn && wd && (
                    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 10px", fontSize: 13, color: C.text }}>
                      <span data-testid="mywork-workday" style={{ color: wd.status === "working" ? C.green : C.sub }}>● {STATUS_TEXT[wd.status] ?? wd.status}</span>
                      {wd.checkInTime && <span style={{ color: C.muted, fontSize: 12 }}>in {clock(wd.checkInTime, tz)}{wd.checkOutTime ? ` · out ${clock(wd.checkOutTime, tz)}` : ""}</span>}
                      {late && <span data-testid="mywork-late" style={{ fontSize: 12, color: ws.workday.late?.status === "late" ? C.warn : C.muted }}>{late}</span>}
                    </div>
                  )}
                  {running ? (
                    <div data-testid="mywork-running" style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 10, padding: "9px 11px", display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center" }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 11, color: C.green }}><Play size={11} style={{ verticalAlign: "-1px" }} /> Working on</div>
                        <button type="button" onClick={() => setOpenTaskId(running.taskId)} style={{ all: "unset", cursor: "pointer", color: C.text, fontSize: 13 }}>{running.taskTitle}</button>
                        <div style={{ fontSize: 11, color: C.muted }}>{running.projectName}</div>
                      </div>
                      <span className="staff-mono" data-testid="mywork-timer" style={{ color: C.green, fontSize: 16 }}>{formatWorkSeconds(runningSeconds)}</span>
                    </div>
                  ) : ws.activeTaskSession?.isStale ? (
                    <div style={{ fontSize: 12, color: C.amber }}><AlertCircle size={12} style={{ verticalAlign: "-2px" }} /> A timer from an earlier day needs your attention in the Workspace.</div>
                  ) : (
                    <div style={{ fontSize: 12, color: C.muted }}>No task timer running.</div>
                  )}
                  {attendanceOn && (
                    <div style={{ display: "flex", gap: 16, fontSize: 12, color: C.sub }}>
                      <span><Clock size={11} style={{ verticalAlign: "-1px" }} /> Today <b data-testid="mywork-today-time" className="staff-mono" style={{ color: C.text, fontWeight: 500 }}>{formatWorkSeconds(workdaySecs)}</b></span>
                      <span>This week <b data-testid="mywork-week-time" className="staff-mono" style={{ color: C.text, fontWeight: 500 }}>{weekMinutes === null ? "—" : hm(weekMinutes)}</b></span>
                    </div>
                  )}
                </div>
              )}
            </Section>
          )}

          {/* NEXT UP */}
          <Section title="Next up" testId="mywork-nextup">
            {tasksLoading ? <div style={{ fontSize: 12, color: C.muted }}>Loading…</div> : tasksError ? <div style={{ fontSize: 12, color: C.warn }}>Could not load your tasks.</div> : nextUp ? (
              <div style={{ background: "#16241C", border: "1px solid #2F7556", borderRadius: 10, padding: "10px 12px" }}>
                <button type="button" data-testid="mywork-nextup-task" onClick={() => setOpenTaskId(nextUp.id)} style={{ all: "unset", cursor: "pointer", color: C.text, fontSize: 14, fontWeight: 500 }}>{nextUp.title}</button>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 10px", fontSize: 11.5, color: C.sub, marginTop: 3 }}>
                  {projectLink(nextUp.projectId, nextUp.projectName)}
                  {nextUp.dueDate && <span>{dueLabel(nextUp.dueDate, tz, today)}</span>}
                  {nextUp.priority === "high" && <span style={{ color: C.amber }}>high priority</span>}
                </div>
              </div>
            ) : <div style={{ fontSize: 12, color: C.muted }}>Nothing waiting to be started.</div>}
          </Section>

          {/* NEEDS ATTENTION */}
          <Section title="Pending tasks" count={groups.reduce((n, g) => n + g.tasks.length, 0)} testId="mywork-pending">
            {tasksLoading ? <div style={{ fontSize: 12, color: C.muted }}>Loading…</div> : groups.length === 0 ? <div data-testid="mywork-pending-empty" style={{ fontSize: 12, color: C.muted }}>No pending tasks. Nice and clear.</div> : (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {groups.map((g) => {
                  const open = collapsed[g.id] === undefined ? OPEN_BY_DEFAULT.includes(g.id) : !collapsed[g.id];
                  return (
                    <div key={g.id} data-testid={`mywork-group-${g.id}`}>
                      <button type="button" onClick={() => setCollapsed((c) => ({ ...c, [g.id]: open }))} aria-expanded={open}
                        style={{ all: "unset", cursor: "pointer", display: "flex", alignItems: "center", gap: 6, width: "100%", fontSize: 12.5, color: GROUP_COLOR[g.id], padding: "4px 0" }}>
                        <ChevronRight size={13} style={{ transform: open ? "rotate(90deg)" : "none", transition: "transform 120ms" }} />
                        {PENDING_GROUP_LABEL[g.id]}
                        <span data-testid={`mywork-count-${g.id}`} className="staff-mono" style={{ marginLeft: "auto", color: C.muted }}>{g.tasks.length}</span>
                      </button>
                      {open && <div style={{ paddingLeft: 19 }}>{g.tasks.map((t) => taskRow(t, GROUP_COLOR[g.id]))}</div>}
                    </div>
                  );
                })}
              </div>
            )}
          </Section>

          {/* MY PROJECTS */}
          {stats && stats.projects.length > 0 && (
            <Section title="My projects" count={stats.projects.length} testId="mywork-projects">
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {stats.projects
                  .map((p) => ({ p, name: projectById.get(p.projectId)?.name ?? myTasks.find((t) => t.projectId === p.projectId)?.projectName ?? null, member: projectById.has(p.projectId) }))
                  .filter((x) => x.name)
                  .sort((a, b) => (b.p.myTasks - b.p.myDoneTasks) - (a.p.myTasks - a.p.myDoneTasks) || String(a.name).localeCompare(String(b.name)))
                  .map(({ p, name, member }) => (
                    <div key={p.projectId} data-testid="mywork-project" style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 10, padding: "8px 11px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}>
                        <span style={{ fontSize: 13 }}><FolderKanban size={12} style={{ verticalAlign: "-1px", marginRight: 5, color: C.muted }} />{projectLink(p.projectId, name)}</span>
                        <span style={{ fontSize: 10.5, color: C.muted }}>{member ? "Member" : "Tasks only"}</span>
                      </div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 12px", fontSize: 11.5, color: C.sub, marginTop: 3 }}>
                        <span data-testid="mywork-project-tasks">{p.myTasks - p.myDoneTasks} open of {p.projectTasks - p.projectDoneTasks} · {p.myDoneTasks} done</span>
                        <span>{formatWorkSeconds(p.mySeconds)}{p.working ? " · working now" : ""}</span>
                      </div>
                      {nextEvent.get(p.projectId) && (
                        <div data-testid="mywork-project-next" style={{ fontSize: 11, color: C.muted, marginTop: 3 }}>
                          Next: {nextEvent.get(p.projectId)!.kind === "meeting" ? "meeting" : "site visit"} · {nextEvent.get(p.projectId)!.title} · {new Date(nextEvent.get(p.projectId)!.startsAt).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: tz })}
                        </div>
                      )}
                    </div>
                  ))}
              </div>
            </Section>
          )}

          <MyWorkUpcoming firmId={firmId} meId={meId} tz={tz} today={today} flags={flags} tasks={myTasks} summary={summary} firmSlug={firmSlug} onOpenTask={setOpenTaskId} events={upcomingEvents} />
        </div>
      </aside>
      {openTaskId && <TaskDrawer taskId={openTaskId} onClose={() => setOpenTaskId(null)} readonly />}
    </>
  );
}
