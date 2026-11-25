import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { ClientRevisionBucket, ClientRevisionStatus, RevisionCapabilities } from "@/lib/client-revision-utils";

/**
 * Post-completion CLIENT REVISIONS (separate from pre-completion rework). Types mirror the server DTOs
 * (dates arrive as ISO strings). Everything here is server-authoritative: the UI only renders `capabilities`.
 */
export type ClientRevision = {
  id: string; taskId: string; revisionNumber: number; chip: string; source: string;
  requestDescription: string; clientFeedback: string | null; clientRequestedAt: string | null;
  requestedAt: string; requestedById: string; requestedByName: string | null;
  status: ClientRevisionStatus; statusLabel: string; actionOwner: "assigner" | "staff" | "reviewer" | "none";
  actionOwnerLabel: string; pendingAction: string; isOpen: boolean; bucket: ClientRevisionBucket | null;
  assigneeId: string | null; assigneeName: string | null; assignedAt: string | null; dueDate: string | null;
  firstStartedAt: string | null; lastStartedAt: string | null; firstSubmittedAt: string | null; lastSubmittedAt: string | null;
  submissionCount: number; returnCount: number; reviewerId: string | null; reviewerName: string | null;
  approvedAt: string | null; approvedByName: string | null; closedAt: string | null;
  cancelledAt: string | null; cancelReason: string | null; latestReturnFeedback: string | null;
  workSeconds: number; sessionCount: number; hasOpenSession: boolean; waitingSeconds: number | null; turnaroundSeconds: number | null;
  completionSnapshot: { completedAt: string | null; approvedAt: string | null; approvedById: string | null };
  task?: { id: string; title: string; status: string };
  project?: { id: string; name: string };
  stage?: { id: string; name: string } | null;
  capabilities: RevisionCapabilities;
  events?: { id: string; type: string; actorId: string; actorName: string | null; assigneeId: string | null; assigneeName: string | null; fromStatus: string | null; toStatus: string | null; feedback: string | null; at: string }[];
  sessions?: { id: string; userId: string; userName: string | null; startedAt: string; endedAt: string | null; durationSeconds: number | null; startEvent: string; endReason: string | null; open: boolean }[];
};

export type TaskClientRevisions = {
  taskId: string; serverNow: string; taskStatus: string;
  completion: { completedAt: string | null; approvedAt: string | null; approvedByName: string | null };
  clientRevisionCount: number; underRevision: boolean; openRevision: ClientRevision | null;
  canCreate: boolean; createBlockedReason: string | null;
  workTime: { originalSeconds: number; originalSessionCount: number; revisionSeconds: number; revisionSessionCount: number };
  revisions: ClientRevision[];
};

export type ClientRevisionQueue = {
  serverNow: string; closedWindowDays: number; counts: Record<ClientRevisionBucket, number>; items: ClientRevision[];
};
export type MyClientRevisions = { serverNow: string; current: ClientRevision[]; previous: ClientRevision[] };
export type ClientRevisionOverlayItem = {
  id: string; taskId: string; revisionNumber: number; chip: string; status: ClientRevisionStatus; statusLabel: string;
  actionOwner: string; actionOwnerLabel: string; assigneeId: string | null;
};
export type ClientRevisionMetrics = {
  totalRequests: number; ongoing: number; awaitingAssignment: number; awaitingStaff: number; inProgress: number;
  awaitingTlReview: number; returnedForCorrections: number; approvedAndClosed: number; cancelled: number;
  avgTurnaroundSeconds: number | null; avgWorkSecondsPerClosed: number | null; totalRevisionWorkSeconds: number;
  topTasks: { taskId: string; count: number; title: string; project: { id: string; name: string } | null }[];
};

export function useTaskClientRevisions(firmId: string, taskId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ["client-revisions", "task", firmId, taskId],
    queryFn: () => api.get<TaskClientRevisions>(`/api/v1/tasks/${taskId}/client-revisions`),
    enabled: (options?.enabled ?? true) && !!firmId && !!taskId,
    staleTime: 0,
    // A task the caller may not see revisions of (404) is simply "no revisions"; do not retry it.
    retry: false,
  });
}

export function useClientRevisionQueue(firmId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ["client-revisions", "queue", firmId],
    queryFn: () => api.get<ClientRevisionQueue>("/api/v1/client-revisions", { scope: "queue" }),
    enabled: (options?.enabled ?? true) && !!firmId,
    staleTime: 0,
  });
}

export function useMyClientRevisions(firmId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ["client-revisions", "mine", firmId],
    queryFn: () => api.get<MyClientRevisions>("/api/v1/client-revisions", { scope: "mine" }),
    enabled: (options?.enabled ?? true) && !!firmId,
    staleTime: 0,
  });
}

/** Open revisions the caller can see, keyed by task id (for badges on lists, Kanban, project timeline, overview). */
export function useClientRevisionOverlay(firmId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ["client-revisions", "overlay", firmId],
    queryFn: () => api.get<{ items: ClientRevisionOverlayItem[] }>("/api/v1/client-revisions", { scope: "overlay" }),
    enabled: (options?.enabled ?? true) && !!firmId,
    staleTime: 30_000,
    select: (d) => new Map(d.items.map((i) => [i.taskId, i] as const)),
  });
}

export function useClientRevisionMetrics(firmId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ["client-revisions", "metrics", firmId],
    queryFn: () => api.get<ClientRevisionMetrics>("/api/v1/client-revisions/metrics"),
    enabled: (options?.enabled ?? true) && !!firmId,
    staleTime: 0,
  });
}

function useInvalidateAfterRevisionChange() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: ["client-revisions"] });
    // The original task is untouched, but history/activity (and its timing split) changed.
    queryClient.invalidateQueries({ queryKey: ["task-history"] });
    queryClient.invalidateQueries({ queryKey: ["project-logs"] });
  };
}

export type CreateClientRevisionInput = {
  source: string; requestDescription: string; clientFeedback?: string; clientRequestedAt?: string; dueDate?: string; assigneeId?: string;
};

export function useCreateClientRevision() {
  const invalidate = useInvalidateAfterRevisionChange();
  return useMutation({
    mutationFn: ({ taskId, data }: { taskId: string; data: CreateClientRevisionInput }) =>
      api.post<{ id: string; revisionNumber: number }>(`/api/v1/tasks/${taskId}/client-revisions`, data),
    onSuccess: invalidate,
  });
}

export type ClientRevisionActionName = "assign" | "start" | "submit" | "begin-review" | "return" | "approve" | "cancel";

/** One mutation for every revision transition; the server decides whether it is allowed (409 on conflicts). */
export function useClientRevisionAction() {
  const invalidate = useInvalidateAfterRevisionChange();
  return useMutation({
    mutationFn: ({ revisionId, action, body }: { revisionId: string; action: ClientRevisionActionName; body?: Record<string, unknown> }) =>
      api.post<unknown>(`/api/v1/client-revisions/${revisionId}/${action}`, body ?? {}),
    onSuccess: invalidate,
  });
}
