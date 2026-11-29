import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { DashboardSummary } from "@/services/dashboard.service";

export type { DashboardSummary };

/** Dashboard numbers for the signed-in role (server computed). One query, refreshed at most once a minute, no refetch on focus. */
export function useDashboardSummary(firmId: string) {
  return useQuery({
    queryKey: ["dashboard-summary", firmId] as const,
    queryFn: () => api.get<DashboardSummary>("/api/v1/dashboard/summary"),
    enabled: !!firmId,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
}
