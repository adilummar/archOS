"use client";
/**
 * MyLeaveTab — the Me page's My Leave tab: the caller's own balance per leave type (the one formula, src/lib/leave-balance.ts,
 * via GET /api/v1/leave/balances?userId=me), their own requests with status and who decided, Apply (the same LeaveRequestDialog
 * as the Attendance page), cancel a request still waiting, upcoming firm holidays, and the history behind the numbers
 * (allowance changes and extra leave given or taken back).
 */
import { useMemo, useState } from "react";
import { CalendarPlus } from "lucide-react";
import { usePersonLeave, fmtDays } from "@/hooks/useLeavePolicy";
import { useLeaveRequests, useLeaveMutations } from "@/hooks/useLeave";
import { useHolidays } from "@/hooks/useHolidays";
import { LeaveRequestDialog } from "@/components/attendance/LeaveRequestDialog";
import { toast } from "@/lib/store/toast.store";

const C = { card: "#111111", border: "#2B2B2B", text: "#F5F2EB", muted: "#8C877D", sub: "#CFCAC4", green: "#6FDC95", warn: "#FF9A8F", amber: "#D9A15B", blue: "#7DD3FC" };
const STATUS: Record<string, { text: string; color: string }> = {
  pending: { text: "Waiting", color: C.amber },
  approved: { text: "Approved", color: C.green },
  rejected: { text: "Rejected", color: C.warn },
  cancelled: { text: "Cancelled", color: C.muted },
};
const fmtDay = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const fmtShort = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const fmtIso = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

interface MyLeaveRequest {
  id: string; userId: string; type: string; startDate: string; endDate: string; days: number; halfDay: string | null; reason: string | null;
  status: string; reviewer?: { name: string } | null; reviewedAt?: string | null; rejectionNote?: string | null; createdAt: string;
}

/** The next date (today or later) a holiday falls on; a recurring one repeats on the same month and day every year. */
function nextOccurrence(h: { date: string; isRecurring?: boolean }, today: string): string | null {
  if (h.date >= today) return h.date;
  if (!h.isRecurring) return null;
  const y = Number(today.slice(0, 4));
  const thisYear = `${y}${h.date.slice(4)}`;
  return thisYear >= today ? thisYear : `${y + 1}${h.date.slice(4)}`;
}

export function MyLeaveTab({ firmId, meId, today }: { firmId: string; meId: string; today: string }) {
  const [applyOpen, setApplyOpen] = useState(false);
  const { data: mine, isLoading, isError } = usePersonLeave(firmId, meId);
  const { data: rawRequests, isLoading: reqLoading } = useLeaveRequests(firmId, { userId: meId });
  const { data: holidayData } = useHolidays(firmId);
  const { cancelLeave } = useLeaveMutations(firmId);

  // A Team Lead's list also holds their team: keep only the caller's own.
  const requests = useMemo(() => ((rawRequests ?? []) as MyLeaveRequest[]).filter((r) => r.userId === meId), [rawRequests, meId]);
  const holidays = useMemo(
    () =>
      (holidayData?.holidays ?? [])
        .map((h) => ({ name: h.name, date: nextOccurrence(h, today) }))
        .filter((h): h is { name: string; date: string } => !!h.date)
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(0, 6),
    [holidayData, today]
  );
  const typeName = useMemo(() => new Map((mine?.policy.types ?? []).map((t) => [t.code, t.name])), [mine]);
  const nameOf = (code: string) => typeName.get(code) ?? code;
  const history = useMemo(() => {
    const name = (code: string) => typeName.get(code) ?? code;
    return [
        ...(mine?.allowances ?? []).map((a) => ({ id: "a" + a.id, at: a.createdAt, text: `${name(a.typeCode)} allowance set to ${fmtDays(a.days)}`, by: a.setBy.name, reason: null as string | null })),
        ...(mine?.adjustments ?? []).map((a) => ({ id: "x" + a.id, at: a.createdAt, text: `${a.days > 0 ? "+" : "−"}${fmtDays(Math.abs(a.days))} ${name(a.typeCode)} (${a.days > 0 ? "extra leave given" : "taken back"})`, by: a.givenBy.name, reason: a.reason })),
    ].sort((x, y) => y.at.localeCompare(x.at));
  }, [mine, typeName]);

  const cancel = async (id: string) => {
    if (!window.confirm("Cancel this leave request?")) return;
    try { await cancelLeave.mutateAsync(id); toast("Leave request cancelled", "success"); }
    catch (e) { toast(e instanceof Error ? e.message : "Could not cancel the request", "error"); }
  };

  const box = { background: C.card, border: `1px solid ${C.border}`, borderRadius: 12, padding: "6px 16px 10px" } as const;

  return (
    <section data-testid="me-leave" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div style={{ fontSize: 13, color: C.sub }}>{mine ? `Leave year ${mine.yearLabel}` : ""}</div>
        <button type="button" data-testid="me-leave-apply" onClick={() => setApplyOpen(true)}
          style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "9px 14px", minHeight: 40, borderRadius: 8, border: 0, cursor: "pointer", background: "#2F7556", color: "#fff", fontSize: 13 }}>
          <CalendarPlus size={15} /> Apply for leave
        </button>
      </div>

      {isLoading ? <div style={{ fontSize: 12, color: C.muted }}>Loading…</div> : isError || !mine ? (
        <div style={{ fontSize: 13, color: C.warn }}>Could not load your leave. Refresh to try again.</div>
      ) : (
        <div data-testid="me-leave-balances" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(170px, 1fr))", gap: 10 }}>
          {mine.rows.filter((r) => r.limited || r.taken > 0 || r.pending > 0 || mine.policy.types.find((t) => t.code === r.code)?.active).map((r) => (
            <div key={r.code} data-testid="me-leave-balance" style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 10, padding: "10px 12px" }}>
              <div className="staff-label-caps" style={{ color: C.muted }}>{r.name}</div>
              {r.limited ? (
                <>
                  <div className="staff-mono" data-testid="me-leave-left" style={{ fontSize: 22, color: (r.left ?? 0) <= 0 ? C.warn : C.text, marginTop: 4 }}>{fmtDays(r.left)} <span style={{ fontSize: 12, color: C.muted }}>left</span></div>
                  <div style={{ fontSize: 11.5, color: C.muted, marginTop: 2 }}>
                    of {fmtDays((r.allowed ?? 0) + (r.carried ?? 0) + (r.extra ?? 0))}
                    {r.carried ? ` · ${fmtDays(r.carried)} carried` : ""}{r.extra ? ` · ${r.extra > 0 ? "+" : ""}${fmtDays(r.extra)} extra` : ""} · {fmtDays(r.taken)} taken
                  </div>
                </>
              ) : (
                <>
                  <div className="staff-mono" style={{ fontSize: 22, color: C.text, marginTop: 4 }}>{fmtDays(r.taken)} <span style={{ fontSize: 12, color: C.muted }}>taken</span></div>
                  <div style={{ fontSize: 11.5, color: C.muted, marginTop: 2 }}>no yearly limit</div>
                </>
              )}
              {r.pending > 0 && <div style={{ fontSize: 11.5, color: C.amber, marginTop: 2 }}>{fmtDays(r.pending)} waiting for approval</div>}
            </div>
          ))}
        </div>
      )}

      <div style={box} data-testid="me-leave-requests">
        <div className="staff-label-caps" style={{ color: C.muted, padding: "10px 0 6px" }}>My requests</div>
        {reqLoading ? <div style={{ fontSize: 12, color: C.muted }}>Loading…</div> : requests.length === 0 ? (
          <div style={{ fontSize: 12.5, color: C.muted }}>You have not asked for leave yet.</div>
        ) : requests.map((r) => {
          const st = STATUS[r.status] ?? { text: r.status, color: C.muted };
          const days = r.halfDay ? 0.5 : r.days;
          return (
            <div key={r.id} data-testid="me-leave-request" style={{ padding: "8px 0", borderTop: `1px solid ${C.border}`, display: "flex", gap: 10, alignItems: "flex-start", justifyContent: "space-between" }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, color: C.text }}>
                  {nameOf(r.type)} · {r.startDate === r.endDate ? fmtDay(r.startDate) : `${fmtShort(r.startDate)} – ${fmtDay(r.endDate)}`} · {fmtDays(days)} {days === 1 ? "day" : "days"}
                  {r.halfDay ? ` (${r.halfDay} half)` : ""}
                  <span data-testid="me-leave-status" style={{ color: st.color }}> · {st.text}</span>
                </div>
                <div style={{ fontSize: 11.5, color: C.muted }}>
                  asked {fmtIso(r.createdAt)}
                  {r.reviewer?.name && (r.status === "approved" || r.status === "rejected") ? ` · ${r.status === "approved" ? "approved" : "rejected"} by ${r.reviewer.name}${r.reviewedAt ? ` on ${fmtIso(r.reviewedAt)}` : ""}` : ""}
                  {r.rejectionNote ? ` · “${r.rejectionNote}”` : ""}
                  {r.reason ? ` · ${r.reason}` : ""}
                </div>
              </div>
              {r.status === "pending" && (
                <button type="button" data-testid="me-leave-cancel" onClick={() => cancel(r.id)} disabled={cancelLeave.isPending}
                  style={{ all: "unset", cursor: "pointer", fontSize: 12, color: C.sub, padding: "6px 8px", border: `1px solid ${C.border}`, borderRadius: 8, whiteSpace: "nowrap" }}>Cancel</button>
              )}
            </div>
          );
        })}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 14 }}>
        <div style={box} data-testid="me-leave-holidays">
          <div className="staff-label-caps" style={{ color: C.muted, padding: "10px 0 6px" }}>Upcoming holidays</div>
          {holidays.length === 0 ? <div style={{ fontSize: 12.5, color: C.muted }}>No holidays entered ahead.</div>
            : holidays.map((h) => <div key={h.date + h.name} style={{ fontSize: 13, color: C.sub, padding: "3px 0" }}>{fmtDay(h.date)} · {h.name}</div>)}
        </div>
        <div style={box} data-testid="me-leave-history">
          <div className="staff-label-caps" style={{ color: C.muted, padding: "10px 0 6px" }}>Changes to my leave{mine ? ` · ${mine.yearLabel}` : ""}</div>
          {history.length === 0 ? <div style={{ fontSize: 12.5, color: C.muted }}>No allowance changes or extra leave this year.</div>
            : history.map((h) => (
              <div key={h.id} data-testid="me-leave-history-item" style={{ fontSize: 13, color: C.text, padding: "4px 0" }}>
                {h.text}
                <div style={{ fontSize: 11.5, color: C.muted }}>{fmtIso(h.at)} · by {h.by}{h.reason ? ` · ${h.reason}` : ""}</div>
              </div>
            ))}
        </div>
      </div>

      <LeaveRequestDialog firmId={firmId} open={applyOpen} onClose={() => setApplyOpen(false)} />
    </section>
  );
}
