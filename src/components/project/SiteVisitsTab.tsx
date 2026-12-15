"use client";

/**
 * Project Site Visits tab (owner's mockup; step 2 adds issues, visit types and real time on site).
 *
 * Summary tiles, the next visit (with Start / write report, Details, Reschedule), upcoming visits (this week / this month / all), the
 * visit history with each held visit's report Filed / Missing, a site-issues card and a site-reports summary. Every visit opens in the
 * SiteVisitDrawer (schedule, edit, report, issues, status). "Time on site" uses each held visit's report arrived / left times and
 * falls back to the planned duration for visits without them (the tile says how many were timed).
 *
 * Feature off or the Accounts role: the existing panels, which already handle those states.
 */
import { isReadOnlyProject } from "@/lib/project-usage";
import React, { useMemo, useState } from "react";
import { addDays, endOfMonth, format, parseISO, startOfMonth, startOfWeek } from "date-fns";
import { CalendarDays, ChevronDown, ChevronUp, Download, Plus } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { useProjects } from "@/hooks/useProjects";
import { useEvents, useSiteIssues, useSiteReports, type EventRecord, type SiteReportRecord } from "@/hooks/useEvents";
import { IssueCard, RaiseIssueDialog, isOverdue, sortIssues } from "@/components/site-visits/SiteIssues";
import { getTodayInTimezone } from "@/lib/timezone";
import { EventPanel } from "@/components/events/EventPanel";
import { LinkedReports, SiteReportsPanel } from "@/components/events/SiteReportsPanel";
import { C, RescheduleDialog, type Person } from "@/components/events/EventDialogs";
import { useEventMutations } from "@/hooks/useEvents";
import { toast } from "@/lib/store/toast.store";
import { SiteVisitDrawer } from "@/components/site-visits/SiteVisitDrawer";
import type { Project } from "@/lib/store/types";

interface SiteVisitsTabProps {
  project: Project;
}

type Range = "week" | "month" | "all";
type DrawerState = { visitId?: string; focus?: "report" } | null;

const card: React.CSSProperties = { background: C.bg, border: `1px solid ${C.line}`, borderRadius: 12, padding: 16 };
const pill = (color: string): React.CSSProperties => ({ display: "inline-flex", alignItems: "center", padding: "2px 9px", borderRadius: 99, fontSize: 11, fontWeight: 600, color, border: `1px solid ${color}55`, background: `${color}18`, whiteSpace: "nowrap" });
const smallBtn = (primary = false): React.CSSProperties => ({ minHeight: 32, padding: "0 14px", borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: "pointer", border: primary ? 0 : `1px solid ${C.line}`, background: primary ? C.green : "transparent", color: primary ? "#0B0B0B" : C.text });
const seg = (on: boolean): React.CSSProperties => ({ padding: "4px 10px", fontSize: 11, borderRadius: 6, border: 0, cursor: "pointer", background: on ? "rgba(111,220,149,0.16)" : "transparent", color: on ? C.green : C.muted, fontWeight: on ? 600 : 400 });

const fmt = (d: string, f: string) => { try { return format(parseISO(d), f); } catch { return d; } };
const hm = (mins: number) => { const h = Math.floor(mins / 60), m = mins % 60; return h && m ? `${h}h ${m}m` : h ? `${h}h` : `${m}m`; };
const teamOf = (v: EventRecord) => {
  const list = v.status === "held" && v.attendees.some((a) => a.attended === true) ? v.attendees.filter((a) => a.attended === true) : v.attendees;
  return list.map((a) => a.name.split(/\s+/)[0]).join(", ") || "—";
};
/** Minutes on site from the visit's first report with arrived and left times, or null. */
function actualMinutes(v: EventRecord, reports: SiteReportRecord[]): number | null {
  const r = reports.find((x) => x.siteVisitId === v.id && x.arrivedTime && x.leftTime);
  if (!r) return null;
  const [ah, am] = r.arrivedTime!.split(":").map(Number), [lh, lm] = r.leftTime!.split(":").map(Number);
  const d = lh * 60 + lm - (ah * 60 + am);
  return d > 0 ? d : null;
}
function countdown(startsAt: string, now: number): string {
  const mins = Math.round((new Date(startsAt).getTime() - now) / 60000);
  if (mins < 60) return `in ${Math.max(mins, 1)} min`;
  if (mins < 24 * 60) return `in ${Math.round(mins / 60)} h`;
  const days = Math.round(mins / (24 * 60));
  return days === 1 ? "tomorrow" : `in ${days} days`;
}

export function SiteVisitsTab({ project }: SiteVisitsTabProps) {
  const firm = useAuthStore((s) => s.firm);
  const user = useAuthStore((s) => s.user);
  const role = user?.role ?? "";
  const featureOn = !!firm?.enabledFeatures?.includes("SITE_REPORTS");
  if (!firm || !user) return null;
  if (!featureOn || role === "accounts") {
    return (
      <div>
        <EventPanel kind="siteVisit" projectId={project.id} firmSlug={firm.slug ?? ""} renderExtra={(visit) => <LinkedReports visit={visit} />} />
        <div style={{ marginTop: 28 }}><SiteReportsPanel projectId={project.id} /></div>
      </div>
    );
  }
  return <SiteVisitsOverview projectId={project.id} />;
}

function SiteVisitsOverview({ projectId }: { projectId: string }) {
  const firm = useAuthStore((s) => s.firm);
  const user = useAuthStore((s) => s.user);
  const firmId = firm?.id ?? "";
  const role = user?.role ?? "";
  const today = getTodayInTimezone(firm?.timezone || "Asia/Kolkata");
  const visitsQ = useEvents("siteVisit", firmId, projectId);
  const reportsQ = useSiteReports(firmId, projectId);
  const issuesQ = useSiteIssues(firmId, projectId);
  const projectsQ = useProjects(firmId);
  const m = useEventMutations("siteVisit");

  const [range, setRange] = useState<Range>("week");
  const [drawer, setDrawer] = useState<DrawerState>(null);
  const [rescheduleId, setRescheduleId] = useState<string | null>(null);
  const [showCancelled, setShowCancelled] = useState(false);
  const [showReports, setShowReports] = useState(false);
  const [issueTab, setIssueTab] = useState<"open" | "resolved">("open");
  const [raising, setRaising] = useState(false);
  const [now] = useState(() => Date.now());

  const project = (projectsQ.data ?? []).find((p) => p.id === projectId);
  const members: Person[] = useMemo(() => {
    const out = new Map<string, string>();
    if (project?.teamLead) out.set(project.teamLead.id, project.teamLead.name);
    for (const sm of project?.staffMembers ?? []) if ((sm.status ?? "active") === "active" && sm.user) out.set(sm.user.id, sm.user.name);
    return Array.from(out, ([id, name]) => ({ id, name }));
  }, [project]);
  // Mirrors the API: Admin, or a Team Lead who leads the project or is an active member of it (lib/lead-scope.ts).
  const leadsIt = !!project && (project.teamLead?.id === user?.id || (project.staffMembers ?? []).some((sm) => (sm.user?.id ?? sm.userId) === user?.id && (sm.status ?? "active") === "active"));
  const canCreate = !!project && !isReadOnlyProject(project.status) && (role === "admin" || (role === "team_lead" && leadsIt));
  const canReport = role === "admin" || role === "team_lead" || role === "staff";

  const visits = useMemo(() => visitsQ.data ?? [], [visitsQ.data]);
  const reports = useMemo(() => reportsQ.data ?? [], [reportsQ.data]);
  const reportCount = useMemo(() => {
    const c = new Map<string, number>();
    for (const r of reports) if (r.siteVisitId) c.set(r.siteVisitId, (c.get(r.siteVisitId) ?? 0) + 1);
    return c;
  }, [reports]);

  // ── Derived lists ─────────────────────────────────────────────────────────────────────────────────────────────────
  const t = parseISO(today);
  const weekStart = format(startOfWeek(t, { weekStartsOn: 1 }), "yyyy-MM-dd");
  const weekEnd = format(addDays(startOfWeek(t, { weekStartsOn: 1 }), 6), "yyyy-MM-dd");
  const monthStart = format(startOfMonth(t), "yyyy-MM-dd");
  const monthEnd = format(endOfMonth(t), "yyyy-MM-dd");
  const inWeek = (d: string) => d >= weekStart && d <= weekEnd;
  const inMonth = (d: string) => d >= monthStart && d <= monthEnd;

  const scheduled = visits.filter((v) => v.status === "scheduled").sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const overdue = scheduled.filter((v) => v.overdue);
  const upcomingAll = scheduled.filter((v) => !v.overdue);
  const next = upcomingAll[0];
  const held = visits.filter((v) => v.status === "held").sort((a, b) => b.startsAt.localeCompare(a.startsAt));
  const cancelled = visits.filter((v) => v.status === "cancelled").sort((a, b) => b.startsAt.localeCompare(a.startsAt));
  const upcoming = upcomingAll.filter((v) => range === "all" || (range === "week" ? inWeek(v.date) : inMonth(v.date)));
  const filed = held.filter((v) => (reportCount.get(v.id) ?? 0) > 0).length;
  const timed = held.map((v) => actualMinutes(v, reports));
  const timedCount = timed.filter((x) => x !== null).length;
  const onSite = held.reduce((s, v, i) => s + (timed[i] ?? v.durationMinutes), 0);
  const issues = useMemo(() => issuesQ.data ?? [], [issuesQ.data]);
  const openIssues = sortIssues(issues.filter((i) => i.status === "open"));
  const solvedIssues = sortIssues(issues.filter((i) => i.status === "resolved"));
  const overdueIssues = openIssues.filter((i) => isOverdue(i, today)).length;
  const lastHeld = held[0];
  const lastIssue = lastHeld ? openIssues.filter((i) => i.raisedOnVisitId === lastHeld.id).length : 0;
  const minutesOf = (v: EventRecord) => actualMinutes(v, reports);

  const visitById = (id?: string) => (id ? visits.find((v) => v.id === id) : undefined);
  const drawerVisit = visitById(drawer?.visitId);
  const rescheduleVisit = visitById(rescheduleId ?? undefined);

  // ── Export (CSV of the history) ──────────────────────────────────────────────────────────────────────────────────
  const exportCsv = () => {
    const rows = [...held, ...(showCancelled ? cancelled : [])];
    const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const lines = [["Number", "Date", "Time", "Visit", "Type", "Status", "Team", "Minutes on site", "Timed", "Report", "Issues raised", "Observations"].map(esc).join(",")];
    for (const v of rows) {
      const mins = minutesOf(v);
      lines.push([v.code ?? "", v.date, v.time, v.purpose ?? "", v.visitTypeName ?? "", v.status, teamOf(v), v.status === "held" ? String(mins ?? v.durationMinutes) : "", v.status === "held" ? (mins !== null ? "arrived/left" : "planned") : "", v.status === "held" ? ((reportCount.get(v.id) ?? 0) > 0 ? "Filed" : "Missing") : "", String(issues.filter((i) => i.raisedOnVisitId === v.id).length), v.observations ?? ""].map(esc).join(","));
    }
    const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `site-visits-${(project?.name ?? "project").replace(/[^\w-]+/g, "-").toLowerCase()}-${today}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (visitsQ.isLoading) return <div style={{ ...card, marginTop: 20, color: C.muted }} aria-busy="true">Loading site visits…</div>;
  if (visitsQ.isError) {
    return (
      <div style={{ ...card, marginTop: 20 }} role="alert">
        <div style={{ color: C.red, fontWeight: 600 }}>Could not load site visits</div>
        <div style={{ color: C.muted, fontSize: 12, margin: "6px 0 12px" }}>{visitsQ.error instanceof Error ? visitsQ.error.message : "Unexpected error"}</div>
        <button type="button" style={smallBtn()} onClick={() => visitsQ.refetch()}>Retry</button>
      </div>
    );
  }

  const tile = (labelText: string, value: React.ReactNode, sub: string, testId: string, title?: string) => (
    <div style={{ ...card, padding: "14px 16px", minWidth: 0 }} data-testid={testId} title={title}>
      <div style={{ fontSize: 11, color: C.muted }}>{labelText}</div>
      <div style={{ fontSize: 22, fontWeight: 600, color: C.text, margin: "6px 0 2px" }}>{value}</div>
      <div style={{ fontSize: 11, color: C.muted }}>{sub}</div>
    </div>
  );

  return (
    <div style={{ marginTop: 20, display: "grid", gap: 16 }} data-testid="site-visits-overview">
      {/* Tiles + actions */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12 }}>
        {tile("This week", visits.filter((v) => v.status !== "cancelled" && inWeek(v.date)).length, "site visits", "tile-week")}
        {tile("This month", visits.filter((v) => v.status === "scheduled" && inMonth(v.date)).length, "scheduled", "tile-month")}
        {tile("Visits done", held.length, "all time", "tile-done")}
        {tile("Time on site", held.length ? hm(onSite) : "—", !held.length ? "total" : timedCount === held.length ? "total" : `${timedCount} of ${held.length} timed, rest planned`, "tile-time", "From the arrived / left times in each held visit's report; visits without them count their planned duration.")}
        {tile("Open issues", openIssues.length, overdueIssues ? `${overdueIssues} overdue` : "to resolve", "tile-issues")}
        <div style={{ display: "grid", gap: 8, alignContent: "stretch" }}>
          {canCreate && <button type="button" onClick={() => setDrawer({})} data-testid="schedule-visit" style={{ ...smallBtn(true), minHeight: 0, height: "100%", fontSize: 13, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6 }}><Plus size={14} /> Schedule site visit</button>}
          {canReport && !!project && !isReadOnlyProject(project.status) && <button type="button" onClick={() => setRaising(true)} data-testid="raise-issue" style={{ ...smallBtn(), minHeight: 0, height: "100%", fontSize: 13, color: C.red, borderColor: "rgba(255,154,143,0.45)" }}>+ Raise issue</button>}
        </div>
      </div>

      {overdue.length > 0 && (
        <div style={{ ...card, borderColor: "rgba(255,195,138,0.5)", padding: "10px 14px", fontSize: 12, color: C.amber, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }} data-testid="overdue-visits">
          <b>{overdue.length} visit{overdue.length > 1 ? "s" : ""} past {overdue.length > 1 ? "their" : "its"} time</b>: mark held or cancel.
          {overdue.slice(0, 3).map((v) => <button key={v.id} type="button" onClick={() => setDrawer({ visitId: v.id })} style={{ ...smallBtn(), minHeight: 26, color: C.amber }}>{v.purpose} · {fmt(v.date, "d MMM")}</button>)}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.7fr) minmax(280px, 1fr)", gap: 16, alignItems: "start" }} className="sv-grid">
        {/* Left column */}
        <div className="m-stack" style={{ display: "grid", gap: 16, minWidth: 0 }}>
          {/* Next visit */}
          <div style={{ ...card, borderColor: next ? "rgba(111,220,149,0.35)" : C.line, background: next ? "linear-gradient(180deg, rgba(111,220,149,0.07), rgba(20,20,20,1) 70%)" : C.bg }} data-testid="next-visit">
            {next ? (
              <>
                <div style={{ fontSize: 11, color: C.muted, letterSpacing: "0.04em" }}>NEXT SITE VISIT · {countdown(next.startsAt, now)}</div>
                <div style={{ fontSize: 18, fontWeight: 600, color: C.text, margin: "6px 0 4px" }}>{next.purpose}</div>
                <div style={{ fontSize: 12, color: C.muted }}>{fmt(next.date, "EEE d MMM yyyy")} · {next.time} · {next.durationMinutes} min{next.attendees.length ? ` · ${teamOf(next)}` : ""}{next.location ? ` · ${next.location}` : ""}</div>
                {lastIssue > 0 && <div style={{ marginTop: 10 }}><span style={pill(C.red)} data-testid="next-recheck">{lastIssue} open issue{lastIssue > 1 ? "s" : ""} from last visit to re-check</span></div>}
                <div style={{ display: "flex", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
                  {canReport && <button type="button" style={smallBtn(true)} onClick={() => setDrawer({ visitId: next.id, focus: "report" })} data-testid="next-write-report">Start / write report</button>}
                  <button type="button" style={smallBtn()} onClick={() => setDrawer({ visitId: next.id })}>Details</button>
                  {next.canManage && <button type="button" style={smallBtn()} onClick={() => setRescheduleId(next.id)}>Reschedule</button>}
                </div>
              </>
            ) : (
              <div style={{ textAlign: "center", color: C.muted, padding: "10px 0" }}>
                <CalendarDays size={26} style={{ opacity: 0.45 }} />
                <div style={{ color: C.text, fontWeight: 600, marginTop: 6 }}>No upcoming site visit</div>
                <div style={{ fontSize: 12, marginTop: 4 }}>{canCreate ? "Schedule the next one with the button above." : "Visits appear here once your team lead schedules them."}</div>
              </div>
            )}
          </div>

          {/* Upcoming */}
          <div style={card} data-testid="upcoming-visits">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: C.text }}>Upcoming site visits</div>
              <div role="tablist" aria-label="Upcoming range" style={{ display: "inline-flex", gap: 2, padding: 2, border: `1px solid ${C.line}`, borderRadius: 8 }}>
                {(["week", "month", "all"] as Range[]).map((r) => <button key={r} type="button" role="tab" aria-selected={range === r} style={seg(range === r)} onClick={() => setRange(r)}>{r === "week" ? "This week" : r === "month" ? "This month" : "All"}</button>)}
              </div>
            </div>
            {upcoming.length === 0 ? <div style={{ fontSize: 12, color: C.muted, padding: "10px 2px" }}>No visits {range === "week" ? "this week" : range === "month" ? "this month" : "scheduled"}.</div> : (
              <div style={{ display: "grid", gap: 8 }}>
                {upcoming.map((v) => (
                  <button key={v.id} type="button" onClick={() => setDrawer({ visitId: v.id })} data-testid="upcoming-row"
                    style={{ display: "flex", gap: 14, alignItems: "center", textAlign: "left", padding: "10px 12px", borderRadius: 10, border: `1px solid ${C.line}`, background: "transparent", cursor: "pointer", color: C.text }}>
                    <span style={{ width: 44, textAlign: "center", flexShrink: 0 }}>
                      <span style={{ display: "block", fontSize: 10, color: C.muted, textTransform: "uppercase" }}>{fmt(v.date, "MMM")}</span>
                      <span style={{ display: "block", fontSize: 18, fontWeight: 600 }}>{fmt(v.date, "d")}</span>
                    </span>
                    <span style={{ flex: 1, minWidth: 0, borderLeft: `1px solid ${C.line}`, paddingLeft: 14 }}>
                      <span style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, fontWeight: 600 }}><span style={{ width: 7, height: 7, borderRadius: "50%", background: C.blue }} />{v.purpose}</span>
                      <span style={{ display: "block", fontSize: 12, color: C.muted, marginTop: 2 }}>{v.time} · {v.durationMinutes} min · {teamOf(v)}</span>
                    </span>
                    {v.scheduleChanges.length > 0 && <span style={pill(C.muted)}>Rescheduled</span>}
                    <span style={pill(C.blue)}>{v.visitTypeName ?? "Site visit"}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* History */}
          <div style={card} data-testid="visit-history">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: C.text }}>Site visit history <span style={{ color: C.muted, fontWeight: 400 }}>· {showCancelled ? "completed and cancelled" : "all completed"}</span></div>
              <div style={{ display: "flex", gap: 8 }}>
                {cancelled.length > 0 && <button type="button" style={{ ...smallBtn(), display: "inline-flex", alignItems: "center", gap: 4 }} onClick={() => setShowCancelled((x) => !x)} aria-expanded={showCancelled}>{showCancelled ? <ChevronUp size={12} /> : <ChevronDown size={12} />} Cancelled ({cancelled.length})</button>}
                <button type="button" style={{ ...smallBtn(), display: "inline-flex", alignItems: "center", gap: 6 }} onClick={exportCsv} disabled={held.length + (showCancelled ? cancelled.length : 0) === 0} data-testid="export-history"><Download size={12} /> Export</button>
              </div>
            </div>
            {held.length === 0 && !(showCancelled && cancelled.length) ? <div style={{ fontSize: 12, color: C.muted, padding: "10px 2px" }}>No visit has been held yet.</div> : (
              <div style={{ overflowX: "auto" }}>
                <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                  <thead>
                    <tr style={{ color: C.muted, textAlign: "left" }}>
                      {["Date", "Visit", "Team", "Time on site", "Report", "Issues"].map((h) => <th key={h} style={{ fontWeight: 400, padding: "8px 6px", borderBottom: `1px solid ${C.line}`, whiteSpace: "nowrap" }}>{h}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {[...held, ...(showCancelled ? cancelled : [])].map((v) => {
                      const n = reportCount.get(v.id) ?? 0;
                      const raised = issues.filter((i) => i.raisedOnVisitId === v.id).length;
                      const mins = minutesOf(v);
                      return (
                        <tr key={v.id} onClick={() => setDrawer({ visitId: v.id })} style={{ cursor: "pointer", color: C.text, opacity: v.status === "cancelled" ? 0.7 : 1 }} data-testid="history-row">
                          <td style={{ padding: "10px 6px", borderBottom: `1px solid ${C.line}`, whiteSpace: "nowrap", fontWeight: 600 }}>{fmt(v.date, "d MMM")}</td>
                          <td data-label="Visit" style={{ padding: "10px 6px", borderBottom: `1px solid ${C.line}`, textDecoration: v.status === "cancelled" ? "line-through" : "none" }}>{v.purpose}</td>
                          <td data-label="Team" style={{ padding: "10px 6px", borderBottom: `1px solid ${C.line}`, color: C.muted }}>{teamOf(v)}</td>
                          <td data-label="Time on site" style={{ padding: "10px 6px", borderBottom: `1px solid ${C.line}`, whiteSpace: "nowrap", color: mins === null ? C.muted : C.text }} title={mins === null ? "Planned duration (no arrived / left times)" : "From arrived / left"}>{v.status === "held" ? `${hm(mins ?? v.durationMinutes)}${mins === null ? " (planned)" : ""}` : "—"}</td>
                          <td data-label="Report" style={{ padding: "10px 6px", borderBottom: `1px solid ${C.line}` }}>
                            {v.status === "cancelled" ? <span style={pill(C.muted)}>Cancelled</span> : n > 0 ? <span style={pill(C.green)}>Filed</span> : <span style={pill(C.amber)} data-testid="report-missing">Missing</span>}
                          </td>
                          <td data-label="Issues" style={{ padding: "10px 6px", borderBottom: `1px solid ${C.line}` }}>{raised > 0 ? raised : "–"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Right column */}
        <div className="m-stack" style={{ display: "grid", gap: 16, minWidth: 0 }}>
          <div style={card} data-testid="site-issues">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: C.text }}>Site issues</div>
              <div role="tablist" aria-label="Issue status" style={{ display: "inline-flex", gap: 2, padding: 2, border: `1px solid ${C.line}`, borderRadius: 8 }}>
                <button type="button" role="tab" aria-selected={issueTab === "open"} style={seg(issueTab === "open")} onClick={() => setIssueTab("open")}>To be solved {openIssues.length}</button>
                <button type="button" role="tab" aria-selected={issueTab === "resolved"} style={seg(issueTab === "resolved")} onClick={() => setIssueTab("resolved")}>Previously solved {solvedIssues.length}</button>
              </div>
            </div>
            {issuesQ.isError ? <div role="alert" style={{ fontSize: 12, color: C.red }}>Could not load the issues. <button type="button" style={{ background: "none", border: 0, color: C.green, cursor: "pointer" }} onClick={() => issuesQ.refetch()}>Retry</button></div>
              : issuesQ.isLoading ? <div style={{ fontSize: 12, color: C.muted }}>Loading issues…</div>
              : (issueTab === "open" ? openIssues : solvedIssues).length === 0
                ? <div style={{ fontSize: 12, color: C.muted, padding: "6px 2px" }}>{issueTab === "open" ? "Nothing to solve." : "No solved issues yet."}</div>
                : <div style={{ display: "grid", gap: 8 }}>{(issueTab === "open" ? openIssues : solvedIssues).map((i) => <IssueCard key={i.id} issue={i} today={today} members={members} actions={canReport && project?.status !== "cancelled"} />)}</div>}
          </div>

          <div style={card} data-testid="reports-summary">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: C.text }}>Site reports</div>
              <span style={{ fontSize: 12, color: C.muted }} data-testid="reports-filed">{held.length ? `${filed} of ${held.length} filed` : `${reports.length} report${reports.length === 1 ? "" : "s"}`}</span>
            </div>
            <div style={{ fontSize: 12, color: C.muted, marginTop: 8, lineHeight: 1.5 }}>Reports are written inside each site visit: open a visit and use its <span style={{ color: C.green }}>Site report</span> section.</div>
            {held.length - filed > 0 && <div style={{ fontSize: 12, color: C.amber, marginTop: 6 }}>{held.length - filed} held visit{held.length - filed > 1 ? "s have" : " has"} no report yet.</div>}
            <button type="button" style={{ ...smallBtn(), marginTop: 10, display: "inline-flex", alignItems: "center", gap: 4 }} onClick={() => setShowReports((x) => !x)} aria-expanded={showReports} data-testid="toggle-all-reports">
              {showReports ? <ChevronUp size={12} /> : <ChevronDown size={12} />} All site reports ({reports.length})
            </button>
          </div>
        </div>
      </div>

      {showReports && <div data-testid="all-reports"><SiteReportsPanel projectId={projectId} /></div>}

      <style>{`@media (max-width: 900px) { .sv-grid { grid-template-columns: minmax(0, 1fr) !important; } }`}</style>

      <SiteVisitDrawer open={!!drawer && (!drawer.visitId || !!drawerVisit)} onClose={() => setDrawer(null)} projectId={projectId} visit={drawerVisit} focus={drawer?.focus}
        members={members} canCreate={canCreate} canReport={canReport} reports={reports} issues={issues} allVisits={visits} today={today} />
      {raising && <RaiseIssueDialog projectId={projectId} members={members} onClose={() => setRaising(false)}
        visits={visits.filter((v) => v.status !== "cancelled").map((v) => ({ id: v.id, label: `${v.code ? v.code + " · " : ""}${v.purpose} · ${fmt(v.date, "d MMM")}` }))} defaultVisitId={lastHeld?.id} />}
      {rescheduleVisit && (
        <RescheduleDialog kind="siteVisit" event={rescheduleVisit} onClose={() => setRescheduleId(null)}
          onSubmit={async (data) => { await m.reschedule.mutateAsync({ id: rescheduleVisit.id, data }); toast("Site visit rescheduled", "success"); }} />
      )}
    </div>
  );
}
