"use client";

import { isHttpUrl } from "@/lib/safe-link";
import React, { useEffect, useState } from "react";
import { Loader2, X } from "lucide-react";
import type { EventKind, EventRecord } from "@/hooks/useEvents";
import { titleOf, notesOf } from "@/hooks/useEvents";

/** Labels per kind (a site visit is its own record: purpose, no mode / link). */
export const KIND_UI = {
  meeting: { one: "meeting", One: "Meeting", titleLabel: "Title", titlePh: "e.g. Client design review", notesLabel: "Outcome / minutes", notesPh: "What was discussed and decided" },
  siteVisit: { one: "site visit", One: "Site visit", titleLabel: "Purpose", titlePh: "e.g. Slab reinforcement check", notesLabel: "Observations", notesPh: "What was seen on site" },
} as const;
export const MODE_LABEL: Record<string, string> = { in_person: "In person", phone: "Phone", google_meet: "Google Meet", teams: "Teams" };

export const C = { blue: "#7DD3FC", bg: "#141414", card: "#1B1B1B", line: "#2B2B2B", text: "#F5F2EB", muted: "#8C877D", green: "#6FDC95", amber: "#FFC38A", red: "#FF9A8F" };
export const input: React.CSSProperties = { width: "100%", minHeight: 38, padding: "8px 10px", borderRadius: 8, background: "var(--color-bg-input)", color: C.text, border: `1px solid ${C.line}`, fontSize: 13, boxSizing: "border-box" };
export const label: React.CSSProperties = { display: "block", fontSize: 11, letterSpacing: "0.05em", textTransform: "uppercase", color: C.muted, marginBottom: 4 };
export const btn = (primary: boolean, danger = false): React.CSSProperties => ({
  minHeight: 38, padding: "0 16px", borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: "pointer",
  border: primary ? "0" : `1px solid ${C.line}`, background: primary ? (danger ? C.red : C.green) : "transparent", color: primary ? "#0B0B0B" : C.text,
});

export interface Person { id: string; name: string }

export function Modal({ title, onClose, busy, children, wide }: { title: string; onClose: () => void; busy: boolean; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [busy, onClose]);
  return (
    <div className="m-dialog" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}
      style={{ position: "fixed", inset: 0, zIndex: 9999, background: "rgba(0,0,0,0.65)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div style={{ width: "100%", maxWidth: wide ? 560 : 440, maxHeight: "92vh", overflowY: "auto", background: C.bg, border: `1px solid ${C.line}`, borderRadius: 12, padding: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
          <div style={{ fontSize: 16, fontWeight: 600, color: C.text }}>{title}</div>
          <button type="button" aria-label="Close" onClick={onClose} disabled={busy} style={{ background: "transparent", border: 0, color: C.muted, cursor: busy ? "not-allowed" : "pointer" }}><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Footer({ busy, error, onClose, submitLabel, danger, disabled }: { busy: boolean; error: string | null; onClose: () => void; submitLabel: string; danger?: boolean; disabled?: boolean }) {
  return (
    <>
      {error && <div role="alert" style={{ marginTop: 12, padding: "8px 10px", borderRadius: 8, background: "rgba(255,154,143,0.1)", color: C.red, fontSize: 12 }}>{error}</div>}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
        <button type="button" style={btn(false)} onClick={onClose} disabled={busy}>Close</button>
        <button type="submit" style={{ ...btn(true, danger), opacity: busy || disabled ? 0.6 : 1 }} disabled={busy || disabled}>
          {busy ? <Loader2 size={14} className="animate-spin" style={{ verticalAlign: "-2px" }} /> : null} {submitLabel}
        </button>
      </div>
    </>
  );
}

/** Runs an async action with a single in-flight guard and turns a failure into an inline message. */
export function useSubmit(action: () => Promise<unknown>, onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try { await action(); onDone(); } catch (err) { setError((err instanceof Error && err.message) || "Something went wrong. Please try again."); } finally { setBusy(false); }
  };
  return { busy, error, run };
}

// ── Schedule / edit ───────────────────────────────────────────────────────────────────────────────────────────────────
export function ScheduleDialog({ kind, existing, projects, members, defaultProjectId, today, onSubmit, onClose }: {
  kind: EventKind; existing?: EventRecord; projects?: Person[]; members: (projectId: string) => Person[]; defaultProjectId?: string; today: string;
  onSubmit: (v: { projectId: string; data: Record<string, unknown> }) => Promise<unknown>; onClose: () => void;
}) {
  const ui = KIND_UI[kind];
  const [projectId, setProjectId] = useState(existing?.projectId ?? defaultProjectId ?? projects?.[0]?.id ?? "");
  const [title, setTitle] = useState(existing ? titleOf(existing) : "");
  const [date, setDate] = useState(existing?.date ?? today);
  const [time, setTime] = useState(existing?.time ?? "10:00");
  const [duration, setDuration] = useState(String(existing?.durationMinutes ?? (kind === "meeting" ? 60 : 120)));
  const [mode, setMode] = useState(existing?.mode ?? "in_person");
  const [location, setLocation] = useState(existing?.location ?? "");
  const [link, setLink] = useState(existing?.meetingLink ?? "");
  const [agenda, setAgenda] = useState(existing?.agenda ?? "");
  const [client, setClient] = useState(existing?.clientAttending ?? false);
  const [chosen, setChosen] = useState<string[]>(existing?.attendees.map((a) => a.userId) ?? []);
  const people = projectId ? members(projectId) : [];
  const dur = Number(duration);
  // a meeting link must be an absolute http(s) address (the server enforces it too)
  const linkOk = kind !== "meeting" || !link.trim() || isHttpUrl(link);
  const valid = !!projectId && title.trim().length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date) && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) && Number.isInteger(dur) && dur >= 5 && dur <= 1440 && linkOk;
  const { busy, error, run } = useSubmit(() => onSubmit({
    projectId,
    data: {
      [kind === "meeting" ? "title" : "purpose"]: title.trim(), location: location.trim() || null, agenda: agenda.trim() || null, clientAttending: client, attendeeIds: chosen,
      ...(kind === "meeting" ? { mode, meetingLink: link.trim() || null } : {}),
      ...(existing ? {} : { date, time, durationMinutes: dur }),
    },
  }), onClose);
  return (
    <Modal title={existing ? `Edit ${ui.one}` : `Schedule a ${ui.one}`} onClose={onClose} busy={busy} wide>
      <form onSubmit={run}>
        <div style={{ display: "grid", gap: 12 }}>
          {!existing && projects && (
            <div><label style={label} htmlFor="ev-project">Project</label>
              <select id="ev-project" style={input} value={projectId} onChange={(e) => { setProjectId(e.target.value); setChosen([]); }} disabled={busy}>
                {projects.length === 0 && <option value="">No project available</option>}
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select></div>
          )}
          <div><label style={label} htmlFor="ev-title">{ui.titleLabel}</label>
            <input id="ev-title" style={input} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={ui.titlePh} maxLength={200} disabled={busy} autoFocus /></div>
          {!existing && (
            <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
              <div><label style={label} htmlFor="ev-date">Date</label><input id="ev-date" type="date" style={input} value={date} onChange={(e) => setDate(e.target.value)} disabled={busy} /></div>
              <div><label style={label} htmlFor="ev-time">Time</label><input id="ev-time" type="time" style={input} value={time} onChange={(e) => setTime(e.target.value)} disabled={busy} /></div>
              <div><label style={label} htmlFor="ev-dur">Minutes</label><input id="ev-dur" type="number" min={5} max={1440} style={input} value={duration} onChange={(e) => setDuration(e.target.value)} disabled={busy} /></div>
            </div>
          )}
          {existing && <div style={{ fontSize: 12, color: C.muted }}>To change the date, time or duration use <b>Reschedule</b> (the old values are kept in the history).</div>}
          {kind === "meeting" && (
            <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div><label style={label} htmlFor="ev-mode">Mode</label>
                <select id="ev-mode" style={input} value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} disabled={busy}>
                  {Object.entries(MODE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select></div>
              <div><label style={label} htmlFor="ev-link">Meeting link</label><input id="ev-link" style={input} value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://" disabled={busy} aria-invalid={!linkOk} />{!linkOk && <div data-testid="link-error" style={{ color: "#F87171", fontSize: 11, marginTop: 4 }}>Enter a web address starting with http:// or https://</div>}</div>
            </div>
          )}
          <div><label style={label} htmlFor="ev-loc">Location</label><input id="ev-loc" style={input} value={location} onChange={(e) => setLocation(e.target.value)} maxLength={500} disabled={busy} /></div>
          <div><label style={label} htmlFor="ev-agenda">Agenda</label><textarea id="ev-agenda" style={{ ...input, minHeight: 64, resize: "vertical" }} value={agenda} onChange={(e) => setAgenda(e.target.value)} disabled={busy} /></div>
          <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: C.text }}><input type="checkbox" checked={client} onChange={(e) => setClient(e.target.checked)} disabled={busy} /> Client attending</label>
          <div>
            <div style={label}>Invite team members</div>
            {people.length === 0 ? <div style={{ fontSize: 12, color: C.muted }}>No team members on this project yet.</div> : (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {people.map((p) => (
                  <label key={p.id} style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 12, padding: "4px 10px", borderRadius: 99, border: `1px solid ${chosen.includes(p.id) ? C.green : C.line}`, color: chosen.includes(p.id) ? C.green : C.text, cursor: "pointer" }}>
                    <input type="checkbox" style={{ display: "none" }} checked={chosen.includes(p.id)} disabled={busy} onChange={() => setChosen((c) => (c.includes(p.id) ? c.filter((x) => x !== p.id) : [...c, p.id]))} />{p.name}
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>
        <Footer busy={busy} error={error} onClose={onClose} submitLabel={existing ? "Save changes" : "Schedule"} disabled={!valid} />
      </form>
    </Modal>
  );
}

// ── Reschedule ────────────────────────────────────────────────────────────────────────────────────────────────────────
export function RescheduleDialog({ kind, event, onSubmit, onClose }: { kind: EventKind; event: EventRecord; onSubmit: (data: Record<string, unknown>) => Promise<unknown>; onClose: () => void }) {
  const [date, setDate] = useState(event.date);
  const [time, setTime] = useState(event.time);
  const [duration, setDuration] = useState(String(event.durationMinutes));
  const [reason, setReason] = useState("");
  const dur = Number(duration);
  const changed = date !== event.date || time !== event.time || dur !== event.durationMinutes;
  const valid = changed && /^\d{4}-\d{2}-\d{2}$/.test(date) && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) && Number.isInteger(dur) && dur >= 5 && dur <= 1440;
  const { busy, error, run } = useSubmit(() => onSubmit({ date, time, durationMinutes: dur, reason: reason.trim() || null }), onClose);
  return (
    <Modal title={`Reschedule ${KIND_UI[kind].one}`} onClose={onClose} busy={busy}>
      <form onSubmit={run}>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 10 }}>Currently {event.date} at {event.time} ({event.durationMinutes} min). The old date and time stay in the history, with who changed them.</div>
        <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
          <div><label style={label} htmlFor="rs-date">New date</label><input id="rs-date" type="date" style={input} value={date} onChange={(e) => setDate(e.target.value)} disabled={busy} /></div>
          <div><label style={label} htmlFor="rs-time">Time</label><input id="rs-time" type="time" style={input} value={time} onChange={(e) => setTime(e.target.value)} disabled={busy} /></div>
          <div><label style={label} htmlFor="rs-dur">Minutes</label><input id="rs-dur" type="number" min={5} max={1440} style={input} value={duration} onChange={(e) => setDuration(e.target.value)} disabled={busy} /></div>
        </div>
        <div style={{ marginTop: 10 }}><label style={label} htmlFor="rs-reason">Reason (optional)</label><input id="rs-reason" style={input} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} disabled={busy} /></div>
        <Footer busy={busy} error={error} onClose={onClose} submitLabel="Reschedule" disabled={!valid} />
      </form>
    </Modal>
  );
}

// ── Cancel ────────────────────────────────────────────────────────────────────────────────────────────────────────────
export function CancelDialog({ kind, event, onSubmit, onClose }: { kind: EventKind; event: EventRecord; onSubmit: (reason: string) => Promise<unknown>; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const count = reason.replace(/\s/g, "").length;
  const { busy, error, run } = useSubmit(() => onSubmit(reason.trim()), onClose);
  return (
    <Modal title={`Cancel ${KIND_UI[kind].one}`} onClose={onClose} busy={busy}>
      <form onSubmit={run}>
        <div style={{ fontSize: 13, color: C.text, marginBottom: 10 }}>“{titleOf(event)}” on {event.date} will stay visible as <b>cancelled</b>, with your reason. This cannot be undone.</div>
        <label style={label} htmlFor="cx-reason">Reason</label>
        <textarea id="cx-reason" style={{ ...input, minHeight: 80, resize: "vertical" }} value={reason} onChange={(e) => setReason(e.target.value)} disabled={busy} autoFocus />
        <div style={{ fontSize: 11, color: count >= 10 ? C.muted : C.amber, marginTop: 4 }}>{count >= 10 ? "Looks good." : `At least 10 characters (${count}/10).`}</div>
        <Footer busy={busy} error={error} onClose={onClose} submitLabel={`Cancel ${KIND_UI[kind].one}`} danger disabled={count < 10} />
      </form>
    </Modal>
  );
}

// ── Mark held (the organiser confirms attendance) ─────────────────────────────────────────────────────────────────────
export function HeldDialog({ kind, event, onSubmit, onClose }: { kind: EventKind; event: EventRecord; onSubmit: (data: Record<string, unknown>) => Promise<unknown>; onClose: () => void }) {
  const ui = KIND_UI[kind];
  const [attended, setAttended] = useState<string[]>(event.attendees.map((a) => a.userId));
  const [notes, setNotes] = useState(notesOf(event) ?? "");
  const { busy, error, run } = useSubmit(() => onSubmit({ attendedUserIds: attended, [kind === "meeting" ? "outcome" : "observations"]: notes.trim() || null }), onClose);
  return (
    <Modal title={`Mark ${ui.one} as held`} onClose={onClose} busy={busy} wide>
      <form onSubmit={run}>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 10 }}>Confirm who attended. Once held, the record becomes permanent history (only its notes can be amended).</div>
        {event.attendees.length === 0 ? <div style={{ fontSize: 12, color: C.muted, marginBottom: 10 }}>Nobody was invited.</div> : (
          <div style={{ display: "grid", gap: 6, marginBottom: 12 }}>
            {event.attendees.map((a) => (
              <label key={a.userId} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: C.text }}>
                <input type="checkbox" checked={attended.includes(a.userId)} disabled={busy} onChange={() => setAttended((c) => (c.includes(a.userId) ? c.filter((x) => x !== a.userId) : [...c, a.userId]))} /> {a.name}
              </label>
            ))}
          </div>
        )}
        <label style={label} htmlFor="hd-notes">{ui.notesLabel}</label>
        <textarea id="hd-notes" style={{ ...input, minHeight: 90, resize: "vertical" }} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={ui.notesPh} disabled={busy} />
        <Footer busy={busy} error={error} onClose={onClose} submitLabel="Mark as held" />
      </form>
    </Modal>
  );
}

// ── Amend notes of a held record ──────────────────────────────────────────────────────────────────────────────────────
export function NotesDialog({ kind, event, onSubmit, onClose }: { kind: EventKind; event: EventRecord; onSubmit: (data: Record<string, unknown>) => Promise<unknown>; onClose: () => void }) {
  const ui = KIND_UI[kind];
  const [notes, setNotes] = useState(notesOf(event) ?? "");
  const [expense, setExpense] = useState(event.expenseNote ?? "");
  const { busy, error, run } = useSubmit(() => onSubmit({ [kind === "meeting" ? "outcome" : "observations"]: notes.trim() || null, ...(kind === "meeting" ? { expenseNote: expense.trim() || null } : {}) }), onClose);
  return (
    <Modal title={`Amend ${ui.one} notes`} onClose={onClose} busy={busy} wide>
      <form onSubmit={run}>
        <label style={label} htmlFor="nt-notes">{ui.notesLabel}</label>
        <textarea id="nt-notes" style={{ ...input, minHeight: 110, resize: "vertical" }} value={notes} onChange={(e) => setNotes(e.target.value)} disabled={busy} autoFocus />
        {kind === "meeting" && (<div style={{ marginTop: 10 }}><label style={label} htmlFor="nt-exp">Expense note (text only)</label><input id="nt-exp" style={input} value={expense} onChange={(e) => setExpense(e.target.value)} maxLength={1000} disabled={busy} /></div>)}
        <Footer busy={busy} error={error} onClose={onClose} submitLabel="Save notes" />
      </form>
    </Modal>
  );
}

// ── Delete (Admin only) ───────────────────────────────────────────────────────────────────────────────────────────────
export function DeleteDialog({ kind, event, onSubmit, onClose }: { kind: EventKind; event: EventRecord; onSubmit: () => Promise<unknown>; onClose: () => void }) {
  const { busy, error, run } = useSubmit(onSubmit, onClose);
  return (
    <Modal title={`Delete ${KIND_UI[kind].one} permanently`} onClose={onClose} busy={busy}>
      <form onSubmit={run}>
        <div style={{ fontSize: 13, color: C.text }}>“{titleOf(event)}” ({event.status}) will be deleted for good. A snapshot is kept in the activity log.</div>
        <div style={{ fontSize: 12, color: C.muted, marginTop: 8 }}>Cancelling is the normal way to drop one; delete is for records entered by mistake. Held records can never be deleted.</div>
        <Footer busy={busy} error={error} onClose={onClose} submitLabel="Delete permanently" danger />
      </form>
    </Modal>
  );
}
