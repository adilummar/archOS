import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { MyDoneWork, DoneTaskRow } from "@/services/me-work.service";

export type { MyDoneWork, DoneTaskRow };

/** What to ask GET /api/v1/me/work for: a preset period or a custom firm-day range. */
export type DoneQuery = { preset: "week" | "month" } | { from: string; to: string };

/** The caller's own finished tasks in a period (Me page, My Work tab). Server computed; own tasks only. */
export function useMyDoneWork(firmId: string, q: DoneQuery, enabled = true) {
  const qs = "preset" in q ? `preset=${q.preset}` : `from=${encodeURIComponent(q.from)}&to=${encodeURIComponent(q.to)}`;
  return useQuery({
    queryKey: ["me-work", firmId, qs] as const,
    queryFn: () => api.get<MyDoneWork>(`/api/v1/me/work?${qs}`),
    enabled: enabled && !!firmId,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
}
