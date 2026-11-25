import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { FirmCalendar } from "@/lib/working-days";

export interface FirmHolidayItem {
  id: string;
  firmId: string;
  name: string;
  date: string;
  isRecurring: boolean;
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HolidaysResponse {
  holidays: FirmHolidayItem[];
  calendar: FirmCalendar;
}

export interface ReconcilePreviewResponse {
  totalAffected: number;
  atRiskCount: number;
  items: Array<{
    taskId: string;
    title: string;
    projectId: string;
    projectName: string;
    stageId?: string | null;
    stageName?: string | null;
    oldDueDate: string;
    newDueDate: string;
    nonWorkingReason: string;
    isAtRisk: boolean;
    riskReason?: string;
  }>;
}

export const holidayKeys = {
  all: (firmId: string) => ["holidays", firmId] as const,
  list: (firmId: string, year?: number) => ["holidays", firmId, year] as const,
  reconcilePreview: (firmId: string) => ["holidays", firmId, "reconcile-preview"] as const,
};

export function useHolidays(firmId: string, year?: number) {
  const qs = year ? `?year=${year}` : "";
  return useQuery({
    queryKey: holidayKeys.list(firmId, year),
    queryFn: () => api.get<HolidaysResponse>(`/api/v1/holidays${qs}`),
    enabled: !!firmId,
  });
}

export function useReconcilePreview(firmId: string, enabled = true) {
  return useQuery({
    queryKey: holidayKeys.reconcilePreview(firmId),
    queryFn: () => api.get<ReconcilePreviewResponse>("/api/v1/holidays/reconcile"),
    enabled: !!firmId && enabled,
  });
}

export function useHolidayMutations(firmId: string) {
  const queryClient = useQueryClient();

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: holidayKeys.all(firmId) });
    queryClient.invalidateQueries({ queryKey: ["tasks", firmId] });
    queryClient.invalidateQueries({ queryKey: ["projects", firmId] });
  };

  return {
    createHoliday: useMutation({
      mutationFn: (data: { name: string; date: string; isRecurring?: boolean; description?: string }) =>
        api.post<FirmHolidayItem>("/api/v1/holidays", data),
      onSuccess: invalidate,
    }),
    updateHoliday: useMutation({
      mutationFn: ({
        id,
        ...data
      }: {
        id: string;
        name?: string;
        date?: string;
        isRecurring?: boolean;
        description?: string;
      }) => api.put<FirmHolidayItem>(`/api/v1/holidays/${id}`, data),
      onSuccess: invalidate,
    }),
    deleteHoliday: useMutation({
      mutationFn: (id: string) => api.delete<{ success: boolean }>(`/api/v1/holidays/${id}`),
      onSuccess: invalidate,
    }),
    reconcileDeadlines: useMutation({
      mutationFn: () => api.post<any>("/api/v1/holidays/reconcile", {}),
      onSuccess: invalidate,
    }),
  };
}
