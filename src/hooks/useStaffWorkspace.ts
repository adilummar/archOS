import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import { invalidateAttendanceData } from "@/lib/query-invalidation";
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
  /** Lateness of today's first check-in (null = not recorded: not checked in yet, legacy row, or firm without Attendance). */
  late?: WorkdayLate | null;
}

export type LateStatus = "on_time" | "late" | "not_applicable";
export interface WorkdayLate {
  status: LateStatus;
  minutes: number;
  /** Only for not_applicable. */
  reason: "weekend" | "holiday" | "approved_leave" | null;
}

/** Response of POST /api/v1/attendance/check-in (the attendance session plus what was started). */
export interface CheckInResult {
  id: string;
  checkInTime: string;
  lateStatus: LateStatus | null;
  lateMinutes: number | null;
  lateReason: WorkdayLate["reason"];
  startedTask: { taskId: string; taskTitle: string; projectId: string; projectName: string | null } | null;
}

const LATE_REASON_LABEL: Record<string, string> = { weekend: "weekly off", holiday: "holiday", approved_leave: "approved leave" };

/** One-line text for a late status ("On time", "Late by 12 min", "Not counted (holiday)"); null when nothing was recorded. */
export function describeLate(late: { status: LateStatus; minutes: number; reason: string | null } | null | undefined): string | null {
  if (!late) return null;
  if (late.status === "on_time") return "On time";
  if (late.status === "late") return `Late by ${late.minutes} min`;
  return `Lateness not counted (${LATE_REASON_LABEL[late.reason ?? ""] ?? "non-working day"})`;
}

function describeCheckIn(res: CheckInResult | undefined): string {
  const late = res?.lateStatus ? describeLate({ status: res.lateStatus, minutes: res.lateMinutes ?? 0, reason: res.lateReason }) : null;
  const parts = ["Checked in. Workday timer started."];
  if (late) parts.push(late + ".");
  if (res?.startedTask) parts.push(`Working on ${res.startedTask.taskTitle}${res.startedTask.projectName ? ` (${res.startedTask.projectName})` : ""}.`);
  return parts.join(" ");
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

  // Check-in/out, breaks and task/revision timers: the old list missed weekly attendance, task drawers,
  // work-time totals, the dashboard and the lead overview.
  const invalidate = () => invalidateAttendanceData(queryClient);

  // 1. Workday check-in. With a taskId the server starts that task in the SAME transaction (project derived server-side;
  //    all-or-nothing). Without one it starts the workday only.
  const checkInMutation = useMutation({
    mutationFn: (data?: { taskId?: string }) =>
      api.post<CheckInResult>("/api/v1/attendance/check-in", data?.taskId ? { taskId: data.taskId } : {}),
    onSuccess: (res) => {
      invalidate();
      toast(describeCheckIn(res), res?.lateStatus === "late" ? "warning" : "success");
    },
    onError: (err: any, vars) => {
      // A second click / second tab loses the race harmlessly: the workday IS started, just refresh.
      if (err?.data?.code === "ALREADY_CHECKED_IN") {
        invalidate();
        return;
      }
      invalidate();
      // With a task chosen, the picker shows the reason inline next to the "Check in without a task" fallback.
      if (!vars?.taskId) toast(err.message || "Failed to check in", "error");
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
    /** Resolves on success, rejects with the server error (callers keep the picker open and show it). */
    checkInAsync: checkInMutation.mutateAsync,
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
