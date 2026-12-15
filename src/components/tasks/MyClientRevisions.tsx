"use client";
/**
 * MyClientRevisions — staff portal section: client revisions assigned to the signed-in team member.
 * Shows the client's request, the TL's corrections, and Start/Resume + Submit for TL Review (explicit, server-timed
 * through the existing work-session system). Revisions are NOT part of the team member's original task list: the
 * completed tasks they relate to stay completed. Staff only ever see revisions assigned to them.
 */
import { useState } from "react";
import { format } from "date-fns";
import { Play, Send, ChevronDown, ChevronRight } from "lucide-react";
import { useMyClientRevisions, useClientRevisionAction, type ClientRevision } from "@/hooks/useClientRevisions";
import { formatDurationSeconds } from "@/lib/task-utils";
import { toast } from "@/lib/store/toast.store";

interface Props {
  firmId: string;
  onOpenTask?: (taskId: string) => void;
}

function Card({ rev, onOpenTask }: { rev: ClientRevision; onOpenTask?: (id: string) => void }) {
  const act = useClientRevisionAction();
  const c = rev.capabilities;
  const run = async (action: "start" | "submit", ok: string) => {
    try {
      await act.mutateAsync({ revisionId: rev.id, action });
      toast(ok, "success");
    } catch (e) {
      toast(e instanceof Error && e.message ? e.message : "Action failed", "error");
    }
  };
  return (
    <div style={{ borderTop: "1px solid #2B2B2B", padding: "10px 0", display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <div style={{ fontSize: 13, fontWeight: 500, color: "#F5F2EB" }}>
          {rev.task?.title} <span style={{ color: "#8FC0FF", fontSize: 11, fontWeight: 600 }}>{rev.chip}</span>
        </div>
        <div style={{ fontSize: 11, color: "#CFCAC4" }}>
          {rev.statusLabel} · <span style={{ color: rev.actionOwner === "none" ? "#8C877D" : "#FFC38A" }}>{rev.actionOwnerLabel}</span>
        </div>
      </div>
      <div style={{ fontSize: 11, color: "#8C877D" }}>{rev.project?.name}{rev.stage ? ` · ${rev.stage.name}` : ""} · requested {format(new Date(rev.requestedAt), "dd MMM yyyy")}</div>
      <div style={{ fontSize: 12, color: "#F5F2EB", whiteSpace: "pre-wrap" }}>{rev.requestDescription}</div>
      {rev.clientFeedback && <div style={{ fontSize: 11, color: "#CFCAC4", whiteSpace: "pre-wrap" }}>Client feedback: {rev.clientFeedback}</div>}
      {rev.status === "rework_required" && rev.latestReturnFeedback && (
        <div style={{ fontSize: 12, color: "#FFC38A", whiteSpace: "pre-wrap" }}>TL corrections: {rev.latestReturnFeedback}</div>
      )}
      <div style={{ fontSize: 11, color: "#8C877D" }}>
        Revision work time: {rev.sessionCount > 0 ? formatDurationSeconds(rev.workSeconds) : "—"}{rev.hasOpenSession ? " (running)" : ""}
        {(rev.status === "submitted" || rev.status === "reviewing") ? " · Waiting for the Team Lead to review. Nothing to do until it is decided." : ""}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {c.canStart && (
          <button type="button" disabled={act.isPending} onClick={() => run("start", "Revision started")} className="staff-pill" style={{ cursor: "pointer", gap: 4, color: "#8FC0FF" }}>
            <Play size={12} strokeWidth={1.5} /> {rev.sessionCount > 0 ? "Resume Revision" : "Start Revision"}
          </button>
        )}
        {c.canSubmit && (
          <button type="button" disabled={act.isPending} onClick={() => run("submit", "Submitted for TL review")} className="staff-pill" style={{ cursor: "pointer", gap: 4, color: "#9FE8B5" }}>
            <Send size={12} strokeWidth={1.5} /> Submit for TL Review
          </button>
        )}
        {onOpenTask && (
          <button type="button" onClick={() => onOpenTask(rev.taskId)} className="staff-pill" style={{ cursor: "pointer" }}>Open task</button>
        )}
      </div>
    </div>
  );
}

export function MyClientRevisions({ firmId, onOpenTask }: Props) {
  const { data } = useMyClientRevisions(firmId);
  const [showPrev, setShowPrev] = useState(false);
  if (!data || (data.current.length === 0 && data.previous.length === 0)) return null;
  return (
    <section aria-label="My client revisions" className="staff-card" style={{ padding: "16px 18px", display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
        <span className="staff-label-caps">My Client Revisions</span>
        <span style={{ fontSize: 11, color: "#8C877D" }}>Changes requested by the client after a task was completed</span>
      </div>
      {data.current.length === 0 ? (
        <div style={{ fontSize: 12, color: "#8C877D" }}>No client revisions are assigned to you right now.</div>
      ) : (
        data.current.map((r) => <Card key={r.id} rev={r} onOpenTask={onOpenTask} />)
      )}
      {data.previous.length > 0 && (
        <div>
          <button type="button" onClick={() => setShowPrev((v) => !v)} aria-expanded={showPrev} style={{ background: "transparent", border: "none", color: "#CFCAC4", fontSize: 12, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 4, padding: 0 }}>
            {showPrev ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Previous revisions ({data.previous.length})
          </button>
          {showPrev && data.previous.map((r) => <Card key={r.id} rev={r} onOpenTask={onOpenTask} />)}
        </div>
      )}
    </section>
  );
}
