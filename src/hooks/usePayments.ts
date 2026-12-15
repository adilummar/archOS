import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import { invalidateProjectData } from "@/lib/query-invalidation";
import type { PaymentsOverview, ProjectPayments } from "@/services/payment.service";

/** Payment schedules. Who sees amounts is decided on the server; these hooks only transport. */
export type { OverviewPayment, PaymentRow, PaymentsOverview, ProjectPayments } from "@/services/payment.service";

export const useProjectPayments = (projectId: string) =>
  useQuery({ queryKey: ["payments", "project", projectId], queryFn: () => api.get<ProjectPayments>(`/api/v1/projects/${projectId}/payments`), enabled: !!projectId });
export const usePaymentsOverview = (firmId: string) =>
  useQuery({ queryKey: ["payments", "overview", firmId], queryFn: () => api.get<PaymentsOverview>("/api/v1/payments"), enabled: !!firmId });

export function useSavePayments(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => api.put<ProjectPayments>(`/api/v1/projects/${projectId}/payments`, data),
    // The fee is also shown on the project, its card and the edit form.
    onSuccess: (saved) => { qc.setQueryData(["payments", "project", projectId], saved); invalidateProjectData(qc); },
  });
}

/** Mark paid / undo / release a held stage. The project page reloads too: its stages show "Waiting for payment". */
export function usePaymentAction(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ paymentId, ...body }: { paymentId: string; action: "mark_paid" | "unmark_paid" | "release_hold"; on?: string; note?: string; reason?: string }) =>
      api.post<ProjectPayments>(`/api/v1/projects/${projectId}/payments/${paymentId}`, body),
    onSuccess: (saved) => { qc.setQueryData(["payments", "project", projectId], saved); qc.invalidateQueries({ queryKey: ["payments", "overview"] }); invalidateProjectData(qc); },
  });
}
