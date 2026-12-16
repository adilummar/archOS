import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { MyPerformance } from "@/services/me-work.service";
import type { DoneQuery } from "./useMyDoneWork";

export type { MyPerformance };

/** The caller's own on-time % and rework for a period (Me page). Only call when the firm has MY_PERFORMANCE. */
export function useMyPerformance(firmId: string, q: DoneQuery, enabled = true) {
  const qs = "preset" in q ? `preset=${q.preset}` : `from=${encodeURIComponent(q.from)}&to=${encodeURIComponent(q.to)}`;
  return useQuery({
    // Root "me-work" so whatever refreshes the Done list refreshes these numbers too.
    queryKey: ["me-work", firmId, "performance", qs] as const,
    queryFn: () => api.get<MyPerformance>(`/api/v1/me/performance?${qs}`),
    enabled: enabled && !!firmId,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
}
