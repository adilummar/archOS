import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { MyAttendanceMonth, MyCorrectionRow } from "@/services/me-attendance.service";
import type { AttendanceDay, DayState } from "@/lib/attendance-day";

export type { MyAttendanceMonth, MyCorrectionRow, AttendanceDay, DayState };

/** The caller's own attendance month (Me page, My Attendance tab). Root "me-attendance" is refreshed with leave / holiday changes. */
export function useMyAttendanceMonth(firmId: string, month: string | null, enabled = true) {
  return useQuery({
    queryKey: ["me-attendance", firmId, month ?? "current"] as const,
    queryFn: () => api.get<MyAttendanceMonth>(`/api/v1/me/attendance${month ? `?month=${encodeURIComponent(month)}` : ""}`),
    enabled: enabled && !!firmId,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
}
