"use client";
/**
 * ClientRevisionPanel — post-completion CLIENT REVISIONS of one completed task (task drawer section).
 *
 * The task itself stays "Completed" with its original completion/approval info; this panel adds the revision
 * lifecycle next to it. Distinct from pre-completion rework ("Revision history · R#" in the drawer): this one is
 * always labelled "Client revision" / "CR#". All permissions come from the server (`capabilities`, `canCreate`);
 * this component only renders them. Status and "who acts next" are always shown as text.
 */
import { useState } from "react";
import { format } from "date-fns";
import { RotateCcw, Play, Send, Check, UserPlus, XCircle, ChevronDown, ChevronRight, Eye } from "lucide-react";
import {
  useTaskClientRevisions, useCreateClientRevision, useClientRevisionAction, type ClientRevision,
} from "@/hooks/useClientRevisions";
import { CLIENT_REVISION_SOURCES, CLIENT_REVISION_SOURCE_LABELS } from "@/lib/client-revision-utils";
import { ClientRevisionBadge } from "@/components/tasks/TaskActionIndicator";
import { formatDurationSeconds } from "@/lib/task-utils";
import { toast } from "@/lib/store/toast.store";

interface Props {
  firmId: string;
  taskId: string;
  taskStatus: string;
  /** Active staff of the task's project (eligible assignees). The server re-validates. */
  staffOptions: { id: string; name: string }[];
}

const box: React.CSSProperties = { background: "var(--color-bg-input)", border: "1px solid var(--color-border)", borderRadius: "var(--radius-md)", padding: "12px", display: "flex", flexDirection: "column", gap: 8 };
const label: React.CSSProperties = { fontSize: "10px", textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--color-text-muted)" };
const muted: React.CSSProperties = { fontSize: "12px", color: "var(--color-text-muted)" };
const input: React.CSSProperties = { width: "100%", background: "var(--color-bg-surface, transparent)", color: "inherit", border: "1px solid var(--color-border)", borderRadius: "var(--radius-sm)", padding: "8px", fontSize: "13px" };
const btn = (bg: string, disabled = false): React.CSSProperties => ({ background: bg, color: "white", border: "none", borderRadius: "var(--radius-sm)", padding: "7px 14px", fontSize: "13px", fontWeight: 500, cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.6 : 1, display: "inline-flex", alignItems: "center", gap: 6 });
const fmt = (d: string | null | undefined) => (d ? format(new Date(d), "dd MMM yyyy, p") : "—");

const EVENT_LABEL: Record<string, string> = {
  requested: "Requested", assigned: "Assigned", reassigned: "Reassigned", started: "Started", resumed: "Resumed",
  submitted: "Submitted for TL review", review_started: "Review started", returned: "Returned for corrections",
  approved: "Approved", closed: "Closed", cancelled: "Cancelled", note: "Note",
};

function errMsg(e: unknown, fallback: string) {
  return e instanceof Error && e.message ? e.message : fallback;
}

export function ClientRevisionPanel({ firmId, taskId, taskStatus, staffOptions }: Props) {
  // Revisions can only exist for a completed task: no request is made for any other task.
  const enabled = taskStatus === "completed";
  const { data, isLoading } = useTaskClientRevisions(firmId, taskId, { enabled });
  const [creating, setCreating] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  if (!enabled || isLoading || !data) return null;
  if (data.revisions.length === 0 && !data.canCreate) return null;

  const open = data.openRevision;
  const past = data.revisions.filter((r) => r.id !== open?.id).sort((a, b) => b.revisionNumber - a.revisionNumber);

  return (
    <>
      <div style={{ borderTop: "1px solid var(--color-border)" }} />
      <section aria-label="Client revisions" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          <span style={label}>
            Client revisions · {data.clientRevisionCount} {data.clientRevisionCount === 1 ? "request" : "requests"}
          </span>
          {open && <ClientRevisionBadge chip={open.chip} />}
        </div>

        {/* Original completion: read from the task, never altered by a revision */}
        <div style={{ ...muted, display: "flex", flexDirection: "column", gap: 2 }}>
          <span>Original completion: {fmt(data.completion.completedAt)}</span>
          <span>Approved{data.completion.approvedByName ? ` by ${data.completion.approvedByName}` : ""}: {fmt(data.completion.approvedAt)}</span>
          <span>
            Original task work time: {data.workTime.originalSessionCount > 0 ? formatDurationSeconds(data.workTime.originalSeconds) : "—"}
            {" · "}Revision work time (all revisions): {data.workTime.revisionSessionCount > 0 ? formatDurationSeconds(data.workTime.revisionSeconds) : "—"}
          </span>
        </div>

        {data.canCreate && !creating && (
          <div>
            <button type="button" onClick={() => setCreating(true)} style={btn("var(--color-accent)")}>
              <RotateCcw size={14} strokeWidth={1.5} /> Create Client Revision
            </button>
          </div>
        )}
        {!data.canCreate && data.createBlockedReason && <div style={muted}>{data.createBlockedReason}</div>}
        {creating && (
          <CreateForm firmId={firmId} taskId={taskId} staffOptions={staffOptions} onDone={() => setCreating(false)} />
        )}

        {open && <RevisionCard rev={open} firmId={firmId} staffOptions={staffOptions} expanded />}

        {past.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <button
              type="button" onClick={() => setShowHistory((v) => !v)} aria-expanded={showHistory}
              style={{ background: "transparent", border: "none", color: "var(--color-text-secondary)", fontSize: 12, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 4, padding: 0, alignSelf: "flex-start" }}
            >
              {showHistory ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Client revision history ({past.length})
            </button>
            {showHistory && past.map((r) => <RevisionCard key={r.id} rev={r} firmId={firmId} staffOptions={staffOptions} />)}
          </div>
        )}
      </section>
    </>
  );
}

function CreateForm({ firmId, taskId, staffOptions, onDone }: { firmId: string; taskId: string; staffOptions: Props["staffOptions"]; onDone: () => void }) {
  const create = useCreateClientRevision();
  const [source, setSource] = useState("other");
  const [description, setDescription] = useState("");
  const [feedback, setFeedback] = useState("");
  const [clientDate, setClientDate] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  void firmId;

  const submit = async () => {
    let parsedClientDate: string | undefined = undefined;
    if (clientDate) {
      const d = new Date(clientDate);
      if (isNaN(d.getTime())) {
        toast("Please enter a valid date", "error");
        return;
      }
      parsedClientDate = d.toISOString();
    }

    try {
      const res = await create.mutateAsync({
        taskId,
        data: {
          source, requestDescription: description.trim(),
          ...(feedback.trim() ? { clientFeedback: feedback.trim() } : {}),
          ...(parsedClientDate ? { clientRequestedAt: parsedClientDate } : {}),
          ...(assigneeId ? { assigneeId } : {}),
        },
      });
      toast(`Client revision CR${res.revisionNumber} recorded`, "success");
      onDone();
    } catch (e) {
      toast(errMsg(e, "Failed to create the client revision"), "error");
    }
  };

  return (
    <div style={box} role="group" aria-label="New client revision">
      <span style={{ fontSize: 12, fontWeight: 500 }}>New client revision</span>
      <div style={muted}>The task stays completed. This records what the client asked to change.</div>
      <label style={muted}>How did the request arrive?
        <select value={source} onChange={(e) => setSource(e.target.value)} style={{ ...input, marginTop: 4 }}>
          {CLIENT_REVISION_SOURCES.map((s) => <option key={s} value={s}>{CLIENT_REVISION_SOURCE_LABELS[s]}</option>)}
        </select>
      </label>
      <label style={muted}>Client&apos;s requested changes (required)
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={5000} style={{ ...input, marginTop: 4, resize: "vertical" }} aria-label="Requested changes" />
      </label>
      <label style={muted}>Client feedback / reference (optional)
        <textarea value={feedback} onChange={(e) => setFeedback(e.target.value)} rows={2} maxLength={5000} style={{ ...input, marginTop: 4, resize: "vertical" }} aria-label="Client feedback" />
      </label>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <label style={{ ...muted, flex: "1 1 150px" }}>Date the client asked (optional)
          <input type="date" value={clientDate} onChange={(e) => setClientDate(e.target.value)} style={{ ...input, marginTop: 4 }} />
        </label>
        <label style={{ ...muted, flex: "1 1 150px" }}>Assign now (optional)
          <select value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} style={{ ...input, marginTop: 4 }}>
            <option value="">Assign later</option>
            {staffOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" disabled={create.isPending || description.trim() === ""} onClick={submit} style={btn("var(--color-accent)", create.isPending || description.trim() === "")}>
          Record revision
        </button>
        <button type="button" onClick={onDone} style={{ ...btn("transparent"), color: "var(--color-text-secondary)", border: "1px solid var(--color-border)" }}>Cancel</button>
      </div>
    </div>
  );
}

function RevisionCard({ rev, firmId, staffOptions, expanded = false }: { rev: ClientRevision; firmId: string; staffOptions: Props["staffOptions"]; expanded?: boolean }) {
  void firmId;
  const act = useClientRevisionAction();
  const [showDetail, setShowDetail] = useState(expanded);
  const [assignTo, setAssignTo] = useState(rev.assigneeId ?? "");
  const [feedback, setFeedback] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const c = rev.capabilities;

  const run = async (action: Parameters<typeof act.mutateAsync>[0]["action"], body: Record<string, unknown> | undefined, ok: string) => {
    try {
      await act.mutateAsync({ revisionId: rev.id, action, body });
      toast(ok, "success");
      setFeedback(""); setCancelling(false); setCancelReason("");
    } catch (e) {
      toast(errMsg(e, "Action failed"), "error");
    }
  };

  return (
    <div style={box}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontWeight: 600, fontSize: 13 }}>{rev.chip} · {rev.statusLabel}</span>
        <span style={muted}>{rev.isOpen ? `Waiting on: ${rev.actionOwnerLabel}` : rev.actionOwnerLabel}</span>
      </div>
      {rev.isOpen && <div style={{ fontSize: 12, color: "var(--color-text-secondary)" }}>Next: {rev.pendingAction}</div>}

      <div style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>{rev.requestDescription}</div>
      {rev.clientFeedback && <div style={{ fontSize: 12, color: "var(--color-text-secondary)", whiteSpace: "pre-wrap" }}>Client feedback: {rev.clientFeedback}</div>}
      <div style={muted}>
        Requested by {rev.requestedByName ?? "—"} · {fmt(rev.requestedAt)}
        {rev.assigneeName ? ` · Assigned to ${rev.assigneeName}` : " · Not assigned yet"}
      </div>
      {rev.status === "rework_required" && rev.latestReturnFeedback && (
        <div style={{ ...box, background: "transparent" }}>
          <span style={muted}>Corrections requested by the TL</span>
          <span style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>{rev.latestReturnFeedback}</span>
        </div>
      )}
      <div style={muted}>
        Revision work time: {rev.sessionCount > 0 ? formatDurationSeconds(rev.workSeconds) : "—"}{rev.hasOpenSession ? " (running)" : ""}
        {" · "}Sessions: {rev.sessionCount} · Submissions: {rev.submissionCount} · Returned: {rev.returnCount}×
        {rev.status === "submitted" || rev.status === "reviewing" ? ` · Awaiting review ${rev.waitingSeconds !== null ? formatDurationSeconds(rev.waitingSeconds) : ""}` : ""}
      </div>

      {/* Actions (server-computed capabilities) */}
      {c.canAssign && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <select value={assignTo} onChange={(e) => setAssignTo(e.target.value)} aria-label="Assign revision to" style={{ ...input, flex: "1 1 160px", width: "auto" }}>
            <option value="">Select staff…</option>
            {staffOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <button type="button" disabled={act.isPending || !assignTo || assignTo === rev.assigneeId} onClick={() => run("assign", { assigneeId: assignTo }, "Revision assigned")} style={btn("var(--color-accent)", act.isPending || !assignTo || assignTo === rev.assigneeId)}>
            <UserPlus size={14} strokeWidth={1.5} /> {rev.assigneeId ? "Reassign" : "Assign"}
          </button>
        </div>
      )}
      {c.canStart && (
        <button type="button" disabled={act.isPending} onClick={() => run("start", undefined, "Revision started")} style={btn("var(--color-accent)", act.isPending)}>
          <Play size={14} strokeWidth={1.5} /> {rev.sessionCount > 0 ? "Resume Revision" : "Start Revision"}
        </button>
      )}
      {c.canSubmit && (
        <button type="button" disabled={act.isPending} onClick={() => run("submit", undefined, "Submitted for TL review")} style={btn("var(--color-success)", act.isPending)}>
          <Send size={14} strokeWidth={1.5} /> Submit for TL Review
        </button>
      )}
      {c.canBeginReview && (
        <button type="button" disabled={act.isPending} onClick={() => run("begin-review", undefined, "Review started")} style={{ ...btn("transparent", act.isPending), color: "var(--color-text-secondary)", border: "1px solid var(--color-border)" }}>
          <Eye size={14} strokeWidth={1.5} /> Start Review
        </button>
      )}
      {c.canReview && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <textarea value={feedback} onChange={(e) => setFeedback(e.target.value)} rows={2} placeholder="Feedback for the team member (required to return for corrections)" aria-label="Review feedback" style={{ ...input, resize: "vertical" }} />
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" disabled={act.isPending} onClick={() => run("approve", undefined, "Revision approved and closed")} style={{ ...btn("var(--color-success)", act.isPending), flex: 1, justifyContent: "center" }}>
              <Check size={14} strokeWidth={1.5} /> Approve &amp; Close
            </button>
            <button type="button" disabled={act.isPending || feedback.trim() === ""} title={feedback.trim() === "" ? "Enter feedback to return for corrections" : undefined} onClick={() => run("return", { feedback: feedback.trim() }, "Returned for corrections")} style={{ ...btn("var(--color-warning)", act.isPending || feedback.trim() === ""), flex: 1, justifyContent: "center" }}>
              <RotateCcw size={14} strokeWidth={1.5} /> Return for Corrections
            </button>
          </div>
        </div>
      )}
      {c.canCancel && !cancelling && (
        <button type="button" onClick={() => setCancelling(true)} style={{ background: "transparent", border: "none", color: "var(--color-text-muted)", fontSize: 12, cursor: "pointer", alignSelf: "flex-start", padding: 0, display: "inline-flex", alignItems: "center", gap: 4 }}>
          <XCircle size={12} strokeWidth={1.5} /> Cancel this revision
        </button>
      )}
      {cancelling && (
        <div style={{ display: "flex", gap: 8 }}>
          <input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="Reason (required)" aria-label="Cancellation reason" style={input} />
          <button type="button" disabled={act.isPending || cancelReason.trim() === ""} onClick={() => run("cancel", { reason: cancelReason.trim() }, "Revision cancelled")} style={btn("var(--color-destructive)", act.isPending || cancelReason.trim() === "")}>Confirm</button>
        </div>
      )}

      <button type="button" onClick={() => setShowDetail((v) => !v)} aria-expanded={showDetail} style={{ background: "transparent", border: "none", color: "var(--color-text-secondary)", fontSize: 12, cursor: "pointer", alignSelf: "flex-start", padding: 0, display: "inline-flex", alignItems: "center", gap: 4 }}>
        {showDetail ? <ChevronDown size={14} /> : <ChevronRight size={14} />} History &amp; sessions
      </button>
      {showDetail && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12 }}>
          {(rev.events ?? []).map((e) => (
            <div key={e.id} style={{ display: "flex", flexDirection: "column" }}>
              <span>
                <b>{EVENT_LABEL[e.type] ?? e.type}</b>{e.actorName ? ` · ${e.actorName}` : ""}{e.assigneeName && (e.type === "assigned" || e.type === "reassigned") ? ` → ${e.assigneeName}` : ""}
                <span style={{ color: "var(--color-text-muted)" }}> · {fmt(e.at)}</span>
              </span>
              {e.feedback && <span style={{ color: "var(--color-text-secondary)", whiteSpace: "pre-wrap" }}>{e.feedback}</span>}
            </div>
          ))}
          {(rev.sessions ?? []).length > 0 && (
            <div style={{ color: "var(--color-text-muted)", display: "flex", flexDirection: "column", gap: 2, marginTop: 4 }}>
              {rev.sessions!.map((s, i) => (
                <div key={s.id}>
                  {rev.chip} session {i + 1}{s.userName ? ` · ${s.userName}` : ""}: {format(new Date(s.startedAt), "dd MMM, p")} – {s.endedAt ? format(new Date(s.endedAt), "p") : "running"}
                  {s.endedAt && s.durationSeconds !== null ? ` · ${formatDurationSeconds(s.durationSeconds)}` : ""}
                  {s.endReason ? ` · ended: ${s.endReason}` : ""}
                </div>
              ))}
            </div>
          )}
          {rev.status === "closed" && <div style={muted}>Approved by {rev.approvedByName ?? "—"} · {fmt(rev.approvedAt)} · Closed {fmt(rev.closedAt)}</div>}
          {rev.status === "cancelled" && <div style={muted}>Cancelled {fmt(rev.cancelledAt)}{rev.cancelReason ? `: ${rev.cancelReason}` : ""}</div>}
        </div>
      )}
    </div>
  );
}
