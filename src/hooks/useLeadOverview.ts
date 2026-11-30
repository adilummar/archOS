import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { LeadOverview } from "@/services/lead-overview.service";

export type { LeadOverview };

/** Team Lead "My Desk" numbers (server computed). Only enabled for Team Leads; refreshed at most every 30 s, no refetch on focus. */
export function useLeadOverview(firmId: string, enabled = true) {
  return useQuery({
    queryKey: ["lead-overview", firmId] as const,
    queryFn: () => api.get<LeadOverview>("/api/v1/lead/overview"),
    enabled: enabled && !!firmId,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
}
