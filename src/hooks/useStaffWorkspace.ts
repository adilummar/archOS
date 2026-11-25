import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import { toast } from "@/lib/store/toast.store";

export interface WorkdayState {
  status: "not_checked_in" | "working" | "on_break" | "interim_away" | "checked_out";
  checkInTime: string | null;
  checkOutTime: string | null;
  accumulatedWorkSeconds: number;
  accumulatedBreakSeconds: number;
  activeBreak: {
    id: string;
    startTime: string;
    elapsedSeconds: number;
  } | null;
  attendanceSessionId: string | null;
  approvedCorrectionMinutes?: number;
  hasAttendanceToday: boolean;
}

export interface ActiveTaskSession {
  /** True when the open session is stale/ambiguous: it needs a declaration / Admin review and is NOT a running timer. */
  isStale?: boolean;
  id: string;
  taskId: string;
  taskTitle: string;
  taskStatus: string;
  projectId: string;
  projectName: string;
  stageId?: string;
  stageName?: string;
  startedAt: string;
  elapsedSeconds: number;
  isClientRevision: boolean;
  clientRevisionId?: string | null;
  clientRevision?: {
    id: string;
    revisionNumber: number;
    status: string;
  } | null;
}

export interface AssignedTaskItem {
  id: string;
  title: string;
  description?: string | null;
  status: string;
  priority: string;
  dueDate: string | null;
  projectId: string;
  projectName?: string;
  stageId?: string;
  stageName?: string;
  isCurrentlyActive: boolean;
  isEligibleToStart: boolean;
}

export interface ClientRevisionItem {
  id: string;
  taskId: string;
  taskTitle?: string;
  projectName?: string;
  revisionNumber: number;
  status: string;
  requestDescription: string;
  clientFeedback?: string | null;
  dueDate: string | null;
  isCurrentlyActive: boolean;
}

export interface StaleSessionNotice {
  id: string;
  taskId: string;
  startedAt: string;
  classification: "stale" | "ambiguous";
  reasons: string[];
  pendingDeclaration: {
    id: string;
    declaredEndedAt: string;
    reason: string;
    status: string;
  } | null;
}

export interface StaffWorkspaceData {
  workday: WorkdayState;
  activeTaskSession: ActiveTaskSession | null;
  assignedTasks: AssignedTaskItem[];
  clientRevisions: ClientRevisionItem[];
  staleSessions: StaleSessionNotice[];
  staleCount: number;
}

export const staffWorkspaceKeys = {
  all: ["staff-workspace"] as const,
};

export function useStaffWorkspace(options?: { refetchInterval?: number }) {
  return useQuery({
    queryKey: staffWorkspaceKeys.all,
    queryFn: () => api.get<StaffWorkspaceData>("/api/v1/staff-workspace"),
    refetchInterval: options?.refetchInterval ?? 15000, // Background refresh every 15s
  });
}

export function useStaffWorkspaceMutations() {
  const queryClient = useQueryClient();

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: staffWorkspaceKeys.all });
    queryClient.invalidateQueries({ queryKey: ["attendance"] });
    queryClient.invalidateQueries({ queryKey: ["tasks"] });
  };

  // 1. Workday Check-in (D5: Does NOT auto-start task)
  const checkInMutation = useMutation({
    mutationFn: (data?: { projectId?: string; taskId?: string }) =>
      api.post("/api/v1/attendance/check-in", data || {}),
    onSuccess: () => {
      invalidate();
      toast("Studio check-in recorded. Workday timer started.", "success");
    },
    onError: (err: any) => {
      toast(err.message || "Failed to check in", "error");
    },
  });

  // 2. Workday Checkout (closes active task session)
  const checkOutMutation = useMutation({
    mutationFn: (sessionId: string) =>
      api.post("/api/v1/attendance/check-out", { sessionId }),
    onSuccess: () => {
      invalidate();
      toast("Checked out for the day. Active task sessions closed.", "success");
    },
    onError: (err: any) => {
      toast(err.message || "Failed to check out", "error");
    },
  });

  // 3. Start Break (pauses active task session)
  const startBreakMutation = useMutation({
    mutationFn: (sessionId: string) =>
      api.post("/api/v1/attendance/break-start", { sessionId }),
    onSuccess: () => {
      invalidate();
      toast("Break started. Active task timer paused.", "warning");
    },
    onError: (err: any) => {
      toast(err.message || "Failed to start break", "error");
    },
  });

  // 4. End Break (returns to workday, does NOT auto-resume task)
  const endBreakMutation = useMutation({
    mutationFn: (sessionId: string) =>
      api.post("/api/v1/attendance/break-end", { sessionId }),
    onSuccess: () => {
      invalidate();
      toast("Welcome back! Select a task to resume work.", "success");
    },
    onError: (err: any) => {
      toast(err.message || "Failed to end break", "error");
    },
  });

  // 5. Interim Departure
  const interimDepartureMutation = useMutation({
    mutationFn: ({ sessionId, note }: { sessionId: string; note?: string }) =>
      api.post("/api/v1/attendance/interim-departure", { sessionId, note }),
    onSuccess: () => {
      invalidate();
      toast("Interim departure recorded. Task timer paused.", "default");
    },
    onError: (err: any) => {
      toast(err.message || "Failed to record interim departure", "error");
    },
  });

  // 6. Start / Resume Task
  const startTaskMutation = useMutation({
    mutationFn: (taskId: string) =>
      api.patch(`/api/v1/tasks/${taskId}`, { status: "in_progress" }),
    onSuccess: () => {
      invalidate();
      toast("Task timer started.", "success");
    },
    onError: (err: any) => {
      toast(err.message || "Failed to start task timer", "error");
    },
  });

  // 7. Pause Task
  const pauseTaskMutation = useMutation({
    mutationFn: (taskId: string) =>
      api.post(`/api/v1/tasks/${taskId}/pause`, {}),
    onSuccess: () => {
      invalidate();
      toast("Task timer paused.", "default");
    },
    onError: (err: any) => {
      toast(err.message || "Failed to pause task timer", "error");
    },
  });

  // 8. Submit Task for Review
  const submitTaskMutation = useMutation({
    mutationFn: (taskId: string) =>
      api.patch(`/api/v1/tasks/${taskId}`, { status: "submitted_for_review" }),
    onSuccess: () => {
      invalidate();
      toast("Task submitted for review. Timer closed.", "success");
    },
    onError: (err: any) => {
      toast(err.message || "Failed to submit task for review", "error");
    },
  });

  // 9. Start Client Revision
  const startRevisionMutation = useMutation({
    mutationFn: (revisionId: string) =>
      api.post(`/api/v1/client-revisions/${revisionId}/start`, {}),
    onSuccess: () => {
      invalidate();
      toast("Client revision timer started.", "success");
    },
    onError: (err: any) => {
      toast(err.message || "Failed to start client revision", "error");
    },
  });

  // 10. Pause Client Revision
  const pauseRevisionMutation = useMutation({
    mutationFn: (revisionId: string) =>
      api.post(`/api/v1/client-revisions/${revisionId}/pause`, {}),
    onSuccess: () => {
      invalidate();
      toast("Client revision timer paused.", "default");
    },
    onError: (err: any) => {
      toast(err.message || "Failed to pause client revision", "error");
    },
  });

  // 11. Submit End-Time Declaration (No-Attendance)
  const declareSessionMutation = useMutation({
    mutationFn: ({
      sessionId,
      declaredEndedAt,
      reason,
    }: {
      sessionId: string;
      declaredEndedAt: string;
      reason: string;
    }) =>
      api.post(`/api/v1/work-sessions/${sessionId}/declare`, {
        declaredEndedAt,
        reason,
      }),
    onSuccess: () => {
      invalidate();
      toast("Declaration submitted for review.", "success");
    },
    onError: (err: any) => {
      toast(err.message || "Failed to submit declaration", "error");
    },
  });

  return {
    checkIn: checkInMutation.mutate,
    isCheckingIn: checkInMutation.isPending,
    checkOut: checkOutMutation.mutate,
    isCheckingOut: checkOutMutation.isPending,
    startBreak: startBreakMutation.mutate,
    isStartingBreak: startBreakMutation.isPending,
    endBreak: endBreakMutation.mutate,
    isEndingBreak: endBreakMutation.isPending,
    interimDeparture: interimDepartureMutation.mutate,
    isInterimDeparting: interimDepartureMutation.isPending,
    startTask: startTaskMutation.mutate,
    isStartingTask: startTaskMutation.isPending,
    pauseTask: pauseTaskMutation.mutate,
    isPausingTask: pauseTaskMutation.isPending,
    submitTask: submitTaskMutation.mutate,
    isSubmittingTask: submitTaskMutation.isPending,
    startRevision: startRevisionMutation.mutate,
    isStartingRevision: startRevisionMutation.isPending,
    pauseRevision: pauseRevisionMutation.mutate,
    isPausingRevision: pauseRevisionMutation.isPending,
    declareSession: declareSessionMutation.mutate,
    isDeclaringSession: declareSessionMutation.isPending,
  };
}
