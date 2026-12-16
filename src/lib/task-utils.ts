import { format } from "date-fns";

export function getProjectTagStyle(projectName: string) {
  if (!projectName) {
    return {
      backgroundColor: "hsla(210, 60%, 60%, 0.16)",
      color: "hsl(210, 70%, 76%)",
    };
  }
  let h = 0;
  for (let i = 0; i < projectName.length; i++) {
    h = (h * 31 + projectName.charCodeAt(i)) % 360;
  }
  return {
    backgroundColor: `hsla(${h}, 60%, 60%, 0.16)`,
    color: `hsl(${h}, 70%, 76%)`,
  };
}

export function getInitials(name: string) {
  if (!name) return "?";
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

export function formatHours(hours: number) {
  const totalMins = Math.round((hours || 0) * 60);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

export function parseTaskMeta(tags: string[] = []) {
  let est = 4;
  let spent = 0;
  let note = "";
  const otherTags: string[] = [];

  for (const tag of tags || []) {
    if (tag.startsWith("est:")) {
      const parsed = parseFloat(tag.slice(4));
      if (!isNaN(parsed)) est = parsed;
    } else if (tag.startsWith("spent:")) {
      const parsed = parseFloat(tag.slice(6));
      if (!isNaN(parsed)) spent = parsed;
    } else if (tag.startsWith("note:")) {
      try {
        note = decodeURIComponent(tag.slice(5));
      } catch {
        note = tag.slice(5);
      }
    } else {
      otherTags.push(tag);
    }
  }

  return { est, spent, note, otherTags };
}

export function serializeTaskMeta(
  est: number,
  spent: number,
  note: string,
  otherTags: string[] = []
): string[] {
  const result = (otherTags || []).filter(
    (t) => !t.startsWith("est:") && !t.startsWith("spent:") && !t.startsWith("note:")
  );
  result.push(`est:${est}`);
  result.push(`spent:${Math.round(spent * 100) / 100}`);
  if (note && note.trim()) {
    result.push(`note:${encodeURIComponent(note.trim())}`);
  }
  return result;
}

export function getDueDateInfo(dueDateStr?: string | Date | null) {
  if (!dueDateStr) {
    return { type: "none" as const, text: "No date set", daysDiff: null };
  }
  const due = typeof dueDateStr === "string" ? new Date(dueDateStr) : dueDateStr;
  if (isNaN(due.getTime())) {
    return { type: "none" as const, text: "No date set", daysDiff: null };
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const targetDate = new Date(due);
  targetDate.setHours(0, 0, 0, 0);

  const diffDays = Math.round(
    (targetDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)
  );
  const formatted = format(due, "d MMM");

  if (diffDays < 0) {
    return {
      type: "overdue" as const,
      text: `${formatted} · ${-diffDays}d late`,
      daysDiff: diffDays,
    };
  }
  if (diffDays === 0) {
    return {
      type: "today" as const,
      text: "Today",
      daysDiff: 0,
    };
  }
  if (diffDays <= 2) {
    return {
      type: "soon" as const,
      text: `${formatted} · in ${diffDays}d`,
      daysDiff: diffDays,
    };
  }
  return {
    type: "future" as const,
    text: formatted,
    daysDiff: diffDays,
  };
}

export function getDisplayStatus(status: string): string {
  switch (status) {
    case "in_progress":
      return "In progress";
    case "submitted_for_review":
    case "review":
      return "In review";
    case "revision_requested":
      return "Rework required";
    case "awaiting_client":
      return "Awaiting client";
    case "approved":
    case "completed":
    case "done":
      return "Done";
    case "todo":
    case "assigned":
    default:
      return "Not started";
  }
}

export function mapDisplayStatusToDbStatus(display: string): string {
  switch (display) {
    case "In progress":
      return "in_progress";
    case "In review":
      return "review";
    case "Rework required":
      return "revision_requested";
    case "Awaiting client":
      return "awaiting_client";
    case "Done":
      return "done";
    case "Not started":
    default:
      return "todo";
  }
}

export const DISPLAY_STATUSES = [
  "Not started",
  "In progress",
  "Awaiting client",
  "In review",
  "Done",
] as const;

/**
 * Only an explicitly started task is "In Progress". 'active' (ready, next in the template sequence), 'assigned',
 * 'todo' and 'future' are all "To Do / Not started", even when an assignee is already set (auto-assignment).
 */
/** "2h 05m", "14m 30s", "45s" - for persisted work-session durations (seconds). */
export function formatDurationSeconds(totalSeconds: number): string {
  const t = Math.max(0, Math.round(totalSeconds || 0));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, "0")}s`;
  return `${s}s`;
}

export type TaskActionOwner = "staff" | "reviewer" | "none";
export interface TaskActionState {
  /** Stable key for styling / tests. */
  key: "not_started" | "in_progress" | "in_review" | "rework" | "completed" | "unavailable" | "cancelled";
  statusLabel: string;
  /** Who must act next. */
  owner: TaskActionOwner;
  /** Short action-owner text shown next to the status (never colour alone). */
  ownerLabel: string;
  /** What the owner is expected to do. */
  action: string;
}

/**
 * Single source of truth for "what is the status, who acts next". Status and pending action are separate concepts:
 * the action is DERIVED from the persisted status (never stored), so it cannot drift out of sync with it.
 */
export function getTaskActionState(status: string): TaskActionState {
  switch (status) {
    case "in_progress":
      return { key: "in_progress", statusLabel: "In Progress", owner: "staff", ownerLabel: "Staff working", action: "Continue work or submit for review" };
    case "submitted_for_review":
    case "review":
      return { key: "in_review", statusLabel: "In Review", owner: "reviewer", ownerLabel: "Reviewer action required", action: "Review the submission: approve or request rework" };
    case "revision_requested":
      return { key: "rework", statusLabel: "Rework Required", owner: "staff", ownerLabel: "Awaiting staff rework", action: "Read the feedback, resume work and resubmit" };
    case "approved":
    case "completed":
    case "done":
      return { key: "completed", statusLabel: "Completed", owner: "none", ownerLabel: "No action required", action: "None" };
    case "cancelled":
      return { key: "cancelled", statusLabel: "Cancelled", owner: "none", ownerLabel: "No action required", action: "None" };
    case "future":
      return { key: "unavailable", statusLabel: "Not Started", owner: "none", ownerLabel: "Waiting for earlier tasks", action: "Locked until earlier tasks are approved" };
    default:
      return { key: "not_started", statusLabel: "Not Started", owner: "staff", ownerLabel: "Staff action required", action: "Start the task" };
  }
}

/** Compact revision indicator: "R2" for two rework requests; null when there are none (keeps lists clean). */
export function formatRevisionChip(revisionCount?: number | null): string | null {
  return revisionCount && revisionCount > 0 ? `R${revisionCount}` : null;
}

/** "3d 4h", "2h 15m", "12m": coarse waiting time for review-queue rows. */
export function formatWaiting(totalSeconds: number | null | undefined): string {
  if (totalSeconds == null) return "Unknown";
  const t = Math.max(0, Math.round(totalSeconds));
  const d = Math.floor(t / 86400), h = Math.floor((t % 86400) / 3600), m = Math.floor((t % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${Math.max(m, 0)}m`;
}

export function isTaskInProgress(status: string): boolean {
  return status === "in_progress";
}

/**
 * Canonical task completion status is 'completed'.
 * 'done' and 'approved' are preserved strictly for backward compatibility with legacy client stores and seeds.
 */
export const CANONICAL_COMPLETED_STATUS = "completed" as const;
export const COMPLETED_TASK_STATUSES = ["completed", "done", "approved"] as const;
export type CompletedTaskStatus = typeof COMPLETED_TASK_STATUSES[number];

/** Statuses that are no longer open work: finished in any spelling, or cancelled (audit STAFF-01: one list for every count). */
export const CLOSED_TASK_STATUSES = [...COMPLETED_TASK_STATUSES, "cancelled"] as const;

export function isTaskCompleted(status: string | null | undefined): boolean {
  if (!status) return false;
  return (COMPLETED_TASK_STATUSES as readonly string[]).includes(status);
}

export function isTaskOpen(status: string | null | undefined): boolean {
  if (!status) return false;
  return !isTaskCompleted(status) && status !== "cancelled";
}

export function isTaskLate(task: { status: string; dueDate?: string | Date | null }): boolean {
  if (!isTaskOpen(task.status) || !task.dueDate) return false;
  const d = new Date(task.dueDate);
  if (isNaN(d.getTime())) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const dueZero = new Date(d);
  dueZero.setHours(0, 0, 0, 0);
  return dueZero.getTime() < today.getTime();
}

export function isTaskUnassigned(task: { status: string; assigneeId?: string | null }): boolean {
  return isTaskOpen(task.status) && !task.assigneeId;
}

export function isTaskHighPriority(task: { status: string; priority?: string | null }): boolean {
  return isTaskOpen(task.status) && (task.priority === "high" || task.priority === "urgent");
}

export function isTaskWaiting(task: { status: string }): boolean {
  return [
    "awaiting_client",
    "revision_requested",
    "submitted_for_review",
    "review",
  ].includes(task.status);
}

export function isTaskNoDueDate(task: { status: string; dueDate?: string | Date | null }): boolean {
  return isTaskOpen(task.status) && !task.dueDate;
}

/**
 * Subtask progress that works for both task shapes: the full shape (subtasks array) and the slim list
 * shape (subtaskTotal / subtaskDone counts, perf audit C7).
 */
export function getSubtaskProgress(task: {
  subtasks?: { completed: boolean }[];
  subtaskTotal?: number;
  subtaskDone?: number;
}): { total: number; done: number } {
  if (Array.isArray(task.subtasks)) {
    return { total: task.subtasks.length, done: task.subtasks.filter((s) => s.completed).length };
  }
  return { total: task.subtaskTotal ?? 0, done: task.subtaskDone ?? 0 };
}

/** True if the task has any review history (works for full and slim list shapes). */
export function taskHasReviewCycles(task: { reviewCycles?: unknown[]; hasReviewCycles?: boolean }): boolean {
  if (typeof task.hasReviewCycles === "boolean") return task.hasReviewCycles;
  return Array.isArray(task.reviewCycles) && task.reviewCycles.length > 0;
}
