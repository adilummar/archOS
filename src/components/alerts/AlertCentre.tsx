"use client";
/**
 * Alert Centre (owner mockups, docs/ALERT_CENTRE_PLAN.md step 2). Everything shown comes from GET /api/v1/alerts, which
 * computes alerts from live data and scopes them to the viewer. Read / snooze state is per person.
 * Tabs: Overview, Projects, Tasks, Staff, Meetings and visits, Activity, Settings (AlertRulesSettings.tsx).
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { formatDistanceToNowStrict, format, parseISO } from "date-fns";
import { Bell, BellOff, Check, Circle, Pencil, Search } from "lucide-react";
import { C } from "@/components/events/EventDialogs";
import { toast } from "@/lib/store/toast.store";
import { useAuthStore } from "@/lib/store/auth.store";
import { AlertRulesSettings } from "./AlertRulesSettings";
import {
  useAlertCentre, useAlertState,
  type AlertCentre as AlertCentreData, type AlertView, type AlertArea, type AlertRuleKey, type ActivityItem, type PersonLoad, type UpcomingItem,
} from "@/hooks/useAlerts";

type TabId = "overview" | AlertArea | "activity" | "settings";
const TABS: Array<{ id: TabId; label: string }> = [
  { id: "overview", label: "Overview" }, { id: "projects", label: "Projects" }, { id: "tasks", label: "Tasks" }, { id: "staff", label: "Staff" },
  { id: "events", label: "Meetings and visits" }, { id: "leads", label: "Leads" }, { id: "payments", label: "Payments" }, { id: "activity", label: "Activity" }, { id: "settings", label: "Settings" },
];
const AREA_LABEL: Record<AlertArea, string> = { projects: "Projects", tasks: "Tasks", staff: "Staff", events: "Meetings and visits", leads: "Leads", payments: "Payments" };
const isArea = (t: string): t is AlertArea => Object.hasOwn(AREA_LABEL, t);

export const RULE_TAG: Record<AlertRuleKey, string> = {
  task_untouched: "Untouched", task_unassigned: "Unassigned", task_overdue: "Overdue", project_inactive: "Inactive", milestone_at_risk: "Milestone",
  task_submitted: "Submitted", task_returned: "Returned", task_approved: "Approved", task_mention: "Mention", leave_clash: "Leave clash", staff_load: "Over load",
  late_checkins: "Attendance", visit_report_missing: "Report missing", minutes_missing: "Minutes", meeting_reminder: "Reminder", lead_follow_up: "Follow up", payment_ready: "Ready to bill", invoice_overdue: "Overdue", escalation: "Escalation",
};
const SEV_COLOR = { critical: C.red, warning: C.amber, update: C.blue, done: C.green } as const;

const card: React.CSSProperties = { background: C.bg, borderWidth: 1, borderStyle: "solid", borderColor: C.line, borderRadius: 12 };
const tag = (color: string): React.CSSProperties => ({ display: "inline-flex", alignItems: "center", padding: "1px 7px", borderRadius: 4, fontSize: 10, fontWeight: 700,
  letterSpacing: "0.06em", textTransform: "uppercase", color, borderWidth: 1, borderStyle: "solid", borderColor: `${color}66`, background: `${color}14`, whiteSpace: "nowrap" });
const btn: React.CSSProperties = { minHeight: 32, padding: "0 12px", borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: "pointer", borderWidth: 1, borderStyle: "solid",
  borderColor: C.line, background: "transparent", color: C.text, display: "inline-flex", alignItems: "center", gap: 6 };
const chip = (on: boolean): React.CSSProperties => ({ padding: "5px 12px", borderRadius: 99, fontSize: 12, cursor: "pointer", borderWidth: 1, borderStyle: "solid",
  borderColor: on ? `${C.green}88` : C.line, background: on ? "rgba(111,220,149,0.12)" : "transparent", color: on ? C.text : C.muted, fontWeight: on ? 600 : 500 });
const label: React.CSSProperties = { fontSize: 10, letterSpacing: "0.1em", textTransform: "uppercase", color: C.muted, fontWeight: 700 };

const initials = (name: string | undefined | null) => (name ?? "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";
const dayFmt = (d: string, f = "EEE d MMM") => { try { return format(parseISO(d), f); } catch { return d; } };
function whenLabel(a: AlertView): string {
  if (a.kind === "update") { try { return `${formatDistanceToNowStrict(parseISO(a.firedAt))} ago`; } catch { return ""; } }
  if (a.dueDay) return `Due ${dayFmt(a.dueDay)}`;
  return a.daysOpen === 0 ? "Today" : `${a.daysOpen} day${a.daysOpen === 1 ? "" : "s"}`;
}
/** Today = new today or genuinely critical (overdue, deadlines); this week = up to 6 days open; earlier = the rest.
 *  Escalated alerts (critical only because left open) stay in their age group so they cannot flood "today". */
function groupOf(a: AlertView): "today" | "week" | "earlier" {
  if (a.daysOpen === 0 || (a.severity === "critical" && !a.escalated)) return "today";
  return a.daysOpen <= 6 ? "week" : "earlier";
}
const GROUP_LABEL = { today: "Needs action today", week: "This week", earlier: "Earlier" } as const;
const important = (a: AlertView) => a.severity !== "done";

function linkFor(slug: string, a: { link: AlertView["link"]; rule?: AlertView["rule"] }): string | null {
  const l = a.link;
  if (!l) return null;
  // A mention opens the task panel itself (the comment is in its Timeline), not the project task list.
  if (a.rule === "task_mention" && l.kind === "task") return `/${slug}/tasks?task=${l.id}`;
  if (l.kind === "staff") return `/${slug}/staff/${l.id}`;
  if (l.kind === "lead") return `/${slug}/crm?lead=${l.id}`;
  if (l.kind === "invoice") return `/${slug}/finance/invoices/${l.id}`;
  const p = l.projectId ?? (l.kind === "project" ? l.id : null);
  if (!p) return null;
  const tab = l.kind === "task" || l.kind === "projectTasks" ? "tasks" : l.kind === "meeting" ? "meetings" : l.kind === "siteVisit" ? "site-visits" : l.kind === "payment" ? "payments" : "overview";
  return `/${slug}/projects/${p}?tab=${tab}`;
}

function Avatar({ name, size = 30 }: { name: string | null | undefined; size?: number }) {
  return (
    <span aria-hidden="true" style={{ width: size, height: size, borderRadius: "50%", display: "inline-grid", placeItems: "center", flex: "none", fontSize: size * 0.36,
      fontWeight: 700, color: C.green, background: "rgba(111,220,149,0.08)", borderWidth: 1, borderStyle: "solid", borderColor: "rgba(111,220,149,0.25)" }}>{initials(name)}</span>
  );
}

function Tile({ title, value, sub, color, children, testid }: { title: string; value: React.ReactNode; sub?: React.ReactNode; color?: string; children?: React.ReactNode; testid?: string }) {
  return (
    <div style={{ ...card, padding: "14px 16px", minHeight: 96 }} data-testid={testid}>
      <div style={label}>{title}</div>
      <div style={{ fontSize: 28, fontWeight: 700, color: color ?? C.text, marginTop: 6, lineHeight: 1.1 }}>{value}</div>
      {children}
      {sub && <div style={{ fontSize: 12, color: C.muted, marginTop: 6 }}>{sub}</div>}
    </div>
  );
}
const tiles: React.CSSProperties = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12 };
/** Phone layout (inline styles cannot hold media queries): an alert row's date, recipients and buttons move under the text;
 *  filter chips become one sideways-scrolling row; the whose-alerts switch and search get full-width rows; touch-sized targets. */
const RESPONSIVE_CSS = `@media (max-width: 600px) {
  [data-testid="alert-centre"] .ac-side { flex-basis: 100% !important; flex-direction: row !important; flex-wrap: wrap; align-items: center !important; justify-content: space-between; padding-left: 42px; }
  [data-testid="alert-centre"] .ac-side button { min-height: 36px !important; padding: 0 12px !important; font-size: 12px !important; }
  [data-testid="alert-centre"] .ac-chips { flex: 1 1 100% !important; min-width: 0; max-width: 100%; flex-wrap: nowrap !important; overflow-x: auto; scrollbar-width: none; padding-bottom: 2px; }
  [data-testid="alert-centre"] .ac-chips::-webkit-scrollbar { display: none; }
  [data-testid="alert-centre"] .ac-chips > button { flex: none; min-height: 34px; }
  [data-testid="alert-centre"] .ac-whose { flex: 1 1 100%; }
  [data-testid="alert-centre"] .ac-whose button { flex: 1; min-height: 34px; }
  [data-testid="alert-centre"] .ac-search { flex: 1 1 100%; }
  [data-testid="alert-centre"] .ac-search input { width: 100% !important; min-height: 40px !important; font-size: 16px !important; }
  [data-testid="alert-centre"] .ac-range button { min-height: 32px; padding: 0 14px !important; }
  [data-testid="alert-centre"] .ac-more { min-height: 40px !important; }
}
@media (max-width: 860px) {
  [data-testid="alert-centre"] [role="tablist"] button { padding: 10px 8px !important; }
}`;
const PAGE = 20;

// ── Alert row ───────────────────────────────────────────────────────────────────────────────────────────────────────

function AlertRow({ a, slug, names, onState, onOpen }: {
  a: AlertView; slug: string; names: Map<string, string>;
  onState: (action: "read" | "unread" | "snooze" | "unsnooze", key: string) => void; onOpen: (a: AlertView) => void;
}) {
  const href = linkFor(slug, a);
  const sev = SEV_COLOR[a.severity];
  return (
    <div data-testid="alert-row" data-rule={a.rule} data-read={a.read ? "1" : "0"} className="ac-row"
      style={{ display: "flex", flexWrap: "wrap", gap: 12, padding: "12px 16px", borderTopWidth: 1, borderTopStyle: "solid", borderTopColor: C.line, alignItems: "flex-start", opacity: a.snoozed ? 0.55 : 1 }}>
      <Avatar name={a.subjectUserId ? names.get(a.subjectUserId) : a.projectName} />
      <div style={{ flex: "1 1 0", minWidth: 0 }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
          <span style={tag(sev)}>{RULE_TAG[a.rule]}</span>
          {a.escalated && <span style={tag(C.red)} title="Unresolved for a while: moved up to critical">Escalated</span>}
          {!a.read && <span style={tag(C.green)}>New</span>}
          {href ? (
            <Link href={href} onClick={() => onOpen(a)} style={{ color: C.text, fontWeight: a.read ? 500 : 700, fontSize: 14, textDecoration: "none", overflowWrap: "anywhere" }}>{a.title}</Link>
          ) : <span style={{ color: C.text, fontWeight: a.read ? 500 : 700, fontSize: 14, overflowWrap: "anywhere" }}>{a.title}</span>}
        </div>
        <div style={{ fontSize: 12, color: C.muted, marginTop: 4, overflowWrap: "anywhere" }}>
          {a.projectName ? <>{a.projectName} › </> : null}{a.detail}
        </div>
      </div>
      <div className="ac-side" style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6, flex: "none" }}>
        <span style={{ fontSize: 12, color: C.muted, whiteSpace: "nowrap" }}>{whenLabel(a)}</span>
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          {a.badge && <span style={tag(C.amber)}>{a.badge}</span>}
          <span style={{ fontSize: 11, color: C.muted, fontWeight: 700, letterSpacing: "0.04em" }} title={`Sent to: ${a.recipientIds.map((id) => names.get(id) ?? "someone").join(", ")}`}>
            {a.recipientIds.slice(0, 3).map((id) => initials(names.get(id))).join(" ")}
          </span>
        </div>
        <div style={{ display: "flex", gap: 4 }}>
          <button type="button" aria-label={a.read ? `Mark unread: ${a.title}` : `Mark read: ${a.title}`} title={a.read ? "Mark unread" : "Mark read"}
            onClick={() => onState(a.read ? "unread" : "read", a.key)} style={{ ...btn, minHeight: 26, padding: "0 8px", fontSize: 11 }}>
            {a.read ? <Circle size={12} /> : <Check size={12} />}{a.read ? "Unread" : "Read"}
          </button>
          <button type="button" aria-label={a.snoozed ? `Unsnooze: ${a.title}` : `Snooze until tomorrow: ${a.title}`} title={a.snoozed ? "Show again" : "Hide until tomorrow"}
            onClick={() => onState(a.snoozed ? "unsnooze" : "snooze", a.key)} style={{ ...btn, minHeight: 26, padding: "0 8px", fontSize: 11 }}>
            {a.snoozed ? <Bell size={12} /> : <BellOff size={12} />}{a.snoozed ? "Unsnooze" : "Snooze"}
          </button>
        </div>
      </div>
    </div>
  );
}

function GroupedList({ list, slug, names, onState, onOpen, empty }: {
  list: AlertView[]; slug: string; names: Map<string, string>; empty: string;
  onState: (action: "read" | "unread" | "snooze" | "unsnooze", key: string) => void; onOpen: (a: AlertView) => void;
}) {
  if (list.length === 0) return <div style={{ ...card, padding: 24, color: C.muted, fontSize: 13, textAlign: "center" }} data-testid="alerts-empty">{empty}</div>;
  const groups = (["today", "week", "earlier"] as const).map((g) => ({ g, items: list.filter((a) => groupOf(a) === g) })).filter((x) => x.items.length);
  return <Groups groups={groups} slug={slug} names={names} onState={onState} onOpen={onOpen} />;
}

/** Each group shows PAGE alerts, then "Show more" (long lists made the phone page 12,000 px tall). */
function Groups({ groups, slug, names, onState, onOpen }: {
  groups: Array<{ g: "today" | "week" | "earlier"; items: AlertView[] }>; slug: string; names: Map<string, string>;
  onState: (action: "read" | "unread" | "snooze" | "unsnooze", key: string) => void; onOpen: (a: AlertView) => void;
}) {
  const [shown, setShown] = useState<Record<string, number>>({});
  return (
    <div style={{ ...card, overflow: "hidden" }} data-testid="alerts-list">
      {groups.map(({ g, items }, i) => (
        <section key={g} aria-label={GROUP_LABEL[g]}>
          <div style={{ ...label, padding: "10px 16px", ...(i ? { borderTopWidth: 1, borderTopStyle: "solid", borderTopColor: C.line } : {}) }}>{GROUP_LABEL[g]} ({items.length})</div>
          {items.slice(0, shown[g] ?? PAGE).map((a) => <AlertRow key={a.key} a={a} slug={slug} names={names} onState={onState} onOpen={onOpen} />)}
          {items.length > (shown[g] ?? PAGE) && (
            <div style={{ padding: "10px 16px", borderTopWidth: 1, borderTopStyle: "solid", borderTopColor: C.line }}>
              <button type="button" className="ac-more" style={{ ...btn, width: "100%", justifyContent: "center" }} data-testid="alerts-more"
                onClick={() => setShown((m) => ({ ...m, [g]: (m[g] ?? PAGE) + PAGE }))}>
                Show {Math.min(PAGE, items.length - (shown[g] ?? PAGE))} more of {items.length - (shown[g] ?? PAGE)}
              </button>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

// ── Area tab (Projects / Tasks / Staff / Meetings and visits) ────────────────────────────────────────────────────────

function AreaTab({ area, data, slug, names, onState, onOpen }: {
  area: AlertArea; data: AlertCentreData; slug: string; names: Map<string, string>;
  onState: (action: "read" | "unread" | "snooze" | "unsnooze", key: string) => void; onOpen: (a: AlertView) => void;
}) {
  const [filter, setFilter] = useState<"important" | "all" | AlertRuleKey>("important");
  const [mine, setMine] = useState(!data.canSeeEveryone);
  const [q, setQ] = useState("");
  const [showSnoozed, setShowSnoozed] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key === "/" && !(t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable))) { e.preventDefault(); searchRef.current?.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const inArea = data.alerts.filter((a) => a.area === area && (!mine || a.toMe));
  const live = inArea.filter((a) => !a.snoozed);
  const rules = [...new Set(live.map((a) => a.rule))];
  const count = (r: AlertRuleKey) => live.filter((a) => a.rule === r).length;
  const needle = q.trim().toLowerCase();
  const list = (showSnoozed ? inArea.filter((a) => a.snoozed) : live)
    .filter((a) => (filter === "all" ? true : filter === "important" ? important(a) : a.rule === filter))
    .filter((a) => !needle || `${a.title} ${a.detail} ${a.projectName ?? ""}`.toLowerCase().includes(needle));
  const snoozedHere = inArea.length - live.length;
  const n = (r: AlertRuleKey) => live.filter((a) => a.rule === r).length;

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 14 }}>
      {area === "projects" && (
        <div style={tiles}>
          <Tile title="Needs attention" value={live.filter(important).length} sub="important project alerts" testid="tile-projects-attention" />
          <Tile title="Inactive projects" value={n("project_inactive")} sub="over the inactivity limit" />
          <Tile title="Milestones at risk" value={n("milestone_at_risk")} sub="ending soon with tasks open" />
          <Tile title="Projects with alerts" value={new Set(live.map((a) => a.projectId).filter(Boolean)).size} sub="active projects" />
        </div>
      )}
      {area === "tasks" && (
        <div style={tiles}>
          <Tile title="Waiting for review" value={n("task_submitted")} sub="submitted by staff" testid="tile-tasks-review" />
          <Tile title="Overdue" value={n("task_overdue")} color={n("task_overdue") ? C.red : undefined} sub="past the overdue limit" />
          <Tile title="Untouched or unowned" value={n("task_untouched") + n("task_unassigned")} sub="no owner or no activity" />
          <Tile title="Returned for changes" value={n("task_returned")} sub="waiting on staff" />
        </div>
      )}
      {area === "staff" && <LoadCards load={data.load} alerts={live} />}
      {area === "events" && (
        <div style={tiles}>
          <Tile title="Coming up" value={data.upcoming.filter((u) => u.date <= addDaysStr(data.today, 7)).length} sub="meetings and visits in 7 days" />
          <Tile title="Reports missing" value={n("visit_report_missing")} sub="site visits without a report" />
          <Tile title="Minutes missing" value={n("minutes_missing")} sub="meetings already held" />
          <Tile title="Unread" value={live.filter((a) => !a.read).length} sub="new alerts" />
        </div>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <div role="group" aria-label="Filter" className="ac-chips" style={{ display: "flex", flexWrap: "wrap", gap: 6, flex: 1 }}>
          <button type="button" style={chip(filter === "important" && !showSnoozed)} onClick={() => { setFilter("important"); setShowSnoozed(false); }}>Important {live.filter(important).length}</button>
          <button type="button" style={chip(filter === "all" && !showSnoozed)} onClick={() => { setFilter("all"); setShowSnoozed(false); }}>All {live.length}</button>
          {rules.map((r) => <button key={r} type="button" style={chip(filter === r && !showSnoozed)} onClick={() => { setFilter(r); setShowSnoozed(false); }}>{RULE_TAG[r]} {count(r)}</button>)}
          {snoozedHere > 0 && <button type="button" style={chip(showSnoozed)} onClick={() => setShowSnoozed((v) => !v)}>Snoozed {snoozedHere}</button>}
        </div>
        {data.canSeeEveryone && (
          <div role="group" aria-label="Whose alerts" className="ac-whose" style={{ display: "flex", borderWidth: 1, borderStyle: "solid", borderColor: C.line, borderRadius: 8, padding: 3 }}>
            {([["Addressed to me", true], ["Everyone", false]] as const).map(([l, v]) => (
              <button key={l} type="button" aria-pressed={mine === v} onClick={() => setMine(v)}
                style={{ padding: "4px 10px", fontSize: 12, borderRadius: 6, border: 0, cursor: "pointer", background: mine === v ? "#2A2A2A" : "transparent", color: mine === v ? C.text : C.muted, fontWeight: mine === v ? 700 : 500 }}>{l}</button>
            ))}
          </div>
        )}
        <label className="ac-search" style={{ position: "relative", display: "flex", alignItems: "center" }}>
          <Search size={13} style={{ position: "absolute", left: 10, color: C.muted }} aria-hidden="true" />
          <input ref={searchRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" title="Press / to search" aria-label={`Search ${AREA_LABEL[area]} alerts`}
            style={{ minHeight: 34, padding: "6px 10px 6px 28px", borderRadius: 8, background: "#0F0F0F", color: C.text, borderWidth: 1, borderStyle: "solid", borderColor: C.line, fontSize: 12, width: 190 }} />
        </label>
      </div>

      <GroupedList list={list} slug={slug} names={names} onState={onState} onOpen={onOpen}
        empty={showSnoozed ? "Nothing snoozed." : needle ? "No alert matches the search." : mine ? "Nothing addressed to you here. All clear." : "No alerts here. All clear."} />
    </div>
  );
}

function addDaysStr(d: string, n: number) { const dt = new Date(`${d}T00:00:00Z`); dt.setUTCDate(dt.getUTCDate() + n); return dt.toISOString().slice(0, 10); }

const LEVEL = { good: { color: C.green, label: "Good" }, high: { color: C.amber, label: "High" }, over: { color: C.red, label: "Over" } } as const;
function LoadCards({ load, alerts }: { load: PersonLoad[]; alerts: AlertView[] }) {
  const shown = load.filter((l) => l.tasksDue > 0 || l.meetings > 0 || l.visits > 0 || alerts.some((a) => a.subjectUserId === l.userId));
  if (shown.length === 0) return <div style={{ ...card, padding: 16, color: C.muted, fontSize: 13 }}>Nobody has tasks due this week.</div>;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 12 }} data-testid="load-cards">
      {shown.map((l) => {
        const lv = LEVEL[l.level];
        const pct = l.perDay === null ? 100 : Math.min(100, (l.perDay / (l.limit * 1.25)) * 100);
        const n = alerts.filter((a) => a.subjectUserId === l.userId).length;
        return (
          <div key={l.userId} style={{ ...card, padding: "12px 14px" }} data-testid="load-card">
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <Avatar name={l.name} size={28} />
              <span style={{ fontWeight: 700, color: C.text, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.name}</span>
              <span style={{ fontSize: 11, color: C.muted }}>{n} alert{n === 1 ? "" : "s"}</span>
            </div>
            <div role="meter" aria-label={`${l.name}: tasks per working day`} aria-valuemin={0} aria-valuemax={l.limit} aria-valuenow={l.perDay ?? l.limit}
              style={{ height: 5, borderRadius: 3, background: "#2A2A2A", marginTop: 10, overflow: "hidden" }}>
              <div style={{ width: `${pct}%`, height: "100%", background: lv.color }} />
            </div>
            <div style={{ fontSize: 12, color: C.muted, marginTop: 8 }}>
              {l.perDay === null ? <>On leave · {l.tasksDue} task{l.tasksDue === 1 ? "" : "s"} due</> : <>{l.tasksDue} task{l.tasksDue === 1 ? "" : "s"} in {l.workingDays} working day{l.workingDays === 1 ? "" : "s"} · {l.perDay} a day</>}
              {" · "}<span style={{ color: lv.color, fontWeight: 700 }}>{lv.label}</span>
            </div>
            <div style={{ fontSize: 11, color: C.muted, marginTop: 4 }}>
              {[l.overdue ? `${l.overdue} overdue` : "", l.leaveDays ? `${l.leaveDays} day${l.leaveDays === 1 ? "" : "s"} leave` : "", l.meetings ? `${l.meetings} meeting${l.meetings === 1 ? "" : "s"}` : "", l.visits ? `${l.visits} site visit${l.visits === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ") || `Limit ${l.limit} a day`}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── Overview ────────────────────────────────────────────────────────────────────────────────────────────────────────

function Overview({ data, slug, names, goTab, onOpen }: { data: AlertCentreData; slug: string; names: Map<string, string>; goTab: (t: TabId) => void; onOpen: (a: AlertView) => void }) {
  const live = data.alerts.filter((a) => !a.snoozed);
  const imp = live.filter(important);
  const critical = live.filter((a) => a.severity === "critical");
  const escalatedN = critical.filter((a) => a.escalated).length;
  const next = data.upcoming[0];
  const urgent = imp.slice(0, 5);
  const [range, setRange] = useState<"week" | "month">("week");
  const upcoming = data.upcoming.filter((u) => u.date <= addDaysStr(data.today, range === "week" ? 7 : 30));
  const maxArea = Math.max(1, ...Object.values(data.counts.byArea).map((x) => x.total));
  const daysTo = (d: string) => Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${data.today}T00:00:00Z`)) / 86_400_000);
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 14 }}>
      <div style={tiles}>
        <Tile title="Needs action" value={<>{imp.length}<span style={{ fontSize: 16, color: C.muted, fontWeight: 500 }}> / {live.length}</span></>} sub="Important alerts that are still open" testid="tile-needs-action">
          <div style={{ height: 5, borderRadius: 3, background: "#2A2A2A", marginTop: 8, overflow: "hidden" }}><div style={{ width: `${live.length ? (imp.length / live.length) * 100 : 0}%`, height: "100%", background: C.amber }} /></div>
        </Tile>
        <Tile title="Critical" value={critical.length} color={critical.length ? C.red : undefined} testid="tile-critical"
          sub={escalatedN ? <>{critical.length - escalatedN} overdue or due · {escalatedN} left open too long</> : "Deadlines and overdue work"}>
          {critical.length - escalatedN > 0 && <div style={{ marginTop: 6 }}><span style={tag(C.red)}>Act today</span></div>}
        </Tile>
        <Tile title="Next visit or meeting" value={next ? <>{daysTo(next.date)}<span style={{ fontSize: 16, color: C.muted, fontWeight: 500 }}> {daysTo(next.date) === 1 ? "day" : "days"}</span></> : "—"}
          sub={next ? `${next.title} · ${next.projectName ?? ""}` : "Nothing scheduled in the next 30 days"} />
        <Tile title="Unread" value={data.counts.unread} sub={<>{data.counts.unreadToMe} addressed to you{data.counts.snoozed ? ` · ${data.counts.snoozed} snoozed` : ""}</>} testid="tile-unread" />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 14, alignItems: "start" }}>
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 14 }}>
          <div style={{ ...card, padding: 16 }} data-testid="most-urgent">
            <div style={label}>Most urgent</div>
            {urgent.length === 0 ? <div style={{ color: C.muted, fontSize: 13, marginTop: 10 }}>Nothing needs action. All clear.</div> : urgent.map((a) => {
              const href = linkFor(slug, a);
              return (
                <div key={a.key} style={{ padding: "10px 0", borderBottomWidth: 1, borderBottomStyle: "solid", borderBottomColor: C.line }}>
                  <span style={tag(SEV_COLOR[a.severity])}>{RULE_TAG[a.rule]}</span>
                  <div style={{ marginTop: 6, fontWeight: 600, color: C.text, fontSize: 14 }}>
                    {href ? <Link href={href} onClick={() => onOpen(a)} style={{ color: C.text, textDecoration: "none" }}>{a.title}</Link> : a.title}
                  </div>
                  <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{[a.projectName, whenLabel(a)].filter(Boolean).join(" · ")}</div>
                </div>
              );
            })}
          </div>
          <div style={{ ...card, padding: 16 }} data-testid="upcoming">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div style={label}>Upcoming meetings and visits</div>
              <div role="group" aria-label="Range" className="ac-range" style={{ display: "flex", gap: 2, borderWidth: 1, borderStyle: "solid", borderColor: C.line, borderRadius: 8, padding: 2 }}>
                {(["week", "month"] as const).map((r) => <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}
                  style={{ padding: "3px 10px", fontSize: 12, borderRadius: 6, border: 0, cursor: "pointer", background: range === r ? "#2A2A2A" : "transparent", color: range === r ? C.text : C.muted }}>{r === "week" ? "Week" : "Month"}</button>)}
              </div>
            </div>
            {upcoming.length === 0 ? <div style={{ color: C.muted, fontSize: 13, marginTop: 10 }}>Nothing scheduled.</div> : upcoming.map((u: UpcomingItem) => (
              <Link key={u.id} href={`/${slug}/projects/${u.projectId}?tab=${u.kind === "meeting" ? "meetings" : "site-visits"}`}
                style={{ display: "flex", gap: 10, alignItems: "center", padding: "10px 0", borderBottomWidth: 1, borderBottomStyle: "solid", borderBottomColor: C.line, textDecoration: "none" }}>
                <Avatar name={u.projectName} size={28} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ color: C.text, fontWeight: 600, fontSize: 13 }}>{u.title}</div>
                  <div style={{ fontSize: 12, color: C.muted, marginTop: 2, display: "flex", gap: 6, alignItems: "center" }}>{u.projectName} <span style={tag(C.blue)}>{u.kind === "meeting" ? "Meeting" : "Site visit"}</span></div>
                </div>
                <span style={{ fontSize: 12, color: C.muted, whiteSpace: "nowrap" }}>{dayFmt(u.date)} · {daysTo(u.date) === 0 ? "today" : `${daysTo(u.date)}d`}</span>
              </Link>
            ))}
          </div>
        </div>
        <div style={{ ...card, padding: 16 }} data-testid="by-area">
          <div style={label}>Alerts by area</div>
          {(Object.keys(AREA_LABEL) as AlertArea[]).map((ar) => {
            const x = data.counts.byArea[ar];
            if ((ar === "leads" || ar === "payments") && !x.total) return null;
            return (
              <button key={ar} type="button" onClick={() => goTab(ar)} style={{ display: "block", width: "100%", textAlign: "left", background: "transparent", border: 0, padding: "12px 0", cursor: "pointer",
                borderBottomWidth: 1, borderBottomStyle: "solid", borderBottomColor: C.line }}>
                <div style={{ display: "flex", justifyContent: "space-between", color: C.text, fontSize: 13, fontWeight: 600 }}>
                  <span>{AREA_LABEL[ar]}</span><span style={{ fontSize: 12 }}>{x.total}{x.critical ? <span style={{ color: C.red }}> · {x.critical} critical</span> : null}</span>
                </div>
                <div style={{ height: 4, borderRadius: 2, background: "#2A2A2A", marginTop: 8, overflow: "hidden" }}>
                  <div style={{ width: `${(x.total / maxArea) * 100}%`, height: "100%", background: x.critical ? C.red : C.green }} />
                </div>
              </button>
            );
          })}
          {Object.values(data.counts.byArea).every((x) => x.total === 0) && <div style={{ color: C.muted, fontSize: 12, marginTop: 8 }}>{names.size ? "No open alerts." : ""}</div>}
        </div>
      </div>
    </div>
  );
}

// ── Activity ────────────────────────────────────────────────────────────────────────────────────────────────────────

const ACT_COLOR: Record<ActivityItem["kind"], string> = { submitted: C.blue, scheduled: C.blue, returned: C.amber, approved: C.green, updated: C.muted };
function ActivityTab({ items, names }: { items: ActivityItem[]; names: Map<string, string> }) {
  const [kind, setKind] = useState<"all" | ActivityItem["kind"]>("all");
  const kinds = (["submitted", "scheduled", "returned", "approved", "updated"] as const).filter((k) => items.some((i) => i.kind === k));
  const list = kind === "all" ? items : items.filter((i) => i.kind === kind);
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        <button type="button" style={chip(kind === "all")} onClick={() => setKind("all")}>All {items.length}</button>
        {kinds.map((k) => <button key={k} type="button" style={chip(kind === k)} onClick={() => setKind(k)}>{k[0].toUpperCase() + k.slice(1)} {items.filter((i) => i.kind === k).length}</button>)}
      </div>
      <div style={{ ...card, overflow: "hidden" }} data-testid="activity-list">
        {list.length === 0 ? <div style={{ padding: 24, color: C.muted, fontSize: 13, textAlign: "center" }}>No activity in the last 14 days.</div> : list.map((i, n) => (
          <div key={i.id} style={{ display: "flex", gap: 12, padding: "12px 16px", alignItems: "flex-start", ...(n ? { borderTopWidth: 1, borderTopStyle: "solid", borderTopColor: C.line } : {}) }}>
            <Avatar name={i.actorId ? names.get(i.actorId) : null} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}><span style={tag(ACT_COLOR[i.kind])}>{i.kind}</span><span style={{ color: C.text, fontSize: 13, overflowWrap: "anywhere" }}>{i.text}</span></div>
              <div style={{ fontSize: 12, color: C.muted, marginTop: 3 }}>{[i.actorId ? names.get(i.actorId) : null, i.projectName].filter(Boolean).join(" · ")}</div>
            </div>
            <span style={{ fontSize: 12, color: C.muted, whiteSpace: "nowrap" }}>{(() => { try { return `${formatDistanceToNowStrict(parseISO(i.at))} ago`; } catch { return ""; } })()}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Page ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export function AlertCentre({ firmId, firmSlug }: { firmId: string; firmSlug: string }) {
  const router = useRouter();
  const tabParam = useSearchParams()?.get("tab");
  const [tab, setTab] = useState<TabId>(TABS.some((t) => t.id === tabParam) ? (tabParam as TabId) : "overview");
  const { data, isLoading, error, refetch } = useAlertCentre(firmId);
  const state = useAlertState();
  const names = useMemo(() => new Map((data?.people ?? []).map((p) => [p.id, p.name])), [data?.people]);

  const tablistRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // On a phone the tab bar scrolls sideways: keep the selected tab visible (also when opened from a ?tab= link).
    tablistRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [tab]);
  const goTab = (t: TabId) => { setTab(t); router.replace(`/${firmSlug}/notifications${t === "overview" ? "" : `?tab=${t}`}`, { scroll: false }); };
  const onState = (action: "read" | "unread" | "snooze" | "unsnooze", key: string) => {
    state.mutate({ action, keys: [key] }, {
      onSuccess: () => { if (action === "snooze") toast("Snoozed until tomorrow", "success"); },
      onError: () => toast("Could not update the alert. Try again.", "error"),
    });
  };
  const onOpen = (a: AlertView) => { if (!a.read) state.mutate({ action: "read", keys: [a.key] }); };
  const markAllRead = () => {
    const area = isArea(tab) ? tab : undefined;
    state.mutate({ action: "read_all", ...(area ? { area } : {}) }, {
      onSuccess: (r) => toast(r.updated ? `Marked ${r.updated} alert${r.updated === 1 ? "" : "s"} read` : "Nothing unread", "success"),
      onError: () => toast("Could not mark the alerts read. Try again.", "error"),
    });
  };

  const live = data?.alerts.filter((a) => !a.snoozed) ?? [];
  const tabCount = (t: TabId) => (isArea(t) && data ? live.filter((a) => a.area === t).length : null);
  const current = TABS.find((t) => t.id === tab)!;
  const hasLeads = useAuthStore((s) => !!s.firm?.enabledFeatures?.includes("CRM"));
  const hasPayments = useAuthStore((s) => !!s.firm?.enabledFeatures?.includes("FINANCE") && s.user?.role !== "staff");

  return (
    <div style={{ padding: "24px clamp(16px, 3vw, 40px)", maxWidth: 1180, margin: "0 auto", display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 16 }} data-testid="alert-centre">
      <style>{RESPONSIVE_CSS}</style>
      <nav aria-label="Breadcrumb" style={{ fontSize: 13, color: C.muted }}>Alerts <span aria-hidden="true">/</span> <span style={{ color: C.text, fontWeight: 600 }}>{current.label}</span></nav>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
        <h2 style={{ fontSize: 28, fontWeight: 700, color: C.text, margin: 0, letterSpacing: "0.02em" }}>ALERT CENTRE</h2>
        <span style={{ ...tag(C.green), textTransform: "none", letterSpacing: 0, fontSize: 11 }}>Live</span>
        <button type="button" style={btn} onClick={() => goTab("settings")}><Pencil size={13} />Alert rules</button>
        <button type="button" style={btn} onClick={markAllRead} disabled={state.isPending || !data} data-testid="mark-all-read">Mark all read</button>
      </div>
      {data && (
        <div style={{ fontSize: 12, color: C.muted, marginTop: -8 }}>
          Today · {dayFmt(data.today, "EEE d MMM yyyy")} · Critical: <b style={{ color: data.counts.critical ? C.red : C.green }}>{data.counts.critical}</b> · Unread: <b style={{ color: C.green }}>{data.counts.unread}</b> · Unread for you: <b style={{ color: C.green }}>{data.counts.unreadToMe}</b>
          {!data.canSeeEveryone && " · Showing alerts addressed to you"}
        </div>
      )}

      <div role="tablist" aria-label="Alert areas" ref={tablistRef} style={{ display: "flex", gap: 2, overflowX: "auto", borderBottomWidth: 1, borderBottomStyle: "solid", borderBottomColor: C.line }}>
        {TABS.filter((t) => (t.id !== "leads" || hasLeads) && (t.id !== "payments" || hasPayments)).map((t) => {
          const on = t.id === tab, n = tabCount(t.id);
          return (
            <button key={t.id} role="tab" type="button" aria-selected={on} onClick={() => goTab(t.id)}
              style={{ padding: "10px 12px", background: "transparent", border: 0, borderBottomWidth: 2, borderBottomStyle: "solid", borderBottomColor: on ? C.green : "transparent",
                color: on ? C.text : C.muted, fontWeight: on ? 700 : 500, fontSize: 13, cursor: "pointer", whiteSpace: "nowrap", display: "inline-flex", gap: 6, alignItems: "center" }}>
              {t.label}{n !== null && <span style={{ fontSize: 11, padding: "0 6px", borderRadius: 6, background: "#2A2A2A", color: C.muted }}>{n}</span>}
            </button>
          );
        })}
      </div>

      {isLoading ? <div style={{ ...card, padding: 24, color: C.muted }}>Loading alerts…</div>
        : error || !data ? (
          <div style={{ ...card, padding: 24, color: C.red }}>Could not load the alerts. <button type="button" style={btn} onClick={() => refetch()}>Try again</button></div>
        ) : tab === "overview" ? <Overview data={data} slug={firmSlug} names={names} goTab={goTab} onOpen={onOpen} />
        : tab === "activity" ? <ActivityTab items={data.activity} names={names} />
        : tab === "settings" ? <AlertRulesSettings firmId={firmId} snoozed={data.counts.snoozed} />
        : <AreaTab key={tab} area={tab} data={data} slug={firmSlug} names={names} onState={onState} onOpen={onOpen} />}
    </div>
  );
}
