"use client";
/**
 * MyAttendanceTab — the Me page's My Attendance tab: one month of the caller's own days (present / late / absent / leave /
 * holiday / weekly off), hours per day, month totals and their own correction requests. Data: GET /api/v1/me/attendance
 * (day rules in src/lib/attendance-day.ts). Corrections are filed from the Attendance page, as before.
 */
import { useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useMyAttendanceMonth, type AttendanceDay, type DayState } from "@/hooks/useMyAttendance";
import { monthGrid } from "@/lib/staff-calendar";

const C = { card: "#111111", border: "#2B2B2B", text: "#F5F2EB", muted: "#8C877D", sub: "#CFCAC4", green: "#6FDC95", warn: "#FF9A8F", amber: "#D9A15B", blue: "#7DD3FC", violet: "#C4B5FD" };

const STATE: Record<DayState, { label: string; color: string; bg: string }> = {
  present: { label: "Present", color: C.green, bg: "rgba(111,220,149,0.10)" },
  late: { label: "Late", color: C.amber, bg: "rgba(217,161,91,0.12)" },
  absent: { label: "Absent", color: C.warn, bg: "rgba(255,154,143,0.10)" },
  leave: { label: "On leave", color: C.blue, bg: "rgba(125,211,252,0.10)" },
  holiday: { label: "Holiday", color: C.violet, bg: "rgba(196,181,253,0.10)" },
  off: { label: "Weekly off", color: C.muted, bg: "transparent" },
  today: { label: "Today", color: C.sub, bg: "transparent" },
  upcoming: { label: "", color: C.muted, bg: "transparent" },
  not_joined: { label: "Before joining", color: "#555", bg: "transparent" },
};
const LEGEND: DayState[] = ["present", "late", "absent", "leave", "holiday", "off"];
const CORRECTION_STATUS: Record<string, { text: string; color: string }> = {
  pending: { text: "Waiting for review", color: C.amber },
  approved: { text: "Approved", color: C.green },
  rejected: { text: "Rejected", color: C.warn },
  withdrawn: { text: "Withdrawn", color: C.muted },
};
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const hm = (mins: number) => { const m = Math.max(0, Math.round(mins)); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`; };
const shift = (month: string, dir: -1 | 1) => { const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + dir, 1)); return d.toISOString().slice(0, 7); };
const fmtDay = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

function Tile({ label, value, tone, testId }: { label: string; value: string | number; tone?: string; testId: string }) {
  return (
    <div data-testid={testId} style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 10, padding: "10px 12px", minWidth: 100, flex: "1 1 100px" }}>
      <div className="staff-label-caps" style={{ color: C.muted }}>{label}</div>
      <div className="staff-mono" style={{ fontSize: 20, color: tone ?? C.text, marginTop: 4 }}>{value}</div>
    </div>
  );
}

function dayTitle(d: AttendanceDay): string {
  const parts = [fmtDay(d.date), STATE[d.state].label || null];
  if (d.label && d.state !== "present" && d.state !== "late") parts.push(d.label);
  if (d.halfDay) parts.push(`half day (${d.halfDay} half)${d.state === "present" || d.state === "late" ? ` · ${d.label ?? "leave"}` : ""}`);
  if (d.checkIn) parts.push(`in ${d.checkIn}${d.checkOut ? ` · out ${d.checkOut}` : ""}`);
  if (d.lateMinutes) parts.push(`${d.lateMinutes} min late`);
  if (d.workedMinutes !== null) parts.push(hm(d.workedMinutes));
  return parts.filter(Boolean).join(" · ");
}

export function MyAttendanceTab({ firmId, firmSlug }: { firmId: string; firmSlug: string }) {
  const [month, setMonth] = useState<string | null>(null); // null = this month (firm timezone, from the server)
  const { data, isLoading, isError } = useMyAttendanceMonth(firmId, month);
  const [picked, setPicked] = useState<string | null>(null);
  const shown = month ?? data?.month ?? null;
  const thisMonth = data?.today.slice(0, 7) ?? null;
  const byDate = new Map((data?.days ?? []).map((d) => [d.date, d]));
  const selected = picked && byDate.get(picked) ? byDate.get(picked)! : null;
  const t = data?.totals;

  const go = (dir: -1 | 1) => { if (shown) { setMonth(shift(shown, dir)); setPicked(null); } };
  const navBtn = { all: "unset", cursor: "pointer", display: "grid", placeItems: "center", width: 36, height: 36, borderRadius: 8, border: `1px solid ${C.border}`, color: C.sub } as const;

  return (
    <section data-testid="me-attendance" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <button type="button" aria-label="Previous month" data-testid="me-att-prev" onClick={() => go(-1)} style={navBtn}><ChevronLeft size={16} /></button>
        <div data-testid="me-att-month" style={{ fontSize: 15, color: C.text, minWidth: 130, textAlign: "center" }}>{shown ? `${MONTHS[Number(shown.slice(5, 7)) - 1]} ${shown.slice(0, 4)}` : "…"}</div>
        <button type="button" aria-label="Next month" data-testid="me-att-next" onClick={() => go(1)} disabled={!!shown && !!thisMonth && shown >= thisMonth}
          style={{ ...navBtn, opacity: shown && thisMonth && shown >= thisMonth ? 0.35 : 1, cursor: shown && thisMonth && shown >= thisMonth ? "not-allowed" : "pointer" }}><ChevronRight size={16} /></button>
        {shown && thisMonth && shown !== thisMonth && (
          <button type="button" onClick={() => { setMonth(null); setPicked(null); }} style={{ all: "unset", cursor: "pointer", fontSize: 12, color: C.sub, marginLeft: 4 }}>This month</button>
        )}
      </div>

      {isLoading ? <div style={{ fontSize: 12, color: C.muted }}>Loading…</div> : isError || !data || !t ? (
        <div style={{ fontSize: 13, color: C.warn }}>Could not load your attendance. Refresh to try again.</div>
      ) : (
        <>
          <div data-testid="me-att-totals" style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <Tile testId="me-att-present" label="Days present" value={`${t.daysPresent}/${t.workingDaysSoFar}`} />
            <Tile testId="me-att-late" label="Late" value={t.lateCount} tone={t.lateCount ? C.amber : undefined} />
            <Tile testId="me-att-absent" label="Absent" value={t.absent} tone={t.absent ? C.warn : undefined} />
            <Tile testId="me-att-leave" label="Leave days" value={t.leaveDays} />
            <Tile testId="me-att-hours" label="Hours worked" value={hm(t.workedMinutes)} />
            <Tile testId="me-att-avgin" label="Avg check-in" value={t.averageCheckIn ?? "—"} />
          </div>

          <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 12, padding: 10 }}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 4, marginBottom: 4 }}>
              {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} style={{ fontSize: 10.5, color: C.muted, textAlign: "center" }}>{d}</div>)}
            </div>
            <div data-testid="me-att-grid" style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 4 }}>
              {monthGrid(`${data.month}-01`).flat().map((date) => {
                const d = byDate.get(date);
                if (!d) return <div key={date} />;
                const s = STATE[d.state];
                const on = picked === date;
                return (
                  <button key={date} type="button" data-testid="me-att-day" data-state={d.state} title={dayTitle(d)} onClick={() => setPicked(on ? null : date)}
                    style={{ all: "unset", cursor: "pointer", boxSizing: "border-box", minHeight: 52, borderRadius: 8, padding: "5px 6px", background: s.bg, border: `1px solid ${on ? C.sub : date === data.today ? "#4f9a72" : "transparent"}`, display: "flex", flexDirection: "column", gap: 2, overflow: "hidden" }}>
                    <span style={{ fontSize: 12, color: d.state === "not_joined" || d.state === "upcoming" ? "#555" : C.text }}>{Number(date.slice(8))}</span>
                    {d.state !== "upcoming" && d.state !== "not_joined" && d.state !== "today" && (
                      <>
                        <span className="me-att-word" style={{ fontSize: 9.5, color: s.color, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{d.halfDay && d.state === "leave" ? "½ leave" : s.label}</span>
                        <span className="me-att-bar" aria-hidden="true" style={{ background: s.color, width: d.halfDay && d.state === "leave" ? "50%" : "100%" }} />
                      </>
                    )}
                    {d.workedMinutes !== null && <span className="staff-mono me-att-word" style={{ fontSize: 9.5, color: C.muted }}>{hm(d.workedMinutes)}</span>}
                  </button>
                );
              })}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 12px", marginTop: 10, fontSize: 11, color: C.muted }}>
              {LEGEND.map((k) => <span key={k}><i style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, background: STATE[k].color, marginRight: 5 }} />{STATE[k].label}</span>)}
            </div>
          </div>

          {selected && (
            <div data-testid="me-att-detail" style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 10, padding: "10px 14px", fontSize: 13, color: C.text }}>
              {dayTitle(selected)}
            </div>
          )}

          <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 12, padding: "6px 16px 10px" }} data-testid="me-att-corrections">
            <div className="staff-label-caps" style={{ color: C.muted, padding: "10px 0 6px" }}>My correction requests · this month</div>
            {data.corrections.length === 0 ? (
              <div style={{ fontSize: 12.5, color: C.muted }}>None. A missed or accidental check-out is corrected from the <Link href={`/${firmSlug}/attendance`} style={{ color: C.sub }}>Attendance page</Link>.</div>
            ) : data.corrections.map((c) => {
              const st = CORRECTION_STATUS[c.status] ?? { text: c.status, color: C.muted };
              return (
                <div key={c.id} data-testid="me-att-correction" style={{ padding: "6px 0", borderTop: `1px solid ${C.border}`, fontSize: 13 }}>
                  <span>{fmtDay(c.date)} · {c.type === "missed_checkout" ? "Missed check-out" : "Accidental check-out"} · stopped {c.declaredEnd}</span>
                  <span style={{ color: st.color }}> · {st.text}</span>
                  <div style={{ fontSize: 11.5, color: C.muted }}>
                    {c.reason}
                    {c.reviewerName ? ` · decided by ${c.reviewerName}` : ""}
                    {c.reviewReason ? ` · “${c.reviewReason}”` : ""}
                    {c.status === "approved" && c.approvedMinutes !== null ? ` · ${hm(c.approvedMinutes)} added` : ""}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
