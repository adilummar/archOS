import { useEffect, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';

export const attendanceKeys = {
  all: (firmId: string) => ['attendance', firmId] as const,
  mine: (firmId: string, userId: string) => ['attendance', firmId, userId] as const,
  history: (firmId: string, userId: string) => ['attendance-history', firmId, userId] as const,
  breakdown: (sessionId: string) => ['attendance-breakdown', sessionId] as const,
  preview: (sessionId: string) => ['attendance-preview', sessionId] as const,
  weekly: (firmId: string) => ['attendance-weekly', firmId] as const,
  missedCheckouts: (firmId: string) => ['missed-checkouts', firmId] as const,
};

export function useWeeklyAttendance(firmId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: attendanceKeys.weekly(firmId),
    queryFn: () => api.get<any[]>('/api/v1/attendance/weekly'),
    enabled: (options?.enabled ?? true) && !!firmId,
  });
}

export function useMyAttendance(firmId: string, userId: string) {
  return useQuery({
    queryKey: attendanceKeys.mine(firmId, userId),
    queryFn: () => api.get<any>(`/api/v1/attendance?firmId=${firmId}&userId=${userId}`),
    enabled: !!firmId && !!userId,
  });
}

export function useAttendanceHistory(firmId: string, userId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: attendanceKeys.history(firmId, userId),
    queryFn: () => api.get<any[]>(`/api/v1/attendance/history?firmId=${firmId}&userId=${userId}`),
    enabled: (options?.enabled ?? true) && !!firmId && !!userId,
  });
}

export function useTaskTimeBreakdown(sessionId: string) {
  return useQuery({
    queryKey: attendanceKeys.breakdown(sessionId),
    queryFn: () => api.get<any>(`/api/v1/attendance/breakdown?sessionId=${sessionId}`),
    enabled: !!sessionId,
  });
}

export function useCheckoutPreview(sessionId: string, enabled = true) {
  return useQuery({
    queryKey: attendanceKeys.preview(sessionId),
    queryFn: () => api.get<any>(`/api/v1/attendance/checkout-preview?sessionId=${sessionId}`),
    enabled: !!sessionId && enabled,
  });
}

export function useMissedCheckouts(firmId: string, isPrivileged = false) {
  return useQuery({
    queryKey: attendanceKeys.missedCheckouts(firmId),
    // Perf audit C5.2: the tab only needs the slim rows (no nested intervals/segments/breaks).
    queryFn: () => api.get<any[]>('/api/v1/attendance/missed-checkouts', { view: 'list' }),
    enabled: !!firmId && isPrivileged,
  });
}

/**
 * Perf audit C5.3: fires the explicit missed-checkout sweep ONCE per page load for admins / team leads (the GET that
 * lists missed checkouts no longer writes). Fire-and-forget; the list already shows unflagged stale sessions as
 * missed, so nothing waits for it. The list is refetched only if the sweep actually changed rows.
 */
export function useSweepMissedCheckouts(firmId: string, enabled: boolean) {
  const queryClient = useQueryClient();
  const firedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!enabled || !firmId || firedFor.current === firmId) return;
    firedFor.current = firmId;
    api
      .post<{ sessions: number }>('/api/v1/attendance/missed-checkouts/sweep', {})
      .then((r) => {
        if (r?.sessions > 0) queryClient.invalidateQueries({ queryKey: attendanceKeys.missedCheckouts(firmId) });
      })
      .catch(() => {
        /* best effort: the list works without it and the next page load retries */
      });
  }, [enabled, firmId, queryClient]);
}

export function useAttendanceMutations(firmId: string, userId: string) {
  const queryClient = useQueryClient();
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: attendanceKeys.mine(firmId, userId) });
    queryClient.invalidateQueries({ queryKey: attendanceKeys.history(firmId, userId) });
    queryClient.invalidateQueries({ queryKey: ['attendance-breakdown'] });
    queryClient.invalidateQueries({ queryKey: ['tasks'] });
    queryClient.invalidateQueries({ queryKey: attendanceKeys.weekly(firmId) });
    queryClient.invalidateQueries({ queryKey: ['staff', firmId] });
    queryClient.invalidateQueries({ queryKey: attendanceKeys.missedCheckouts(firmId) });
  };

  return {
    checkIn: useMutation({
      mutationFn: (data: any) => api.post<any>(`/api/v1/attendance/check-in?firmId=${firmId}`, data),
      onSuccess: invalidate,
    }),
    checkOut: useMutation({
      mutationFn: ({ sessionId, note }: { sessionId: string; note?: string }) =>
        api.post<any>(`/api/v1/attendance/check-out?firmId=${firmId}`, { sessionId, note }),
      onSuccess: invalidate,
    }),
    interimDeparture: useMutation({
      mutationFn: ({ sessionId, note }: { sessionId: string; note?: string }) =>
        api.post<any>(`/api/v1/attendance/interim-departure?firmId=${firmId}`, { sessionId, note }),
      onSuccess: invalidate,
    }),
    startBreak: useMutation({
      mutationFn: ({ sessionId, type }: { sessionId: string, type: string }) =>
        api.post<any>(`/api/v1/attendance/break-start?firmId=${firmId}`, { sessionId, type }),
      onSuccess: invalidate,
    }),
    endBreak: useMutation({
      mutationFn: ({
        sessionId,
        replacementTaskId,
        replacementProjectId
      }: {
        sessionId: string;
        replacementTaskId?: string;
        replacementProjectId?: string;
      }) =>
        api.post<any>(`/api/v1/attendance/break-end?firmId=${firmId}`, {
          sessionId,
          replacementTaskId,
          replacementProjectId
        }),
      onSuccess: invalidate,
    }),
    switchTask: useMutation({
      mutationFn: (data: { projectId: string; taskId: string }) =>
        api.post<any>(`/api/v1/attendance/switch?firmId=${firmId}`, data),
      onSuccess: invalidate,
    }),
    stopCounting: useMutation({
      mutationFn: () =>
        api.post<any>(`/api/v1/attendance/stop-counting?firmId=${firmId}`, {}),
      onSuccess: invalidate,
    }),
    resolveMissedCheckout: useMutation({
      mutationFn: (data: {
        sessionId: string;
        resolutionType: 'OFFICE_HOURS' | 'LAST_ACTIVITY' | 'CUSTOM';
        customCheckoutTime?: string;
        resolutionNote: string;
      }) => api.post<any>('/api/v1/attendance/missed-checkouts', data),
      onSuccess: invalidate,
    }),
  };
}
