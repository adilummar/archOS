"use client";

/**
 * SiteVisitDrawer: one site visit in a side panel, used to schedule a new visit and to open / edit an existing one.
 *
 * Two modes (Quick schedule / Complete setup) and two sizes (single column / two columns). Complete setup shows six sections:
 * Details, Team & invitees (with a warn-only clash check), Site report, Issues, Photos and Visit status.
 * Saves through the visit endpoints (create / edit / reschedule / cancel / mark held / amend notes) and the visit's linked site
 * report (arrived / left, decisions, follow-up priority, next visit date: a date creates the follow-up visit). Issue re-check ticks
 * and "raise a new issue" act immediately. Photos are still "coming soon".
 *
 * Roles mirror the API: Admin and the project's Team Lead manage the visit; Staff see it and may write the site report.
 */
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { format, parseISO } from "date-fns";
import { AlertTriangle, Check, ChevronDown, ChevronRight, ExternalLink, Loader2, Maximize2, Minimize2, RefreshCw } from "lucide-react";
import { VisitTypePicker } from "./VisitTypePicker";
import { IssueCard, isOverdue, sortIssues } from "./SiteIssues";
import { Drawer } from "@/components/shared/Drawer";
import { toast } from "@/lib/store/toast.store";
import { C, CancelDialog, RescheduleDialog, input, label, type Person } from "@/components/events/EventDialogs";
import {
  useEventMutations, useSiteIssueMutations, useSiteReportMutations, useSiteVisitClashes,
  type ClashPerson, type EventRecord, type IssuePriority, type SiteIssueRecord, type SiteReportRecord,
} from "@/hooks/useEvents";

type Mode = "quick" | "complete";
type SectionId = "details" | "team" | "report" | "issues" | "photos" | "status";
type SectionState = "not_started" | "in_progress" | "completed" | "soon";
type TargetStatus = "scheduled" | "held" | "cancelled";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const WEATHER = ["Clear", "Cloudy", "Rain", "Hot", "Windy"];
const VIEW_KEY = "archos.siteVisit.view";

const STATE_COLOR: Record<SectionState, string> = { not_started: C.muted, in_progress: C.amber, completed: C.green, soon: C.muted };

const prettyDay = (d: string) => { try { return format(parseISO(d), "EEE, MMM d"); } catch { return d; } };
const addMinutes = (time: string, mins: number) => { const [h, m] = time.split(":").map(Number); const t = h * 60 + m + mins; return t; };
const overlaps = (aTime: string, aDur: number, bTime: string, bDur: number) => {
  const a0 = addMinutes(aTime, 0), a1 = a0 + aDur, b0 = addMinutes(bTime, 0), b1 = b0 + bDur;
  return a0 < b1 && b0 < a1;
};
const minutesBetween = (a: string, b: string) => (TIME_RE.test(a) && TIME_RE.test(b) ? addMinutes(b, 0) - addMinutes(a, 0) : null);
const hm = (mins: number) => { const h = Math.floor(mins / 60), m = mins % 60; return h && m ? `${h}h ${m}m` : h ? `${h}h` : `${m}m`; };
const mapsLink = (place: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;

const WIDE_QUERY = "(min-width: 1100px)";
function useIsWide() {
  return useSyncExternalStore(
    (cb) => { const mq = window.matchMedia(WIDE_QUERY); mq.addEventListener("change", cb); return () => mq.removeEventListener("change", cb); },
    () => window.matchMedia(WIDE_QUERY).matches,
    () => false,
  );
}
function readExpandedPref(): boolean {
  try { return typeof window !== "undefined" && window.localStorage.getItem(VIEW_KEY) !== "collapsed"; } catch { return true; }
}

const smallBtn: React.CSSProperties = { minHeight: 32, padding: "0 12px", borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: "pointer", background: "transparent", color: C.text, border: `1px solid ${C.line}`, display: "inline-flex", alignItems: "center", gap: 6 };
const segWrap: React.CSSProperties = { display: "inline-flex", gap: 4, padding: 4, borderRadius: 10, border: `1px solid ${C.line}`, background: "#0F0F0F" };
const segBtn = (on: boolean): React.CSSProperties => ({ background: on ? "rgba(111,220,149,0.16)" : "transparent", border: 0, borderRadius: 7, padding: "8px 12px", fontSize: 13, fontWeight: on ? 600 : 400, color: on ? C.text : C.muted, cursor: "pointer" });
const soonNote: React.CSSProperties = { padding: "12px 14px", border: `1px dashed ${C.line}`, borderRadius: 10, fontSize: 12, color: C.muted, textAlign: "center" };

export interface SiteVisitDrawerProps {
  open: boolean;
  onClose: () => void;
  projectId: string;
  /** The visit to open; undefined schedules a new one. */
  visit?: EventRecord;
  /** Scroll to this section when the drawer opens (Start / write report). */
  focus?: "report";
  /** Project members who can be invited (lead + active staff). */
  members: Person[];
  /** The caller may schedule visits on this project (Admin / its Team Lead, project not cancelled). */
  canCreate: boolean;
  /** The caller may write site reports (Admin / Team Lead / Staff). */
  canReport: boolean;
  /** The project's site reports (to find the ones linked to this visit). */
  reports: SiteReportRecord[];
  /** The project's site issues (open ones are offered for re-checking). */
  issues: SiteIssueRecord[];
  /** All the project's visits (to show the follow-up a report created). */
  allVisits: EventRecord[];
  today: string;
}

export function SiteVisitDrawer(props: SiteVisitDrawerProps) {
  // Remount on every open / visit switch so the form always starts from the record.
  if (!props.open) return <Drawer open={false} onClose={props.onClose}>{null}</Drawer>;
  return <DrawerBody key={props.visit?.id ?? "new"} {...props} />;
}

function DrawerBody({ onClose, projectId, visit, focus, members, canCreate, canReport, reports, issues, allVisits, today }: SiteVisitDrawerProps) {
  const isNew = !visit;
  const canManage = isNew ? canCreate : visit.canManage;
  const editableDetails = canManage && (isNew || visit.status === "scheduled");
  const m = useEventMutations("siteVisit");
  const rm = useSiteReportMutations();

  // ── View preferences ──────────────────────────────────────────────────────────────────────────────────────────────
  const wide = useIsWide();
  const [mode, setMode] = useState<Mode>(isNew ? "quick" : "complete");
  const [expandedPref, setExpandedPref] = useState<boolean>(readExpandedPref);
  const expanded = expandedPref && wide && mode === "complete";
  useEffect(() => { try { window.localStorage.setItem(VIEW_KEY, expandedPref ? "expanded" : "collapsed"); } catch { /* private mode */ } }, [expandedPref]);
  const [closedSections, setClosedSections] = useState<Set<SectionId>>(new Set());
  const toggleSection = (id: SectionId) => setClosedSections((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  // ── Visit fields ──────────────────────────────────────────────────────────────────────────────────────────────────
  const [title, setTitle] = useState(visit?.purpose ?? "");
  const [date, setDate] = useState(visit?.date ?? today);
  const [time, setTime] = useState(visit?.time ?? "10:00");
  const [duration, setDuration] = useState(String(visit?.durationMinutes ?? 120));
  const [location, setLocation] = useState(visit?.location ?? "");
  const [agenda, setAgenda] = useState(visit?.agenda ?? "");
  const [client, setClient] = useState(visit?.clientAttending ?? false);
  const [chosen, setChosen] = useState<string[]>(visit?.attendees.map((a) => a.userId) ?? []);
  const [visitTypeId, setVisitTypeId] = useState(visit?.visitTypeId ?? "");
  const [assigneeId, setAssigneeId] = useState(visit?.assigneeId ?? "");
  const [locationLink, setLocationLink] = useState(visit?.locationLink ?? "");
  const people = useMemo(() => {
    const map = new Map(members.map((p) => [p.id, p.name]));
    for (const a of visit?.attendees ?? []) if (!map.has(a.userId)) map.set(a.userId, a.name);
    return Array.from(map, ([id, name]) => ({ id, name }));
  }, [members, visit]);

  // ── Linked site report ────────────────────────────────────────────────────────────────────────────────────────────
  const linked = useMemo(() => (visit ? reports.filter((r) => r.siteVisitId === visit.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt)) : []), [reports, visit]);
  const report = linked[0];
  const [rDate, setRDate] = useState(report?.date ?? (visit && visit.date <= today ? visit.date : today));
  const [work, setWork] = useState(report?.workCompleted ?? "");
  const [issuesText, setIssuesText] = useState(report?.mistakesOrIssues ?? "");
  const [materials, setMaterials] = useState(report?.materialsReceived ?? "");
  const [weather, setWeather] = useState(report?.weather ?? "");
  const [workers, setWorkers] = useState(report?.workersPresent != null ? String(report.workersPresent) : "");
  const [arrived, setArrived] = useState(report?.arrivedTime ?? "");
  const [left, setLeft] = useState(report?.leftTime ?? "");
  const [decisions, setDecisions] = useState(report?.decisions ?? "");
  const [followUp, setFollowUp] = useState<string>(report?.followUpPriority ?? "");
  const [nextDate, setNextDate] = useState(report?.nextVisitDate ?? "");
  const [cancelFollowUp, setCancelFollowUp] = useState<boolean | null>(null);
  const followUpVisit = report?.nextVisitId ? allVisits.find((v) => v.id === report.nextVisitId) : undefined;
  const reportAllowed = !isNew && visit.status !== "cancelled" && canReport && visit.date <= today;
  const reportEditable = reportAllowed && (!report || report.canManage);

  // ── Status ────────────────────────────────────────────────────────────────────────────────────────────────────────
  const [target, setTarget] = useState<TargetStatus>(visit?.status ?? "scheduled");
  const [attended, setAttended] = useState<string[]>(visit?.attendees.map((a) => a.userId) ?? []);
  const [observations, setObservations] = useState(visit?.observations ?? "");
  const [dialog, setDialog] = useState<"reschedule" | "cancel" | null>(null);

  // ── Clash check (warn only; only for people who can schedule) ─────────────────────────────────────────────────────
  const clashesQ = useSiteVisitClashes(projectId, date, visit?.id, canManage && (isNew || visit.status === "scheduled"));
  const clashBy = useMemo(() => new Map((clashesQ.data?.people ?? []).map((p) => [p.userId, p])), [clashesQ.data]);

  // ── Validation and dirtiness ──────────────────────────────────────────────────────────────────────────────────────
  const dur = Number(duration);
  const w = workers.trim() === "" ? null : Number(workers);
  const missing: string[] = [];
  if (!title.trim()) missing.push("Visit title");
  if (isNew) {
    if (!DATE_RE.test(date)) missing.push("Date");
    if (!TIME_RE.test(time)) missing.push("Time");
    if (!Number.isInteger(dur) || dur < 5 || dur > 1440) missing.push("Duration (5–1440 min)");
  }
  const clearingFollowUp = !!report?.nextVisitDate && !nextDate && followUpVisit?.status === "scheduled";
  if (locationLink.trim() && !/^https?:\/\//i.test(locationLink.trim())) missing.push("Site location link (must start with http:// or https://)");
  const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  const detailsDirty = !isNew && editableDetails && (
    title.trim() !== (visit.purpose ?? "") || (location.trim() || null) !== (visit.location ?? null) || (agenda.trim() || null) !== (visit.agenda ?? null)
    || client !== visit.clientAttending || !sameIds(chosen, visit.attendees.map((a) => a.userId))
    || (visitTypeId || null) !== (visit.visitTypeId ?? null) || (assigneeId || null) !== (visit.assigneeId ?? null) || (locationLink.trim() || null) !== (visit.locationLink ?? null));
  const reportDirty = reportEditable && (report
    ? rDate !== report.date || work.trim() !== report.workCompleted || (issuesText.trim() || null) !== report.mistakesOrIssues || (materials.trim() || null) !== report.materialsReceived
      || (weather.trim() || null) !== report.weather || w !== report.workersPresent
      || (arrived || null) !== (report.arrivedTime ?? null) || (left || null) !== (report.leftTime ?? null) || (decisions.trim() || null) !== (report.decisions ?? null)
      || (followUp || null) !== (report.followUpPriority ?? null) || (nextDate || null) !== (report.nextVisitDate ?? null)
    : !!(work.trim() || issuesText.trim() || materials.trim() || weather.trim() || workers.trim() || arrived || left || decisions.trim() || followUp || nextDate));
  if (reportDirty) {
    if (!work.trim()) missing.push("Work progress observed (site report)");
    if (!DATE_RE.test(rDate)) missing.push("Report date");
    if (w !== null && (!Number.isInteger(w) || w < 0)) missing.push("People on site (a whole number)");
    if (arrived && left && left <= arrived) missing.push("Left must be later than arrived");
    if (nextDate && nextDate < today && nextDate !== (report?.nextVisitDate ?? "")) missing.push("Next visit date cannot be in the past");
    if (clearingFollowUp && cancelFollowUp === null) missing.push("Choose what happens to the follow-up visit");
  }
  const statusDirty = !isNew && canManage && (target !== visit.status || (visit.status === "held" && (observations.trim() || null) !== (visit.observations ?? null)));
  const dirty = isNew || detailsDirty || reportDirty || statusDirty;
  const valid = missing.length === 0;

  // ── Section states and progress ───────────────────────────────────────────────────────────────────────────────────
  // issues to re-check on this visit = open ones not raised on this very visit
  const toRecheck = issues.filter((i) => i.status === "open" && (!visit || i.raisedOnVisitId !== visit.id));
  const recheckedHere = visit ? toRecheck.filter((i) => i.checks.some((c) => c.siteVisitId === visit.id)).length : 0;
  const state: Record<SectionId, SectionState> = {
    details: location.trim() && agenda.trim() ? "completed" : location.trim() || agenda.trim() ? "in_progress" : "not_started",
    team: chosen.length > 0 ? "completed" : "not_started",
    report: report && !reportDirty ? "completed" : reportDirty ? "in_progress" : "not_started",
    issues: !visit || toRecheck.length === 0 ? "not_started" : recheckedHere === toRecheck.length ? "completed" : recheckedHere > 0 ? "in_progress" : "not_started",
    photos: "soon",
    status: (isNew ? "scheduled" : target) === "scheduled" ? "not_started" : "completed",
  };
  const stateLabel: Record<SectionId, string> = {
    details: state.details === "completed" ? "Completed" : state.details === "in_progress" ? "In progress" : "Not started",
    team: chosen.length > 0 ? `${chosen.length} invited` : "Nobody invited",
    report: report && !reportDirty ? (linked.length > 1 ? `Filed (${linked.length})` : "Filed") : reportDirty ? "In progress" : "Not started",
    issues: !toRecheck.length ? "None to re-check" : visit && visit.status !== "cancelled" ? `${recheckedHere} of ${toRecheck.length} re-checked` : `${toRecheck.length} open`,
    photos: "Coming soon",
    status: { scheduled: "Scheduled", held: "Completed", cancelled: "Cancelled" }[isNew ? "scheduled" : target],
  };
  const progressParts = [!!title.trim(), DATE_RE.test(date) && TIME_RE.test(time), state.details === "completed", state.team === "completed", state.report === "completed", state.status === "completed"];
  const progressPct = (progressParts.filter(Boolean).length / progressParts.length) * 100;

  // ── Focus the report section on "Start / write report" ───────────────────────────────────────────────────────────
  const reportRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (focus !== "report") return;
    const id = requestAnimationFrame(() => reportRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
    return () => cancelAnimationFrame(id);
  }, [focus]);

  // ── Save ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const detailsPayload = () => ({ purpose: title.trim(), location: location.trim() || null, agenda: agenda.trim() || null, clientAttending: client, attendeeIds: chosen, visitTypeId: visitTypeId || null, assigneeId: assigneeId || null, locationLink: locationLink.trim() || null });
  const save = async () => {
    if (busy || !valid || !dirty) return;
    setBusy(true); setError(null);
    let step = "";
    try {
      if (isNew) {
        step = "schedule the visit";
        await m.create.mutateAsync({ projectId, data: { ...detailsPayload(), date, time, durationMinutes: dur } });
        toast("Site visit scheduled", "success");
        onClose();
        return;
      }
      if (detailsDirty) { step = "save the visit details"; await m.update.mutateAsync({ id: visit.id, data: detailsPayload() }); }
      if (reportDirty) {
        step = "save the site report";
        const data = { date: rDate, workCompleted: work.trim(), mistakesOrIssues: issuesText.trim() || null, materialsReceived: materials.trim() || null, weather: weather.trim() || null, workersPresent: w, siteVisitId: visit.id,
          arrivedTime: arrived || null, leftTime: left || null, decisions: decisions.trim() || null, followUpPriority: followUp || null, nextVisitDate: nextDate || null, cancelNextVisit: cancelFollowUp === true };
        if (report) await rm.update.mutateAsync({ id: report.id, data });
        else await rm.create.mutateAsync({ projectId, data });
      }
      if (statusDirty) {
        if (visit.status === "scheduled" && target === "held") {
          step = "mark the visit as held";
          await m.held.mutateAsync({ id: visit.id, data: { attendedUserIds: attended.filter((id) => chosen.includes(id)), observations: observations.trim() || null } });
        } else if (visit.status === "held") {
          step = "save the observations";
          await m.notes.mutateAsync({ id: visit.id, data: { observations: observations.trim() || null } });
        }
      }
      toast(reportDirty && nextDate && nextDate !== (report?.nextVisitDate ?? "") ? `Site visit saved · follow-up visit ${report?.nextVisitId ? "moved to" : "scheduled for"} ${prettyDay(nextDate)}` : "Site visit saved", "success");
      onClose();
    } catch (e) {
      setError(`Could not ${step}: ${(e instanceof Error && e.message) || "something went wrong"}. Anything saved before this step is kept.`);
    } finally {
      setBusy(false);
    }
  };

  // ── Pieces ────────────────────────────────────────────────────────────────────────────────────────────────────────
  const fieldLabel = (text: string, htmlFor?: string, required = false) => (
    <label htmlFor={htmlFor} style={label}>{text}{required && <span style={{ color: C.red }}> *</span>}</label>
  );

  const chipFor = (p: Person) => {
    const on = chosen.includes(p.id);
    const cl = clashBy.get(p.id);
    const dot = cl?.leave ? C.red : cl && (cl.deadlines > 0 || cl.bookings.length > 0) ? C.amber : null;
    const initials = p.name.split(/\s+/).map((s) => s[0]).join("").slice(0, 2).toUpperCase();
    return (
      <button key={p.id} type="button" aria-pressed={on} disabled={!editableDetails || busy} data-testid="invite-chip"
        onClick={() => setChosen((c) => (c.includes(p.id) ? c.filter((x) => x !== p.id) : [...c, p.id]))}
        aria-label={`${p.name}${cl?.leave ? ` (on leave, ${cl.leave})` : dot ? " (busy that day)" : ""}`}
        title={cl?.leave ? `On leave (${cl.leave})` : dot ? "Busy that day" : undefined}
        style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 10px 4px 4px", borderRadius: 99, fontSize: 12, cursor: editableDetails ? "pointer" : "default",
          border: `1px solid ${on ? C.green : C.line}`, background: on ? "rgba(111,220,149,0.12)" : "transparent", color: on ? C.text : C.muted }}>
        <span style={{ width: 22, height: 22, borderRadius: "50%", background: "#0F2A1A", color: C.green, fontSize: 9, fontWeight: 700, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>{initials}</span>
        {p.name}
        {dot && <span aria-hidden style={{ width: 6, height: 6, borderRadius: "50%", background: dot }} />}
      </button>
    );
  };

  const clashLines = (p: ClashPerson): string[] => {
    const out: string[] = [];
    if (p.leave) out.push(p.leave === "approved" ? "on leave" : "has a leave request pending");
    if (p.deadlines > 0) out.push(`${p.deadlines} submission${p.deadlines > 1 ? "s" : ""} due`);
    for (const b of p.bookings) {
      const what = b.kind === "meeting" ? "meeting" : "site visit";
      const clash = TIME_RE.test(time) && Number.isInteger(dur) && overlaps(time, dur, b.time, b.durationMinutes);
      out.push(`${clash ? "overlapping " : ""}${what} at ${b.time}${b.title ? ` (${b.title})` : ""}`);
    }
    return out;
  };

  const clashBox = () => {
    if (!canManage || (!isNew && visit.status !== "scheduled")) return null;
    const box: React.CSSProperties = { padding: "10px 12px", border: `1px dashed ${C.line}`, borderRadius: 10, fontSize: 12 };
    if (!DATE_RE.test(date)) return null;
    if (clashesQ.isLoading) return <div style={{ ...box, color: C.muted }}>Checking leave, submissions and bookings…</div>;
    if (clashesQ.isError) return <div style={{ ...box, color: C.muted }} role="status">Could not run the clash check. <button type="button" onClick={() => clashesQ.refetch()} style={{ background: "none", border: 0, color: C.green, cursor: "pointer", fontSize: 12 }}>Retry</button></div>;
    const hits = chosen.map((id) => clashBy.get(id)).filter((p): p is ClashPerson => !!p && clashLines(p).length > 0);
    if (hits.length === 0) return <div style={{ ...box, color: C.green }} data-testid="clash-ok">✓ No leave, submission or booking clashes on {prettyDay(date)}{chosen.length === 0 ? " (invite people to check them)" : ""}</div>;
    return (
      <div style={{ ...box, borderColor: "rgba(255,195,138,0.45)", color: C.amber }} data-testid="clash-warn" role="status">
        <div style={{ display: "flex", gap: 6, alignItems: "center", fontWeight: 600, marginBottom: 4 }}><AlertTriangle size={13} /> Heads-up for {prettyDay(date)}</div>
        <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 2 }}>
          {hits.map((p) => <li key={p.userId}><span style={{ color: C.text }}>{p.name}</span>: {clashLines(p).join(", ")}</li>)}
        </ul>
        <div style={{ color: C.muted, marginTop: 6 }}>This is a warning only: you can still save.</div>
      </div>
    );
  };

  const sectionBody: Record<SectionId, React.ReactNode> = {
    details: (
      <div style={{ display: "grid", gap: 12 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1.4fr", gap: 10 }}>
          <div>{fieldLabel("Duration (min)", "sv-dur")}
            <input id="sv-dur" type="number" min={5} max={1440} style={input} value={duration} onChange={(e) => setDuration(e.target.value)} disabled={!isNew || busy} title={!isNew ? "Use Reschedule to change it" : undefined} /></div>
          <div>{fieldLabel("Location", "sv-loc")}
            <input id="sv-loc" style={input} value={location} onChange={(e) => setLocation(e.target.value)} maxLength={500} disabled={!editableDetails || busy} placeholder="Site address or area" /></div>
        </div>
        <div>
          {fieldLabel("Site location link", "sv-link")}
          <div style={{ display: "flex", gap: 8 }}>
            <input id="sv-link" style={input} value={locationLink} onChange={(e) => setLocationLink(e.target.value)} maxLength={1000} disabled={!editableDetails || busy}
              placeholder={location.trim() ? "Paste a Google Maps link, or leave empty to search the location" : "https://maps.google.com/…"} />
            {(() => { const href = /^https?:\/\//i.test(locationLink.trim()) ? locationLink.trim() : location.trim() ? mapsLink(location.trim()) : ""; return (
              <a href={href || undefined} target="_blank" rel="noopener noreferrer" aria-disabled={!href}
                style={{ ...smallBtn, minHeight: 38, textDecoration: "none", opacity: href ? 1 : 0.5, pointerEvents: href ? "auto" : "none" }}><ExternalLink size={12} /> Open</a>); })()}
          </div>
        </div>
        <div>{fieldLabel("Agenda / things to check", "sv-agenda")}
          <textarea id="sv-agenda" style={{ ...input, minHeight: 70, resize: "vertical" }} value={agenda} onChange={(e) => setAgenda(e.target.value)} disabled={!editableDetails || busy} placeholder="e.g. Check plinth level and alignment before slab shuttering" /></div>
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: C.text }}>
          <input type="checkbox" checked={client} onChange={(e) => setClient(e.target.checked)} disabled={!editableDetails || busy} /> Client attending
        </label>
      </div>
    ),
    team: (
      <div style={{ display: "grid", gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={label}>Invite members</span>
          {canManage && <span style={{ fontSize: 11, color: C.muted, display: "inline-flex", gap: 10 }}>
            <span><span style={{ display: "inline-block", width: 6, height: 6, borderRadius: "50%", background: C.red, marginRight: 4 }} />Leave</span>
            <span><span style={{ display: "inline-block", width: 6, height: 6, borderRadius: "50%", background: C.amber, marginRight: 4 }} />Submission / busy</span>
          </span>}
        </div>
        {people.length === 0 ? <div style={{ fontSize: 12, color: C.muted }}>No team members on this project yet.</div>
          : <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>{people.map(chipFor)}</div>}
        {canManage && (isNew || visit.status === "scheduled") && (<div><span style={label}>Clash check</span>{clashBox()}</div>)}
      </div>
    ),
    report: (() => {
      if (isNew) return <div style={soonNote}>Write the site report after the visit, from this panel.</div>;
      if (visit.status === "cancelled") return <div style={soonNote}>A cancelled visit has no site report.</div>;
      if (visit.date > today && !report) return <div style={soonNote}>The report can be written from {prettyDay(visit.date)}.</div>;
      if (!canReport) return <div style={soonNote}>You cannot write site reports.</div>;
      const ro = !reportEditable || busy;
      return (
        <div style={{ display: "grid", gap: 12 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
            <div>{fieldLabel("Arrived", "sr-arr")}<input id="sr-arr" type="time" style={input} value={arrived} onChange={(e) => setArrived(e.target.value)} disabled={ro} /></div>
            <div>{fieldLabel("Left", "sr-left")}<input id="sr-left" type="time" style={input} value={left} onChange={(e) => setLeft(e.target.value)} disabled={ro} /></div>
            <div>{fieldLabel("Time on site")}<div data-testid="sr-onsite" style={{ ...input, display: "flex", alignItems: "center", color: C.green, fontWeight: 600 }}>{(() => { const mins = minutesBetween(arrived, left); return mins && mins > 0 ? hm(mins) : "–"; })()}</div></div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
            <div>{fieldLabel("Report date", "sr-date", true)}<input id="sr-date" type="date" style={input} value={rDate} max={today} onChange={(e) => setRDate(e.target.value)} disabled={ro} /></div>
            <div>{fieldLabel("Weather", "sr-weather")}
              <select id="sr-weather" style={input} value={weather} onChange={(e) => setWeather(e.target.value)} disabled={ro}>
                <option value="">—</option>
                {[...WEATHER, ...(weather && !WEATHER.includes(weather) ? [weather] : [])].map((x) => <option key={x} value={x}>{x}</option>)}
              </select></div>
            <div>{fieldLabel("People on site", "sr-workers")}<input id="sr-workers" type="number" min={0} style={input} value={workers} onChange={(e) => setWorkers(e.target.value)} placeholder="0" disabled={ro} /></div>
          </div>
          <div>{fieldLabel("Work progress observed", "sr-work", true)}<textarea id="sr-work" style={{ ...input, minHeight: 70, resize: "vertical" }} value={work} onChange={(e) => setWork(e.target.value)} placeholder="What was done on site" disabled={ro} /></div>
          <div>{fieldLabel("Decisions / instructions given", "sr-dec")}<textarea id="sr-dec" style={{ ...input, minHeight: 54, resize: "vertical" }} value={decisions} onChange={(e) => setDecisions(e.target.value)} disabled={ro} /></div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div>{fieldLabel("Follow-up priority", "sr-fu")}
              <select id="sr-fu" style={input} value={followUp} onChange={(e) => setFollowUp(e.target.value)} disabled={ro}>
                <option value="">—</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
              </select></div>
            <div>{fieldLabel("Next visit date", "sr-next")}<input id="sr-next" type="date" style={input} value={nextDate} min={today} onChange={(e) => { setNextDate(e.target.value); setCancelFollowUp(null); }} disabled={ro} /></div>
          </div>
          {followUpVisit && !clearingFollowUp && <div style={{ fontSize: 11, color: C.muted }} data-testid="sr-followup">Follow-up visit {followUpVisit.code ?? ""} · {prettyDay(followUpVisit.date)} · {followUpVisit.status}{nextDate && nextDate !== followUpVisit.date && followUpVisit.status === "scheduled" ? ` → will move to ${prettyDay(nextDate)}` : ""}</div>}
          {!followUpVisit && nextDate && nextDate !== (report?.nextVisitDate ?? "") && <div style={{ fontSize: 11, color: C.green }} data-testid="sr-followup-new">Saving schedules a follow-up visit on {prettyDay(nextDate)} with the same team, place and time.</div>}
          {clearingFollowUp && followUpVisit && (
            <div role="group" aria-label="Follow-up visit" style={{ padding: "8px 10px", border: "1px solid rgba(255,195,138,0.45)", borderRadius: 8, fontSize: 12, color: C.amber, display: "grid", gap: 6 }} data-testid="sr-followup-clear">
              The follow-up visit {followUpVisit.code ?? ""} on {prettyDay(followUpVisit.date)} is still scheduled. What should happen to it?
              <label style={{ display: "flex", gap: 6, color: C.text }}><input type="radio" name="fu" checked={cancelFollowUp === false} onChange={() => setCancelFollowUp(false)} /> Keep the visit</label>
              <label style={{ display: "flex", gap: 6, color: C.text }}><input type="radio" name="fu" checked={cancelFollowUp === true} onChange={() => setCancelFollowUp(true)} /> Cancel the visit</label>
            </div>
          )}
          <div>{fieldLabel("Issues / mistakes noted", "sr-issues")}<textarea id="sr-issues" style={{ ...input, minHeight: 54, resize: "vertical" }} value={issuesText} onChange={(e) => setIssuesText(e.target.value)} disabled={ro} /></div>
          <div>{fieldLabel("Materials received", "sr-mat")}<input id="sr-mat" style={input} value={materials} onChange={(e) => setMaterials(e.target.value)} disabled={ro} /></div>
          {report && !report.canManage && <div style={{ fontSize: 11, color: C.muted }}>Written by {report.reportedByName ?? "someone else"}: only they or a lead can change it.</div>}
          {linked.length > 1 && <div style={{ fontSize: 11, color: C.muted }}>{linked.length - 1} more report{linked.length > 2 ? "s are" : " is"} linked to this visit: see All site reports on the tab.</div>}
        </div>
      );
    })(),
    issues: <IssuesBody projectId={projectId} visit={visit} isNew={isNew} issues={issues} today={today} members={people} />,
    photos: <div style={soonNote}>Photo uploads are coming later.</div>,
    status: (() => {
      if (isNew) return <div style={{ fontSize: 12, color: C.muted }}>New visits start as <b style={{ color: C.text }}>Scheduled</b>.</div>;
      if (visit.status === "cancelled") return <div style={{ fontSize: 12, color: C.red }}>Cancelled{visit.cancelReason ? `: ${visit.cancelReason}` : ""}</div>;
      const future = visit.date > today;
      return (
        <div style={{ display: "grid", gap: 12 }}>
          <div>{fieldLabel("Status", "sv-status")}
            <select id="sv-status" style={input} value={target} disabled={!canManage || visit.status !== "scheduled" || busy}
              onChange={(e) => { const v = e.target.value as TargetStatus; if (v === "cancelled") { setDialog("cancel"); return; } setTarget(v); }}>
              <option value="scheduled">Scheduled</option>
              <option value="held" disabled={future}>Completed (held){future ? ` — from ${visit.date}` : ""}</option>
              {visit.status === "scheduled" && <option value="cancelled">Cancelled…</option>}
            </select></div>
          {target === "held" && visit.status === "scheduled" && (
            <div>
              <span style={label}>Who attended</span>
              {chosen.length === 0 ? <div style={{ fontSize: 12, color: C.muted }}>Nobody was invited.</div> : (
                <div style={{ display: "grid", gap: 6 }}>{people.filter((p) => chosen.includes(p.id)).map((p) => (
                  <label key={p.id} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: C.text }}>
                    <input type="checkbox" checked={attended.includes(p.id)} disabled={busy} onChange={() => setAttended((c) => (c.includes(p.id) ? c.filter((x) => x !== p.id) : [...c, p.id]))} /> {p.name}
                  </label>))}</div>
              )}
            </div>
          )}
          {(target === "held" || visit.status === "held") && (
            <div>{fieldLabel("Observations", "sv-obs")}
              <textarea id="sv-obs" style={{ ...input, minHeight: 64, resize: "vertical" }} value={observations} onChange={(e) => setObservations(e.target.value)} disabled={!canManage || busy} placeholder="What was seen on site" /></div>
          )}
          {visit.status === "held" && visit.heldAt && <div style={{ fontSize: 11, color: C.muted }}>Marked held on {format(new Date(visit.heldAt), "d MMM yyyy, HH:mm")}</div>}
        </div>
      );
    })(),
  };

  const SECTION_META: Record<SectionId, { title: string; sub: string }> = {
    details: { title: "Details", sub: "Duration, location, agenda" },
    team: { title: "Team & invitees", sub: "Members and clash check" },
    report: { title: "Site report", sub: "Progress, weather, people on site" },
    issues: { title: "Issues", sub: "Re-check and raise" },
    photos: { title: "Photos", sub: "Optional" },
    status: { title: "Visit status", sub: isNew ? "Scheduled" : { scheduled: "Scheduled", held: "Held", cancelled: "Cancelled" }[visit.status] },
  };

  const section = (id: SectionId) => {
    const open = !closedSections.has(id);
    const st = state[id];
    return (
      <div key={id} ref={id === "report" ? reportRef : undefined} data-testid={`sv-section-${id}`}
        style={{ border: `1px solid ${C.line}`, borderRadius: 14, background: C.card, overflow: "hidden", scrollMarginTop: 12 }}>
        <button type="button" aria-expanded={open} onClick={() => toggleSection(id)}
          style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "13px 16px", background: "transparent", border: 0, borderBottom: open ? `1px solid ${C.line}` : 0, cursor: "pointer", textAlign: "left" }}>
          <StateIcon state={st} />
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: C.text }}>{SECTION_META[id].title}</span>
            <span style={{ display: "block", fontSize: 11, color: C.muted, marginTop: 2 }}>{SECTION_META[id].sub}</span>
          </span>
          <span style={{ fontSize: 11, fontWeight: st === "completed" ? 600 : 400, color: STATE_COLOR[st] }}>{stateLabel[id]}</span>
          {open ? <ChevronDown size={15} color={C.muted} /> : <ChevronRight size={15} color={C.muted} />}
        </button>
        {open && <div style={{ padding: 16 }}>{sectionBody[id]}</div>}
      </div>
    );
  };

  // ── Layout ────────────────────────────────────────────────────────────────────────────────────────────────────────
  const header = (
    <div style={{ display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, paddingBottom: 12 }}>
        <div role="tablist" aria-label="Panel mode" style={segWrap}>
          {(["quick", "complete"] as Mode[]).map((x) => (
            <button key={x} type="button" role="tab" aria-selected={mode === x} onClick={() => setMode(x)} style={segBtn(mode === x)}>{x === "quick" ? "Quick schedule" : "Complete setup"}</button>
          ))}
        </div>
        {wide && mode === "complete" && (
          <button type="button" onClick={() => setExpandedPref((v) => !v)} style={smallBtn}>
            {expanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}{expanded ? "Collapse" : "Expand"}
          </button>
        )}
      </div>
      <div role="progressbar" aria-label="Visit setup progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progressPct)} style={{ margin: "0 -20px", height: 3, background: C.line }}>
        <div style={{ height: "100%", width: `${progressPct}%`, background: C.green, transition: "width 200ms ease" }} />
      </div>
    </div>
  );

  const scheduledFields = (
    <div style={{ display: "grid", gap: 12 }}>
      <div>{fieldLabel("Visit title", "sv-title", true)}
        <input id="sv-title" style={input} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} disabled={!editableDetails || busy} placeholder="e.g. Plinth checking" autoFocus={isNew} /></div>
      <div style={{ display: "grid", gridTemplateColumns: isNew && mode === "quick" ? "1fr 1fr 0.8fr" : "1fr 1fr", gap: 10 }}>
        <div>{fieldLabel("Date", "sv-date", true)}<input id="sv-date" type="date" style={input} value={date} onChange={(e) => setDate(e.target.value)} disabled={!isNew || busy} /></div>
        <div>{fieldLabel("Time", "sv-time", true)}<input id="sv-time" type="time" style={input} value={time} onChange={(e) => setTime(e.target.value)} disabled={!isNew || busy} /></div>
        {isNew && mode === "quick" && <div>{fieldLabel("Minutes", "sv-dur-q")}<input id="sv-dur-q" type="number" min={5} max={1440} style={input} value={duration} onChange={(e) => setDuration(e.target.value)} disabled={busy} /></div>}
      </div>
      {!isNew && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span style={{ fontSize: 11, color: C.muted }}>
            {visit.durationMinutes} min{visit.scheduleChanges.length > 0 ? ` · rescheduled ×${visit.scheduleChanges.length}` : ""}{visit.overdue ? " · overdue: mark it held or cancel it" : ""}
          </span>
          {editableDetails && <button type="button" style={smallBtn} onClick={() => setDialog("reschedule")} disabled={busy}><RefreshCw size={12} /> Reschedule</button>}
        </div>
      )}
      {mode === "complete" && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <div>{fieldLabel("Visit type", "sv-type")}<VisitTypePicker id="sv-type" value={visitTypeId} onChange={setVisitTypeId} disabled={!editableDetails || busy} /></div>
          <div>{fieldLabel("Assignee", "sv-assignee")}
            <select id="sv-assignee" style={input} value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} disabled={!editableDetails || busy}>
              <option value="">— Nobody —</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select></div>
        </div>
      )}
    </div>
  );

  const quickBody = (
    <div style={{ display: "grid", gap: 16 }}>
      {scheduledFields}
      <div>{fieldLabel("Location", "sv-loc-q")}<input id="sv-loc-q" style={input} value={location} onChange={(e) => setLocation(e.target.value)} maxLength={500} disabled={!editableDetails || busy} placeholder="Site address or area" /></div>
      {sectionBody.team}
      <div style={{ fontSize: 12, color: C.muted }}>Agenda, site report and status are under <button type="button" onClick={() => setMode("complete")} style={{ background: "none", border: 0, padding: 0, color: C.green, cursor: "pointer", fontSize: 12 }}>Complete setup</button>.</div>
    </div>
  );

  const completeBody = (
    <div style={{ display: "grid", gap: 16 }}>
      {scheduledFields}
      {expanded ? (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, alignItems: "start" }}>
          <div style={{ display: "grid", gap: 12 }}>{section("details")}{section("report")}{section("photos")}</div>
          <div style={{ display: "grid", gap: 12 }}>{section("team")}{section("issues")}{section("status")}</div>
        </div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>{(["details", "team", "report", "issues", "photos", "status"] as SectionId[]).map(section)}</div>
      )}
    </div>
  );

  const readiness = !valid
    ? { ok: false, text: `Missing: ${missing.join(", ")}` }
    : isNew ? { ok: true, text: "Ready to schedule" }
    : !canManage && !reportEditable ? { ok: true, text: "View only" }
    : dirty ? { ok: true, text: "Ready to save" } : { ok: true, text: "No changes yet" };

  const footer = (
    <div style={{ display: "grid", gap: 10 }}>
      <div data-testid="sv-readiness" style={{ padding: "8px 12px", borderRadius: 8, fontSize: 12, fontFamily: "var(--font-mono, monospace)", border: `1px solid ${readiness.ok ? "rgba(111,220,149,0.45)" : "rgba(255,195,138,0.45)"}`, color: readiness.ok ? C.green : C.amber, background: readiness.ok ? "rgba(111,220,149,0.06)" : "rgba(255,195,138,0.06)" }}>
        {readiness.ok ? "✓" : "!"} {readiness.text}
      </div>
      {error && <div role="alert" style={{ padding: "8px 10px", borderRadius: 8, background: "rgba(255,154,143,0.1)", color: C.red, fontSize: 12 }}>{error}</div>}
      <div style={{ display: "flex", gap: 8 }}>
        {!isNew && canManage && visit.status === "scheduled" && (
          <button type="button" onClick={() => setDialog("cancel")} disabled={busy} style={{ ...smallBtn, minHeight: 44, padding: "0 16px", color: C.red, borderColor: "rgba(255,154,143,0.45)" }}>Cancel visit</button>
        )}
        <button type="button" onClick={onClose} disabled={busy} style={{ ...smallBtn, minHeight: 44, padding: "0 16px" }}>Close</button>
        {(isNew || canManage || reportEditable) && (
          <button type="button" onClick={save} disabled={busy || !valid || !dirty} data-testid="sv-save"
            style={{ flex: 1, minHeight: 44, borderRadius: 8, border: 0, fontSize: 13, fontWeight: 700, cursor: busy || !valid || !dirty ? "not-allowed" : "pointer", background: C.green, color: "#0B0B0B", opacity: busy || !valid || !dirty ? 0.55 : 1, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
            {busy && <Loader2 size={14} className="animate-spin" />}{isNew ? "Schedule visit" : "Save changes"}
          </button>
        )}
      </div>
    </div>
  );

  const statusPill = isNew ? null : (
    <span style={{ display: "inline-flex", gap: 6 }}>
    {visit.code && <span data-testid="sv-code" style={{ fontSize: 11, padding: "2px 8px", borderRadius: 6, border: `1px solid ${C.line}`, color: C.muted, fontFamily: "var(--font-mono, monospace)" }}>{visit.code}</span>}
    <span style={{ fontSize: 11, padding: "2px 8px", borderRadius: 6, border: `1px solid ${C.line}`, color: { scheduled: C.blue, held: C.green, cancelled: C.red }[visit.status], fontFamily: "var(--font-mono, monospace)" }}>
      {{ scheduled: "Scheduled", held: "Held", cancelled: "Cancelled" }[visit.status]}
    </span>
    </span>
  );

  return (
    <>
      <Drawer open onClose={() => { if (!busy) onClose(); }} title={isNew ? "New site visit" : "Site visit"} titleAdornment={statusPill} header={header} width={expanded ? 980 : 560} footer={footer}>
        {mode === "quick" ? quickBody : completeBody}
      </Drawer>
      {dialog === "reschedule" && visit && (
        <RescheduleDialog kind="siteVisit" event={visit} onClose={() => setDialog(null)}
          onSubmit={async (data) => { await m.reschedule.mutateAsync({ id: visit.id, data }); setDate(String(data.date)); setTime(String(data.time)); setDuration(String(data.durationMinutes)); toast("Site visit rescheduled", "success"); }} />
      )}
      {dialog === "cancel" && visit && (
        <CancelDialog kind="siteVisit" event={visit} onClose={() => setDialog(null)}
          onSubmit={async (reason) => { await m.cancel.mutateAsync({ id: visit.id, reason }); toast("Site visit cancelled", "default"); onClose(); }} />
      )}
    </>
  );
}

function IssuesBody({ projectId, visit, isNew, issues, today, members }: { projectId: string; visit?: EventRecord; isNew: boolean; issues: SiteIssueRecord[]; today: string; members: Person[] }) {
  const im = useSiteIssueMutations();
  const [newTitle, setNewTitle] = useState("");
  const [newPri, setNewPri] = useState<IssuePriority>("medium");
  const [adding, setAdding] = useState(false);
  const canRecheck = !!visit && visit.status !== "cancelled";
  const open = sortIssues(issues.filter((i) => i.status === "open"));
  const raisedHere = visit ? sortIssues(issues.filter((i) => i.raisedOnVisitId === visit.id)) : [];
  const earlier = open.filter((i) => !visit || i.raisedOnVisitId !== visit.id);
  const overdue = earlier.filter((i) => isOverdue(i, today)).length;
  const raise = async () => {
    if (!newTitle.trim() || adding) return;
    setAdding(true);
    try {
      await im.raise.mutateAsync({ projectId, data: { title: newTitle.trim(), priority: newPri, raisedOnVisitId: visit && visit.status !== "cancelled" ? visit.id : null } });
      setNewTitle(""); setNewPri("medium");
      toast("Issue raised", "success");
    } catch (e) { toast((e instanceof Error && e.message) || "Could not raise the issue", "error"); } finally { setAdding(false); }
  };
  return (
    <div style={{ display: "grid", gap: 10 }} data-testid="issues-body">
      <span style={label}>{visit ? "Open issues from earlier" : "Open issues"}{canRecheck && earlier.length ? " · tick those re-checked on this visit" : ""}{overdue ? ` · ${overdue} overdue` : ""}</span>
      {earlier.length === 0 ? <div style={{ fontSize: 12, color: C.muted }}>Nothing to re-check.</div>
        : <div style={{ display: "grid", gap: 8 }} data-testid="issues-earlier">{earlier.map((i) => <IssueCard key={i.id} issue={i} today={today} members={members} recheck={canRecheck && visit ? { visitId: visit.id } : undefined} />)}</div>}
      {raisedHere.length > 0 && (
        <>
          <span style={label}>Raised on this visit</span>
          <div style={{ display: "grid", gap: 8 }} data-testid="issues-raised-here">{raisedHere.map((i) => <IssueCard key={i.id} issue={i} today={today} members={members} />)}</div>
        </>
      )}
      {visit?.status !== "cancelled" && (
        <div>
          <span style={label}>Raise a new issue</span>
          <div style={{ display: "grid", gridTemplateColumns: "1fr auto auto", gap: 8 }}>
            <input style={input} value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="Describe the issue" maxLength={200} aria-label="New issue" disabled={adding}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void raise(); } }} />
            <select style={{ ...input, width: 110 }} value={newPri} onChange={(e) => setNewPri(e.target.value as IssuePriority)} aria-label="New issue priority" disabled={adding}>
              <option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
            </select>
            <button type="button" onClick={raise} disabled={!newTitle.trim() || adding} style={{ ...smallBtn, minHeight: 38, opacity: newTitle.trim() ? 1 : 0.5 }} data-testid="issue-add">{adding ? <Loader2 size={12} className="animate-spin" /> : null}Add</button>
          </div>
          {isNew && <div style={{ fontSize: 11, color: C.muted, marginTop: 4 }}>Issues raised before the visit is saved are not linked to it.</div>}
          {!isNew && <div style={{ fontSize: 11, color: C.muted, marginTop: 4 }}>Issues save straight away; use Edit on an issue to add an assignee, due date or details.</div>}
        </div>
      )}
    </div>
  );
}

function StateIcon({ state }: { state: SectionState }) {
  const color = STATE_COLOR[state];
  return (
    <span aria-hidden style={{ width: 28, height: 28, flexShrink: 0, borderRadius: "50%", border: `1.5px solid ${state === "completed" ? color : C.muted}`, display: "inline-flex", alignItems: "center", justifyContent: "center", opacity: state === "soon" ? 0.5 : 1 }}>
      {state === "completed" ? <Check size={14} color={color} strokeWidth={2.5} />
        : state === "in_progress" ? <span style={{ width: 10, height: 10, borderRadius: "50%", border: `1.5px solid ${color}`, background: `linear-gradient(90deg, ${color} 50%, transparent 50%)` }} />
        : <span style={{ width: 9, height: 9, borderRadius: "50%", border: `1.5px solid ${C.muted}` }} />}
    </span>
  );
}
