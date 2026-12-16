"use client";

/**
 * EventPanel: scheduled / held / cancelled meetings (or site visits) from the database, for one project (tab) or the whole firm (page).
 * Role matrix (enforced by the API; the UI only mirrors it): Admin everything; Team Lead on their own projects; Staff view site visits
 * only, and schedule / edit MEETINGS of their own projects (only the organiser, the project's Team Lead or an Admin cancels one);
 * Accounts see counts only. Meetings open in the MeetingDrawer (schedule, edit, held); site visits keep the dialogs. A record that is still scheduled but whose time has passed is flagged overdue.
 */
import { inviteSummary } from "@/lib/invite-summary";
import { isHttpUrl } from "@/lib/safe-link";
import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { format, parseISO } from "date-fns";
import { CalendarDays, ChevronDown, ChevronUp, Clock, Link2, MapPin, Pencil, Plus, RefreshCw, Search, Trash2, Users } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { toast } from "@/lib/store/toast.store";
import { useProjects } from "@/hooks/useProjects";
import { useEvents, useEventCounts, useEventMutations, titleOf, notesOf, type EventKind, type EventRecord, type EventStatus } from "@/hooks/useEvents";
import { getTodayInTimezone } from "@/lib/timezone";
import { CancelDialog, DeleteDialog, HeldDialog, KIND_UI, MODE_LABEL, NotesDialog, RescheduleDialog, ScheduleDialog, type Person } from "./EventDialogs";
import { MeetingDrawer } from "@/components/meetings/MeetingDrawer";

const FEATURE: Record<EventKind, string> = { meeting: "MEETINGS", siteVisit: "SITE_REPORTS" };
// Neutrals come from src/styles/tokens.css (MEET-03); the status hues stay as they are.
const C = { card: "var(--color-bg-card)", line: "var(--color-border)", text: "var(--color-text-primary)", muted: "var(--color-text-muted)", green: "#6FDC95", amber: "#FFC38A", red: "#FF9A8F", blue: "#7DD3FC" };
const STATUS_STYLE: Record<EventStatus, { color: string; label: string }> = { scheduled: { color: C.blue, label: "Scheduled" }, held: { color: C.green, label: "Held" }, cancelled: { color: C.red, label: "Cancelled" } };

const pill = (color: string): React.CSSProperties => ({ display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 9px", borderRadius: 99, fontSize: 11, fontWeight: 600, color, border: `1px solid color-mix(in srgb, ${color} 33%, transparent)`, background: `color-mix(in srgb, ${color} 9%, transparent)` });
const smallBtn = (danger = false, disabled = false): React.CSSProperties => ({ minHeight: 30, display: "inline-flex", alignItems: "center", gap: 4, whiteSpace: "nowrap", padding: "0 12px", borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.5 : 1, background: "transparent", color: danger ? C.red : C.text, border: `1px solid ${danger ? "rgba(255,154,143,0.4)" : C.line}` });

function prettyDate(date: string) { try { return format(parseISO(date), "EEE d MMM yyyy"); } catch { return date; } }

type Dialog = { type: "schedule" } | { type: "edit" | "reschedule" | "cancel" | "held" | "notes" | "delete"; event: EventRecord } | null;

export function EventPanel({ kind, projectId, firmSlug, renderExtra }: { kind: EventKind; projectId?: string; firmSlug: string; renderExtra?: (e: EventRecord) => React.ReactNode }) {
  const ui = KIND_UI[kind];
  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const firmId = firm?.id ?? "";
  const role = user?.role ?? "";
  const featureOn = !!firm?.enabledFeatures?.includes(FEATURE[kind]);
  const isAccounts = role === "accounts";
  const isAdmin = role === "admin";
  const canWriteRole = isAdmin || role === "team_lead";
  const today = getTodayInTimezone(firm?.timezone || "Asia/Kolkata");

  const eventsQ = useEvents(kind, firmId, projectId, featureOn && !isAccounts);
  const countsQ = useEventCounts(firmId, projectId, featureOn && isAccounts);
  const projectsQ = useProjects(firmId, { enabled: featureOn && !isAccounts });
  const m = useEventMutations(kind);

  const [dialog, setDialog] = useState<Dialog>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [search, setSearch] = useState("");
  const [projectFilter, setProjectFilter] = useState("all");
  const [showCancelled, setShowCancelled] = useState(false);

  const projects = useMemo(() => projectsQ.data ?? [], [projectsQ.data]);
  const writableProjects = useMemo(() => projects.filter((p) => p.status !== "cancelled"), [projects]);
  const membersOf = (pid: string): Person[] => {
    const p = projects.find((x) => x.id === pid);
    if (!p) return [];
    const out = new Map<string, string>();
    if (p.teamLead) out.set(p.teamLead.id, p.teamLead.name);
    for (const sm of p.staffMembers ?? []) if ((sm.status ?? "active") === "active" && sm.user) out.set(sm.user.id, sm.user.name);
    return Array.from(out, ([id, name]) => ({ id, name }));
  };
  const thisProject = projectId ? projects.find((p) => p.id === projectId) : undefined;
  // Staff schedule meetings on projects they belong to (owner decision 2026-12-10); site visits stay Admin / Team Lead.
  const isMember = (p: (typeof projects)[number]) => (p.staffMembers ?? []).some((sm) => sm.user?.id === user?.id && (sm.status ?? "active") === "active");
  const mayScheduleOn = (p: (typeof projects)[number]) => p.status !== "cancelled" && (canWriteRole || (kind === "meeting" && role === "staff" && isMember(p)));
  const schedulable = useMemo(() => writableProjects.filter(mayScheduleOn), [writableProjects, role, kind, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const canCreate = projectId ? !!thisProject && mayScheduleOn(thisProject) : schedulable.length > 0;
  const clientNameOf = (pid: string) => (projects.find((x) => x.id === pid) as { clientName?: string } | undefined)?.clientName || null;
  const [drawer, setDrawer] = useState<{ meeting?: EventRecord } | null>(null);
  const openSchedule = () => (kind === "meeting" ? setDrawer({}) : setDialog({ type: "schedule" }));

  // Deep link from the dashboard Quick Actions "+" menu: /meetings?new=1 or /site-reports?new=1 opens the Schedule dialog on the firm-wide page.
  // Only for roles that may create (canCreate waits for the projects to load) and never on a project tab. The param is then stripped so a
  // refresh does not reopen the dialog. State is adjusted during render (no setState in an effect); only the URL cleanup is an effect.
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const wantsNew = !projectId && searchParams?.get("new") === "1";
  const [newHandled, setNewHandled] = useState(false);
  if (wantsNew && canCreate && !newHandled) {
    setNewHandled(true);
    openSchedule();
  } else if (!wantsNew && newHandled) {
    setNewHandled(false);
  }
  useEffect(() => {
    if (newHandled && wantsNew) router.replace(pathname, { scroll: false });
  }, [newHandled, wantsNew, pathname, router]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (eventsQ.data ?? []).filter((e) => (projectFilter === "all" || e.projectId === projectFilter) && (!q || titleOf(e).toLowerCase().includes(q) || (e.projectName ?? "").toLowerCase().includes(q)));
  }, [eventsQ.data, search, projectFilter]);
  const scheduled = rows.filter((e) => e.status === "scheduled").sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const held = rows.filter((e) => e.status === "held").sort((a, b) => b.startsAt.localeCompare(a.startsAt));
  const cancelled = rows.filter((e) => e.status === "cancelled").sort((a, b) => b.startsAt.localeCompare(a.startsAt));
  const overdueCount = scheduled.filter((e) => e.overdue).length;

  // ── Disabled / counts-only / error states ────────────────────────────────────────────────────────────────────────
  if (!firm || !user) return null;
  if (!featureOn) {
    return (
      <div className="pw-card" style={{ padding: 28, textAlign: "center", color: C.muted }} data-testid="events-disabled">
        <CalendarDays size={28} style={{ opacity: 0.5 }} />
        <div style={{ marginTop: 8, color: C.text, fontWeight: 600 }}>{ui.One}s are not enabled for this firm</div>
        <div style={{ fontSize: 12, marginTop: 4 }}>Ask your platform administrator to enable the {ui.one} feature.</div>
      </div>
    );
  }
  if (isAccounts) {
    const c = kind === "meeting" ? countsQ.data?.meetings : countsQ.data?.siteVisits;
    return (
      <div className="pw-card" style={{ padding: 20 }} data-testid="events-counts-only">
        <div style={{ color: C.text, fontWeight: 600, marginBottom: 4 }}>{ui.One}s</div>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 12 }}>Accounts can see counts only, not titles or notes.</div>
        {countsQ.isError ? <div role="alert" style={{ color: C.red, fontSize: 13 }}>{countsQ.error instanceof Error ? countsQ.error.message : "Could not load the counts."}</div>
          : !c ? <div style={{ color: C.muted, fontSize: 13 }}>{countsQ.isLoading ? "Loading…" : "No data."}</div>
          : <CountsRow held={c.held} scheduled={c.scheduled} overdue={c.overdue} cancelled={c.cancelled} />}
      </div>
    );
  }

  const header = (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
      <CountsRow held={held.length} scheduled={scheduled.length} overdue={overdueCount} cancelled={cancelled.length} />
      <div className={projectId ? undefined : "m-filters"} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        {!projectId && (
          <>
            <div style={{ position: "relative" }}>
              <Search size={13} style={{ position: "absolute", left: 9, top: 11, color: C.muted }} />
              <input aria-label={`Search ${ui.one}s`} placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ minHeight: 34, padding: "0 10px 0 28px", borderRadius: 8, background: "var(--color-bg-input)", color: C.text, border: `1px solid ${C.line}`, fontSize: 12 }} />
            </div>
            <select aria-label="Project filter" value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)} style={{ minHeight: 34, padding: "0 8px", borderRadius: 8, background: "var(--color-bg-input)", color: C.text, border: `1px solid ${C.line}`, fontSize: 12 }}>
              <option value="all">All projects</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </>
        )}
        {canCreate && <button type="button" onClick={openSchedule} style={{ minHeight: 34, padding: "0 14px", borderRadius: 8, background: C.green, color: "#0B0B0B", border: 0, fontWeight: 700, fontSize: 13, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6 }}><Plus size={14} /> Schedule {ui.one}</button>}
      </div>
    </div>
  );

  if (eventsQ.isLoading) return <div className="pw-card" style={{ padding: 28, color: C.muted }} aria-busy="true">Loading {ui.one}s…</div>;
  if (eventsQ.isError) {
    return (
      <div className="pw-card" style={{ padding: 24 }} role="alert" data-testid="events-error">
        <div style={{ color: C.red, fontWeight: 600 }}>Could not load {ui.one}s</div>
        <div style={{ color: C.muted, fontSize: 12, margin: "6px 0 12px" }}>{eventsQ.error instanceof Error ? eventsQ.error.message : "Unexpected error"}</div>
        <button type="button" className="m-touch" onClick={() => eventsQ.refetch()} style={smallBtn()}><RefreshCw size={12} style={{ verticalAlign: "-2px" }} /> Retry</button>
      </div>
    );
  }

  const onAction = (type: "edit" | "reschedule" | "cancel" | "held" | "notes" | "delete", e: EventRecord) => {
    if (kind === "meeting" && (type === "edit" || type === "held")) setDrawer({ meeting: e });
    else setDialog({ type, event: e });
  };
  const section = (title: string, items: EventRecord[], color: string, emptyText: string, extra?: React.ReactNode) => (
    <section style={{ marginBottom: 18 }} aria-label={`${title} ${ui.one}s`}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
        <span style={{ width: 8, height: 8, borderRadius: "50%", background: color }} />
        <span style={{ fontSize: 13, fontWeight: 700, color: C.text }}>{title}</span>
        <span style={{ fontSize: 12, color: C.muted }}>{items.length}</span>
        {extra}
      </div>
      {items.length === 0 ? <div style={{ padding: "14px 16px", border: `1px dashed ${C.line}`, borderRadius: 10, fontSize: 12, color: C.muted }}>{emptyText}</div>
        : <div style={{ display: "grid", gap: 8 }}>{items.map((e) => (
          <EventCard key={e.id} kind={kind} event={e} firmSlug={firmSlug} showProject={!projectId} today={today} isAdmin={isAdmin} open={!!expanded[e.id]} renderExtra={renderExtra}
            onToggle={() => setExpanded((x) => ({ ...x, [e.id]: !x[e.id] }))} onAction={(type) => onAction(type, e)} />
        ))}</div>}
    </section>
  );

  const nothing = (eventsQ.data ?? []).length === 0;
  return (
    <div style={{ marginTop: projectId ? 20 : 0 }} data-testid={`${kind}-panel`}>
      {header}
      {nothing ? (
        <div className="pw-card" style={{ padding: 36, textAlign: "center", color: C.muted }} data-testid="events-empty">
          <CalendarDays size={30} style={{ opacity: 0.45 }} />
          <div style={{ marginTop: 8, color: C.text, fontWeight: 600 }}>No {ui.one}s yet</div>
          <div style={{ fontSize: 12, marginTop: 4 }}>{canCreate ? `Schedule the first ${ui.one}${projectId ? " for this project" : ""}.` : role === "staff" ? `${ui.One}s of your projects will appear here once your team lead schedules them.` : `Nothing to show.`}</div>
        </div>
      ) : (
        <>
          {section("Scheduled", scheduled, C.blue, `No upcoming ${ui.one}s.`, overdueCount > 0 ? <span style={pill(C.amber)} data-testid="overdue-summary">{overdueCount} overdue</span> : null)}
          {section("Held", held, C.green, `No ${ui.one} has been held yet.`)}
          <section aria-label={`Cancelled ${ui.one}s`}>
            <button type="button" className="m-touch" onClick={() => setShowCancelled((v) => !v)} style={{ ...smallBtn(), display: "inline-flex", gap: 6, alignItems: "center", marginBottom: 8 }} aria-expanded={showCancelled}>
              {showCancelled ? <ChevronUp size={12} /> : <ChevronDown size={12} />} Cancelled ({cancelled.length})
            </button>
            {showCancelled && (cancelled.length === 0 ? <div style={{ padding: "14px 16px", border: `1px dashed ${C.line}`, borderRadius: 10, fontSize: 12, color: C.muted }}>No cancelled {ui.one}s.</div>
              : <div style={{ display: "grid", gap: 8 }}>{cancelled.map((e) => (
                <EventCard key={e.id} kind={kind} event={e} firmSlug={firmSlug} showProject={!projectId} today={today} isAdmin={isAdmin} open={!!expanded[e.id]} renderExtra={renderExtra}
                  onToggle={() => setExpanded((x) => ({ ...x, [e.id]: !x[e.id] }))} onAction={(type) => onAction(type, e)} />))}</div>)}
          </section>
          {rows.length === 0 && <div style={{ marginTop: 12, fontSize: 12, color: C.muted }}>No {ui.one}s match your filters.</div>}
        </>
      )}

      {kind === "meeting" && (
        <MeetingDrawer open={!!drawer} onClose={() => setDrawer(null)} projectId={projectId} projects={projectId ? undefined : schedulable.map((p) => ({ id: p.id, name: p.name }))}
          meeting={drawer?.meeting ? (eventsQ.data ?? []).find((x) => x.id === drawer.meeting!.id) ?? drawer.meeting : undefined}
          membersOf={membersOf} clientNameOf={clientNameOf} meId={user.id} today={today} />
      )}
      {dialog?.type === "schedule" && (
        <ScheduleDialog kind={kind} projects={projectId ? undefined : schedulable.map((p) => ({ id: p.id, name: p.name }))} defaultProjectId={projectId} members={membersOf} today={today} onClose={() => setDialog(null)}
          onSubmit={async (v) => { await m.create.mutateAsync(v); toast(`${ui.One} scheduled`, "success"); }} />
      )}
      {dialog?.type === "edit" && <ScheduleDialog kind={kind} existing={dialog.event} members={membersOf} today={today} onClose={() => setDialog(null)} onSubmit={async (v) => { await m.update.mutateAsync({ id: dialog.event.id, data: v.data }); toast(`${ui.One} updated`, "success"); }} />}
      {dialog?.type === "reschedule" && <RescheduleDialog kind={kind} event={dialog.event} onClose={() => setDialog(null)} onSubmit={async (data) => { await m.reschedule.mutateAsync({ id: dialog.event.id, data }); toast(`${ui.One} rescheduled`, "success"); }} />}
      {dialog?.type === "cancel" && <CancelDialog kind={kind} event={dialog.event} onClose={() => setDialog(null)} onSubmit={async (reason) => { await m.cancel.mutateAsync({ id: dialog.event.id, reason }); toast(`${ui.One} cancelled`, "default"); }} />}
      {dialog?.type === "held" && <HeldDialog kind={kind} event={dialog.event} onClose={() => setDialog(null)} onSubmit={async (data) => { await m.held.mutateAsync({ id: dialog.event.id, data }); toast(`${ui.One} marked as held`, "success"); }} />}
      {dialog?.type === "notes" && <NotesDialog kind={kind} event={dialog.event} onClose={() => setDialog(null)} onSubmit={async (data) => { await m.notes.mutateAsync({ id: dialog.event.id, data }); toast("Notes saved", "success"); }} />}
      {dialog?.type === "delete" && <DeleteDialog kind={kind} event={dialog.event} onClose={() => setDialog(null)} onSubmit={async () => { await m.remove.mutateAsync(dialog.event.id); toast(`${ui.One} deleted`, "default"); }} />}
    </div>
  );
}

function CountsRow({ held, scheduled, overdue, cancelled }: { held: number; scheduled: number; overdue: number; cancelled: number }) {
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }} data-testid="event-counts">
      <span style={pill(C.green)}><b data-testid="count-held">{held}</b> held</span>
      <span style={pill(C.blue)}><b data-testid="count-scheduled">{scheduled}</b> scheduled</span>
      {overdue > 0 && <span style={pill(C.amber)}><b data-testid="count-overdue">{overdue}</b> overdue</span>}
      <span style={pill(C.muted)}><b data-testid="count-cancelled">{cancelled}</b> cancelled</span>
    </div>
  );
}

function EventCard({ kind, event: e, firmSlug, showProject, today, isAdmin, open, onToggle, onAction, renderExtra }: {
  kind: EventKind; event: EventRecord; firmSlug: string; showProject: boolean; today: string; isAdmin: boolean; open: boolean; onToggle: () => void; renderExtra?: (e: EventRecord) => React.ReactNode;
  onAction: (a: "edit" | "reschedule" | "cancel" | "held" | "notes" | "delete") => void;
}) {
  const ui = KIND_UI[kind];
  const st = STATUS_STYLE[e.status];
  const future = e.date > today;
  const canDelete = isAdmin && (e.status === "cancelled" || (e.status === "scheduled" && e.scheduleChanges.length === 0));
  const attendedCount = e.attendees.filter((a) => a.attended === true).length;
  return (
    <article style={{ background: C.card, border: `1px solid ${e.overdue ? "rgba(255,195,138,0.5)" : C.line}`, borderRadius: 10, padding: "12px 14px", opacity: e.status === "cancelled" ? 0.85 : 1 }} data-testid="event-card" data-status={e.status}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "flex-start", cursor: "pointer" }} onClick={onToggle}>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            {/* The title is the keyboard way to expand the card; the header's own click stays for the mouse (MEET-02). */}
            <button type="button" aria-expanded={open} onClick={(ev) => { ev.stopPropagation(); onToggle(); }} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{ all: "unset", cursor: "pointer", fontSize: 14, fontWeight: 600, color: C.text, textDecoration: e.status === "cancelled" ? "line-through" : "none" }}>{titleOf(e)}</button>
            <span style={pill(st.color)}>{st.label}</span>
            {e.overdue && <span style={pill(C.amber)} data-testid="overdue-badge" title="Its date has passed: mark it held or cancel it">Overdue — mark held or cancel</span>}
            {e.scheduleChanges.length > 0 && <span style={pill(C.muted)}>Rescheduled ×{e.scheduleChanges.length}</span>}
          </div>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 6, fontSize: 12, color: C.muted }}>
            <span style={{ display: "inline-flex", gap: 4, alignItems: "center" }}><Clock size={12} /> {prettyDate(e.date)} · {e.time} · {e.durationMinutes} min</span>
            {kind === "meeting" && e.mode && <span>{MODE_LABEL[e.mode] ?? e.mode}</span>}
            {e.location && <span style={{ display: "inline-flex", gap: 4, alignItems: "center" }}><MapPin size={12} /> {e.location}</span>}
            {(e.attendees.length > 0 || (kind === "meeting" && (e.clientAttending || (e.consultants?.length ?? 0) > 0))) && <span style={{ display: "inline-flex", gap: 4, alignItems: "center" }}><Users size={12} /> {e.status === "held" && e.attendees.length > 0 ? `${attendedCount} of ${e.attendees.length} attended` : kind === "meeting" ? `${inviteSummary(e.attendees.length, e.clientAttending, e.consultants?.length ?? 0)} invited` : `${e.attendees.length} invited`}</span>}
            {showProject && e.projectName && <Link href={`/${firmSlug}/projects/${e.projectId}?tab=${kind === "meeting" ? "meetings" : "site-visits"}`} onClick={(ev) => ev.stopPropagation()} style={{ color: C.green, textDecoration: "none" }} className="hover:underline">{e.projectName}</Link>}
          </div>
        </div>
        {open ? <ChevronUp size={16} color={C.muted} /> : <ChevronDown size={16} color={C.muted} />}
      </div>

      {open && (
        <div style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${C.line}`, display: "grid", gap: 10, fontSize: 12, color: C.text }}>
          {kind === "meeting" && isHttpUrl(e.meetingLink) && <div style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><Link2 size={12} color={C.muted} /> <a href={e.meetingLink} target="_blank" rel="noopener noreferrer" style={{ color: C.blue }}>{e.meetingLink}</a></div>}
          {e.agenda && <Detail label="Agenda" value={e.agenda} />}
          {e.clientAttending && <Detail label="Client" value="Client attending" />}
          {e.attendees.length > 0 && (
            <div><div style={{ color: C.muted, marginBottom: 4 }}>{e.status === "held" ? "Attendance" : "Invited"}</div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{e.attendees.map((a) => (
                <span key={a.userId} style={pill(a.attended === true ? C.green : a.attended === false ? C.muted : C.blue)}>{a.name}{a.attended === true ? " ✓" : a.attended === false ? " — absent" : ""}</span>))}</div></div>
          )}
          {notesOf(e) && <Detail label={ui.notesLabel} value={notesOf(e)!} />}
          {kind === "meeting" && e.expenseNote && <Detail label="Expense note" value={e.expenseNote} />}
          {e.status === "cancelled" && <Detail label="Cancelled" value={`${e.cancelReason ?? ""}${e.cancelledAt ? ` · ${format(new Date(e.cancelledAt), "d MMM yyyy, HH:mm")}` : ""}`} danger />}
          {e.scheduleChanges.length > 0 && (
            <div data-testid="schedule-history"><div style={{ color: C.muted, marginBottom: 4 }}>Reschedule history</div>
              <ul style={{ margin: 0, paddingLeft: 16, display: "grid", gap: 3 }}>{e.scheduleChanges.map((c) => (
                <li key={c.id}>{c.fromDate} {c.fromTime} → {c.toDate} {c.toTime}{c.toDuration !== c.fromDuration ? ` (${c.fromDuration} → ${c.toDuration} min)` : ""} · by {c.changedByName ?? "someone"} on {format(new Date(c.changedAt), "d MMM, HH:mm")}{c.reason ? ` — ${c.reason}` : ""}</li>))}</ul></div>
          )}
          {renderExtra?.(e)}
          {(e.canManage || canDelete) && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 2 }}>
              {e.canManage && e.status === "scheduled" && (
                <>
                  <button type="button" className="m-touch" style={smallBtn()} onClick={() => onAction("edit")}><Pencil size={11} style={{ verticalAlign: "-1px" }} /> {kind === "meeting" ? "Open" : "Edit"}</button>
                  <button type="button" className="m-touch" style={smallBtn()} onClick={() => onAction("reschedule")}>Reschedule</button>
                  <button type="button" className="m-touch" style={smallBtn(false, future)} disabled={future} title={future ? `Can be marked held from ${e.date}` : undefined} onClick={() => onAction("held")}>Mark held</button>
                  {(kind !== "meeting" || e.canCancel) && <button type="button" className="m-touch" style={smallBtn(true)} onClick={() => onAction("cancel")}>Cancel</button>}
                </>
              )}
              {e.canManage && e.status === "held" && <button type="button" className="m-touch" style={smallBtn()} onClick={() => onAction("notes")}>Amend notes</button>}
              {canDelete && <button type="button" className="m-touch" style={smallBtn(true)} onClick={() => onAction("delete")}><Trash2 size={11} style={{ verticalAlign: "-1px" }} /> Delete</button>}
            </div>
          )}
        </div>
      )}
    </article>
  );
}

function Detail({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
  return <div><div style={{ color: C.muted, marginBottom: 2 }}>{label}</div><div style={{ whiteSpace: "pre-wrap", color: danger ? C.red : C.text }}>{value}</div></div>;
}
