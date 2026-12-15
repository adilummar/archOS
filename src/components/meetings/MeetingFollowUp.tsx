"use client";

/**
 * Next meeting (meetings redesign step 5, docs/MEETINGS_PLAN.md). Shown in the MeetingDrawer for a saved meeting. Setting a
 * date creates the follow-up meeting (same type, mode, place / link, length, organiser, team and consultants); changing it moves
 * the follow-up; clearing it unlinks it, or cancels it when asked. Saves at once, apart from the drawer's Save changes button.
 * Rules live in services/meeting-follow-up.service.ts. Reminders come from the Alert Centre (rule "Meeting reminder").
 */
import React, { useState } from "react";
import { format, parseISO } from "date-fns";
import { CalendarPlus, Loader2 } from "lucide-react";
import { C, input, label } from "@/components/events/EventDialogs";
import { useMeetingMinutesMutations, type EventRecord, type MeetingLink } from "@/hooks/useEvents";
import { toast } from "@/lib/store/toast.store";

type SectionState = "not_started" | "in_progress" | "completed";
const smallBtn: React.CSSProperties = { minHeight: 32, padding: "0 12px", borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: "pointer", background: "transparent", color: C.text, border: `1px solid ${C.line}`, display: "inline-flex", alignItems: "center", gap: 6 };
const primary: React.CSSProperties = { ...smallBtn, background: C.green, color: "#0B0B0B", border: 0 };
const errText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");
const nextDay = (d: string) => new Date(new Date(`${d}T00:00:00Z`).getTime() + 86_400_000).toISOString().slice(0, 10);
const when = (m: { date: string; time: string }) => `${format(parseISO(m.date), "EEE d MMM yyyy")} at ${m.time}`;
const STATUS_COLOR: Record<MeetingLink["status"], string> = { scheduled: C.blue, held: C.green, cancelled: C.red };

export function followUpState(m: EventRecord): { state: SectionState; label: string } {
  if (m.nextMeeting) return { state: "completed", label: m.nextMeeting.code ?? format(parseISO(m.nextMeeting.date), "d MMM") };
  if (m.nextMeetingDate) return { state: "in_progress", label: format(parseISO(m.nextMeetingDate), "d MMM") };
  return { state: "not_started", label: "Not set" };
}

function LinkLine({ prefix, m }: { prefix: string; m: MeetingLink }) {
  return (
    <div style={{ fontSize: 12, color: C.muted, display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
      <span>{prefix}</span>
      <span style={{ color: C.text, fontWeight: 600 }}>{m.code ?? ""}</span>
      <span style={{ color: C.text, overflowWrap: "anywhere" }}>{m.title}</span>
      <span>· {when(m)}</span>
      <span style={{ color: STATUS_COLOR[m.status], fontSize: 11 }}>{m.status === "scheduled" ? "Scheduled" : m.status === "held" ? "Held" : "Cancelled"}</span>
    </div>
  );
}

export function FollowUpSection({ meeting, today }: { meeting: EventRecord; today: string }) {
  const mut = useMeetingMinutesMutations();
  const linked = meeting.nextMeeting ?? null;
  const live = linked?.status === "scheduled" ? linked : null;
  const can = meeting.canManage && meeting.status !== "cancelled";
  const minDate = [today, nextDay(meeting.date)].sort()[1];
  const [date, setDate] = useState(live?.date ?? "");
  const [time, setTime] = useState(live?.time ?? meeting.time);
  const [cancelToo, setCancelToo] = useState(false);
  const [busy, setBusy] = useState<null | "save" | "clear">(null);
  const [error, setError] = useState<string | null>(null);
  // Follow the saved follow-up when it changes on the server (after a save here, or someone else's change).
  const savedKey = `${live?.date ?? ""}|${live?.time ?? meeting.time}`;
  const [seenKey, setSeenKey] = useState(savedKey);
  if (seenKey !== savedKey) { setSeenKey(savedKey); setDate(live?.date ?? ""); setTime(live?.time ?? meeting.time); }
  const dirty = !!date && (date !== (live?.date ?? "") || time !== (live?.time ?? meeting.time));

  const run = async (key: "save" | "clear", data: { date: string | null; time?: string; cancelExisting?: boolean }, ok: string) => {
    if (busy) return;
    setBusy(key); setError(null);
    try { await mut.nextMeeting.mutateAsync({ id: meeting.id, data }); toast(ok, "success"); if (key === "clear") { setDate(""); setCancelToo(false); } }
    catch (e) { setError(errText(e)); } finally { setBusy(null); }
  };
  const save = () => run("save", { date, time }, live ? "Follow-up meeting moved" : "Follow-up meeting scheduled");
  const clear = () => run("clear", { date: null, cancelExisting: cancelToo }, cancelToo ? "Follow-up meeting cancelled" : "Next meeting date removed");

  return (
    <div style={{ display: "grid", gap: 12 }} data-testid="mt-follow-up">
      {meeting.followUpOf && <LinkLine prefix="Follows" m={meeting.followUpOf} />}
      {linked && <div data-testid="mt-next-linked"><LinkLine prefix="Next meeting" m={linked} /></div>}
      {linked && !live && <div style={{ fontSize: 11, color: C.muted }}>That follow-up is {linked.status}. A new date schedules another one.</div>}
      {can ? (
        <>
          <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.4fr) minmax(0, 1fr)", gap: 8 }}>
            <div>
              <label htmlFor={`mt-next-date-${meeting.id}`} style={label}>Next meeting date</label>
              <input id={`mt-next-date-${meeting.id}`} type="date" style={input} value={date} min={minDate} onChange={(e) => setDate(e.target.value)} disabled={!!busy} data-testid="mt-next-date" />
            </div>
            <div>
              <label htmlFor={`mt-next-time-${meeting.id}`} style={label}>Time</label>
              <input id={`mt-next-time-${meeting.id}`} type="time" style={input} value={time} onChange={(e) => setTime(e.target.value)} disabled={!!busy} data-testid="mt-next-time" />
            </div>
          </div>
          {error && <div role="alert" style={{ fontSize: 12, color: C.red }}>{error}</div>}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <button type="button" style={{ ...primary, opacity: !dirty || busy ? 0.55 : 1, cursor: !dirty || busy ? "not-allowed" : "pointer" }} onClick={save} disabled={!dirty || !!busy} data-testid="mt-next-save">
              {busy === "save" ? <Loader2 size={12} className="animate-spin" /> : <CalendarPlus size={12} />} {live ? "Move follow-up" : "Schedule follow-up"}
            </button>
            {live && (
              <>
                <button type="button" style={smallBtn} onClick={clear} disabled={!!busy} data-testid="mt-next-clear">
                  {busy === "clear" && <Loader2 size={12} className="animate-spin" />}Remove date
                </button>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: C.muted }}>
                  <input type="checkbox" checked={cancelToo} onChange={(e) => setCancelToo(e.target.checked)} disabled={!!busy} data-testid="mt-next-cancel-too" /> and cancel the follow-up
                </label>
              </>
            )}
          </div>
          <div style={{ fontSize: 11, color: C.muted }}>
            {live ? "Moving it keeps the change in the follow-up's schedule history." : "Creates the follow-up with this meeting's type, place or link, length, organiser and team. Open action items carry over."}
            {" "}Everyone invited gets a reminder in the Alert Centre before it starts.
          </div>
        </>
      ) : !linked && (
        <div style={{ fontSize: 12, color: C.muted }}>{meeting.status === "cancelled" ? "This meeting is cancelled." : "No next meeting set."}</div>
      )}
    </div>
  );
}
