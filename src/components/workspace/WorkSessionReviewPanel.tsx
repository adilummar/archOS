"use client";
/**
 * WorkSessionReviewPanel — Admin / Team Lead view of STALE or AMBIGUOUS open task work sessions and of pending
 * No-Attendance declarations.
 *
 *  - Admin: whole firm. Can resolve an eligible stale/ambiguous session (reason >= 10 non-whitespace characters, overlap
 *    acknowledgement and the expectedStartedAt concurrency token live in AdminSessionResolutionDialog) and review
 *    declarations. Resolving / reviewing your OWN session is allowed and is shown (and stored) as an audited self-action.
 *  - Team Lead: sessions of projects they lead or are members of. They can only REVIEW declarations on projects they lead;
 *    everything else is view-only. Team Leads cannot resolve sessions.
 *  - Nothing here edits closed history: closed sessions never appear, and every action goes through the server's
 *    audited, trigger-protected endpoints.
 */
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { AlertTriangle, Check, X } from "lucide-react";
import { api } from "@/lib/api-client";
import { useAuthStore } from "@/lib/store/auth.store";
import { useStaff } from "@/hooks/useStaff";
import { toast } from "@/lib/store/toast.store";
import { AdminSessionResolutionDialog } from "@/components/attendance/AdminSessionResolutionDialog";

type SessionRow = {
  id: string; userId: string; taskId: string; startedAt: string; classification: "active" | "stale" | "ambiguous";
  reasons: string[]; isActionableByAdmin: boolean; canReview: boolean;
  task: { id: string; title: string; project: { id: string; name: string } } | null;
  clientRevision: { id: string; revisionNumber: number } | null;
  pendingDeclaration: { id: string; declaredEndedAt: string; reason: string; userId?: string } | null;
};

const fmt = (d: string) => format(new Date(d), "dd MMM yyyy, p");

function DeclarationReview({ row, isSelf, onDone }: { row: SessionRow; isSelf: boolean; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [ack, setAck] = useState(false);
  const decl = row.pendingDeclaration!;
  const review = useMutation({
    mutationFn: (decision: "approved" | "rejected") =>
      api.post(`/api/v1/work-sessions/declarations/${decl.id}/review`, { decision, reviewReason: note.trim(), acknowledgedOverlap: ack }),
    onSuccess: (_d, decision) => { toast(decision === "approved" ? `Declaration approved${isSelf ? " (recorded as self-review)" : ""}` : "Declaration rejected", "success"); onDone(); },
    onError: (e: any) => toast(e?.code === "OVERLAP_DETECTED" ? "The declared end overlaps other recorded time. Tick the overlap acknowledgement to approve." : e?.message || "Review failed", "error"),
  });
  const rejectOk = note.replace(/\s/g, "").length >= 10;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 6 }}>
      <div style={{ fontSize: 12, color: "#CFCAC4" }}>
        Declared end: <b>{fmt(decl.declaredEndedAt)}</b> — “{decl.reason}”
      </div>
      {isSelf && <div style={{ fontSize: 11, color: "#FFC38A" }}>This is your own declaration. Reviewing it is recorded as an audited self-review.</div>}
      <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} aria-label="Review note" placeholder="Review note (at least 10 characters to reject)" style={{ background: "#0D0D0D", color: "#F5F2EB", border: "1px solid #2B2B2B", borderRadius: 8, padding: 8, fontSize: 12 }} />
      <label style={{ fontSize: 11, color: "#CFCAC4", display: "flex", gap: 6, alignItems: "center" }}>
        <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> Acknowledge overlap with other recorded time (only needed if the server reports an overlap)
      </label>
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" disabled={review.isPending} onClick={() => review.mutate("approved")} className="staff-pill" style={{ cursor: "pointer", gap: 4, color: "#9FE8B5" }}>
          <Check size={12} strokeWidth={1.5} /> Approve
        </button>
        <button type="button" disabled={review.isPending || !rejectOk} title={rejectOk ? undefined : "Enter a reason of at least 10 characters"} onClick={() => review.mutate("rejected")} className="staff-pill" style={{ cursor: rejectOk ? "pointer" : "not-allowed", gap: 4, color: "#FF9A8F", opacity: rejectOk ? 1 : 0.6 }}>
          <X size={12} strokeWidth={1.5} /> Reject
        </button>
      </div>
    </div>
  );
}

export function WorkSessionReviewPanel({ firmId }: { firmId: string }) {
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();
  const { data: staff = [] } = useStaff(firmId);
  const { data, isLoading, isError } = useQuery({
    queryKey: ["work-sessions", "stale", firmId],
    queryFn: () => api.get<SessionRow[]>("/api/v1/work-sessions/stale"),
    enabled: !!firmId,
    staleTime: 0,
  });
  const [resolving, setResolving] = useState<SessionRow | null>(null);
  const nameOf = (id: string) => (staff as any[]).find((s) => s.id === id)?.name ?? "Team member";

  const rows = (data ?? []).filter((r) => r.classification === "stale" || r.classification === "ambiguous");
  const refresh = () => { qc.invalidateQueries({ queryKey: ["work-sessions"] }); qc.invalidateQueries({ queryKey: ["staff-workspace"] }); qc.invalidateQueries({ queryKey: ["attendance"] }); };
  const isAdmin = user?.role === "admin";
  if (!isLoading && !isError && rows.length === 0) return null; // nothing to review: keep the page clean

  return (
    <section aria-label="Work session review" className="staff-card" style={{ padding: "16px 18px", display: "flex", flexDirection: "column", gap: 10, marginBottom: 24 }}>
      <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
        <span className="staff-label-caps">Work Session Review · stale or ambiguous timers</span>
        <span style={{ fontSize: 11, color: "#8C877D" }}>
          {isAdmin ? "Firm-wide. Resolving never edits history: it closes the open session with an audited adjustment." : "Your projects. Team Leads review declarations only on projects they lead."}
        </span>
      </div>
      {isLoading ? <div style={{ fontSize: 12, color: "#8C877D" }}>Loading…</div> : isError ? <div style={{ fontSize: 12, color: "#FF9A8F" }}>Could not load work sessions.</div> : rows.map((r) => {
        const isSelf = r.userId === user?.id;
        return (
          <div key={r.id} style={{ borderTop: "1px solid #2B2B2B", paddingTop: 10, display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
              <div style={{ fontSize: 13, color: "#F5F2EB", fontWeight: 500 }}>
                {nameOf(r.userId)} · {r.task?.title ?? "Task"}{r.clientRevision ? ` · CR${r.clientRevision.revisionNumber}` : ""}
              </div>
              <span style={{ fontSize: 11, color: r.classification === "ambiguous" ? "#FFC38A" : "#FF9A8F", display: "inline-flex", alignItems: "center", gap: 4 }}>
                <AlertTriangle size={12} strokeWidth={1.5} aria-hidden="true" /> {r.classification === "ambiguous" ? "Ambiguous" : "Stale"}
              </span>
            </div>
            <div style={{ fontSize: 11, color: "#8C877D" }}>{r.task?.project?.name} · started {fmt(r.startedAt)}</div>
            {r.reasons?.length > 0 && <div style={{ fontSize: 11, color: "#CFCAC4" }}>{r.reasons.join(" · ")}</div>}
            {r.pendingDeclaration && r.canReview && <DeclarationReview row={r} isSelf={isSelf} onDone={refresh} />}
            {r.pendingDeclaration && !r.canReview && <div style={{ fontSize: 11, color: "#8C877D" }}>A declaration is pending. Only the project&apos;s Team Lead or an Admin can review it (view only).</div>}
            {isAdmin && r.isActionableByAdmin && (
              <div>
                <button type="button" onClick={() => setResolving(r)} className="staff-pill" style={{ cursor: "pointer" }}>
                  Resolve session{isSelf ? " (self-resolution, audited)" : ""}
                </button>
              </div>
            )}
          </div>
        );
      })}
      {resolving && user && (
        <AdminSessionResolutionDialog
          isOpen
          adminUserId={user.id}
          session={{ id: resolving.id, userId: resolving.userId, userName: nameOf(resolving.userId), taskTitle: resolving.task?.title, startedAt: resolving.startedAt, reasons: resolving.reasons }}
          onClose={() => setResolving(null)}
          onSuccess={refresh}
        />
      )}
    </section>
  );
}
