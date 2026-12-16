import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { ProjectVos, VoList, VoView } from "@/services/variation-order.service";

/** Extra work (step 6). Who sees what is decided on the server; these hooks only transport. */
export type { ProjectVos, TeamVo, VoList, VoRow, VoView } from "@/services/variation-order.service";

/** Approval changes the fee, the schedule and the project's end date. */
const refresh = (qc: QueryClient) => {
  for (const root of ["variation-orders", "payments", "project-costs", "invoices", "projects", "project"]) qc.invalidateQueries({ queryKey: [root] });
};

export const useVariationOrders = () => useQuery({ queryKey: ["variation-orders", "list"], queryFn: () => api.get<VoList>("/api/v1/variation-orders") });
export const useVariationOrder = (id: string) =>
  useQuery({ queryKey: ["variation-orders", "one", id], queryFn: () => api.get<VoView>(`/api/v1/variation-orders/${id}`), enabled: !!id });
export const useProjectVariationOrders = (projectId: string, enabled = true) =>
  useQuery({ queryKey: ["variation-orders", "project", projectId], queryFn: () => api.get<ProjectVos>(`/api/v1/projects/${projectId}/variation-orders`), enabled: enabled && !!projectId });

export function useCreateVariationOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (projectId: string) => api.post<VoView>("/api/v1/variation-orders", { projectId }),
    onSuccess: (v) => { qc.setQueryData(["variation-orders", "one", v.id], v); refresh(qc); },
  });
}

export function useVariationOrderAction(id: string) {
  const qc = useQueryClient();
  const done = (v: VoView) => { qc.setQueryData(["variation-orders", "one", id], v); refresh(qc); };
  return {
    save: useMutation({ mutationFn: (data: Record<string, unknown>) => api.put<VoView>(`/api/v1/variation-orders/${id}`, data), onSuccess: done }),
    send: useMutation({ mutationFn: () => api.post<VoView>(`/api/v1/variation-orders/${id}/send`, {}), onSuccess: done }),
    decide: useMutation({ mutationFn: (data: Record<string, unknown>) => api.post<VoView>(`/api/v1/variation-orders/${id}/decide`, data), onSuccess: done }),
    withdraw: useMutation({ mutationFn: (reason: string) => api.post<VoView>(`/api/v1/variation-orders/${id}/withdraw`, { reason }), onSuccess: done }),
    remove: useMutation({ mutationFn: () => api.delete(`/api/v1/variation-orders/${id}`), onSuccess: () => refresh(qc) }),
  };
}
