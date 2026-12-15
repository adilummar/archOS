"use client";
import { statusLabel } from "@/lib/status-label";
/**
 * AttendanceCorrectionRequestPanel (Staff): request a correction for a missed checkout or an accidental checkout, and track
 * the history of your own requests. A request is only a proposal: nothing is credited until a Team Lead (of a project you
 * are on) or an Admin approves it, and your original attendance record is never overwritten.
 */
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { api } from "@/lib/api-client";
import { invalidateAttendanceData } from "@/lib/query-invalidation";
import { toast } from "@/lib/store/toast.store";

type SessionRow = { id: string; date: string; status: string; checkInTime: string; checkOutTime: string | null; totalWorkMinutes: number; resolvedById?: string | null };
type Request = {
  id: string; sessionId: string; type: "missed_checkout" | "accidental_checkout"; status: "pending" | "approved" | "rejected" | "withdrawn";
  declaredEndTime: string; reason: string; reviewReason: string | null; approvedMinutes: number | null; createdAt: string;
  reviewer?: { name: string } | null; session?: { date: string } | null;
};

const TYPE_LABEL = { missed_checkout: "Missed checkout", accidental_checkout: "Accidental checkout" } as const;
const STATUS_COLOR: Record<string, string> = { pending: "#FFC38A", approved: "#9FE8B5", rejected: "#FF9A8F", withdrawn: "#8C877D" };
const OPEN = ["working", "on_break", "idle"];
const fmt = (d: string) => format(new Date(d), "dd MMM yyyy, p");
const toLocalInput = (d: Date) => format(d, "yyyy-MM-dd'T'HH:mm");

export function AttendanceCorrectionRequestPanel({ firmId, userId }: { firmId: string; userId: string }) {
  const qc = useQueryClient();
  const history = useQuery({
    queryKey: ["attendance-corrections", "history", userId], enabled: !!userId, staleTime: 0,
    queryFn: () => api.get<SessionRow[]>(`/api/v1/attendance/history?firmId=${firmId}&userId=${userId}`),
  });
  const mine = useQuery({ queryKey: ["attendance-corrections", "mine"], staleTime: 0, queryFn: () => api.get<Request[]>("/api/v1/attendance/corrections") });
  const [open, setOpen] = useState<SessionRow | null>(null);
  const [endAt, setEndAt] = useState("");
  const [reason, setReason] = useState("");

  const refresh = () => invalidateAttendanceData(qc);
  const submit = useMutation({
    mutationFn: (s: SessionRow) => api.post("/api/v1/attendance/corrections", { sessionId: s.id, declaredEndTime: new Date(endAt).toISOString(), reason: reason.trim() }),
    onSuccess: () => { toast("Correction request sent for approval", "success"); setOpen(null); setEndAt(""); setReason(""); refresh(); },
    onError: (e: any) => toast(e?.message || "Could not submit the request", "error"),
  });
  const withdraw = useMutation({
    mutationFn: (id: string) => api.post(`/api/v1/attendance/corrections/${id}/withdraw`, {}),
    onSuccess: () => { toast("Request withdrawn", "success"); refresh(); },
    onError: (e: any) => toast(e?.message || "Could not withdraw", "error"),
  });

  const requests = mine.data ?? [];
  const pendingSessionIds = new Set(requests.filter((r) => r.status === "pending").map((r) => r.sessionId));
  const approvedSessionIds = new Set(requests.filter((r) => r.status === "approved").map((r) => r.sessionId));
  const todayLocal = new Date().toLocaleDateString("en-CA");
  const recentCutoff = Date.now() - 4 * 86_400_000;
  const eligible = (history.data ?? []).filter((s) => {
    if (new Date(s.date).getTime() < recentCutoff) return false;
    const missed = s.status === "missed_checkout" || (OPEN.includes(s.status) && s.date.slice(0, 10) < todayLocal);
    const accidental = s.status === "checked_out" && !!s.checkOutTime && !s.resolvedById;
    return (missed || accidental) && !approvedSessionIds.has(s.id);
  });
  if (!history.isLoading && eligible.length === 0 && requests.length === 0) return null;
  const reasonOk = reason.replace(/\s/g, "").length >= 10;

  return (
    <section aria-label="Attendance corrections" className="staff-card" style={{ padding: "16px 18px", display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
        <span className="staff-label-caps">Attendance corrections</span>
        <span style={{ fontSize: 11, color: "#8C877D" }}>Forgot to check out, or checked out by mistake? Declare when you really stopped. Nothing is credited until it is approved; your original record is kept.</span>
      </div>
      {eligible.map((s) => {
        const missed = s.status !== "checked_out";
        return (
          <div key={s.id} style={{ borderTop: "1px solid #2B2B2B", paddingTop: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", fontSize: 13, color: "#F5F2EB" }}>
              <span>{s.date.slice(0, 10)} · {missed ? "No checkout recorded" : `Checked out at ${format(new Date(s.checkOutTime!), "p")}`}</span>
              {pendingSessionIds.has(s.id) ? <span style={{ fontSize: 11, color: "#FFC38A" }}>Request pending</span> : (
                <button type="button" className="staff-pill" style={{ cursor: "pointer" }} onClick={() => {
                  setOpen(s);
                  // A missed checkout belongs to an earlier day: suggest that day (the server requires the end on the record's own day).
                  setEndAt(missed ? `${s.date.slice(0, 10)}T18:00` : toLocalInput(new Date()));
                  setReason("");
                }}>
                  {missed ? "Declare my end time" : "I checked out by mistake"}
                </button>
              )}
            </div>
            {open?.id === s.id && (
              <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 8 }}>
                <label style={{ fontSize: 12, color: "#CFCAC4" }}>When did you actually stop working?
                  <input
                    type="datetime-local" value={endAt} min={`${s.date.slice(0, 10)}T00:00`} max={missed ? `${s.date.slice(0, 10)}T23:59` : toLocalInput(new Date())} onChange={(e) => setEndAt(e.target.value)} aria-label="Actual end time"
                    style={{ display: "block", marginTop: 4, background: "#0D0D0D", color: "#F5F2EB", border: "1px solid #2B2B2B", borderRadius: 8, padding: 8, fontSize: 12 }}
                  />
                </label>
                <textarea
                  value={reason} onChange={(e) => setReason(e.target.value)} rows={2} aria-label="Reason" placeholder="Reason (at least 10 characters)"
                  style={{ background: "#0D0D0D", color: "#F5F2EB", border: "1px solid #2B2B2B", borderRadius: 8, padding: 8, fontSize: 12 }}
                />
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" className="staff-pill" style={{ cursor: reasonOk && endAt ? "pointer" : "not-allowed", opacity: reasonOk && endAt ? 1 : 0.6 }} disabled={!reasonOk || !endAt || submit.isPending} onClick={() => submit.mutate(s)}>Send for approval</button>
                  <button type="button" className="staff-pill" style={{ cursor: "pointer" }} onClick={() => setOpen(null)}>Cancel</button>
                </div>
              </div>
            )}
          </div>
        );
      })}
      {requests.length > 0 && (
        <div style={{ borderTop: "1px solid #2B2B2B", paddingTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="staff-label-caps" style={{ fontSize: 10 }}>My requests</span>
          {requests.map((r) => (
            <div key={r.id} style={{ fontSize: 12, color: "#CFCAC4", display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
              <span>
                {r.session?.date?.slice(0, 10)} · {TYPE_LABEL[r.type]} · declared end {fmt(r.declaredEndTime)}
                {r.status === "approved" && r.approvedMinutes != null ? ` · +${r.approvedMinutes} min` : ""}
                {r.reviewReason ? ` · “${r.reviewReason}”` : ""}
              </span>
              <span style={{ color: STATUS_COLOR[r.status] }}>
                {statusLabel(r.status)}{r.reviewer?.name && r.status !== "pending" && r.status !== "withdrawn" ? ` by ${r.reviewer.name}` : ""}
                {r.status === "pending" && (
                  <button type="button" className="staff-pill" style={{ cursor: "pointer", marginLeft: 8 }} disabled={withdraw.isPending} onClick={() => withdraw.mutate(r.id)}>Withdraw</button>
                )}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
