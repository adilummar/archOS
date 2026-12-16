/**
 * What a plain task edit (PATCH /tasks/{id}) may change, by role. Anything else is refused, never passed on: a request body
 * must not reach the database as it came (it could rewrite firmId, projectId, approval fields, timestamps or even nested relations).
 * Review, assignment, start, archive and so on have their own routes with their own rules.
 */
import { parseTaskPriority, TASK_PRIORITIES } from "./task-priority";
import type { TaskStatus } from "./store/types";

export const TASK_EDIT_FIELDS: Record<string, readonly string[]> = {
  admin: ["title", "description", "priority", "dueDate", "startDate", "tags", "stageId", "assigneeId", "status", "isBlocked", "blockedReason"],
  team_lead: ["title", "description", "priority", "dueDate", "tags", "stageId", "assigneeId", "status"],
  staff: ["title", "description", "tags"],
};

/** Every status a task can have (src/lib/store/types.ts TaskStatus). */
export const TASK_STATUS_VALUES: readonly string[] = [
  "future", "active", "assigned", "in_progress", "submitted_for_review", "revision_requested",
  "completed", "blocked", "todo", "done", "review", "approved", "cancelled",
] satisfies readonly TaskStatus[];

const fail = (message: string, statusCode = 422) => Object.assign(new Error(message), { statusCode, safe: true });

const isDateInput = (v: unknown) => typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v));

/** Returns only the permitted, type-checked fields; throws a 403 for a field the role may not change, 422 for a bad value or unknown field. */
export function pickTaskEdit(role: string, body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw fail("Invalid request");
  const allowed = TASK_EDIT_FIELDS[role === "super_admin" ? "admin" : role] ?? [];
  const everyone = new Set(Object.values(TASK_EDIT_FIELDS).flat());
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
    if (value === undefined) continue;
    if (!everyone.has(key)) throw fail(`"${key.slice(0, 40)}" cannot be changed here`);
    if (!allowed.includes(key)) throw fail(`You are not allowed to change ${key}`, 403);
    switch (key) {
      case "title":
        if (typeof value !== "string" || !value.trim() || value.length > 300) throw fail("The task title must be 1 to 300 characters");
        out.title = value.trim();
        break;
      case "description":
      case "blockedReason":
        if (value !== null && (typeof value !== "string" || value.length > 20000)) throw fail(`${key} must be text`);
        out[key] = value;
        break;
      // TASK-02: only known values, so a typo can never drop a task out of every count.
      case "priority": {
        const priority = parseTaskPriority(value);
        if (!priority) throw fail(`priority must be one of: ${TASK_PRIORITIES.join(", ")}`);
        out.priority = priority;
        break;
      }
      case "status":
        if (typeof value !== "string" || !TASK_STATUS_VALUES.includes(value)) throw fail(`"${String(value).slice(0, 40)}" is not a task status`);
        out.status = value;
        break;
      case "dueDate":
      case "startDate":
        if (value !== null && value !== "" && !isDateInput(value)) throw fail(`${key} is not a valid date`);
        out[key] = value === "" ? null : value;
        break;
      case "tags":
        if (!Array.isArray(value) || value.length > 50 || value.some((t) => typeof t !== "string" || t.length > 60)) throw fail("tags must be a list of short texts");
        out.tags = value;
        break;
      case "stageId":
      case "assigneeId":
        if (value !== null && (typeof value !== "string" || value.length > 64)) throw fail(`${key} must be an id`);
        out[key] = value || null;
        break;
      case "isBlocked":
        if (typeof value !== "boolean") throw fail("isBlocked must be true or false");
        out.isBlocked = value;
        break;
    }
  }
  return out;
}
