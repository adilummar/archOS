"use client";

/**
 * Project Meetings tab (meetings redesign step 2, owner's mockup; docs/MEETINGS_PLAN.md).
 *
 * Tiles (this week, this month, held, open site issues, time in meetings), the next meeting (Open / Join), the meetings list
 * (Upcoming / This week / This month / Held, plus Cancelled when there are any), and on the right the project's open site
 * issues, the open action items (step 3) and the time spent in meetings by type and by person. Every meeting opens in the
 * MeetingDrawer; an action item opens the meeting it was agreed in.
 *
 * Feature off or the Accounts role: the existing EventPanel, which already handles those states.
 */
import { isReadOnlyProject } from "@/lib/project-usage";
import React, { useMemo, useState } from "react";
import { format, parseISO } from "date-fns";
import { CalendarDays, Plus, Video } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { useProjects } from "@/hooks/useProjects";
import { useActionItems, useEvents, useMeetingMinutesMutations, useSiteIssues, type ActionItemRecord, type EventRecord } from "@/hooks/useEvents";
import { toast } from "@/lib/store/toast.store";
import { isItemOverdue } from "@/components/meetings/ActionItems";
import { EventPanel } from "@/components/events/EventPanel";
import { C, MODE_LABEL, type Person } from "@/components/events/EventDialogs";
import { MeetingDrawer } from "@/components/meetings/MeetingDrawer";
import { PRIORITY_COLOR, PRIORITY_LABEL, isOverdue, sortIssues } from "@/components/site-visits/SiteIssues";
import { getTodayInTimezone } from "@/lib/timezone";
import { isHttpUrl } from "@/lib/safe-link";
import { agendaSummary, hm, inRange, meetingStats, rangesFor, startsIn, timeRange } from "@/lib/meeting-stats";
import type { Project } from "@/lib/store/types";

interface MeetingsTabProps {
  project: Project;
  /** Switches the project page to its Site Visits tab ("View all" site issues). */
  onShowSiteVisits?: () => void;
}

type Filter = "upcoming" | "week" | "month" | "held" | "cancelled";

const card: React.CSSProperties = { background: C.bg, border: `1px solid ${C.line}`, borderRadius: 12, padding: 16 };
const pill = (color: string): React.CSSProperties => ({ display: "inline-flex", alignItems: "center", padding: "2px 9px", borderRadius: 99, fontSize: 11, fontWeight: 600, color, border: `1px solid ${color}55`, background: `${color}18`, whiteSpace: "nowrap" });
const smallBtn = (primary = false): React.CSSProperties => ({ minHeight: 32, padding: "0 14px", borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: "pointer", border: primary ? 0 : `1px solid ${C.line}`, background: primary ? C.green : "transparent", color: primary ? "#0B0B0B" : C.text, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6, textDecoration: "none" });
const seg = (on: boolean): React.CSSProperties => ({ padding: "5px 10px", fontSize: 11, borderRadius: 6, border: 0, cursor: "pointer", background: on ? "rgba(111,220,149,0.16)" : "transparent", color: on ? C.green : C.muted, fontWeight: on ? 600 : 400, whiteSpace: "nowrap" });
const fmt = (d: string, f: string) => { try { return format(parseISO(d), f); } catch { return d; } };
const running = (m: EventRecord) => !!m.actualStartAt && !m.actualEndAt;
const STATUS: Record<EventRecord["status"], { color: string; label: string }> = { scheduled: { color: C.blue, label: "Scheduled" }, held: { color: C.green, label: "Held" }, cancelled: { color: C.red, label: "Cancelled" } };

export function MeetingsTab({ project, onShowSiteVisits }: MeetingsTabProps) {
  const firm = useAuthStore((s) => s.firm);
  const user = useAuthStore((s) => s.user);
  const role = user?.role ?? "";
  const featureOn = !!firm?.enabledFeatures?.includes("MEETINGS");
  if (!firm || !user) return null;
  if (!featureOn || role === "accounts") return <EventPanel kind="meeting" projectId={project.id} firmSlug={firm.slug ?? ""} />;
  return <MeetingsOverview projectId={project.id} onShowSiteVisits={onShowSiteVisits} />;
}

function MeetingsOverview({ projectId, onShowSiteVisits }: { projectId: string; onShowSiteVisits?: () => void }) {
  const firm = useAuthStore((s) => s.firm);
  const user = useAuthStore((s) => s.user);
  const firmId = firm?.id ?? "";
  const role = user?.role ?? "";
  const meId = user?.id ?? "";
  const today = getTodayInTimezone(firm?.timezone || "Asia/Kolkata");
  const issuesOn = !!firm?.enabledFeatures?.includes("SITE_REPORTS");
  const meetingsQ = useEvents("meeting", firmId, projectId);
  const issuesQ = useSiteIssues(firmId, projectId, issuesOn);
  const projectsQ = useProjects(firmId);
  const actionsQ = useActionItems(firmId, projectId);
  const minutesMut = useMeetingMinutesMutations();

  const [filter, setFilter] = useState<Filter>("upcoming");
  const [drawer, setDrawer] = useState<{ id?: string } | null>(null);
  const [now] = useState(() => Date.now());

  const project = (projectsQ.data ?? []).find((p) => p.id === projectId);
  const members: Person[] = useMemo(() => {
    const out = new Map<string, string>();
    if (project?.teamLead) out.set(project.teamLead.id, project.teamLead.name);
    for (const sm of project?.staffMembers ?? []) if ((sm.status ?? "active") === "active" && sm.user) out.set(sm.user.id, sm.user.name);
    return Array.from(out, ([id, name]) => ({ id, name }));
  }, [project]);
  // Mirrors the API: Admin; a Team Lead who leads or belongs to the project; staff who belong to it (meetings only).
  const belongs = !!project && (project.teamLead?.id === meId || (project.staffMembers ?? []).some((sm) => (sm.user?.id ?? sm.userId) === meId && (sm.status ?? "active") === "active"));
  const canCreate = !!project && !isReadOnlyProject(project.status) && (role === "admin" || ((role === "team_lead" || role === "staff") && belongs));

  const meetings = useMemo(() => meetingsQ.data ?? [], [meetingsQ.data]);
  const stats = useMemo(() => meetingStats(meetings, today), [meetings, today]);
  const r = rangesFor(today);
  const scheduled = meetings.filter((m) => m.status === "scheduled").sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  // A meeting whose timer is running is in progress, not overdue: it shows as the next meeting.
  const overdue = scheduled.filter((m) => m.overdue && !running(m));
  const next = scheduled.find(running) ?? scheduled.find((m) => !m.overdue);
  const held = meetings.filter((m) => m.status === "held").sort((a, b) => b.startsAt.localeCompare(a.startsAt));
  const cancelled = meetings.filter((m) => m.status === "cancelled").sort((a, b) => b.startsAt.localeCompare(a.startsAt));
  const notCancelledAsc = meetings.filter((m) => m.status !== "cancelled").sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const list: EventRecord[] = {
    upcoming: scheduled,
    week: notCancelledAsc.filter((m) => inRange(m.date, r.weekStart, r.weekEnd)),
    month: notCancelledAsc.filter((m) => inRange(m.date, r.monthStart, r.monthEnd)),
    held,
    cancelled,
  }[filter];

  const issues = useMemo(() => issuesQ.data ?? [], [issuesQ.data]);
  const openIssues = sortIssues(issues.filter((i) => i.status === "open"));
  const resolvedCount = issues.filter((i) => i.status === "resolved").length;
  const overdueIssues = openIssues.filter((i) => isOverdue(i, today)).length;

  // Open action items: overdue first, then by due date (undated last), then oldest first.
  const openActions: ActionItemRecord[] = useMemo(() => (actionsQ.data ?? []).filter((i) => i.status === "open").sort((a, b) =>
    Number(isItemOverdue(b, today)) - Number(isItemOverdue(a, today)) || (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || a.createdAt.localeCompare(b.createdAt)), [actionsQ.data, today]);
  const overdueActions = openActions.filter((i) => isItemOverdue(i, today)).length;
  const drawerMeeting = drawer?.id ? meetings.find((m) => m.id === drawer.id) : undefined;
  const membersOf = () => members;
  const clientNameOf = () => project?.clientName || null;

  if (meetingsQ.isLoading) return <div style={{ ...card, marginTop: 20, color: C.muted }} aria-busy="true">Loading meetings…</div>;
  if (meetingsQ.isError) {
    return (
      <div style={{ ...card, marginTop: 20 }} role="alert">
        <div style={{ color: C.red, fontWeight: 600 }}>Could not load meetings</div>
        <div style={{ color: C.muted, fontSize: 12, margin: "6px 0 12px" }}>{meetingsQ.error instanceof Error ? meetingsQ.error.message : "Unexpected error"}</div>
        <button type="button" style={smallBtn()} onClick={() => meetingsQ.refetch()}>Retry</button>
      </div>
    );
  }

  const tile = (labelText: string, value: React.ReactNode, testId: string, color: string = C.text, sub?: string) => (
    <div style={{ ...card, padding: "12px 14px", minWidth: 0 }} data-testid={testId}>
      <div style={{ fontSize: 12, color: C.muted }}>{labelText}</div>
      <div style={{ fontSize: 22, fontWeight: 600, color, marginTop: 4 }}>{value}</div>
      {sub && <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>{sub}</div>}
    </div>
  );

  const where = (m: EventRecord) => [m.mode ? MODE_LABEL[m.mode] ?? m.mode : null, m.location].filter(Boolean).join(" · ");
  const invited = (m: EventRecord) => m.attendees.length + (m.clientAttending ? 1 : 0) + (m.consultants?.length ?? 0);
  const joinHref = (m: EventRecord) => (isHttpUrl(m.meetingLink) ? m.meetingLink! : null);
  // Join also starts the meeting timer (step 4) on the meeting's day, if nobody started it yet; the link opens either way.
  const onJoin = (m: EventRecord) => {
    if (m.canManage && m.status === "scheduled" && !m.actualStartAt && m.date <= today) {
      minutesMut.timer.mutate({ id: m.id, data: { action: "start" } }, { onSuccess: () => toast("Meeting started: the timer is running", "success") });
    }
  };

  const row = (m: EventRecord) => {
    const st = running(m) ? { color: C.green, label: "In progress" } : m.overdue ? { color: C.amber, label: "Overdue" } : STATUS[m.status];
    return (
      <button key={m.id} type="button" onClick={() => setDrawer({ id: m.id })} data-testid="meeting-row" data-status={m.status}
        style={{ display: "flex", gap: 12, alignItems: "center", textAlign: "left", padding: "10px 6px", border: 0, borderBottom: `1px solid ${C.line}`, background: "transparent", cursor: "pointer", color: C.text, width: "100%", opacity: m.status === "cancelled" ? 0.75 : 1 }}>
        <span style={{ width: 36, flexShrink: 0, textAlign: "center", border: `1px solid ${C.line}`, borderRadius: 8, padding: "4px 0" }}>
          <span style={{ display: "block", fontSize: 15, fontWeight: 600, lineHeight: 1.1 }}>{fmt(m.date, "d")}</span>
          <span style={{ display: "block", fontSize: 9, color: C.muted, textTransform: "uppercase" }}>{fmt(m.date, "MMM")}</span>
        </span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: "block", fontSize: 13, fontWeight: 600, textDecoration: m.status === "cancelled" ? "line-through" : "none", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{m.title}</span>
          <span style={{ display: "block", fontSize: 12, color: C.muted, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {fmt(m.date, "EEE")} {m.time} · {m.durationMinutes} min{where(m) ? ` · ${where(m)}` : ""}{m.meetingTypeName ? ` · ${m.meetingTypeName}` : ""}
          </span>
        </span>
        <span style={pill(st.color)}>{st.label}</span>
      </button>
    );
  };

  const filters: Array<[Filter, string]> = [["upcoming", "Upcoming"], ["week", "This week"], ["month", "This month"], ["held", "Held"], ...(cancelled.length ? [["cancelled", "Cancelled"] as [Filter, string]] : [])];
  const emptyText: Record<Filter, string> = { upcoming: "No upcoming meetings.", week: "No meetings this week.", month: "No meetings this month.", held: "No meeting has been held yet.", cancelled: "No cancelled meetings." };
  const breakdown = (items: Array<{ label: string; minutes: number }>) => items.slice(0, 4).map((x) => `${x.label} ${hm(x.minutes)}`).join(" · ") + (items.length > 4 ? ` · +${items.length - 4} more` : "");

  return (
    <div style={{ marginTop: 20, display: "grid", gap: 16 }} data-testid="meetings-overview">
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 12 }}>
        {tile("This week", stats.thisWeek, "tile-week")}
        {tile("This month", stats.thisMonth, "tile-month")}
        {tile("Held (total)", stats.held, "tile-held")}
        {issuesOn && tile("Open site issues", issuesQ.isLoading ? "…" : openIssues.length, "tile-issues", openIssues.length ? C.red : C.text, overdueIssues ? `${overdueIssues} overdue` : undefined)}
        {tile("Time in meetings", stats.held ? hm(stats.heldMinutes) : "—", "tile-time")}
      </div>

      {overdue.length > 0 && (
        <div style={{ ...card, borderColor: "rgba(255,195,138,0.5)", padding: "10px 14px", fontSize: 12, color: C.amber, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }} data-testid="overdue-meetings">
          <span><b>{overdue.length} meeting{overdue.length > 1 ? "s" : ""} past {overdue.length > 1 ? "their" : "its"} time</b>: open {overdue.length > 1 ? "each" : "it"} to mark held or cancel.</span>
          {overdue.slice(0, 3).map((m) => <button key={m.id} type="button" onClick={() => setDrawer({ id: m.id })} style={{ ...smallBtn(), minHeight: 26, color: C.amber }}>{m.title} · {fmt(m.date, "d MMM")}</button>)}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.75fr) minmax(260px, 1fr)", gap: 16, alignItems: "start" }} className="mt-grid">
        {/* Left column */}
        <div className="m-stack" style={{ display: "grid", gap: 16, minWidth: 0 }}>
          <div style={{ ...card, borderColor: next ? "rgba(111,220,149,0.35)" : C.line, background: next ? "linear-gradient(180deg, rgba(111,220,149,0.07), rgba(20,20,20,1) 70%)" : C.bg }} data-testid="next-meeting">
            {next ? (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                  <span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
                    <span style={pill(C.green)}>Next meeting</span>
                    <span style={{ fontSize: 12, color: C.green }} data-testid="next-countdown">{running(next) ? "in progress" : startsIn(next.startsAt, now)}</span>
                  </span>
                  <span style={{ display: "inline-flex", gap: 8 }}>
                    <button type="button" style={smallBtn()} onClick={() => setDrawer({ id: next.id })} data-testid="next-open">Open</button>
                    {joinHref(next) && <a href={joinHref(next)!} target="_blank" rel="noopener noreferrer" style={smallBtn(true)} data-testid="next-join" onClick={() => onJoin(next)}><Video size={13} /> Join</a>}
                  </span>
                </div>
                <div style={{ fontSize: 18, fontWeight: 600, color: C.text, margin: "10px 0 6px" }}>{next.title}</div>
                <div style={{ fontSize: 12, color: C.muted }}>
                  {fmt(next.date, "EEE d MMM yyyy")} · {timeRange(next.time, next.durationMinutes)}{where(next) ? ` · ${where(next)}` : ""}{invited(next) ? ` · ${invited(next)} invited` : ""}{next.organiserName ? ` · organised by ${next.organiserName}` : ""}
                </div>
                {next.agenda && <div style={{ fontSize: 12, color: C.muted, marginTop: 10 }}>Agenda: {agendaSummary(next.agenda)}</div>}
              </>
            ) : (
              <div style={{ textAlign: "center", color: C.muted, padding: "10px 0" }}>
                <CalendarDays size={26} style={{ opacity: 0.45 }} />
                <div style={{ color: C.text, fontWeight: 600, marginTop: 6 }}>No upcoming meeting</div>
                <div style={{ fontSize: 12, marginTop: 4 }}>{canCreate ? "Schedule the next one with + Schedule." : "Meetings appear here once they are scheduled."}</div>
              </div>
            )}
          </div>

          <div style={card} data-testid="meetings-list">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 8, flexWrap: "wrap" }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: C.text }}>Meetings</div>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", minWidth: 0 }}>
                <div role="tablist" aria-label="Which meetings" style={{ display: "inline-flex", gap: 2, padding: 2, border: `1px solid ${C.line}`, borderRadius: 8, overflowX: "auto", maxWidth: "100%" }}>
                  {filters.map(([f, l]) => <button key={f} type="button" role="tab" aria-selected={filter === f} style={seg(filter === f)} onClick={() => setFilter(f)}>{l}</button>)}
                </div>
                {canCreate && <button type="button" onClick={() => setDrawer({})} style={smallBtn(true)} data-testid="schedule-meeting"><Plus size={14} /> Schedule</button>}
              </div>
            </div>
            {list.length === 0 ? <div style={{ fontSize: 12, color: C.muted, padding: "10px 2px" }}>{emptyText[filter]}</div>
              : <div className="m-stack" style={{ display: "grid" }}>{list.map(row)}</div>}
          </div>
        </div>

        {/* Right column */}
        <div className="m-stack" style={{ display: "grid", gap: 16, minWidth: 0 }}>
          {issuesOn && (
            <div style={card} data-testid="meeting-site-issues">
              <div style={{ fontSize: 14, fontWeight: 600, color: C.text }}>Open site issues</div>
              <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>Marked in site visits</div>
              {issuesQ.isError ? <div role="alert" style={{ fontSize: 12, color: C.red, marginTop: 10 }}>Could not load the issues. <button type="button" style={{ background: "none", border: 0, color: C.green, cursor: "pointer" }} onClick={() => issuesQ.refetch()}>Retry</button></div>
                : issuesQ.isLoading ? <div style={{ fontSize: 12, color: C.muted, marginTop: 10 }}>Loading issues…</div>
                : openIssues.length === 0 ? <div style={{ fontSize: 12, color: C.muted, marginTop: 10 }}>No open site issues.</div>
                : (
                  <div style={{ marginTop: 8 }}>
                    {openIssues.slice(0, 5).map((i) => (
                      <div key={i.id} style={{ display: "flex", gap: 10, padding: "8px 0", borderTop: `1px solid ${C.line}` }} data-testid="meeting-issue">
                        <span aria-hidden style={{ width: 7, height: 7, borderRadius: "50%", background: PRIORITY_COLOR[i.priority], marginTop: 6, flexShrink: 0 }} />
                        <span style={{ minWidth: 0 }}>
                          <span style={{ display: "block", fontSize: 13, color: C.text }}>{i.title}</span>
                          <span style={{ display: "block", fontSize: 11, color: isOverdue(i, today) ? C.amber : C.muted, marginTop: 2 }}>
                            {[i.raisedOnVisitTitle, PRIORITY_LABEL[i.priority], `raised ${format(new Date(i.createdAt), "d MMM")}`, isOverdue(i, today) ? "overdue" : null].filter(Boolean).join(" · ")}
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              <div style={{ fontSize: 12, color: C.muted, marginTop: 8, borderTop: `1px solid ${C.line}`, paddingTop: 8 }}>
                Resolved: {resolvedCount}{openIssues.length > 5 ? ` · ${openIssues.length - 5} more open` : ""}
                {onShowSiteVisits && <> · <button type="button" onClick={onShowSiteVisits} style={{ background: "none", border: 0, padding: 0, color: C.green, cursor: "pointer", fontSize: 12 }} data-testid="issues-view-all">View all</button></>}
              </div>
            </div>
          )}

          <div style={card} data-testid="meeting-actions">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: C.text }}>Open action items</div>
              {openActions.length > 0 && <span style={{ fontSize: 12, color: overdueActions ? C.red : C.muted }} data-testid="actions-count">{openActions.length} open{overdueActions ? ` · ${overdueActions} overdue` : ""}</span>}
            </div>
            <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>Agreed in meetings</div>
            {actionsQ.isError ? <div role="alert" style={{ fontSize: 12, color: C.red, marginTop: 10 }}>Could not load action items. <button type="button" style={{ background: "none", border: 0, color: C.green, cursor: "pointer" }} onClick={() => actionsQ.refetch()}>Retry</button></div>
              : actionsQ.isLoading ? <div style={{ fontSize: 12, color: C.muted, marginTop: 10 }}>Loading…</div>
              : openActions.length === 0 ? <div style={{ fontSize: 12, color: C.muted, marginTop: 10 }}>{(actionsQ.data ?? []).length ? "All action items are done." : "None yet. Add them inside a meeting."}</div>
              : (
                <div style={{ marginTop: 8 }}>
                  {openActions.slice(0, 6).map((i) => {
                    const from = i.meetingId ? meetings.find((x) => x.id === i.meetingId) : undefined;
                    const od = isItemOverdue(i, today);
                    return (
                      <button key={i.id} type="button" onClick={() => from && setDrawer({ id: from.id })} disabled={!from} data-testid="meeting-action"
                        style={{ display: "flex", gap: 10, width: "100%", textAlign: "left", padding: "8px 0", border: 0, borderTop: `1px solid ${C.line}`, background: "transparent", cursor: from ? "pointer" : "default", color: C.text }}>
                        <span aria-hidden style={{ width: 7, height: 7, borderRadius: "50%", background: od ? C.red : C.amber, marginTop: 6, flexShrink: 0 }} />
                        <span style={{ minWidth: 0 }}>
                          <span style={{ display: "block", fontSize: 13, overflowWrap: "anywhere" }}>{i.title}</span>
                          <span style={{ display: "block", fontSize: 11, color: od ? C.red : C.muted, marginTop: 2 }}>
                            {[i.ownerLabel, i.dueDate ? `${od ? "overdue since" : "due"} ${fmt(i.dueDate, "d MMM")}` : null, i.meetingCode ?? i.meetingTitle].filter(Boolean).join(" · ")}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                  {openActions.length > 6 && <div style={{ fontSize: 12, color: C.muted, borderTop: `1px solid ${C.line}`, paddingTop: 8 }}>{openActions.length - 6} more: open a meeting to see them all.</div>}
                </div>
              )}
          </div>

          <div style={card} data-testid="meeting-time">
            <div style={{ fontSize: 14, fontWeight: 600, color: C.text }}>Time spent in meetings</div>
            {stats.held === 0 ? <div style={{ fontSize: 12, color: C.muted, marginTop: 8 }}>No meeting has been held yet.{stats.scheduledThisWeekMinutes ? ` ${hm(stats.scheduledThisWeekMinutes)} scheduled this week.` : ""}</div> : (
              <>
                <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginTop: 8 }}>
                  <span style={{ fontSize: 24, fontWeight: 600, color: C.text }} data-testid="time-total">{hm(stats.heldMinutes)}</span>
                  <span style={{ fontSize: 12, color: C.muted }}>· {stats.held} meeting{stats.held > 1 ? "s" : ""} held</span>
                </div>
                <div style={{ fontSize: 12, color: C.muted, marginTop: 4 }}>
                  Avg {hm(stats.avgHeldMinutes ?? 0)} per meeting{stats.scheduledThisWeekMinutes ? ` · ${hm(stats.scheduledThisWeekMinutes)} scheduled this week` : ""}
                </div>
                {stats.pctOfPlanned !== null && (
                  <div style={{ fontSize: 12, color: stats.pctOfPlanned > 110 ? C.amber : C.muted, marginTop: 4 }} data-testid="time-pct">
                    {stats.pctOfPlanned}% of planned time ({stats.timed} of {stats.held} timed)
                  </div>
                )}
                <div style={{ fontSize: 12, color: C.muted, marginTop: 10, lineHeight: 1.5 }} data-testid="time-by-type"><span style={{ color: C.text }}>By type:</span> {breakdown(stats.byType)}</div>
                {stats.byPerson.length > 0 && <div style={{ fontSize: 12, color: C.muted, marginTop: 4, lineHeight: 1.5 }} data-testid="time-by-person"><span style={{ color: C.text }}>By person:</span> {breakdown(stats.byPerson)}</div>}
                <div style={{ fontSize: 11, color: C.muted, marginTop: 10 }}>Uses the meeting timer where it was used, else the scheduled length.</div>
              </>
            )}
          </div>
        </div>
      </div>

      <style>{`@media (max-width: 900px) { .mt-grid { grid-template-columns: minmax(0, 1fr) !important; } }`}</style>

      <MeetingDrawer open={!!drawer && (!drawer.id || !!drawerMeeting)} onClose={() => setDrawer(null)} projectId={projectId} meeting={drawerMeeting}
        membersOf={membersOf} clientNameOf={clientNameOf} meId={meId} today={today} />
    </div>
  );
}
