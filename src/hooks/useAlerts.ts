/**
 * Alert Centre data (step 1 API: src/services/alert.service.ts). Alerts are computed on the server from live data, so the
 * hooks simply refetch; every mutation that changes tasks, projects, staff, attendance or events also invalidates "alerts"
 * (src/lib/query-invalidation.ts).
 */
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { AlertCentre, AlertRuleView } from "@/services/alert.service";

export type { AlertCentre, AlertView, AlertRuleView, UpcomingItem } from "@/services/alert.service";
export type { PersonLoad, ActivityItem, AlertArea, AlertSeverity, AlertRuleKey } from "@/lib/alerts";

const REFRESH_MS = 60_000;

export function useAlertCentre(firmId: string, enabled = true) {
  return useQuery({
    queryKey: ["alerts", "centre", firmId] as const,
    queryFn: () => api.get<AlertCentre>("/api/v1/alerts"),
    enabled: enabled && !!firmId,
    refetchOnWindowFocus: true,
    refetchInterval: REFRESH_MS,
    retry: false,
  });
}

/** Header bell: unread alerts addressed to me. */
export function useAlertCount(firmId: string, enabled = true) {
  return useQuery({
    queryKey: ["alerts", "count", firmId] as const,
    queryFn: () => api.get<{ unread: number }>("/api/v1/alerts/count"),
    enabled: enabled && !!firmId,
    refetchOnWindowFocus: true,
    refetchInterval: REFRESH_MS,
    retry: false,
  });
}

export function useAlertRules(firmId: string, enabled = true) {
  return useQuery({
    queryKey: ["alerts", "rules", firmId] as const,
    queryFn: () => api.get<{ rules: AlertRuleView[]; canEdit: boolean }>("/api/v1/alerts/rules"),
    enabled: enabled && !!firmId,
    retry: false,
  });
}

export type AlertStateAction = "read" | "unread" | "snooze" | "unsnooze" | "read_all";

/** Read / unread / snooze / unsnooze some alerts, or mark everything visible (optionally one area) read. */
export function useAlertState() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { action: AlertStateAction; keys?: string[]; area?: string }) => api.post<{ updated: number }>("/api/v1/alerts/state", body),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["alerts"] }); },
  });
}
