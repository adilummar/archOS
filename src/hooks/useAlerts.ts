/**
 * Alert Centre data (step 1 API: src/services/alert.service.ts). Alerts are computed on the server from live data, so the
 * hooks simply refetch; every mutation that changes tasks, projects, staff, attendance or events also invalidates "alerts"
 * (src/lib/query-invalidation.ts).
 */
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { AlertCentre, AlertRulesResult, ProjectInactivityLimit } from "@/services/alert.service";

export type { AlertCentre, AlertView, AlertRuleView, AlertRulesResult, ProjectInactivityLimit, UpcomingItem } from "@/services/alert.service";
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
    queryFn: () => api.get<AlertRulesResult>("/api/v1/alerts/rules"),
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

export interface AlertRulePatch { key: string; enabled?: boolean; days?: number; threshold?: number; severity?: string; sentTo?: string[] }

/** Admin: save changed rules. Alerts are recomputed with the new rules on the next read. */
export function useSaveAlertRules() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (rules: AlertRulePatch[]) => api.put<AlertRulesResult>("/api/v1/alerts/rules", { rules }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["alerts"] }); },
  });
}

/** Admin: a project's own inactivity limit (null = the firm default). */
export function useSetProjectInactiveDays() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { projectId: string; days: number | null }) => api.put<ProjectInactivityLimit>("/api/v1/alerts/project-limit", body),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["alerts"] }); },
  });
}
