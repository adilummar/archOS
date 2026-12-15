import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import { invalidateCalendarData } from "@/lib/query-invalidation";
import type { FirmSettingsData, UpdateFirmSettingsInput } from "@/services/settings.service";

export const settingsKeys = {
  all: (firmId: string) => ["settings", firmId] as const,
};

export function useFirmSettings(firmId: string) {
  return useQuery({
    queryKey: settingsKeys.all(firmId),
    queryFn: () => api.get<FirmSettingsData>("/api/v1/settings"),
    enabled: !!firmId,
  });
}

export function useUpdateFirmSettings(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: UpdateFirmSettingsInput) =>
      api.patch<FirmSettingsData>("/api/v1/settings", data),
    onSuccess: (updated) => {
      queryClient.setQueryData(settingsKeys.all(firmId), updated);
      // Working days / hours / timezone feed due dates, lateness and the dashboards.
      invalidateCalendarData(queryClient);
    },
  });
}
