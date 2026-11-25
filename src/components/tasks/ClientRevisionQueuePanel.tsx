"use client";
/**
 * ClientRevisionQueuePanel — post-completion CLIENT REVISIONS for Admin (whole firm) and Team Lead (own projects).
 * Separate from the pre-completion Review Queue (rework): the original completed tasks are NOT counted or changed here.
 * Buckets: needs assignment · with staff · awaiting TL review · returned for corrections · recently approved/closed.
 * The server decides scope and permissions; actions happen in the task drawer (Open).
 */
import Link from "next/link";
import { useParams } from "next/navigation";
import { Eye } from "lucide-react";
import { format } from "date-fns";
import { useClientRevisionQueue, useClientRevisionMetrics, type ClientRevision } from "@/hooks/useClientRevisions";
import { CLIENT_REVISION_BUCKET_LABELS, type ClientRevisionBucket } from "@/lib/client-revision-utils";
import { formatDurationSeconds, formatWaiting } from "@/lib/task-utils";

interface Props {
  firmId: string;
  onOpen: (taskId: string) => void;
}

const ORDER: ClientRevisionBucket[] = ["needs_assignment", "awaiting_review", "returned", "with_staff", "closed"];

function Row({ item, onOpen }: { item: ClientRevision; onOpen: (id: string) => void }) {
  const firmSlug = useParams<{ firmSlug: string }>()?.firmSlug;
  return (
    <div style={{ borderTop: "1px solid #2B2B2B", padding: "8px 0", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
      <div style={{ flex: "1 1 240px", minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 500, color: "#F5F2EB" }}>
          {item.task?.title ?? "Task"} <span style={{ color: "#8FC0FF", fontSize: 11, fontWeight: 600 }}>{item.chip}</span>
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
          {item.stage ? ` · ${item.stage.name}` : ""} · {item.assigneeName ?? "Unassigned"} · requested {format(new Date(item.requestedAt), "dd MMM")}
        </div>
        <div style={{ fontSize: 11, color: "#CFCAC4", marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{item.requestDescription}</div>
      </div>
      <div style={{ fontSize: 11, color: "#CFCAC4", minWidth: 170 }}>
        {item.statusLabel}
        <div style={{ color: item.actionOwner === "none" ? "#8C877D" : "#FFC38A" }}>
          {item.actionOwnerLabel}{item.waitingSeconds !== null ? ` · waiting ${formatWaiting(item.waitingSeconds)}` : ""}
        </div>
        {item.sessionCount > 0 && <div style={{ color: "#8C877D" }}>Revision work {formatDurationSeconds(item.workSeconds)}</div>}
      </div>
      <button type="button" onClick={() => onOpen(item.taskId)} className="staff-pill" style={{ cursor: "pointer", gap: 4 }}>
        <Eye size={12} strokeWidth={1.5} /> Open
      </button>
    </div>
  );
}

export function ClientRevisionQueuePanel({ firmId, onOpen }: Props) {
  const { data, isLoading, isError } = useClientRevisionQueue(firmId);
  const { data: metrics } = useClientRevisionMetrics(firmId);
  const items = data?.items ?? [];
  // Hide the whole panel when the firm has never recorded a client revision (keeps the Tasks page clean).
  if (!isLoading && !isError && items.length === 0 && (!metrics || metrics.totalRequests === 0)) return null;

  return (
    <section aria-label="Client revisions" className="staff-card" style={{ padding: "16px 18px", display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
        <span className="staff-label-caps">Client Revisions · after completion</span>
        <span style={{ fontSize: 11, color: "#8C877D" }}>Completed tasks stay completed; revisions are tracked separately</span>
      </div>
      {metrics && (
        <div style={{ display: "flex", gap: "4px 18px", flexWrap: "wrap", fontSize: 11, color: "#CFCAC4" }}>
          <span>Requests: {metrics.totalRequests}</span>
          <span>Ongoing: {metrics.ongoing}</span>
          <span>Awaiting assignment: {metrics.awaitingAssignment}</span>
          <span>Awaiting staff: {metrics.awaitingStaff}</span>
          <span>Awaiting TL review: {metrics.awaitingTlReview}</span>
          <span>Approved &amp; closed: {metrics.approvedAndClosed}</span>
          <span>Avg turnaround: {metrics.avgTurnaroundSeconds === null ? "n/a" : formatWaiting(metrics.avgTurnaroundSeconds)}</span>
          <span>Revision work: {formatDurationSeconds(metrics.totalRevisionWorkSeconds)}</span>
          {metrics.topTasks.length > 0 && metrics.topTasks[0].count > 1 && (
            <span>Most revised: {metrics.topTasks.slice(0, 3).map((t) => `${t.title} (${t.count})`).join(", ")}</span>
          )}
        </div>
      )}
      {isLoading ? (
        <div style={{ fontSize: 12, color: "#8C877D" }}>Loading client revisions…</div>
      ) : isError ? (
        <div style={{ fontSize: 12, color: "#FF9A8F" }}>Could not load client revisions.</div>
      ) : (
        ORDER.map((bucket) => {
          const list = items.filter((i) => i.bucket === bucket);
          if (list.length === 0) return null;
          return (
            <div key={bucket}>
              <div style={{ fontSize: 11, fontWeight: 600, color: "#F5F2EB", marginBottom: 2 }}>
                {CLIENT_REVISION_BUCKET_LABELS[bucket]} ({list.length}){bucket === "closed" ? ` · last ${data?.closedWindowDays} days` : ""}
              </div>
              {list.map((i) => <Row key={i.id} item={i} onOpen={onOpen} />)}
            </div>
          );
        })
      )}
    </section>
  );
}
