/**
 * Task priority vocabulary (audit TASK-01 / TASK-02). The database stores low / normal / high; older rows, seeds and
 * templates may carry "medium" (= normal) or "urgent" (= high). Every screen filters and labels through these helpers, so
 * the Normal filter also finds "medium" rows and the list and the drawer show the same word.
 */
export type TaskPriorityLevel = "low" | "normal" | "high";

export const TASK_PRIORITIES: readonly TaskPriorityLevel[] = ["low", "normal", "high"] as const;

export const TASK_PRIORITY_LABEL: Record<TaskPriorityLevel, string> = { low: "Low", normal: "Normal", high: "High" };

export function normalizeTaskPriority(p: string | null | undefined): TaskPriorityLevel {
  if (p === "low") return "low";
  if (p === "high" || p === "urgent") return "high";
  return "normal";
}

export function taskPriorityLabel(p: string | null | undefined): string {
  return TASK_PRIORITY_LABEL[normalizeTaskPriority(p)];
}

/** Values a client may send for a task's priority (old aliases are accepted and stored as the level they mean). */
export function parseTaskPriority(value: unknown): TaskPriorityLevel | null {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  if (v === "low" || v === "normal" || v === "high") return v;
  if (v === "medium") return "normal";
  if (v === "urgent") return "high";
  return null;
}
