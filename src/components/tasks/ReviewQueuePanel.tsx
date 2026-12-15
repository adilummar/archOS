"use client";
/**
 * ReviewQueuePanel — tasks awaiting a review decision, for Admin (whole firm) and Team Lead (own projects).
 * The server decides who may see/act (GET /tasks/review-queue, approve and request-revision enforce authorization);
 * this component only displays it. Waiting time and revision counts are persisted server data.
 */
import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { format } from "date-fns";
import { Eye, Check, RotateCcw } from "lucide-react";
import { useReviewQueue, useRevisionMetrics, useApproveTaskSequence, useRequestTaskRevisionSequence, type ReviewQueueItem } from "@/hooks/useTasks";
import { RevisionChip } from "@/components/tasks/TaskActionIndicator";
import { formatWaiting } from "@/lib/task-utils";
import { toast } from "@/lib/store/toast.store";

interface Props {
  firmId: string;
  onOpen: (taskId: string) => void;
}

function Row({ item, firmId, onOpen }: { item: ReviewQueueItem; firmId: string; onOpen: (id: string) => void }) {
  const approve = useApproveTaskSequence(firmId);
  const rework = useRequestTaskRevisionSequence(firmId);
  const [reworkOpen, setReworkOpen] = useState(false);
  const [feedback, setFeedback] = useState("");
  const busy = approve.isPending || rework.isPending;
  const firmSlug = useParams<{ firmSlug: string }>()?.firmSlug;

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast(ok, "success");
      setReworkOpen(false);
      setFeedback("");
    } catch (e) {
      toast(e instanceof Error && e.message ? e.message : "Review action failed", "error");
    }
  };

  return (
    <div style={{ borderTop: "1px solid #2B2B2B", padding: "10px 0", display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 220px", minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 500, color: "#F5F2EB" }}>
            {item.title} <RevisionChip count={item.revisionCount} />
          </div>
          <div style={{ fontSize: 11, color: "#8C877D" }}>
            {firmSlug && item.project?.id ? (
              <Link
                href={`/${firmSlug}/projects/${item.project.id}?tab=tasks`}
                title={`Open ${item.project.name} tasks`}
                className="hover:underline"
                style={{ color: "#9FE8B5", textDecoration: "none" }}
              >
                {item.project.name}
              </Link>
            ) : (
              item.project?.name
            )}
            {item.stage ? ` · ${item.stage.name}` : ""} · {item.assignee?.name ?? "Unassigned"} · {item.priority}
          </div>
          {item.latestFeedback && (
            <div style={{ fontSize: 11, color: "#CFCAC4", marginTop: 2 }}>Last feedback: {item.latestFeedback}</div>
          )}
        </div>
        <div style={{ fontSize: 11, color: "#CFCAC4", minWidth: 130 }}>
          {item.submittedAt ? `Submitted ${format(new Date(item.submittedAt), "dd MMM, p")}` : "Submission time unknown"}
          <div style={{ color: "#FFC38A" }}>Waiting {formatWaiting(item.waitingSeconds)}</div>
        </div>
        <div className="m-wrap" style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button type="button" onClick={() => onOpen(item.id)} className="staff-pill" style={{ cursor: "pointer", gap: 4 }}>
            <Eye size={12} strokeWidth={1.5} /> Open
          </button>
          {item.canDecide ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => run(() => approve.mutateAsync({ taskId: item.id }), "Task approved")}
                className="staff-pill"
                style={{ cursor: "pointer", gap: 4, color: "#9FE8B5" }}
              >
                <Check size={12} strokeWidth={1.5} /> Approve
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setReworkOpen((v) => !v)}
                className="staff-pill"
                style={{ cursor: "pointer", gap: 4, color: "#FFC38A" }}
              >
                <RotateCcw size={12} strokeWidth={1.5} /> Request Rework
              </button>
            </>
          ) : (
            <span style={{ fontSize: 11, color: "#8C877D" }}>Own submission — another reviewer must decide</span>
          )}
        </div>
      </div>
      {reworkOpen && (
        <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
          <textarea
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            rows={2}
            aria-label={`Rework feedback for ${item.title}`}
            placeholder="What needs to change? (required)"
            style={{ flex: 1, background: "#0D0D0D", color: "#F5F2EB", border: "1px solid #2B2B2B", borderRadius: 8, padding: 8, fontSize: 12 }}
          />
          <button
            type="button"
            disabled={busy || feedback.trim() === ""}
            onClick={() => run(() => rework.mutateAsync({ taskId: item.id, remark: feedback.trim() }), "Rework requested")}
            className="staff-pill"
            style={{ cursor: feedback.trim() === "" ? "not-allowed" : "pointer", opacity: feedback.trim() === "" ? 0.6 : 1 }}
          >
            Send
          </button>
        </div>
      )}
    </div>
  );
}

export function ReviewQueuePanel({ firmId, onOpen }: Props) {
  const { data, isLoading, isError } = useReviewQueue(firmId);
  const { data: metrics } = useRevisionMetrics(firmId);
  const items = data?.items ?? [];
  const known = items.filter((i) => i.waitingSeconds !== null);
  const avgWait = known.length ? known.reduce((n, i) => n + (i.waitingSeconds ?? 0), 0) / known.length : null;

  return (
    <section aria-label="Review queue" className="staff-card" style={{ padding: "16px 18px", display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
        <span className="staff-label-caps">Review Queue · Reviewer action required</span>
        <span style={{ fontSize: 11, color: "#8C877D" }}>
          {items.length} pending{avgWait !== null ? ` · avg wait ${formatWaiting(avgWait)}` : ""}
        </span>
      </div>
      {metrics && (
        <div style={{ display: "flex", gap: "4px 18px", flexWrap: "wrap", fontSize: 11, color: "#CFCAC4" }}>
          <span>Total revisions: {metrics.totalRevisions}</span>
          <span>Awaiting team rework: {metrics.awaitingRework}</span>
          <span>Tasks with 2+ revisions: {metrics.tasksWithMultipleRevisions}</span>
          <span>
            Avg revisions / completed task: {metrics.avgRevisionsPerCompleted === null ? "n/a" : metrics.avgRevisionsPerCompleted.toFixed(2)}
            {metrics.completedTrackedCount ? ` (${metrics.completedTrackedCount} tracked)` : ""}
          </span>
          {metrics.topRevised.length > 0 && (
            <span>Most revised: {metrics.topRevised.slice(0, 3).map((t) => `${t.title} (R${t.revisionCount})`).join(", ")}</span>
          )}
        </div>
      )}
      {isLoading ? (
        <div style={{ fontSize: 12, color: "#8C877D" }}>Loading review queue…</div>
      ) : isError ? (
        <div style={{ fontSize: 12, color: "#FF9A8F" }}>Could not load the review queue.</div>
      ) : items.length === 0 ? (
        <div style={{ fontSize: 12, color: "#8C877D" }}>Nothing is waiting for your review.</div>
      ) : (
        <div>
          {items.map((item) => (
            <Row key={item.id} item={item} firmId={firmId} onOpen={onOpen} />
          ))}
        </div>
      )}
    </section>
  );
}
