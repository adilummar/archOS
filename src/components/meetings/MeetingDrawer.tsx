"use client";

/**
 * MeetingDrawer: one meeting in a side panel, used to schedule a new meeting and to open / edit an existing one
 * (meetings redesign step 1, docs/MEETINGS_PLAN.md).
 *
 * Quick schedule / Complete setup. Top fields: title, date, time (Reschedule for an existing one), meeting type (the firm's own
 * list, "+ Add type") and organiser. Complete setup adds the sections Details (duration, mode, location or link, agenda),
 * Team & invitees (members with leave / busy dots, client and consultants, warn-only clash check) and Meeting status
 * (scheduled / held / cancelled). A saved meeting also has Minutes of meeting and Time & attendance (step 4,
 * components/meetings/MeetingMinutes.tsx) and Action items (step 3, components/meetings/ActionItems.tsx); those save one by one,
 * apart from Save changes. Marking held keeps everyone not marked absent. Follow-up comes in step 5.
 *
 * Roles mirror the API: Admin, the project's Team Lead and the project's staff schedule and edit meetings; only the organiser,
 * the project's Team Lead or an Admin cancels one.
 */
import { inviteSummary } from "@/lib/invite-summary";
import React, { useMemo, useState, useSyncExternalStore } from "react";
import { format, parseISO } from "date-fns";
import { AlertTriangle, Check, ChevronDown, ChevronRight, ExternalLink, Loader2, Plus, RefreshCw, X } from "lucide-react";
import { VisitTypePicker } from "@/components/site-visits/VisitTypePicker";
import { Drawer } from "@/components/shared/Drawer";
import { toast } from "@/lib/store/toast.store";
import { C, CancelDialog, DeleteDialog, MODE_LABEL, RescheduleDialog, input, label, type Person } from "@/components/events/EventDialogs";
import { useAuthStore } from "@/lib/store/auth.store";
import { useEventClashes, useEventMutations, type ClashPerson, type EventRecord } from "@/hooks/useEvents";
import { ActionItemsSection, useActionSummary } from "@/components/meetings/ActionItems";
import { MinutesSection, TimeSection, minutesState, timeState } from "@/components/meetings/MeetingMinutes";
import { FollowUpSection, followUpState } from "@/components/meetings/MeetingFollowUp";

type Mode = "quick" | "complete";
type SectionId = "details" | "team" | "minutes" | "actions" | "time" | "follow" | "status";
type SectionState = "not_started" | "in_progress" | "completed";
type TargetStatus = "scheduled" | "held" | "cancelled";
type MeetingMode = "in_person" | "phone" | "google_meet" | "teams";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const MODES: MeetingMode[] = ["in_person", "phone", "google_meet", "teams"];
const ONLINE = (m: MeetingMode) => m === "google_meet" || m === "teams";
const STATE_COLOR: Record<SectionState, string> = { not_started: C.muted, in_progress: C.amber, completed: C.green };

// Same date format as the meeting cards (MEET-01).
const prettyDay = (d: string) => { try { return format(parseISO(d), "EEE d MMM yyyy"); } catch { return d; } };
const toMin = (time: string) => { const [h, m] = time.split(":").map(Number); return h * 60 + m; };
const overlaps = (aTime: string, aDur: number, bTime: string, bDur: number) => toMin(aTime) < toMin(bTime) + bDur && toMin(bTime) < toMin(aTime) + aDur;
const mapsLink = (place: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;
const isHttp = (s: string) => /^https?:\/\//i.test(s.trim());

const TWO_COL_QUERY = "(min-width: 900px)";
function useTwoColumns() {
  return useSyncExternalStore(
    (cb) => { const mq = window.matchMedia(TWO_COL_QUERY); mq.addEventListener("change", cb); return () => mq.removeEventListener("change", cb); },
    () => window.matchMedia(TWO_COL_QUERY).matches,
    () => false,
  );
}

const smallBtn: React.CSSProperties = { minHeight: 32, padding: "0 12px", borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: "pointer", background: "transparent", color: C.text, border: `1px solid ${C.line}`, display: "inline-flex", alignItems: "center", gap: 6 };
const segWrap: React.CSSProperties = { display: "inline-flex", gap: 4, padding: 4, borderRadius: 10, border: `1px solid ${C.line}`, background: "#0F0F0F" };
const segBtn = (on: boolean): React.CSSProperties => ({ background: on ? "rgba(111,220,149,0.16)" : "transparent", border: 0, borderRadius: 7, padding: "8px 12px", fontSize: 13, fontWeight: on ? 600 : 400, color: on ? C.text : C.muted, cursor: "pointer" });
const extChip = (on: boolean): React.CSSProperties => ({ display: "inline-flex", alignItems: "center", gap: 6, padding: "5px 10px", borderRadius: 99, fontSize: 12, cursor: "pointer", border: `1px solid ${on ? C.green : C.line}`, background: on ? "rgba(111,220,149,0.12)" : "transparent", color: on ? C.text : C.muted });

export interface MeetingDrawerProps {
  open: boolean;
  onClose: () => void;
  /** The project (project tab). On the firm-wide page leave it out and pass `projects` to choose one for a new meeting. */
  projectId?: string;
  /** Projects the caller may schedule on (firm-wide page). */
  projects?: Array<{ id: string; name: string }>;
  /** The meeting to open; undefined schedules a new one. */
  meeting?: EventRecord;
  /** Project members who can be invited or organise (lead + active staff), per project. */
  membersOf: (projectId: string) => Person[];
  /** The project's client name, for "+ Client". */
  clientNameOf: (projectId: string) => string | null;
  /** The signed-in user (default organiser). */
  meId: string;
  today: string;
}

export function MeetingDrawer(props: MeetingDrawerProps) {
  // Remount on every open / meeting switch so the form always starts from the record.
  if (!props.open) return <Drawer open={false} onClose={props.onClose}>{null}</Drawer>;
  return <DrawerBody key={props.meeting?.id ?? "new"} {...props} />;
}

function DrawerBody({ onClose, projectId: fixedProjectId, projects, meeting, membersOf, clientNameOf, meId, today }: MeetingDrawerProps) {
  const isNew = !meeting;
  const [projectId, setProjectId] = useState(meeting?.projectId ?? fixedProjectId ?? (projects?.length === 1 ? projects[0].id : ""));
  const canManage = isNew ? !!projectId : meeting.canManage;
  const editable = canManage && (isNew || meeting.status === "scheduled");
  const canCancel = !isNew && !!meeting.canCancel && meeting.status === "scheduled";
  // Permanent delete mirrors the API: Admin only; a cancelled meeting, or a scheduled one never rescheduled; never a held one.
  const isAdmin = useAuthStore((s) => s.user?.role === "admin");
  const canDelete = !isNew && isAdmin && (meeting.status === "cancelled" || (meeting.status === "scheduled" && meeting.scheduleChanges.length === 0));
  const m = useEventMutations("meeting");
  const twoCols = useTwoColumns();

  const [mode, setMode] = useState<Mode>(isNew ? "quick" : "complete");
  const [closed, setClosed] = useState<Set<SectionId>>(new Set());
  const allIds: SectionId[] = isNew ? ["details", "team", "status"] : ["details", "team", "minutes", "actions", "time", "follow", "status"];
  const allClosed = allIds.every((id) => closed.has(id));
  const toggle = (id: SectionId) => setClosed((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  // ── Fields ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  const members = useMemo(() => (projectId ? membersOf(projectId) : []), [membersOf, projectId]);
  const clientName = projectId ? clientNameOf(projectId) : null;
  const [title, setTitle] = useState(meeting?.title ?? "");
  const [date, setDate] = useState(meeting?.date ?? today);
  const [time, setTime] = useState(meeting?.time ?? "10:00");
  const [duration, setDuration] = useState(String(meeting?.durationMinutes ?? 60));
  const [meetingMode, setMeetingMode] = useState<MeetingMode>((meeting?.mode as MeetingMode) ?? "in_person");
  const [location, setLocation] = useState(meeting?.location ?? "");
  const [link, setLink] = useState(meeting?.meetingLink ?? "");
  const [agenda, setAgenda] = useState(meeting?.agenda ?? "");
  const [typeId, setTypeId] = useState(meeting?.meetingTypeId ?? "");
  const [organiserId, setOrganiserId] = useState(meeting?.organiserId ?? meId);
  const [client, setClient] = useState(meeting?.clientAttending ?? false);
  const [consultants, setConsultants] = useState<string[]>(meeting?.consultants ?? []);
  const [consultantDraft, setConsultantDraft] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>(meeting?.attendees.map((a) => a.userId) ?? []);
  const people = useMemo(() => {
    const map = new Map(members.map((p) => [p.id, p.name]));
    for (const a of meeting?.attendees ?? []) if (!map.has(a.userId)) map.set(a.userId, a.name);
    if (meeting?.organiserId && meeting.organiserName && !map.has(meeting.organiserId)) map.set(meeting.organiserId, meeting.organiserName);
    return Array.from(map, ([id, name]) => ({ id, name }));
  }, [members, meeting]);
  // the default organiser (the signed-in user) may be an Admin who is not a project member: offer them too
  const organiserOptions = useMemo(() => (people.some((p) => p.id === organiserId) ? people : [...people, { id: organiserId, name: "Me" }]), [people, organiserId]);

  // ── Status ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  const [target, setTarget] = useState<TargetStatus>(meeting?.status ?? "scheduled");
  const [dialog, setDialog] = useState<"reschedule" | "cancel" | "delete" | null>(null);

  // ── Clash check (warn only) ─────────────────────────────────────────────────────────────────────────────────────────
  const clashesQ = useEventClashes("meeting", projectId, date, meeting?.id, editable && !!projectId);
  const clashBy = useMemo(() => new Map((clashesQ.data?.people ?? []).map((p) => [p.userId, p])), [clashesQ.data]);

  // ── Validation and dirtiness ────────────────────────────────────────────────────────────────────────────────────────
  const dur = Number(duration);
  const missing: string[] = [];
  if (isNew && !projectId) missing.push("Project");
  if (!title.trim()) missing.push("Meeting title");
  if (isNew) {
    if (!DATE_RE.test(date)) missing.push("Date");
    if (!TIME_RE.test(time)) missing.push("Time");
    if (!Number.isInteger(dur) || dur < 5 || dur > 1440) missing.push("Duration (5–1440 min)");
    if (!typeId) missing.push("Meeting type");
  }
  if (!organiserId) missing.push("Organiser");
  if (link.trim() && !isHttp(link)) missing.push("Meeting link (must start with http:// or https://)");
  const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  const detailsDirty = !isNew && editable && (
    title.trim() !== (meeting.title ?? "") || meetingMode !== meeting.mode || (location.trim() || null) !== (meeting.location ?? null)
    || (link.trim() || null) !== (meeting.meetingLink ?? null) || (agenda.trim() || null) !== (meeting.agenda ?? null)
    || (typeId || null) !== (meeting.meetingTypeId ?? null) || organiserId !== (meeting.organiserId ?? "")
    || client !== meeting.clientAttending || !sameList(consultants, meeting.consultants ?? []) || !sameList(chosen, meeting.attendees.map((a) => a.userId)));
  const statusDirty = !isNew && canManage && target !== meeting.status;
  const dirty = isNew || detailsDirty || statusDirty;
  const valid = missing.length === 0;

  // ── Section states ──────────────────────────────────────────────────────────────────────────────────────────────────
  const place = ONLINE(meetingMode) ? link.trim() : location.trim();
  const actionSummary = useActionSummary(projectId, meeting, today);
  const mState = meeting ? minutesState(meeting) : null;
  const tState = meeting ? timeState(meeting) : null;
  const fState = meeting ? followUpState(meeting) : null;
  const state: Record<SectionId, SectionState> = {
    minutes: mState?.state ?? "not_started",
    time: tState?.state ?? "not_started",
    follow: fState?.state ?? "not_started",
    actions: !actionSummary || actionSummary.total === 0 ? "not_started" : actionSummary.open > 0 ? "in_progress" : "completed",
    details: place && agenda.trim() ? "completed" : place || agenda.trim() ? "in_progress" : "not_started",
    team: chosen.length > 0 || client || consultants.length > 0 ? "completed" : "not_started",
    status: (isNew ? "scheduled" : target) === "scheduled" ? "not_started" : "completed",
  };
  const invitedCount = chosen.length + (client ? 1 : 0) + consultants.length;
  const stateLabel: Record<SectionId, string> = {
    minutes: mState?.label ?? "",
    time: tState?.label ?? "",
    follow: fState?.label ?? "",
    details: { completed: "Completed", in_progress: "In progress", not_started: "Not started" }[state.details],
    team: invitedCount > 0 ? `${inviteSummary(chosen.length, !!client, consultants.length)} invited` : "Nobody invited",
    actions: !actionSummary ? "" : actionSummary.total === 0 ? "None yet" : actionSummary.open === 0 ? "All done"
      : `${actionSummary.open} open${actionSummary.overdue ? ` · ${actionSummary.overdue} overdue` : ""}`,
    status: { scheduled: "Scheduled", held: "Held", cancelled: "Cancelled" }[isNew ? "scheduled" : target],
  };
  const progressParts = [!!title.trim(), DATE_RE.test(date) && TIME_RE.test(time), !!typeId, state.details === "completed", state.team === "completed", state.status === "completed"];
  const progressPct = (progressParts.filter(Boolean).length / progressParts.length) * 100;

  // ── Save ────────────────────────────────────────────────────────────────────────────────────────────────────────────
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const detailsPayload = () => ({
    title: title.trim(), mode: meetingMode, location: location.trim() || null, meetingLink: link.trim() || null, agenda: agenda.trim() || null,
    meetingTypeId: typeId || null, clientAttending: client, consultants, attendeeIds: chosen,
    // only when it changes: an old organiser who has since left the project must not block other edits
    ...(isNew || organiserId !== meeting?.organiserId ? { organiserId } : {}),
  });
  const save = async () => {
    if (busy || !valid || !dirty) return;
    setBusy(true); setError(null);
    let step = "";
    try {
      if (isNew) {
        step = "schedule the meeting";
        await m.create.mutateAsync({ projectId, data: { ...detailsPayload(), date, time, durationMinutes: dur } });
        toast("Meeting scheduled", "success");
        onClose();
        return;
      }
      if (detailsDirty) { step = "save the meeting details"; await m.update.mutateAsync({ id: meeting.id, data: detailsPayload() }); }
      if (statusDirty) {
        if (meeting.status === "scheduled" && target === "held") {
          // Attendance is marked under Time & attendance (saved at once); everyone not marked absent counts as present.
          step = "mark the meeting as held";
          await m.held.mutateAsync({ id: meeting.id, data: { attendedUserIds: chosen.filter((id) => meeting.attendees.find((a) => a.userId === id)?.attended !== false) } });
        }
      }
      toast("Meeting saved", "success");
      onClose();
    } catch (e) {
      setError(`Could not ${step}: ${(e instanceof Error && e.message) || "something went wrong"}. Anything saved before this step is kept.`);
    } finally {
      setBusy(false);
    }
  };

  // ── Pieces ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  const fieldLabel = (text: string, htmlFor?: string, required = false) => (
    <label htmlFor={htmlFor} style={label}>{text}{required && <span style={{ color: C.red }}> *</span>}</label>
  );

  const chipFor = (p: Person) => {
    const on = chosen.includes(p.id);
    const cl = clashBy.get(p.id);
    const dot = cl?.leave ? C.red : cl && (cl.deadlines > 0 || cl.bookings.length > 0) ? C.amber : null;
    const initials = p.name.split(/\s+/).map((s) => s[0]).join("").slice(0, 2).toUpperCase();
    return (
      <button key={p.id} type="button" aria-pressed={on} disabled={!editable || busy} data-testid="invite-chip"
        onClick={() => setChosen((c) => (c.includes(p.id) ? c.filter((x) => x !== p.id) : [...c, p.id]))}
        aria-label={`${p.name}${cl?.leave ? ` (on leave, ${cl.leave})` : dot ? " (busy that day)" : ""}`}
        title={cl?.leave ? `On leave (${cl.leave})` : dot ? "Busy that day" : undefined}
        style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 10px 4px 4px", borderRadius: 99, fontSize: 12, cursor: editable ? "pointer" : "default",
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
    if (!editable || !projectId || !DATE_RE.test(date)) return null;
    const box: React.CSSProperties = { padding: "10px 12px", border: `1px dashed ${C.line}`, borderRadius: 10, fontSize: 12 };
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

  const addConsultant = () => {
    const n = (consultantDraft ?? "").trim().replace(/\s+/g, " ");
    if (n && !consultants.some((c) => c.toLowerCase() === n.toLowerCase()) && consultants.length < 10) setConsultants((c) => [...c, n]);
    setConsultantDraft(null);
  };

  const placeField = () => {
    const online = ONLINE(meetingMode);
    const value = online ? link : location;
    const href = online ? (isHttp(link) ? link.trim() : "") : location.trim() ? mapsLink(location.trim()) : "";
    return (
      <div>
        {fieldLabel(online ? "Meeting link" : meetingMode === "phone" ? "Phone number / location" : "Location", "mt-place")}
        <div style={{ display: "flex", gap: 8 }}>
          <input id="mt-place" style={input} value={value} disabled={!editable || busy} maxLength={online ? 1000 : 500}
            onChange={(e) => (online ? setLink(e.target.value) : setLocation(e.target.value))}
            placeholder={online ? "https://meet.google.com/…" : meetingMode === "phone" ? "e.g. +91 98… or Client office" : "e.g. Office, or the site address"} />
          <a href={href || undefined} target="_blank" rel="noopener noreferrer" aria-disabled={!href} data-testid="mt-open"
            style={{ ...smallBtn, minHeight: 38, textDecoration: "none", opacity: href ? 1 : 0.5, pointerEvents: href ? "auto" : "none" }}><ExternalLink size={12} /> Open</a>
        </div>
      </div>
    );
  };

  const sectionBody: Record<SectionId, React.ReactNode> = {
    minutes: meeting ? <MinutesSection meeting={meeting} /> : null,
    time: meeting ? <TimeSection meeting={meeting} today={today} /> : null,
    follow: meeting ? <FollowUpSection meeting={meeting} today={today} /> : null,
    actions: meeting ? <ActionItemsSection meeting={meeting} members={members} today={today} canManage={meeting.canManage} /> : null,
    details: (
      <div style={{ display: "grid", gap: 12 }}>
        <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1.3fr", gap: 10 }}>
          <div>{fieldLabel("Duration (min)", "mt-dur")}
            <input id="mt-dur" type="number" min={5} max={1440} style={input} value={duration} onChange={(e) => setDuration(e.target.value)} disabled={!isNew || busy} title={!isNew ? "Use Reschedule to change it" : undefined} /></div>
          <div>{fieldLabel("Mode", "mt-mode")}
            <select id="mt-mode" style={input} value={meetingMode} onChange={(e) => setMeetingMode(e.target.value as MeetingMode)} disabled={!editable || busy}>
              {MODES.map((x) => <option key={x} value={x}>{MODE_LABEL[x]}</option>)}
            </select></div>
        </div>
        {placeField()}
        <div>{fieldLabel("Agenda", "mt-agenda")}
          <textarea id="mt-agenda" style={{ ...input, minHeight: 80, resize: "vertical" }} value={agenda} onChange={(e) => setAgenda(e.target.value)} disabled={!editable || busy}
            placeholder={"1. Site brief\n2. Client requirements\n3. Scope & fee"} /></div>
      </div>
    ),
    team: (
      <div style={{ display: "grid", gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={label}>Invite members</span>
          {editable && <span style={{ fontSize: 11, color: C.muted, display: "inline-flex", gap: 10 }}>
            <span><span style={{ display: "inline-block", width: 6, height: 6, borderRadius: "50%", background: C.red, marginRight: 4 }} />Leave</span>
            <span><span style={{ display: "inline-block", width: 6, height: 6, borderRadius: "50%", background: C.amber, marginRight: 4 }} />Submission / busy</span>
          </span>}
        </div>
        {!projectId ? <div style={{ fontSize: 12, color: C.muted }}>Choose a project first.</div>
          : people.length === 0 ? <div style={{ fontSize: 12, color: C.muted }}>No team members on this project yet.</div>
          : <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>{people.map(chipFor)}</div>}
        <div>
          <span style={label}>External</span>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }} data-testid="mt-external">
            <button type="button" aria-pressed={client} disabled={!editable || busy} onClick={() => setClient((v) => !v)} style={extChip(client)} data-testid="mt-client">
              {client ? <Check size={12} /> : <Plus size={12} />} Client{clientName ? `: ${clientName}` : ""}
            </button>
            {consultants.map((c) => (
              <span key={c} style={extChip(true)}>
                {c}
                {editable && <button type="button" aria-label={`Remove ${c}`} onClick={() => setConsultants((l) => l.filter((x) => x !== c))} disabled={busy}
                  style={{ background: "none", border: 0, padding: 0, color: C.muted, cursor: "pointer", display: "inline-flex" }}><X size={12} /></button>}
              </span>
            ))}
            {editable && consultantDraft === null && consultants.length < 10 && (
              <button type="button" onClick={() => setConsultantDraft("")} disabled={busy} style={extChip(false)} data-testid="mt-add-consultant"><Plus size={12} /> Consultant</button>
            )}
            {editable && consultantDraft !== null && (
              <span style={{ display: "inline-flex", gap: 6 }}>
                <input style={{ ...input, minHeight: 32, width: 190 }} value={consultantDraft} autoFocus maxLength={80} aria-label="Consultant name" placeholder="Name, e.g. Ravi (structure)"
                  onChange={(e) => setConsultantDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addConsultant(); } if (e.key === "Escape") { e.preventDefault(); setConsultantDraft(null); } }} />
                <button type="button" style={smallBtn} onClick={addConsultant} disabled={!consultantDraft.trim()}>Add</button>
              </span>
            )}
          </div>
        </div>
        {editable && <div><span style={label}>Clash check</span>{clashBox()}</div>}
      </div>
    ),
    status: (() => {
      if (isNew) return <div style={{ fontSize: 12, color: C.muted }}>New meetings start as <b style={{ color: C.text }}>Scheduled</b>.</div>;
      if (meeting.status === "cancelled") return <div style={{ fontSize: 12, color: C.red }}>Cancelled{meeting.cancelReason ? `: ${meeting.cancelReason}` : ""}</div>;
      const future = meeting.date > today;
      return (
        <div style={{ display: "grid", gap: 12 }}>
          <div>{fieldLabel("Status", "mt-status")}
            <select id="mt-status" style={input} value={target} disabled={!canManage || meeting.status !== "scheduled" || busy}
              onChange={(e) => { const v = e.target.value as TargetStatus; if (v === "cancelled") { setDialog("cancel"); return; } setTarget(v); }}>
              <option value="scheduled">Scheduled</option>
              <option value="held" disabled={future}>Held{future ? ` — from ${meeting.date}` : ""}</option>
              {canCancel && <option value="cancelled">Cancelled…</option>}
            </select></div>
          {target === "held" && meeting.status === "scheduled" && (
            <div style={{ fontSize: 12, color: C.muted }} data-testid="mt-held-summary">
              {chosen.length === 0 ? "No team member was invited." : (() => {
                const absent = chosen.filter((id) => meeting.attendees.find((a) => a.userId === id)?.attended === false).length;
                return `${chosen.length - absent} will be recorded as present${absent ? `, ${absent} absent` : ""} (set under Time & attendance).`;
              })()} Minutes are under Minutes of meeting.
            </div>
          )}
          {meeting.status === "held" && meeting.heldAt && <div style={{ fontSize: 11, color: C.muted }}>Marked held on {format(new Date(meeting.heldAt), "d MMM yyyy, HH:mm")}</div>}
        </div>
      );
    })(),
  };

  const SECTION_META: Record<SectionId, { title: string; sub: string }> = {
    details: { title: "Details", sub: "Duration, mode, location, agenda" },
    team: { title: "Team & invitees", sub: "Members, client and clash check" },
    status: { title: "Meeting status", sub: "Scheduled, held or cancelled" },
    minutes: { title: "Minutes of meeting", sub: "Discussion and decisions; draft or final" },
    time: { title: "Time & attendance", sub: "Timer, actual time, who was present" },
    follow: { title: "Next meeting", sub: "Schedules the follow-up and its reminder" },
    actions: { title: "Action items", sub: "Who does what by when; earlier items to review" },
  };

  const section = (id: SectionId) => {
    const open = !closed.has(id);
    const st = state[id];
    return (
      <div key={id} data-testid={`mt-section-${id}`} style={{ border: `1px solid ${C.line}`, borderRadius: 14, background: C.card, overflow: "hidden" }}>
        <button type="button" aria-expanded={open} onClick={() => toggle(id)}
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

  // ── Layout ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  const header = (
    <div style={{ display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, paddingBottom: 12, flexWrap: "wrap" }}>
        <div role="tablist" aria-label="Panel mode" style={segWrap}>
          {(["quick", "complete"] as Mode[]).map((x) => (
            <button key={x} type="button" role="tab" aria-selected={mode === x} onClick={() => setMode(x)} style={segBtn(mode === x)}>{x === "quick" ? "Quick schedule" : "Complete setup"}</button>
          ))}
        </div>
        {mode === "complete" && (
          <button type="button" onClick={() => setClosed(allClosed ? new Set() : new Set(allIds))} style={smallBtn} data-testid="mt-collapse-all">{allClosed ? "Expand all" : "Collapse all"}</button>
        )}
      </div>
      <div role="progressbar" aria-label="Meeting setup progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progressPct)} style={{ margin: "0 -20px", height: 3, background: C.line }}>
        <div style={{ height: "100%", width: `${progressPct}%`, background: C.green, transition: "width 200ms ease" }} />
      </div>
    </div>
  );

  const topFields = (
    <div style={{ display: "grid", gap: 12 }}>
      {isNew && !fixedProjectId && projects && (
        <div>{fieldLabel("Project", "mt-project", true)}
          <select id="mt-project" style={input} value={projectId} disabled={busy} onChange={(e) => { setProjectId(e.target.value); setChosen([]); setOrganiserId(meId); }}>
            <option value="">— Choose a project —</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></div>
      )}
      <div>{fieldLabel("Meeting title", "mt-title", true)}
        <input id="mt-title" style={input} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} disabled={!editable || busy} placeholder="e.g. Initial meeting" autoFocus={isNew} /></div>
      <div className="m-stack" style={{ display: "grid", gridTemplateColumns: isNew && mode === "quick" ? "1fr 1fr 0.8fr" : "1fr 1fr", gap: 10 }}>
        <div>{fieldLabel("Date", "mt-date", true)}<input id="mt-date" type="date" style={input} value={date} onChange={(e) => setDate(e.target.value)} disabled={!isNew || busy} /></div>
        <div>{fieldLabel("Time", "mt-time", true)}<input id="mt-time" type="time" style={input} value={time} onChange={(e) => setTime(e.target.value)} disabled={!isNew || busy} /></div>
        {isNew && mode === "quick" && <div>{fieldLabel("Minutes", "mt-dur-q")}<input id="mt-dur-q" type="number" min={5} max={1440} style={input} value={duration} onChange={(e) => setDuration(e.target.value)} disabled={busy} /></div>}
      </div>
      {!isNew && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span style={{ fontSize: 11, color: C.muted }}>
            {meeting.durationMinutes} min{meeting.scheduleChanges.length > 0 ? ` · rescheduled ×${meeting.scheduleChanges.length}` : ""}{meeting.overdue ? " · overdue: mark it held or cancel it" : ""}
          </span>
          {editable && <button type="button" style={smallBtn} onClick={() => setDialog("reschedule")} disabled={busy}><RefreshCw size={12} /> Reschedule</button>}
        </div>
      )}
      <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <div>{fieldLabel("Meeting type", "mt-type", isNew)}<VisitTypePicker kind="meeting" id="mt-type" value={typeId} onChange={setTypeId} disabled={!editable || busy} /></div>
        <div>{fieldLabel("Organiser", "mt-organiser", true)}
          <select id="mt-organiser" style={input} value={organiserId} onChange={(e) => setOrganiserId(e.target.value)} disabled={!editable || busy || !projectId}>
            {organiserOptions.map((p) => <option key={p.id} value={p.id}>{p.name}{p.id === meId && p.name !== "Me" ? " (me)" : ""}</option>)}
          </select></div>
      </div>
    </div>
  );

  const quickBody = (
    <div style={{ display: "grid", gap: 16 }}>
      {topFields}
      <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1.3fr", gap: 10 }}>
        <div>{fieldLabel("Mode", "mt-mode-q")}
          <select id="mt-mode-q" style={input} value={meetingMode} onChange={(e) => setMeetingMode(e.target.value as MeetingMode)} disabled={!editable || busy}>
            {MODES.map((x) => <option key={x} value={x}>{MODE_LABEL[x]}</option>)}
          </select></div>
        {placeField()}
      </div>
      {sectionBody.team}
      <div style={{ fontSize: 12, color: C.muted }}>Agenda and status are under <button type="button" onClick={() => setMode("complete")} style={{ background: "none", border: 0, padding: 0, color: C.green, cursor: "pointer", fontSize: 12 }}>Complete setup</button>.</div>
    </div>
  );

  const completeBody = (
    <div style={{ display: "grid", gap: 16 }}>
      {topFields}
      {twoCols ? (
        <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 12, alignItems: "start" }}>
          <div style={{ display: "grid", gap: 12 }}>{section("details")}{!isNew && section("minutes")}{!isNew && section("actions")}</div>
          <div style={{ display: "grid", gap: 12 }}>{section("team")}{!isNew && section("time")}{!isNew && section("follow")}{section("status")}</div>
        </div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>{allIds.map(section)}</div>
      )}
    </div>
  );

  const readiness = !valid
    ? { ok: false, text: `Missing: ${missing.join(", ")}` }
    : isNew ? { ok: true, text: "Ready to schedule" }
    : !canManage ? { ok: true, text: "View only" }
    : dirty ? { ok: true, text: "Ready to save" } : { ok: true, text: "No changes yet" };

  const footer = (
    <div style={{ display: "grid", gap: 10 }}>
      <div data-testid="mt-readiness" style={{ padding: "8px 12px", borderRadius: 8, fontSize: 12, fontFamily: "var(--font-mono, monospace)", border: `1px solid ${readiness.ok ? "rgba(111,220,149,0.45)" : "rgba(255,195,138,0.45)"}`, color: readiness.ok ? C.green : C.amber, background: readiness.ok ? "rgba(111,220,149,0.06)" : "rgba(255,195,138,0.06)" }}>
        {readiness.ok ? "✓" : "!"} {readiness.text}
      </div>
      {error && <div role="alert" style={{ padding: "8px 10px", borderRadius: 8, background: "rgba(255,154,143,0.1)", color: C.red, fontSize: 12 }}>{error}</div>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {canCancel && (
          <button type="button" onClick={() => setDialog("cancel")} disabled={busy} style={{ ...smallBtn, minHeight: 44, padding: "0 16px", color: C.red, borderColor: "rgba(255,154,143,0.45)" }} data-testid="mt-cancel">Cancel meeting</button>
        )}
        {canDelete && (
          <button type="button" onClick={() => setDialog("delete")} disabled={busy} style={{ ...smallBtn, minHeight: 44, padding: "0 14px", color: C.red, borderColor: "rgba(255,154,143,0.45)" }} data-testid="mt-delete" title="Delete permanently">Delete</button>
        )}
        <button type="button" onClick={onClose} disabled={busy} style={{ ...smallBtn, minHeight: 44, padding: "0 16px" }}>Close</button>
        {canManage && (
          <button type="button" onClick={save} disabled={busy || !valid || !dirty} data-testid="mt-save"
            style={{ flex: "1 1 150px", minHeight: 44, borderRadius: 8, border: 0, fontSize: 13, fontWeight: 700, cursor: busy || !valid || !dirty ? "not-allowed" : "pointer", background: C.green, color: "#0B0B0B", opacity: busy || !valid || !dirty ? 0.55 : 1, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
            {busy && <Loader2 size={14} className="animate-spin" />}{isNew ? "Schedule meeting" : "Save changes"}
          </button>
        )}
      </div>
    </div>
  );

  const badges = isNew ? null : (
    <span style={{ display: "inline-flex", gap: 6 }}>
      {meeting.code && <span data-testid="mt-code" style={{ fontSize: 11, padding: "2px 8px", borderRadius: 6, border: `1px solid ${C.line}`, color: C.muted, fontFamily: "var(--font-mono, monospace)" }}>{meeting.code}</span>}
      <span style={{ fontSize: 11, padding: "2px 8px", borderRadius: 6, border: `1px solid ${C.line}`, color: { scheduled: C.blue, held: C.green, cancelled: C.red }[meeting.status], fontFamily: "var(--font-mono, monospace)" }}>
        {{ scheduled: "Scheduled", held: "Held", cancelled: "Cancelled" }[meeting.status]}
      </span>
    </span>
  );

  return (
    <>
      <Drawer open onClose={() => { if (!busy) onClose(); }} title={isNew ? "New meeting" : "Meeting"} titleAdornment={badges} header={header} width={mode === "complete" && twoCols ? 760 : 560} footer={footer}>
        {mode === "quick" ? quickBody : completeBody}
      </Drawer>
      {dialog === "reschedule" && meeting && (
        <RescheduleDialog kind="meeting" event={meeting} onClose={() => setDialog(null)}
          onSubmit={async (data) => { await m.reschedule.mutateAsync({ id: meeting.id, data }); setDate(String(data.date)); setTime(String(data.time)); setDuration(String(data.durationMinutes)); toast("Meeting rescheduled", "success"); }} />
      )}
      {dialog === "delete" && meeting && (
        <DeleteDialog kind="meeting" event={meeting} onClose={() => setDialog(null)}
          onSubmit={async () => { await m.remove.mutateAsync(meeting.id); toast("Meeting deleted", "default"); onClose(); }} />
      )}
      {dialog === "cancel" && meeting && (
        <CancelDialog kind="meeting" event={meeting} onClose={() => setDialog(null)}
          onSubmit={async (reason) => { await m.cancel.mutateAsync({ id: meeting.id, reason }); toast("Meeting cancelled", "default"); onClose(); }} />
      )}
    </>
  );
}

function StateIcon({ state }: { state: SectionState }) {
  const color = STATE_COLOR[state];
  return (
    <span aria-hidden style={{ width: 28, height: 28, flexShrink: 0, borderRadius: "50%", border: `1.5px solid ${state === "completed" ? color : C.muted}`, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
      {state === "completed" ? <Check size={14} color={color} strokeWidth={2.5} />
        : state === "in_progress" ? <span style={{ width: 10, height: 10, borderRadius: "50%", border: `1.5px solid ${color}`, background: `linear-gradient(90deg, ${color} 50%, transparent 50%)` }} />
        : <span style={{ width: 9, height: 9, borderRadius: "50%", border: `1.5px solid ${C.muted}` }} />}
    </span>
  );
}
