"use client";
/**
 * AttendanceCorrectionReviewPanel (Admin / Team Lead): pending missed-checkout and accidental-checkout correction requests.
 * Admin: firm-wide. Team Lead: only staff of projects they lead (the server filters the queue and enforces it again on review).
 * Reviewing your own request: Admin only (recorded as an audited self-review); never a Team Lead. Rejection needs a reason of at
 * least 10 characters. Approving never edits the original checkout, reopens the day or resumes a task timer.
 */
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Check, X } from "lucide-react";
import { api } from "@/lib/api-client";
import { invalidateAttendanceData } from "@/lib/query-invalidation";
import { toast } from "@/lib/store/toast.store";

type Row = {
  id: string; type: "missed_checkout" | "accidental_checkout"; declaredEndTime: string; reason: string; canReview: boolean; isOwn: boolean;
  user: { name: string }; session: { date: string; checkInTime: string; checkOutTime: string | null; totalWorkMinutes: number };
};
const fmt = (d: string) => format(new Date(d), "dd MMM yyyy, p");

function ReviewRow({ r, onDone }: { r: Row; onDone: () => void }) {
  const [note, setNote] = useState("");
  const m = useMutation({
    mutationFn: (decision: "approved" | "rejected") => api.post(`/api/v1/attendance/corrections/${r.id}/review`, { decision, reviewReason: note.trim() }),
    onSuccess: (_d, decision) => { toast(decision === "approved" ? `Correction approved${r.isOwn ? " (recorded as self-review)" : ""}` : "Correction rejected", "success"); onDone(); },
    onError: (e: any) => toast(e?.message || "Review failed", "error"),
  });
  const rejectOk = note.replace(/\s/g, "").length >= 10;
  return (
    <div style={{ borderTop: "1px solid #2B2B2B", paddingTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ fontSize: 13, color: "#F5F2EB", fontWeight: 500 }}>
        {r.user.name} · {r.type === "missed_checkout" ? "Missed checkout" : "Accidental checkout"} · {r.session.date.slice(0, 10)}
      </div>
      <div style={{ fontSize: 12, color: "#CFCAC4" }}>
        {r.type === "accidental_checkout" ? `Recorded checkout ${fmt(r.session.checkOutTime!)} → ` : `Checked in ${fmt(r.session.checkInTime)}, no checkout → `}
        declared end <b>{fmt(r.declaredEndTime)}</b> — “{r.reason}”
      </div>
      {r.isOwn && r.canReview && <div style={{ fontSize: 11, color: "#FFC38A" }}>This is your own request. Reviewing it is recorded as an audited self-review.</div>}
      {r.isOwn && !r.canReview && <div style={{ fontSize: 11, color: "#FFC38A" }}>This is your own request. You cannot review it yourself: an Admin must approve or reject it.</div>}
      {r.canReview ? (
        <>
          <textarea
            value={note} onChange={(e) => setNote(e.target.value)} rows={2} aria-label="Review note" placeholder="Review note (at least 10 characters to reject)"
            style={{ background: "#0D0D0D", color: "#F5F2EB", border: "1px solid #2B2B2B", borderRadius: 8, padding: 8, fontSize: 12 }}
          />
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" disabled={m.isPending} onClick={() => m.mutate("approved")} className="staff-pill" style={{ cursor: "pointer", gap: 4, color: "#9FE8B5" }}>
              <Check size={12} strokeWidth={1.5} /> Approve
            </button>
            <button
              type="button" disabled={m.isPending || !rejectOk} title={rejectOk ? undefined : "Enter a reason of at least 10 characters"} onClick={() => m.mutate("rejected")} className="staff-pill"
              style={{ cursor: rejectOk ? "pointer" : "not-allowed", gap: 4, color: "#FF9A8F", opacity: rejectOk ? 1 : 0.6 }}
            >
              <X size={12} strokeWidth={1.5} /> Reject
            </button>
          </div>
        </>
      ) : (
        !r.isOwn && <div style={{ fontSize: 11, color: "#8C877D" }}>View only. Only the project&apos;s Team Lead or an Admin can review this request.</div>
      )}
    </div>
  );
}

export function AttendanceCorrectionReviewPanel() {
  const qc = useQueryClient();
  const { data, isLoading, isError } = useQuery({
    queryKey: ["attendance-corrections", "review"], staleTime: 0,
    queryFn: () => api.get<Row[]>("/api/v1/attendance/corrections/review?status=pending"),
  });
  const rows = data ?? [];
  // An approved correction changes the session's end time: history, weekly view, work-time totals and dashboards.
  const refresh = () => invalidateAttendanceData(qc);
  if (!isLoading && !isError && rows.length === 0) return null;
  return (
    <section aria-label="Attendance correction requests" className="staff-card" style={{ padding: "16px 18px", display: "flex", flexDirection: "column", gap: 10, marginBottom: 24 }}>
      <span className="staff-label-caps">Attendance correction requests · pending</span>
      {isLoading ? <div style={{ fontSize: 12, color: "#8C877D" }}>Loading…</div> : isError ? <div style={{ fontSize: 12, color: "#FF9A8F" }}>Could not load correction requests.</div> : rows.map((r) => <ReviewRow key={r.id} r={r} onDone={refresh} />)}
    </section>
  );
}
