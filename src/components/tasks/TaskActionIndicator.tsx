"use client";
/**
 * TaskActionIndicator / RevisionChip — shared status + "who acts next" display used by the task list, Kanban,
 * task drawer, staff views and the review queue. Meaning is carried by an icon AND readable text, never colour alone.
 * All semantics come from getTaskActionState() (pure, derived from the persisted status).
 */
import { PlayCircle, Hourglass, Eye, RotateCcw, CheckCircle2, Lock, XCircle } from "lucide-react";
import { getTaskActionState, formatRevisionChip, type TaskActionState } from "@/lib/task-utils";
import { useAuthStore } from "@/lib/store/auth.store";
import { useClientRevisionOverlay } from "@/hooks/useClientRevisions";

const ICONS: Record<TaskActionState["key"], typeof PlayCircle> = {
  not_started: PlayCircle,
  in_progress: Hourglass,
  in_review: Eye,
  rework: RotateCcw,
  completed: CheckCircle2,
  unavailable: Lock,
  cancelled: XCircle,
};

const COLORS: Record<TaskActionState["key"], string> = {
  not_started: "var(--color-text-secondary, #CFCAC4)",
  in_progress: "var(--color-status-free-text, #8FC0FF)",
  in_review: "var(--color-status-high-text, #FFC38A)",
  rework: "var(--color-status-over-text, #FF9A8F)",
  completed: "var(--color-status-good-text, #9FE8B5)",
  unavailable: "var(--color-text-muted, #8A8580)",
  cancelled: "var(--color-text-muted, #8A8580)",
};

export function TaskActionIndicator({ status, compact = false, showOwner = true }: { status: string; compact?: boolean; showOwner?: boolean }) {
  const st = getTaskActionState(status);
  const Icon = ICONS[st.key];
  return (
    <span
      title={`${st.statusLabel} — ${st.ownerLabel}. ${st.action}`}
      style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: compact ? 11 : 12, color: COLORS[st.key], whiteSpace: "nowrap" }}
    >
      <Icon size={compact ? 12 : 14} strokeWidth={1.5} aria-hidden="true" />
      <span style={{ fontWeight: 500 }}>{st.statusLabel}</span>
      {showOwner && st.owner !== "none" && (
        <span style={{ color: "var(--color-text-muted, #8A8580)", fontWeight: 400 }}>· {st.ownerLabel}</span>
      )}
    </span>
  );
}

/** "R2" chip; renders nothing when the task has never been sent back for rework. */
export function RevisionChip({ count }: { count?: number | null }) {
  const chip = formatRevisionChip(count);
  if (!chip) return null;
  return (
    <span
      title={`${count} revision${count === 1 ? "" : "s"} requested`}
      aria-label={`Revisions: ${count}`}
      style={{
        display: "inline-flex", alignItems: "center", padding: "1px 6px", borderRadius: 99, fontSize: 10, fontWeight: 600,
        color: (count ?? 0) >= 2 ? "var(--color-status-over-text, #FF9A8F)" : "var(--color-status-high-text, #FFC38A)",
        background: (count ?? 0) >= 2 ? "var(--color-status-over-muted, rgba(255,107,94,0.14))" : "var(--color-status-high-muted, rgba(255,166,77,0.14))",
        border: "1px solid rgba(255,255,255,0.06)", whiteSpace: "nowrap",
      }}
    >
      {chip}
    </span>
  );
}

/**
 * "Revision Ongoing · CR2": overlay shown next to a COMPLETED task's completion info while a post-completion client
 * revision is open. The task stays completed; this is a separate indicator (icon + text, never colour alone).
 * Distinct from RevisionChip ("R2" = pre-completion rework count).
 */
export function ClientRevisionBadge({ chip, title, compact = false }: { chip?: string | null; title?: string; compact?: boolean }) {
  return (
    <span
      title={title ?? "A client revision is open on this completed task. The original completion is unchanged."}
      style={{
        display: "inline-flex", alignItems: "center", gap: 4, padding: "1px 7px", borderRadius: 99, fontSize: compact ? 10 : 11, fontWeight: 600,
        color: "var(--color-status-free-text, #8FC0FF)", background: "var(--color-status-free-muted, rgba(143,192,255,0.12))",
        border: "1px solid rgba(143,192,255,0.28)", whiteSpace: "nowrap",
      }}
    >
      <RotateCcw size={compact ? 10 : 11} strokeWidth={1.5} aria-hidden="true" />
      Revision Ongoing{chip ? ` · ${chip}` : ""}
    </span>
  );
}

function ClientRevisionTaskBadgeInner({ taskId, compact }: { taskId: string; compact?: boolean }) {
  const firmId = useAuthStore((s) => s.firm?.id) || "";
  const { data: overlay } = useClientRevisionOverlay(firmId);
  const item = overlay?.get(taskId);
  if (!item) return null;
  return <ClientRevisionBadge chip={item.chip} compact={compact} title={`${item.statusLabel} · ${item.actionOwnerLabel}. The original completion is unchanged.`} />;
}

/**
 * Overlay for lists, Kanban and the project timeline: shows "Revision Ongoing · CR#" on a COMPLETED task that has an
 * open client revision. Renders nothing (and makes no request) for any other task. The task's own status and counts
 * are never changed by it.
 */
export function ClientRevisionTaskBadge({ taskId, status, compact }: { taskId: string; status: string; compact?: boolean }) {
  if (status !== "completed") return null;
  return <ClientRevisionTaskBadgeInner taskId={taskId} compact={compact} />;
}
