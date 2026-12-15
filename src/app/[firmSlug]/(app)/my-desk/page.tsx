"use client";
/**
 * My Desk — the Team Lead's own page: what is waiting on me, my own tasks, and the projects I lead or belong to.
 * Team Lead only (every other role is sent to the dashboard; the API also answers 403). Numbers come from GET /api/v1/lead/overview
 * (server side, same authority rules as the screens each row links to); "My tasks" re-uses the Tasks list the page already caches and
 * the pure grouping in src/lib/my-work.ts, filtered to assigneeId = me.
 */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ChevronRight, ClipboardCheck, CalendarOff, Clock4, FileClock, AlertTriangle, UserX, FolderKanban, CheckCircle2 } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { useTasks } from "@/hooks/useTasks";
import { useProjects } from "@/hooks/useProjects";
import { useLeadOverview } from "@/hooks/useLeadOverview";
import { MyWorkday } from "@/components/my-desk/MyWorkday";
import { useEvents } from "@/hooks/useEvents";
import { useLeaveRequests } from "@/hooks/useLeave";
import { useHolidays } from "@/hooks/useHolidays";
import { splitEvents, teamLeave, holidaysAhead, groupByDate, type LeaveInput } from "@/lib/lead-schedule";
import { getTodayInTimezone, getDateInTimezone } from "@/lib/timezone";
import { projectTasksHref } from "@/lib/project-links";
import { formatWaiting } from "@/lib/task-utils";
import { groupPendingTasks, pickNextUp, PENDING_GROUP_LABEL, type MyWorkTask, type PendingGroupId } from "@/lib/my-work";

const TaskDrawer = dynamic(() => import("@/components/drawers/TaskDrawer").then((m) => m.TaskDrawer), { ssr: false });

const C = { card: "#111111", border: "#2B2B2B", text: "#F5F2EB", muted: "#8C877D", sub: "#CFCAC4", green: "#6FDC95", warn: "#FF9A8F", amber: "#D9A15B", blue: "#7DD3FC" };
const GROUP_COLOR: Record<PendingGroupId, string> = { overdue: C.warn, due_today: C.amber, rework: C.amber, blocked: C.warn, due_week: C.sub, in_progress: C.blue, in_review: C.muted, not_started: C.muted };
const OPEN_BY_DEFAULT: PendingGroupId[] = ["overdue", "due_today", "rework", "blocked"];

type TabId = "overview" | "tasks" | "projects" | "team" | "schedule";
const TABS: Array<{ id: TabId; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "tasks", label: "My Tasks" },
  { id: "projects", label: "My Projects" },
  { id: "team", label: "My Team" },
  { id: "schedule", label: "Schedule" },
];
const TAB_IDS = TABS.map((t) => t.id) as string[];
/** How far ahead the Schedule tab looks. */
const SCHEDULE_DAYS = 14;
const STATE_COLOR: Record<string, string> = { present: C.green, late: C.amber, leave: C.blue, absent: C.warn, off: C.muted };
const fmtDay = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

const dueLabel = (due: string | null | undefined, tz: string, today: string) => {
  if (!due) return "";
  const d = getDateInTimezone(due, tz);
  if (!d) return "";
  if (d === today) return "due today";
  return "due " + new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
};
const shortDate = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

function Tile({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 10, padding: "12px 14px", minWidth: 110, flex: "1 1 110px" }}>
      <div className="staff-label-caps" style={{ color: C.muted }}>{label}</div>
      <div className="staff-mono" style={{ fontSize: 24, color: value > 0 && tone ? tone : C.text, marginTop: 4 }}>{value}</div>
    </div>
  );
}

function AttentionRow({ href, icon, label, count, tone, children, testId }: { href: string; icon: React.ReactNode; label: string; count: number; tone?: string; children?: React.ReactNode; testId: string }) {
  return (
    <div data-testid={testId} style={{ borderBottom: `1px solid ${C.border}`, padding: "12px 0" }}>
      <Link href={href} style={{ display: "flex", alignItems: "center", gap: 10, textDecoration: "none", color: C.text }}>
        <span style={{ color: count > 0 ? tone ?? C.amber : C.muted, display: "inline-flex" }}>{icon}</span>
        <span style={{ fontSize: 14, flex: 1 }}>{label}</span>
        <span className="staff-mono" data-testid={`${testId}-count`} style={{ fontSize: 14, color: count > 0 ? tone ?? C.amber : C.muted }}>{count}</span>
        <ChevronRight size={14} color={C.muted} />
      </Link>
      {count > 0 && children ? <div style={{ paddingLeft: 28, marginTop: 6, display: "flex", flexDirection: "column", gap: 3 }}>{children}</div> : null}
    </div>
  );
}

export default function MyDeskPage() {
  const params = useParams<{ firmSlug: string }>();
  const firmSlug = params?.firmSlug ?? "";
  const router = useRouter();
  const searchParams = useSearchParams();
  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const firmId = firm?.id ?? "";
  const isLead = user?.role === "team_lead";
  const tz = firm?.timezone || "Asia/Kolkata";

  const tabParam = searchParams?.get("tab");
  const tab: TabId = tabParam && TAB_IDS.includes(tabParam) ? (tabParam as TabId) : "overview";
  const setTab = (next: TabId) => {
    const p = new URLSearchParams(searchParams?.toString() ?? "");
    if (next === "overview") p.delete("tab"); else p.set("tab", next);
    const qs = p.toString();
    router.replace(`/${firmSlug}/my-desk${qs ? `?${qs}` : ""}`, { scroll: false });
  };

  // Not a Team Lead: nothing to show here.
  useEffect(() => {
    if (user && !isLead) router.replace(`/${firmSlug}/dashboard`);
  }, [user, isLead, router, firmSlug]);

  const { data: overview, isLoading, isError } = useLeadOverview(firmId, isLead);
  const { data: rawTasks, isLoading: tasksLoading } = useTasks(firmId, { enabled: isLead && !!firmId });
  const { data: allProjects = [] } = useProjects(firmId);
  const projectNameById = useMemo(() => new Map(allProjects.map((p) => [p.id, p.name])), [allProjects]);

  const meId = user?.id ?? "";
  const today = useMemo(() => getTodayInTimezone(tz), [tz]);
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  // The list holds my scope; "mine" is strictly assigneeId = me.
  const myTasks: MyWorkTask[] = useMemo(
    () =>
      ((rawTasks ?? []) as unknown as Array<MyWorkTask & { assigneeId?: string | null; project?: { id: string; name: string } | null }>)
        .filter((t) => t.assigneeId === meId)
        .map((t) => {
          const projectId = t.projectId ?? t.project?.id ?? null;
          return { ...t, projectId, projectName: t.projectName ?? t.project?.name ?? (projectId ? projectNameById.get(projectId) ?? null : null) };
        }),
    [rawTasks, meId, projectNameById]
  );
  const groups = useMemo(() => groupPendingTasks(myTasks, tz, today), [myTasks, tz, today]);
  const nextUp = useMemo(() => pickNextUp(myTasks, tz, today, null), [myTasks, tz, today]);

  // Schedule: the existing role-scoped endpoints (a Team Lead already only gets their own projects' meetings / visits and the leave they may see).
  const flags = firm?.enabledFeatures ?? [];
  const meetingsOn = flags.includes("MEETINGS"), visitsOn = flags.includes("SITE_REPORTS"), leaveOn = flags.includes("STAFF");
  const { data: meetings } = useEvents("meeting", firmId, undefined, isLead && meetingsOn);
  const { data: visits } = useEvents("siteVisit", firmId, undefined, isLead && visitsOn);
  const { data: leaveData } = useLeaveRequests(isLead && leaveOn ? firmId : "");
  const { data: holidayData } = useHolidays(firmId);
  const [nowMs] = useState(() => Date.now());
  const schedule = useMemo(() => {
    const events = [
      ...(meetingsOn && meetings ? meetings.map((e) => ({ kind: "meeting" as const, e })) : []),
      ...(visitsOn && visits ? visits.map((e) => ({ kind: "siteVisit" as const, e })) : []),
    ];
    const { needsAction, upcoming } = splitEvents(events, nowMs, SCHEDULE_DAYS);
    return {
      needsAction,
      upcoming,
      leave: leaveOn && leaveData ? teamLeave(leaveData as LeaveInput[], meId, today, SCHEDULE_DAYS) : [],
      holidays: holidayData?.holidays ? holidaysAhead(holidayData.holidays, today, SCHEDULE_DAYS) : [],
    };
  }, [meetings, visits, leaveData, holidayData, meetingsOn, visitsOn, leaveOn, nowMs, meId, today]);

  if (!user || !firm || !isLead) {
    return <div style={{ padding: 40, background: "#080808", minHeight: "100vh" }}><div style={{ height: 120, background: "rgba(255,255,255,0.04)", borderRadius: 10 }} /></div>;
  }

  const a = overview?.attention;
  const mine = overview?.mine;
  const waitingTotal = a
    ? a.taskReviews.count + (a.corrections?.count ?? 0) + (a.leave?.count ?? 0) + (a.clientRevisions ? a.clientRevisions.needsAssignment + a.clientRevisions.awaitingReview + a.clientRevisions.returned : 0)
    : 0;
  const approvalsHref = `/${firmSlug}/tasks?section=approvals`;
  const workloadHref = `/${firmSlug}/tasks?section=workload`;

  const taskRow = (t: MyWorkTask, tone: string) => (
    <div key={t.id} data-testid="mydesk-task" style={{ display: "flex", flexDirection: "column", gap: 2, padding: "8px 0", borderBottom: `1px solid ${C.border}` }}>
      <button type="button" onClick={() => setOpenTaskId(t.id)} style={{ all: "unset", cursor: "pointer", color: C.text, fontSize: 13.5, lineHeight: 1.3 }} title="Open task">{t.title}</button>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 10px", fontSize: 11.5, color: C.muted }}>
        {t.projectName && (projectTasksHref(firmSlug, t.projectId) ? <Link href={projectTasksHref(firmSlug, t.projectId)!} style={{ color: C.sub, textDecoration: "none" }}>{t.projectName}</Link> : <span>{t.projectName}</span>)}
        {t.dueDate && <span style={{ color: tone }}>{dueLabel(t.dueDate, tz, today)}</span>}
        {t.priority === "high" && <span style={{ color: C.amber }}>high priority</span>}
      </div>
    </div>
  );

  return (
    <div style={{ position: "relative", minHeight: "100%", background: "#080808", color: "#FFFFFF", fontFamily: "var(--font-sans)", overflow: "hidden" }}>
      <div aria-hidden="true" className="obsidian-glow" />
      <div style={{ position: "relative", zIndex: 1, padding: "24px 32px 48px 32px", maxWidth: 1100, margin: "0 auto", display: "flex", flexDirection: "column", gap: 20 }}>
        <div>
          <h1 style={{ fontSize: 26, fontWeight: 500, margin: "0 0 4px", letterSpacing: "-0.01em" }}>My Desk</h1>
          <p style={{ margin: 0, color: C.sub, fontSize: 13 }}>What is waiting on you · your own tasks · the projects you lead</p>
        </div>

        {/* Section tabs: same underline style as the project and Tasks pages */}
        <div role="tablist" aria-label="My Desk sections" style={{ display: "flex", gap: 4, flexWrap: "wrap", borderBottom: "1px solid #232323" }}>
          {TABS.map(({ id, label }) => {
            const on = tab === id;
            // amber badge = something needs you (Overview: things waiting; Schedule: meetings / visits to close out)
            const badge = id === "overview" ? waitingTotal : id === "tasks" ? (mine?.active ?? 0) : id === "projects" ? (overview?.projects.length ?? 0) : id === "team" ? (overview?.people.total ?? 0) : schedule.needsAction.length;
            const urgent = id === "overview" || id === "schedule";
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={on}
                data-testid={`mydesk-tab-${id}`}
                onClick={() => setTab(id)}
                style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 16px", cursor: "pointer", fontSize: 14, fontWeight: on ? 500 : 400, whiteSpace: "nowrap", color: on ? "#FFFFFF" : "#8c8c8c", background: "none", border: 0, borderBottom: `2px solid ${on ? "#4f9a72" : "transparent"}`, transition: "all 0.15s ease" }}
              >
                {label}
                {badge > 0 && (
                  <span className="staff-mono" style={{ fontSize: 11, padding: "1px 7px", borderRadius: 99, color: urgent ? "#FFC38A" : "#CFCAC4", background: urgent ? "rgba(255, 195, 138, 0.14)" : "rgba(255,255,255,0.08)" }}>{badge}</span>
                )}
              </button>
            );
          })}
        </div>

        {isError && <div style={{ fontSize: 13, color: C.warn }}>Could not load My Desk. Refresh to try again.</div>}

        {/* ─── OVERVIEW ─── */}
        {tab === "overview" && (
          <>
            <MyWorkday firmSlug={firmSlug} />
            <div data-testid="mydesk-mine" style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <Tile label="My active" value={mine?.active ?? 0} />
              <Tile label="Overdue" value={mine?.overdue ?? 0} tone={C.warn} />
              <Tile label="Due today" value={mine?.dueToday ?? 0} tone={C.amber} />
              <Tile label="This week" value={mine?.dueThisWeek ?? 0} />
              <Tile label="Sent back" value={mine?.rework ?? 0} tone={C.amber} />
              <Tile label="Done" value={mine?.completed ?? 0} tone={C.green} />
            </div>

            <section style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 12, padding: "6px 18px 8px" }}>
              <div className="staff-label-caps" style={{ color: C.muted, padding: "12px 0 4px" }}>Waiting on you</div>
              {isLoading || !a ? (
                <div style={{ fontSize: 12, color: C.muted, padding: "10px 0" }}>Loading…</div>
              ) : (
                <>
                  <AttentionRow testId="mydesk-reviews" href={approvalsHref} icon={<ClipboardCheck size={16} />} label="Tasks to review" count={a.taskReviews.count}>
                    {a.taskReviews.items.map((i) => (
                      <button key={i.id} type="button" onClick={() => setOpenTaskId(i.id)} style={{ all: "unset", cursor: "pointer", fontSize: 12, color: C.sub }}>
                        {i.title}
                        <span style={{ color: C.muted }}>{i.assigneeName ? ` · ${i.assigneeName}` : ""}{i.projectName ? ` · ${i.projectName}` : ""}{i.waitingSeconds !== null ? ` · waiting ${formatWaiting(i.waitingSeconds)}` : ""}</span>
                      </button>
                    ))}
                  </AttentionRow>
                  {a.corrections && (
                    <AttentionRow testId="mydesk-corrections" href={`/${firmSlug}/attendance`} icon={<Clock4 size={16} />} label="Attendance corrections to review" count={a.corrections.count} />
                  )}
                  {a.leave && (
                    <AttentionRow testId="mydesk-leave" href={`/${firmSlug}/leave`} icon={<CalendarOff size={16} />} label="Leave requests to decide" count={a.leave.count}>
                      {a.leave.items.map((l) => (
                        <span key={l.id} style={{ fontSize: 12, color: C.sub }}>{l.userName}<span style={{ color: C.muted }}> · {shortDate(l.startDate)}{l.endDate !== l.startDate ? ` – ${shortDate(l.endDate)}` : ""}</span></span>
                      ))}
                    </AttentionRow>
                  )}
                  {a.clientRevisions && (
                    <AttentionRow
                      testId="mydesk-client-revisions"
                      href={approvalsHref}
                      icon={<FileClock size={16} />}
                      label="Client revisions needing action"
                      count={a.clientRevisions.needsAssignment + a.clientRevisions.awaitingReview + a.clientRevisions.returned}
                    >
                      {a.clientRevisions.needsAssignment > 0 && <span style={{ fontSize: 12, color: C.sub }}>{a.clientRevisions.needsAssignment} to assign</span>}
                      {a.clientRevisions.awaitingReview > 0 && <span style={{ fontSize: 12, color: C.sub }}>{a.clientRevisions.awaitingReview} awaiting your review</span>}
                      {a.clientRevisions.returned > 0 && <span style={{ fontSize: 12, color: C.sub }}>{a.clientRevisions.returned} returned to staff</span>}
                    </AttentionRow>
                  )}
                  <AttentionRow testId="mydesk-team-overdue" href={workloadHref} icon={<AlertTriangle size={16} />} label="Overdue tasks in your team" count={a.teamOverdue} tone={C.warn} />
                  <AttentionRow testId="mydesk-team-blocked" href={workloadHref} icon={<AlertTriangle size={16} />} label="Blocked tasks in your team" count={a.teamBlocked} tone={C.warn} />
                  <AttentionRow testId="mydesk-unassigned" href={`/${firmSlug}/tasks`} icon={<UserX size={16} />} label="Open tasks with nobody assigned" count={a.unassigned} />
                  {waitingTotal === 0 && a.teamOverdue === 0 && a.teamBlocked === 0 && a.unassigned === 0 && (
                    <div data-testid="mydesk-clear" style={{ fontSize: 13, color: C.green, padding: "12px 0", display: "flex", alignItems: "center", gap: 8 }}><CheckCircle2 size={15} /> Nothing is waiting on you.</div>
                  )}
                </>
              )}
            </section>

            <section>
              <div className="staff-label-caps" style={{ color: C.muted, marginBottom: 8 }}>Next up</div>
              {tasksLoading ? <div style={{ fontSize: 12, color: C.muted }}>Loading…</div> : nextUp ? (
                <div style={{ background: "#16241C", border: "1px solid #2F7556", borderRadius: 10, padding: "10px 12px" }}>
                  <button type="button" data-testid="mydesk-nextup" onClick={() => setOpenTaskId(nextUp.id)} style={{ all: "unset", cursor: "pointer", color: C.text, fontSize: 14, fontWeight: 500 }}>{nextUp.title}</button>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 10px", fontSize: 11.5, color: C.sub, marginTop: 3 }}>
                    {nextUp.projectName && <span>{nextUp.projectName}</span>}
                    {nextUp.dueDate && <span>{dueLabel(nextUp.dueDate, tz, today)}</span>}
                    {nextUp.priority === "high" && <span style={{ color: C.amber }}>high priority</span>}
                  </div>
                </div>
              ) : <div style={{ fontSize: 12, color: C.muted }}>Nothing of yours is waiting to be started.</div>}
            </section>
          </>
        )}

        {/* ─── MY TASKS ─── */}
        {tab === "tasks" && (
          <section data-testid="mydesk-tasks">
            {tasksLoading ? <div style={{ fontSize: 12, color: C.muted }}>Loading…</div> : groups.length === 0 ? (
              <div data-testid="mydesk-tasks-empty" style={{ fontSize: 13, color: C.muted }}>No tasks assigned to you. Tasks of your team are on the <Link href={`/${firmSlug}/tasks`} style={{ color: C.sub }}>Tasks page</Link>.</div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {groups.map((g) => {
                  const open = collapsed[g.id] === undefined ? OPEN_BY_DEFAULT.includes(g.id) : !collapsed[g.id];
                  return (
                    <div key={g.id} data-testid={`mydesk-group-${g.id}`} style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 10, padding: "6px 14px" }}>
                      <button type="button" onClick={() => setCollapsed((c) => ({ ...c, [g.id]: open }))} aria-expanded={open}
                        style={{ all: "unset", cursor: "pointer", display: "flex", alignItems: "center", gap: 6, width: "100%", fontSize: 13, color: GROUP_COLOR[g.id], padding: "8px 0" }}>
                        <ChevronRight size={14} style={{ transform: open ? "rotate(90deg)" : "none", transition: "transform 120ms" }} />
                        {PENDING_GROUP_LABEL[g.id]}
                        <span data-testid={`mydesk-count-${g.id}`} className="staff-mono" style={{ marginLeft: "auto", color: C.muted }}>{g.tasks.length}</span>
                      </button>
                      {open && <div style={{ paddingLeft: 20, paddingBottom: 6 }}>{g.tasks.map((t) => taskRow(t, GROUP_COLOR[g.id]))}</div>}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* ─── MY PROJECTS ─── */}
        {tab === "projects" && (
          <section data-testid="mydesk-projects" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 12 }}>
            {isLoading ? <div style={{ fontSize: 12, color: C.muted }}>Loading…</div> : (overview?.projects.length ?? 0) === 0 ? (
              <div style={{ fontSize: 13, color: C.muted }}>You do not lead or belong to any active project yet.</div>
            ) : overview!.projects.map((p) => (
              <Link key={p.id} href={projectTasksHref(firmSlug, p.id) ?? "#"} data-testid="mydesk-project" style={{ textDecoration: "none", color: C.text, background: C.card, border: `1px solid ${p.atRisk ? "rgba(255,154,143,0.35)" : C.border}`, borderRadius: 12, padding: "12px 14px", display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}>
                  <span style={{ fontSize: 14 }}><FolderKanban size={13} style={{ verticalAlign: "-2px", marginRight: 6, color: C.muted }} />{p.name}</span>
                  <span style={{ fontSize: 10.5, color: p.role === "lead" ? C.green : C.muted }}>{p.role === "lead" ? "You lead" : "Member"}</span>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 12px", fontSize: 12, color: C.sub }}>
                  <span data-testid="mydesk-project-open">{p.open} open · {p.completed} done</span>
                  {p.overdue > 0 && <span style={{ color: C.warn }}>{p.overdue} overdue</span>}
                  {p.blocked > 0 && <span style={{ color: C.warn }}>{p.blocked} blocked</span>}
                  {p.inReview > 0 && <span style={{ color: C.amber }}>{p.inReview} in review</span>}
                  {p.unassigned > 0 && <span style={{ color: C.muted }}>{p.unassigned} unassigned</span>}
                  {p.status === "on_hold" && <span style={{ color: C.amber }}>on hold</span>}
                </div>
              </Link>
            ))}
          </section>
        )}

        {/* ─── MY TEAM ─── */}
        {tab === "team" && (
          <section data-testid="mydesk-team" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {isLoading || !overview ? <div style={{ fontSize: 12, color: C.muted }}>Loading…</div> : overview.people.total === 0 ? (
              <div data-testid="mydesk-team-empty" style={{ fontSize: 13, color: C.muted }}>No one else is on the projects you lead or belong to yet.</div>
            ) : (
              <>
                <div data-testid="mydesk-team-summary" style={{ fontSize: 12.5, color: C.sub }}>
                  {overview.people.total} {overview.people.total === 1 ? "person" : "people"} on your projects
                  {overview.people.attendanceOn ? (overview.people.nonWorkingDay ? " · today is a non-working day" : ` · ${overview.people.present} present today`) : ""}
                  <span style={{ color: C.muted }}> · task numbers cover your projects only</span>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 12 }}>
                  {overview.people.rows.map((p) => (
                    <Link key={p.userId} href={`/${firmSlug}/staff/${p.userId}`} data-testid="mydesk-person" style={{ textDecoration: "none", color: C.text, background: C.card, border: `1px solid ${p.overdue > 0 ? "rgba(255,154,143,0.35)" : C.border}`, borderRadius: 12, padding: "12px 14px", display: "flex", flexDirection: "column", gap: 6 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}>
                        <span style={{ fontSize: 14 }}>{p.name}{p.designation ? <span style={{ fontSize: 11, color: C.muted }}> · {p.designation}</span> : null}</span>
                        {p.state && <span data-testid="mydesk-person-state" style={{ fontSize: 11, color: STATE_COLOR[p.state] ?? C.muted, whiteSpace: "nowrap" }}>● {p.label}</span>}
                      </div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 12px", fontSize: 12, color: C.sub }}>
                        <span data-testid="mydesk-person-open">{p.open} open</span>
                        {p.overdue > 0 && <span style={{ color: C.warn }}>{p.overdue} overdue</span>}
                        {p.blocked > 0 && <span style={{ color: C.warn }}>{p.blocked} blocked</span>}
                        {p.inReview > 0 && <span style={{ color: C.amber }}>{p.inReview} in review</span>}
                      </div>
                      {p.projects.length > 0 && (
                        <div style={{ fontSize: 11, color: C.muted }}>{p.projects.join(" · ")}{p.projectCount > p.projects.length ? ` · +${p.projectCount - p.projects.length} more` : ""}</div>
                      )}
                    </Link>
                  ))}
                </div>
              </>
            )}
          </section>
        )}

        {/* ─── SCHEDULE ─── */}
        {tab === "schedule" && (() => {
          const eventRow = (e: (typeof schedule.upcoming)[number]) => (
            <Link key={e.kind + e.id} href={`/${firmSlug}/projects/${encodeURIComponent(e.projectId)}?tab=${e.kind === "meeting" ? "meetings" : "site-visits"}`} data-testid="mydesk-event" style={{ textDecoration: "none", color: C.text, fontSize: 13, display: "block", padding: "6px 0" }}>
              <span style={{ fontSize: 10.5, color: C.muted, marginRight: 6 }}>{e.kind === "meeting" ? "Meeting" : "Site visit"}</span>{e.title || "(untitled)"}
              <div style={{ fontSize: 11, color: C.muted }}>{e.time}{e.projectName ? ` · ${e.projectName}` : ""}</div>
            </Link>
          );
          const nothing = schedule.upcoming.length === 0 && schedule.needsAction.length === 0 && schedule.leave.length === 0 && schedule.holidays.length === 0;
          const box = { background: C.card, border: `1px solid ${C.border}`, borderRadius: 12, padding: "6px 16px 10px" } as const;
          return (
            <section data-testid="mydesk-schedule" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              {!meetingsOn && !visitsOn && <div style={{ fontSize: 12, color: C.muted }}>Meetings and site visits are not enabled for this firm.</div>}
              {schedule.needsAction.length > 0 && (
                <div data-testid="mydesk-needs-action" style={{ ...box, borderColor: "rgba(217,161,91,0.4)" }}>
                  <div className="staff-label-caps" style={{ color: C.amber, padding: "10px 0 2px" }}>Needs closing out · {schedule.needsAction.length}</div>
                  <div style={{ fontSize: 11.5, color: C.muted, marginBottom: 4 }}>The time has passed but they are still scheduled: mark each as held or cancelled.</div>
                  {schedule.needsAction.map((e) => (
                    <div key={e.kind + e.id}>{eventRow(e)}<div style={{ fontSize: 11, color: C.amber, marginTop: -4, paddingBottom: 4 }}>{fmtDay(e.date)}</div></div>
                  ))}
                </div>
              )}
              {(meetingsOn || visitsOn) && (
                <div data-testid="mydesk-upcoming" style={box}>
                  <div className="staff-label-caps" style={{ color: C.muted, padding: "10px 0 2px" }}>Next {SCHEDULE_DAYS} days · meetings and site visits</div>
                  {schedule.upcoming.length === 0 ? <div style={{ fontSize: 12.5, color: C.muted, padding: "8px 0" }}>None scheduled.</div> : groupByDate(schedule.upcoming).map((g) => (
                    <div key={g.date} style={{ borderTop: `1px solid ${C.border}`, marginTop: 6, paddingTop: 6 }}>
                      <div style={{ fontSize: 11.5, color: C.sub }}>{g.date === today ? "Today" : fmtDay(g.date)}</div>
                      {g.items.map(eventRow)}
                    </div>
                  ))}
                </div>
              )}
              {leaveOn && (
                <div data-testid="mydesk-team-leave" style={box}>
                  <div className="staff-label-caps" style={{ color: C.muted, padding: "10px 0 6px" }}>Team leave · next {SCHEDULE_DAYS} days</div>
                  {schedule.leave.length === 0 ? <div style={{ fontSize: 12.5, color: C.muted }}>No approved leave coming up.</div> : schedule.leave.map((l) => (
                    <div key={l.id} data-testid="mydesk-leave-item" style={{ fontSize: 13, color: C.text, padding: "4px 0" }}>
                      {l.userName}<span style={{ color: C.muted, fontSize: 12 }}> · {l.type} · {l.startDate === l.endDate ? fmtDay(l.startDate) : `${fmtDay(l.startDate)} – ${fmtDay(l.endDate)}`}</span>
                      {l.now && <span style={{ color: C.amber, fontSize: 12 }}> · now</span>}
                    </div>
                  ))}
                </div>
              )}
              {schedule.holidays.length > 0 && (
                <div data-testid="mydesk-holidays" style={box}>
                  <div className="staff-label-caps" style={{ color: C.muted, padding: "10px 0 6px" }}>Holidays</div>
                  {schedule.holidays.map((h) => <div key={h.date} style={{ fontSize: 13, color: C.sub, padding: "3px 0" }}>{fmtDay(h.date)} · {h.name}</div>)}
                </div>
              )}
              {nothing && (meetingsOn || visitsOn || leaveOn) && <div data-testid="mydesk-schedule-empty" style={{ fontSize: 12.5, color: C.muted }}>Nothing else is scheduled in the next {SCHEDULE_DAYS} days.</div>}
            </section>
          );
        })()}
      </div>
      {openTaskId && <TaskDrawer taskId={openTaskId} onClose={() => setOpenTaskId(null)} />}
    </div>
  );
}
