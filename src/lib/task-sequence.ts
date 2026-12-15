/**
 * Pure helpers that describe the project's sequential task order WITHOUT changing it.
 *
 * The persisted sequence rule lives in `activateNextTask` (task.service.ts): stages are ordered by `order`, tasks by
 * `order` inside a stage, and only the first task that is neither `completed` nor `cancelled` is opened (`active`).
 * Everything after it stays `future`, including later tasks of the SAME milestone. These helpers mirror that exact
 * ordering so the UI can explain why a task is locked and who holds up the project. They never start or activate
 * anything and are not used by any write path.
 */

export interface SequenceStageInput {
  id: string;
  name?: string | null;
  order: number;
  isArchived?: boolean;
}

export interface SequenceTaskInput {
  id: string;
  title: string;
  status: string;
  order: number;
  stageId: string;
  isArchived?: boolean;
  assigneeId?: string | null;
  assigneeName?: string | null;
}

/** Same definition of "finished" as `activateNextTask`: only completed and cancelled tasks are skipped. */
export function isSequenceFinished(status: string): boolean {
  return status === "completed" || status === "cancelled";
}

/** Open (not finished, not archived) tasks in project sequence order: stage order, then task order, then input order. */
export function orderedOpenTasks(
  stages: readonly SequenceStageInput[],
  tasks: readonly SequenceTaskInput[]
): SequenceTaskInput[] {
  const stageOrder = new Map<string, number>();
  for (const s of stages) if (!s.isArchived) stageOrder.set(s.id, s.order);
  return tasks
    .map((t, index) => ({ t, index }))
    .filter(({ t }) => !t.isArchived && stageOrder.has(t.stageId) && !isSequenceFinished(t.status))
    .sort((a, b) => {
      const sa = stageOrder.get(a.t.stageId)! - stageOrder.get(b.t.stageId)!;
      if (sa !== 0) return sa;
      const ta = a.t.order - b.t.order;
      return ta !== 0 ? ta : a.index - b.index;
    })
    .map(({ t }) => t);
}

export interface SequenceBlocker {
  /** The task the project is currently waiting on (first open task in the sequence). */
  currentTaskId: string;
  currentTaskTitle: string;
  currentTaskStatus: string;
  currentStageName: string | null;
  /** Name of whoever holds the current task; null when it has no assignee. */
  currentAssigneeName: string | null;
  /** How many open tasks come before the locked task (the current task counts as one). */
  tasksAhead: number;
}

/**
 * Why is `taskId` locked? Returns the first open task that comes before it, or null when the task is itself the next
 * one in line (or is not part of the open sequence), i.e. when nothing is blocking it.
 */
export function computeSequenceBlocker(
  taskId: string,
  stages: readonly SequenceStageInput[],
  tasks: readonly SequenceTaskInput[]
): SequenceBlocker | null {
  const open = orderedOpenTasks(stages, tasks);
  const position = open.findIndex((t) => t.id === taskId);
  if (position <= 0) return null;
  const current = open[0];
  const stage = stages.find((s) => s.id === current.stageId);
  return {
    currentTaskId: current.id,
    currentTaskTitle: current.title,
    currentTaskStatus: current.status,
    currentStageName: stage?.name ?? null,
    currentAssigneeName: current.assigneeName ?? null,
    tasksAhead: position,
  };
}

/**
 * The task the project is waiting on, when it is open but has nobody assigned. This is the situation where staff see
 * only locked tasks and nobody can start anything: with several staff, nothing is auto-assigned. Returns null when the
 * current task is assigned (or there is no open task).
 */
export function findUnassignedCurrentTask(
  stages: readonly SequenceStageInput[],
  tasks: readonly SequenceTaskInput[]
): SequenceTaskInput | null {
  const current = orderedOpenTasks(stages, tasks)[0];
  if (!current) return null;
  if (current.assigneeId) return null;
  // Only tasks that are actually ready ('active' or 'todo') are meaningful to assign for "the project is waiting".
  return current.status === "active" || current.status === "todo" || current.status === "assigned" ? current : null;
}

/** Short, plain-language wording for the locked-task message (no business logic). */
export function describeSequenceBlocker(b: SequenceBlocker | null | undefined): string {
  if (!b) return "Locked until the earlier tasks in this project are approved.";
  const holder = b.currentAssigneeName ? `with ${b.currentAssigneeName}` : "not assigned yet";
  const ahead = b.tasksAhead === 1 ? "1 task ahead" : `${b.tasksAhead} tasks ahead`;
  return `Waiting for "${b.currentTaskTitle}" (${holder}) · ${ahead}.`;
}
