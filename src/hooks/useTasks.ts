import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import type { Task } from '@/lib/store/types';
import type { SequenceBlocker } from '@/lib/task-sequence';

export function useTasks(firmId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['tasks', firmId],
    // Perf audit C7: ask for the slim list shape (admin/accounts only; other roles ignore the param and get
    // the unchanged shape). Full subtasks/description come from useTask(taskId) when the drawer opens.
    queryFn: () => api.get<Task[]>('/api/v1/tasks', { firmId, view: 'list' }),
    // `enabled: false` still serves already-cached data; it only suppresses the network fetch.
    enabled: (options?.enabled ?? true) && !!firmId,
  });
}

export function useProjectTasks(firmId: string, projectId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['tasks', 'project', firmId, projectId],
    queryFn: () => api.get<Task[]>('/api/v1/tasks', { firmId, projectId }),
    enabled: options?.enabled !== undefined ? options.enabled && !!firmId && !!projectId : !!firmId && !!projectId,
  });
}

/**
 * Full task detail (subtasks, description, review cycles, project stages...) from the existing
 * role-scoped GET /api/v1/tasks/[taskId]. The slim list (useTasks) deliberately omits these (perf audit C7).
 * staleTime 0: every drawer open revalidates, while cached data is still shown instantly.
 */
export type TaskDetail = Task & {
  cleanDescription?: string;
  assignee?: { id: string; name: string; avatarInitials?: string; avatarColor?: string };
  /** Only present for a locked ('future') task: the earlier task the project is waiting on (read-only explanation). */
  sequenceBlocker?: SequenceBlocker | null;
  /** Present for todo / in_progress tasks: set when an Admin / Team Lead released the task ahead of the sequence. */
  releasedEarly?: { at: string; byName: string | null } | null;
};

export function useTask(firmId: string, taskId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['task', firmId, taskId],
    queryFn: () => api.get<TaskDetail>(`/api/v1/tasks/${taskId}`),
    enabled: (options?.enabled ?? true) && !!firmId && !!taskId,
    staleTime: 0,
  });
}

export type TaskRevisionRecord = {
  id: string; revisionNumber: number; reviewerId: string; reviewerName: string | null;
  assigneeId: string | null; assigneeName: string | null; reason: string | null; feedback: string;
  requestedAt: string; resumedAt: string | null; resubmittedAt: string | null;
  decidedAt: string | null; decidedById: string | null; decidedByName: string | null;
  outcome: "pending" | "approved" | "revision_requested" | "cancelled";
};

export type TaskHistory = {
  taskId: string;
  status: string;
  serverNow: string;
  events: { id: string; action: string; description: string; userId: string | null; userName: string | null; at: string; fromStatus: string | null; toStatus: string | null; actorRole: string | null; revisionNumber: number | null; feedback: string | null }[];
  revisionCount: number;
  firstSubmittedAt: string | null;
  lastSubmittedAt: string | null;
  approvedAt: string | null;
  revisions: TaskRevisionRecord[];
  sessions: { id: string; userId: string; userName: string | null; startedAt: string; endedAt: string | null; durationSeconds: number | null; startEvent: string; endReason: string | null; open: boolean }[];
  summary: { assignedAt: string | null; firstStartedAt: string | null; lastResumedAt: string | null; submittedAt: string | null; completedAt: string | null; sessionCount: number; totalSeconds: number; closedSeconds: number; hasOpenSession: boolean };
};

/** Server-side task history + work sessions + timing summary (GET /tasks/:id/history). */
export function useTaskHistory(firmId: string, taskId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['task-history', firmId, taskId],
    queryFn: () => api.get<TaskHistory>(`/api/v1/tasks/${taskId}/history`),
    enabled: (options?.enabled ?? true) && !!firmId && !!taskId,
    staleTime: 0,
  });
}

export function useCreateTask(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: any) => api.post<any>('/api/v1/tasks', { ...data, firmId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['task'] });
      queryClient.invalidateQueries({ queryKey: ['task-history'] });
      queryClient.invalidateQueries({ queryKey: ['project-logs', firmId] });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });
}

/**
 * Only these simple scalar fields are patched optimistically (perf audit F-04). Anything the server
 * derives (assignee objects, completedAt, next-task activation...) arrives with the post-success refetch.
 */
const OPTIMISTIC_TASK_FIELDS = ["status", "priority", "title"] as const;

export function useUpdateTask(firmId: string, actorId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, data }: { taskId: string; data: Record<string, unknown> }) => api.patch<unknown>(`/api/v1/tasks/${taskId}?firmId=${firmId}&actorId=${actorId}`, data),
    // Optimistic UI: reflect the change in every cached tasks list immediately; roll back on error.
    onMutate: async ({ taskId, data }: { taskId: string; data: Record<string, unknown> }) => {
      const patch: Record<string, unknown> = {};
      for (const k of OPTIMISTIC_TASK_FIELDS) {
        if (data && Object.prototype.hasOwnProperty.call(data, k) && data[k] !== undefined) patch[k] = data[k];
      }
      if (Object.keys(patch).length === 0) return { snapshots: [] as [readonly unknown[], unknown][] };

      await queryClient.cancelQueries({ queryKey: ['tasks'] });
      await queryClient.cancelQueries({ queryKey: ['task'] });
      const snapshots: [readonly unknown[], unknown][] = [];
      for (const [key, old] of queryClient.getQueriesData<Task[]>({ queryKey: ['tasks'] })) {
        if (!Array.isArray(old)) continue;
        snapshots.push([key, old]);
        queryClient.setQueryData<Task[]>(
          key,
          old.map((t) => (t.id === taskId ? ({ ...t, ...patch } as Task) : t))
        );
      }
      // Single-task detail caches (drawer) get the same optimistic patch.
      for (const [key, old] of queryClient.getQueriesData<Task>({ queryKey: ['task'] })) {
        if (!old || Array.isArray(old) || old.id !== taskId) continue;
        snapshots.push([key, old]);
        queryClient.setQueryData<Task>(key, { ...old, ...patch } as Task);
      }
      return { snapshots };
    },
    onError: (_err, _vars, context) => {
      for (const [key, old] of context?.snapshots ?? []) {
        queryClient.setQueryData(key as readonly unknown[], old);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['task'] });
      queryClient.invalidateQueries({ queryKey: ['task-history'] });
      queryClient.invalidateQueries({ queryKey: ['project-logs', firmId] });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });
}

export function useDeleteTask(firmId: string, actorId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: string | { taskId: string; mode?: "hard" | "archive" }) => {
      const taskId = typeof args === "string" ? args : args.taskId;
      const mode = typeof args === "string" ? "archive" : args.mode || "archive";
      return api.delete<any>(`/api/v1/tasks/${taskId}?firmId=${firmId}&actorId=${actorId}&mode=${mode}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['task'] });
      queryClient.invalidateQueries({ queryKey: ['task-history'] });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      queryClient.invalidateQueries({ queryKey: ['project'] });
    },
  });
}

export function useCancelTask(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, reason }: { taskId: string; reason: string }) =>
      api.post<any>(`/api/v1/tasks/${taskId}/cancel?firmId=${firmId}`, { reason }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['task'] });
      queryClient.invalidateQueries({ queryKey: ['task-history'] });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      queryClient.invalidateQueries({ queryKey: ['project'] });
      queryClient.invalidateQueries({ queryKey: ['project-logs'] });
    },
  });
}

// Additional specific routes
export function useReviewTask(firmId: string, reviewerId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, data }: { taskId: string; data: any }) => api.post<any>(`/api/v1/tasks/${taskId}/review?firmId=${firmId}&reviewerId=${reviewerId}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks', firmId] });
      queryClient.invalidateQueries({ queryKey: ['task'] });
      queryClient.invalidateQueries({ queryKey: ['task-history'] });
    },
  });
}

export function useOverrideTask(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, data }: { taskId: string; data: any }) => api.post<any>(`/api/v1/tasks/${taskId}/override?firmId=${firmId}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks', firmId] });
      queryClient.invalidateQueries({ queryKey: ['task'] });
      queryClient.invalidateQueries({ queryKey: ['task-history'] });
    },
  });
}

export function useAddSubtask(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, data }: { taskId: string; data: any }) => api.post<any>(`/api/v1/tasks/${taskId}/subtasks`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks', firmId] });
      queryClient.invalidateQueries({ queryKey: ['task'] });
      queryClient.invalidateQueries({ queryKey: ['task-history'] });
    },
  });
}

export function useToggleSubtask(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ subtaskId, data }: { subtaskId: string; data: any }) => api.patch<any>(`/api/v1/subtasks/${subtaskId}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks', firmId] });
      queryClient.invalidateQueries({ queryKey: ['task'] });
      queryClient.invalidateQueries({ queryKey: ['task-history'] });
    },
  });
}

export function useTeamLeadActiveTasks(firmId: string) {
  return useQuery({
    queryKey: ['tasks', 'team-lead', 'active', firmId],
    queryFn: () => api.get<Task[]>('/api/v1/tasks/team-lead', { firmId }),
    enabled: !!firmId,
  });
}

export function useTeamLeadReviewQueue(firmId: string) {
  return useQuery({
    queryKey: ['tasks', 'team-lead', 'reviews', firmId],
    queryFn: () => api.get<Task[]>('/api/v1/tasks/team-lead/reviews', { firmId }),
    enabled: !!firmId,
  });
}

export function useStaffAssignedTasks(firmId: string) {
  return useQuery({
    queryKey: ['tasks', 'staff', 'assigned', firmId],
    queryFn: () => api.get<Task[]>('/api/v1/tasks/staff', { firmId }),
    enabled: !!firmId,
  });
}

export function useAssignTaskSequence(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, dueDate, assigneeId, priority }: { taskId: string, dueDate: string | null, assigneeId?: string, priority?: string }) => 
      api.post<any>(`/api/v1/tasks/${taskId}/assign?firmId=${firmId}`, { dueDate, assigneeId, priority }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['task'] });
      queryClient.invalidateQueries({ queryKey: ['task-history'] });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });
}

const invalidateAfterAssignment = (queryClient: ReturnType<typeof useQueryClient>, firmId: string) => {
  queryClient.invalidateQueries({ queryKey: ['tasks'] });
  queryClient.invalidateQueries({ queryKey: ['task'] });
      queryClient.invalidateQueries({ queryKey: ['task-history'] });
  queryClient.invalidateQueries({ queryKey: ['projects'] });
  queryClient.invalidateQueries({ queryKey: ['project-logs', firmId] });
};

/** Flexible assignment: assign/reassign one task of any milestone. Changes only the assignee. */
export function useAssignTaskAssignee(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, assigneeId }: { taskId: string; assigneeId: string }) =>
      api.post<unknown>(`/api/v1/tasks/${taskId}/assignee`, { assigneeId }),
    onSuccess: () => invalidateAfterAssignment(queryClient, firmId),
  });
}

/**
 * Controlled early release: lets the assignee start ONE locked task ahead of the sequence (Admin / the project's Team
 * Lead only; enforced by the server). It does not start the task or unlock anything else.
 */
export function useReleaseTask(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId }: { taskId: string }) => api.post<unknown>(`/api/v1/tasks/${taskId}/release`, {}),
    onSuccess: () => invalidateAfterAssignment(queryClient, firmId),
  });
}

/** Lock a released task again (only while it has not been started). */
export function useRelockTask(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId }: { taskId: string }) => api.delete<unknown>(`/api/v1/tasks/${taskId}/release`),
    onSuccess: () => invalidateAfterAssignment(queryClient, firmId),
  });
}

/** Flexible assignment: assign many tasks of one project (any milestones) to one staff member. */
export function useBulkAssignTasks(firmId: string, projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ taskIds, assigneeId }: { taskIds: string[]; assigneeId: string }) =>
      api.post<{ assigned: number; unchanged: number; total: number }>(`/api/v1/projects/${projectId}/tasks/assign`, { taskIds, assigneeId }),
    onSuccess: () => invalidateAfterAssignment(queryClient, firmId),
  });
}

export function useStartTaskSequence(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId }: { taskId: string }) => api.post<any>(`/api/v1/tasks/${taskId}/start?firmId=${firmId}`, {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['task'] });
      queryClient.invalidateQueries({ queryKey: ['task-history'] });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });
}

export function useSubmitTaskForReviewSequence(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId }: { taskId: string }) => api.post<any>(`/api/v1/tasks/${taskId}/submit-review?firmId=${firmId}`, {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['task'] });
      queryClient.invalidateQueries({ queryKey: ['task-history'] });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });
}

export function useApproveTaskSequence(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId }: { taskId: string }) => api.post<any>(`/api/v1/tasks/${taskId}/approve?firmId=${firmId}`, {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['task'] });
      queryClient.invalidateQueries({ queryKey: ['task-history'] });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });
}

export function useRequestTaskRevisionSequence(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, remark, newDueDate }: { taskId: string, remark: string, newDueDate?: string }) => 
      api.post<any>(`/api/v1/tasks/${taskId}/request-revision?firmId=${firmId}`, { remark, newDueDate }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['task'] });
      queryClient.invalidateQueries({ queryKey: ['task-history'] });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });
}

export type ReviewQueueItem = {
  id: string; title: string; priority: string; status: string; dueDate: string | null;
  project: { id: string; name: string }; stage: { id: string; name: string } | null; assignee: { id: string; name: string } | null;
  submittedAt: string | null; waitingSeconds: number | null; revisionCount: number; latestFeedback: string | null; canDecide: boolean;
};

/** Tasks awaiting a review decision the caller may decide (admin: all, team lead: own projects). */
export function useReviewQueue(firmId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['tasks', 'review-queue', firmId],
    queryFn: () => api.get<{ serverNow: string; items: ReviewQueueItem[] }>('/api/v1/tasks/review-queue'),
    enabled: (options?.enabled ?? true) && !!firmId,
    staleTime: 0,
  });
}

export type RevisionMetrics = {
  totalRevisions: number; awaitingRework: number; tasksWithMultipleRevisions: number; pendingReviews: number;
  avgRevisionsPerCompleted: number | null; completedTrackedCount: number;
  topRevised: { id: string; title: string; revisionCount: number; project: { id: string; name: string } }[];
};

export function useRevisionMetrics(firmId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['tasks', 'revision-metrics', firmId],
    queryFn: () => api.get<RevisionMetrics>('/api/v1/tasks/revision-metrics'),
    enabled: (options?.enabled ?? true) && !!firmId,
    staleTime: 0,
  });
}
