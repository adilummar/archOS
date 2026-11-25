/**
 * Group-by-assignee helper for the Tasks list view. Pure and view-only:
 * every input task lands in exactly one group, order inside a group is the
 * input order, and nothing is mutated.
 */
export const UNASSIGNED_GROUP_KEY = "__unassigned__";

export interface GroupableTask {
  id: string;
  assigneeId?: string | null;
}

export interface AssigneeGroup<T extends GroupableTask> {
  /** Assignee id, or UNASSIGNED_GROUP_KEY. */
  key: string;
  tasks: T[];
}

/**
 * @param nameOf resolves a display name for an assignee id (used for ordering only).
 * Groups are ordered alphabetically by name; the Unassigned group is always last.
 */
export function groupTasksByAssignee<T extends GroupableTask>(
  tasks: readonly T[],
  nameOf: (assigneeId: string) => string
): AssigneeGroup<T>[] {
  const map = new Map<string, T[]>();
  for (const t of tasks) {
    const key = t.assigneeId || UNASSIGNED_GROUP_KEY;
    const list = map.get(key);
    if (list) list.push(t);
    else map.set(key, [t]);
  }
  return [...map.entries()]
    .map(([key, list]) => ({ key, tasks: list }))
    .sort((a, b) => {
      if (a.key === UNASSIGNED_GROUP_KEY) return 1;
      if (b.key === UNASSIGNED_GROUP_KEY) return -1;
      return nameOf(a.key).localeCompare(nameOf(b.key)) || a.key.localeCompare(b.key);
    });
}

/** Tasks with no resolvable project land here (always last). */
export const NO_PROJECT_GROUP_KEY = "__no_project__";

export interface ProjectGroupableTask {
  id: string;
  projectId?: string | null;
}

export interface ProjectGroup<T extends ProjectGroupableTask> {
  /** Project id, or NO_PROJECT_GROUP_KEY. */
  key: string;
  tasks: T[];
}

/**
 * Group-by-project, same contract as groupTasksByAssignee: view-only, each task in exactly one group,
 * input order preserved inside a group. Groups are ordered alphabetically by project name; "no project" last.
 */
export function groupTasksByProject<T extends ProjectGroupableTask>(
  tasks: readonly T[],
  nameOf: (projectId: string) => string
): ProjectGroup<T>[] {
  const map = new Map<string, T[]>();
  for (const t of tasks) {
    const key = t.projectId || NO_PROJECT_GROUP_KEY;
    const list = map.get(key);
    if (list) list.push(t);
    else map.set(key, [t]);
  }
  return [...map.entries()]
    .map(([key, list]) => ({ key, tasks: list }))
    .sort((a, b) => {
      if (a.key === NO_PROJECT_GROUP_KEY) return 1;
      if (b.key === NO_PROJECT_GROUP_KEY) return -1;
      return nameOf(a.key).localeCompare(nameOf(b.key)) || a.key.localeCompare(b.key);
    });
}
