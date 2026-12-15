"use client";

/**
 * Minutes of meeting, and Time & attendance (meetings redesign step 4, docs/MEETINGS_PLAN.md). Shown in the MeetingDrawer for a
 * saved meeting. Each change saves at once, apart from the drawer's Save changes button. Rules mirror
 * services/meeting-minutes.service.ts (the server has the final say):
 *  - Minutes = Discussion + Decisions. Anyone on the project writes the draft; the organiser or an Admin finalises (held
 *    meetings) and is the only one who may amend final minutes; each amendment keeps the earlier text in the history.
 *  - Timer: Start / Join & start from the meeting's day, Stop; the clock runs from the server's start time. Times can be
 *    corrected (anyone while scheduled, organiser / Admin once held).
 *  - Attendance: present / absent per invited person while scheduled; fixed once held.
 */
import React, { useEffect, useState } from "react";
import { format } from "date-fns";
import { Clock, History, Loader2, Lock, Play, Square, Video } from "lucide-react";
import { C, input, label } from "@/components/events/EventDialogs";
import { useMeetingMinutesMutations, useMinutesHistory, type EventRecord } from "@/hooks/useEvents";
import { toast } from "@/lib/store/toast.store";
import { hm } from "@/lib/meeting-stats";

type SectionState = "not_started" | "in_progress" | "completed";
const smallBtn: React.CSSProperties = { minHeight: 32, padding: "0 12px", borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: "pointer", background: "transparent", color: C.text, border: `1px solid ${C.line}`, display: "inline-flex", alignItems: "center", gap: 6 };
const primary: React.CSSProperties = { ...smallBtn, background: C.green, color: "#0B0B0B", border: 0 };
const errText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");
const isHttp = (s?: string | null) => !!s && /^https?:\/\//i.test(s.trim());
const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return `${h ? `${h}:` : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(x).padStart(2, "0")}`; };
/** ISO instant -> value for <input type="datetime-local"> in this browser's time zone. */
const toLocalInput = (iso?: string | null) => (iso ? format(new Date(iso), "yyyy-MM-dd'T'HH:mm") : "");
const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);

export function actualMinutes(m: Pick<EventRecord, "actualStartAt" | "actualEndAt">): number | null {
  if (!m.actualStartAt || !m.actualEndAt) return null;
  return Math.round((new Date(m.actualEndAt).getTime() - new Date(m.actualStartAt).getTime()) / 60000);
}

// ─── Section header states (for the drawer) ────────────────────────────────────────────────────────────────────────
export function minutesState(m: EventRecord): { state: SectionState; label: string } {
  if (m.minutesStatus === "final") return { state: "completed", label: "Final" };
  if (m.minutesNotes || m.outcome) return { state: "in_progress", label: "Draft" };
  return { state: "not_started", label: "Not started" };
}
export function timeState(m: EventRecord): { state: SectionState; label: string } {
  const mins = actualMinutes(m);
  if (mins !== null) return { state: "completed", label: hm(mins) };
  if (m.actualStartAt) return { state: "in_progress", label: "Running" };
  const present = m.attendees.filter((a) => a.attended === true).length;
  return { state: present ? "in_progress" : "not_started", label: present ? `${present} present` : "Not started" };
}

// ─── Minutes ───────────────────────────────────────────────────────────────────────────────────────────────────────
export function MinutesSection({ meeting }: { meeting: EventRecord }) {
  const mut = useMeetingMinutesMutations();
  const final = meeting.minutesStatus === "final";
  const canWrite = meeting.canManage && meeting.status !== "cancelled";
  const canFinalise = !!meeting.canFinalise;
  const [notes, setNotes] = useState(meeting.minutesNotes ?? "");
  const [outcome, setOutcome] = useState(meeting.outcome ?? "");
  const [amending, setAmending] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<null | "save" | "final">(null);
  const [error, setError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const historyQ = useMinutesHistory(meeting.id, showHistory);
  const dirty = (notes.trim() || null) !== (meeting.minutesNotes ?? null) || (outcome.trim() || null) !== (meeting.outcome ?? null);
  const editable = canWrite && (!final || (canFinalise && amending));

  const save = async () => {
    if (busy || !dirty) return;
    setBusy("save"); setError(null);
    try {
      await mut.save.mutateAsync({ id: meeting.id, data: { notes: notes.trim() || null, outcome: outcome.trim() || null, ...(final ? { reason: reason.trim() || null } : {}) } });
      toast(final ? "Minutes amended (earlier text kept in the history)" : "Minutes saved", "success");
      if (final) { setAmending(false); setReason(""); }
    } catch (e) { setError(errText(e)); } finally { setBusy(null); }
  };
  const finalise = async () => {
    if (busy) return;
    setBusy("final"); setError(null);
    try {
      if (dirty) await mut.save.mutateAsync({ id: meeting.id, data: { notes: notes.trim() || null, outcome: outcome.trim() || null } });
      await mut.finalise.mutateAsync(meeting.id);
      toast("Minutes finalised", "success");
    } catch (e) { setError(errText(e)); } finally { setBusy(null); }
  };

  return (
    <div style={{ display: "grid", gap: 12 }} data-testid="mt-minutes">
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 12, color: C.muted }}>
        {final ? (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5, color: C.green }} data-testid="mt-minutes-final">
            <Lock size={12} /> Final{meeting.minutesFinalisedByName ? ` · by ${meeting.minutesFinalisedByName}` : ""}{meeting.minutesFinalisedAt ? ` · ${format(new Date(meeting.minutesFinalisedAt), "d MMM yyyy, HH:mm")}` : ""}
          </span>
        ) : <span>Draft · anyone on the project can edit{meeting.status !== "held" ? "; finalise after the meeting is marked held" : ""}</span>}
      </div>
      <div>
        <label htmlFor={`mt-notes-${meeting.id}`} style={label}>Discussion</label>
        <textarea id={`mt-notes-${meeting.id}`} style={{ ...input, minHeight: 96, resize: "vertical" }} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={20000}
          disabled={!editable || !!busy} placeholder={"Points discussed, e.g.\n- Client prefers option B layout\n- Skylight over the stair"} data-testid="mt-minutes-notes" />
      </div>
      <div>
        <label htmlFor={`mt-outcome-${meeting.id}`} style={label}>Decisions</label>
        <textarea id={`mt-outcome-${meeting.id}`} style={{ ...input, minHeight: 64, resize: "vertical" }} value={outcome} onChange={(e) => setOutcome(e.target.value)} maxLength={4000}
          disabled={!editable || !!busy} placeholder="What was decided" data-testid="mt-minutes-outcome" />
      </div>
      {final && amending && (
        <input aria-label="Reason for the change (optional)" style={input} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="Reason for the change (optional)" disabled={!!busy} />
      )}
      {error && <div role="alert" style={{ fontSize: 12, color: C.red }}>{error}</div>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        {editable && (
          <button type="button" style={{ ...primary, opacity: !dirty || busy ? 0.55 : 1, cursor: !dirty || busy ? "not-allowed" : "pointer" }} onClick={save} disabled={!dirty || !!busy} data-testid="mt-minutes-save">
            {busy === "save" && <Loader2 size={12} className="animate-spin" />}{final ? "Save amendment" : "Save draft"}
          </button>
        )}
        {!final && canFinalise && meeting.status === "held" && (
          <button type="button" style={smallBtn} onClick={finalise} disabled={!!busy || (!notes.trim() && !outcome.trim())} data-testid="mt-minutes-finalise"
            title="Locks the minutes. Afterwards only the organiser or an Admin can amend them, and every change is kept.">
            {busy === "final" ? <Loader2 size={12} className="animate-spin" /> : <Lock size={12} />} Finalise
          </button>
        )}
        {final && canFinalise && canWrite && !amending && <button type="button" style={smallBtn} onClick={() => setAmending(true)} data-testid="mt-minutes-amend">Amend</button>}
        {final && amending && <button type="button" style={smallBtn} disabled={!!busy} onClick={() => { setAmending(false); setReason(""); setNotes(meeting.minutesNotes ?? ""); setOutcome(meeting.outcome ?? ""); }}>Cancel</button>}
        {(meeting.minutesRevisionCount ?? 0) > 0 && (
          <button type="button" style={{ ...smallBtn, border: 0, color: C.muted }} onClick={() => setShowHistory((x) => !x)} aria-expanded={showHistory} data-testid="mt-minutes-history-toggle">
            <History size={12} /> {meeting.minutesRevisionCount} earlier version{meeting.minutesRevisionCount === 1 ? "" : "s"}
          </button>
        )}
      </div>
      {showHistory && (
        <div style={{ display: "grid", gap: 8 }} data-testid="mt-minutes-history">
          {historyQ.isLoading ? <div style={{ fontSize: 12, color: C.muted }}>Loading…</div>
            : historyQ.isError ? <div role="alert" style={{ fontSize: 12, color: C.red }}>Could not load the history.</div>
            : (historyQ.data ?? []).map((r) => (
              <div key={r.id} style={{ border: `1px solid ${C.line}`, borderRadius: 8, padding: 10, fontSize: 12, color: C.muted }}>
                <div>Before {r.editedByName ?? "someone"}&apos;s change on {format(new Date(r.editedAt), "d MMM yyyy, HH:mm")}{r.reason ? ` · ${r.reason}` : ""}</div>
                {r.notes && <div style={{ color: C.text, whiteSpace: "pre-wrap", marginTop: 6 }}><b style={{ color: C.muted, fontWeight: 600 }}>Discussion: </b>{r.notes}</div>}
                {r.outcome && <div style={{ color: C.text, whiteSpace: "pre-wrap", marginTop: 4 }}><b style={{ color: C.muted, fontWeight: 600 }}>Decisions: </b>{r.outcome}</div>}
              </div>
            ))}
        </div>
      )}
    </div>
  );
}

// ─── Time & attendance ─────────────────────────────────────────────────────────────────────────────────────────────
export function TimeSection({ meeting, today }: { meeting: EventRecord; today: string }) {
  const mut = useMeetingMinutesMutations();
  const [busy, setBusy] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [correcting, setCorrecting] = useState(false);
  const [start, setStart] = useState(toLocalInput(meeting.actualStartAt));
  const [end, setEnd] = useState(toLocalInput(meeting.actualEndAt));
  const running = !!meeting.actualStartAt && !meeting.actualEndAt;
  const mins = actualMinutes(meeting);
  const scheduled = meeting.status === "scheduled";
  const can = meeting.canManage && meeting.status !== "cancelled";
  const canStart = can && scheduled && !meeting.actualStartAt && meeting.date <= today;
  const canCorrect = can && (scheduled || !!meeting.canFinalise);

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running]);

  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    if (busy) return;
    setBusy(key);
    try { await fn(); if (ok) toast(ok, "success"); return true; } catch (e) { toast(errText(e), "error"); return false; } finally { setBusy(null); }
  };
  const startTimer = () => run("start", () => mut.timer.mutateAsync({ id: meeting.id, data: { action: "start" } }), "Meeting started");
  const joinAndStart = () => { window.open(meeting.meetingLink!, "_blank", "noopener,noreferrer"); void startTimer(); };
  const saveTimes = async () => {
    const ok = await run("set", () => mut.timer.mutateAsync({ id: meeting.id, data: { action: "set", actualStartAt: fromLocalInput(start), actualEndAt: fromLocalInput(end) } }), "Times saved");
    if (ok) setCorrecting(false);
  };
  const mark = (userId: string, attended: boolean | null) => run(`a-${userId}`, () => mut.attendance.mutateAsync({ id: meeting.id, userId, attended }));

  const seg = (on: boolean, color: string): React.CSSProperties => ({ padding: "4px 9px", fontSize: 11, borderRadius: 6, border: 0, cursor: "pointer", fontWeight: on ? 600 : 400, background: on ? `${color}22` : "transparent", color: on ? color : C.muted });
  const present = meeting.attendees.filter((a) => a.attended === true).length;
  const absent = meeting.attendees.filter((a) => a.attended === false).length;

  return (
    <div style={{ display: "grid", gap: 14 }} data-testid="mt-time">
      <div style={{ border: `1px solid ${running ? "rgba(111,220,149,0.45)" : C.line}`, borderRadius: 10, padding: 12, background: running ? "rgba(111,220,149,0.06)" : "transparent" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <Clock size={16} color={running ? C.green : C.muted} />
          <div style={{ flex: 1, minWidth: 140 }}>
            {running ? (
              <>
                <div style={{ fontSize: 20, fontWeight: 600, color: C.green, fontVariantNumeric: "tabular-nums" }} data-testid="mt-timer-clock">{clock(now - new Date(meeting.actualStartAt!).getTime())}</div>
                <div style={{ fontSize: 11, color: C.muted }}>Started {format(new Date(meeting.actualStartAt!), "HH:mm")} · planned {meeting.durationMinutes} min</div>
              </>
            ) : mins !== null ? (
              <>
                <div style={{ fontSize: 15, fontWeight: 600, color: C.text }} data-testid="mt-timer-actual">{hm(mins)} <span style={{ fontSize: 12, fontWeight: 400, color: mins > meeting.durationMinutes ? C.amber : C.muted }}>of {meeting.durationMinutes} min planned</span></div>
                <div style={{ fontSize: 11, color: C.muted }}>{format(new Date(meeting.actualStartAt!), "d MMM, HH:mm")} – {format(new Date(meeting.actualEndAt!), "HH:mm")}</div>
              </>
            ) : (
              <div style={{ fontSize: 12, color: C.muted }}>
                {meeting.status === "cancelled" ? "Cancelled." : scheduled && meeting.date > today ? `The timer can start on ${meeting.date}.` : "Not timed yet."} Planned {meeting.durationMinutes} min.
              </div>
            )}
          </div>
          {canStart && isHttp(meeting.meetingLink) && (
            <button type="button" style={primary} onClick={joinAndStart} disabled={!!busy} data-testid="mt-join-start"><Video size={13} /> Join &amp; start</button>
          )}
          {canStart && (
            <button type="button" style={isHttp(meeting.meetingLink) ? smallBtn : primary} onClick={startTimer} disabled={!!busy} data-testid="mt-timer-start">
              {busy === "start" ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />} Start
            </button>
          )}
          {running && can && (
            <button type="button" style={{ ...smallBtn, color: C.red, borderColor: "rgba(255,154,143,0.45)" }} onClick={() => run("stop", () => mut.timer.mutateAsync({ id: meeting.id, data: { action: "stop" } }), "Meeting ended")} disabled={!!busy} data-testid="mt-timer-stop">
              {busy === "stop" ? <Loader2 size={12} className="animate-spin" /> : <Square size={11} />} Stop
            </button>
          )}
        </div>
        {canCorrect && !correcting && (meeting.actualStartAt || meeting.status === "held") && (
          <button type="button" style={{ ...smallBtn, border: 0, color: C.muted, padding: 0, minHeight: 24, marginTop: 6 }} onClick={() => { setStart(toLocalInput(meeting.actualStartAt)); setEnd(toLocalInput(meeting.actualEndAt)); setCorrecting(true); }} data-testid="mt-timer-correct">
            {meeting.actualStartAt ? "Correct the times" : "Enter the actual times"}
          </button>
        )}
        {correcting && (
          <div style={{ display: "grid", gap: 8, marginTop: 10 }} data-testid="mt-timer-form">
            <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 8 }}>
              <div><label style={label} htmlFor={`mt-as-${meeting.id}`}>Started</label><input id={`mt-as-${meeting.id}`} type="datetime-local" style={input} value={start} onChange={(e) => setStart(e.target.value)} disabled={!!busy} /></div>
              <div><label style={label} htmlFor={`mt-ae-${meeting.id}`}>Ended</label><input id={`mt-ae-${meeting.id}`} type="datetime-local" style={input} value={end} onChange={(e) => setEnd(e.target.value)} disabled={!!busy} /></div>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" style={primary} onClick={saveTimes} disabled={!!busy || (meeting.status === "held" && (!start || !end))} data-testid="mt-timer-save">{busy === "set" && <Loader2 size={12} className="animate-spin" />}Save times</button>
              <button type="button" style={smallBtn} onClick={() => setCorrecting(false)} disabled={!!busy}>Cancel</button>
            </div>
          </div>
        )}
      </div>

      <div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
          <span style={label}>Attendance</span>
          <span style={{ fontSize: 11, color: C.muted }}>{present} present · {absent} absent{scheduled ? "" : " · fixed"}</span>
        </div>
        {meeting.attendees.length === 0 ? <div style={{ fontSize: 12, color: C.muted }}>No team member was invited.</div> : (
          <div style={{ display: "grid", gap: 6 }}>
            {meeting.attendees.map((a) => (
              <div key={a.userId} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, fontSize: 13, color: C.text }} data-testid="mt-attendee">
                <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.name}</span>
                {scheduled && can ? (
                  <span role="radiogroup" aria-label={`${a.name} attendance`} style={{ display: "inline-flex", gap: 2, padding: 2, border: `1px solid ${C.line}`, borderRadius: 8, flexShrink: 0 }}>
                    <button type="button" role="radio" aria-checked={a.attended === true} style={seg(a.attended === true, C.green)} disabled={!!busy} onClick={() => mark(a.userId, a.attended === true ? null : true)}>Present</button>
                    <button type="button" role="radio" aria-checked={a.attended === false} style={seg(a.attended === false, C.red)} disabled={!!busy} onClick={() => mark(a.userId, a.attended === false ? null : false)}>Absent</button>
                  </span>
                ) : (
                  <span style={{ fontSize: 11, color: a.attended === true ? C.green : a.attended === false ? C.red : C.muted }}>{a.attended === true ? "Present" : a.attended === false ? "Absent" : "Not marked"}</span>
                )}
              </div>
            ))}
          </div>
        )}
        {scheduled && meeting.attendees.length > 0 && <div style={{ fontSize: 11, color: C.muted, marginTop: 6 }}>When the meeting is marked held, everyone not marked absent counts as present.</div>}
      </div>
    </div>
  );
}
