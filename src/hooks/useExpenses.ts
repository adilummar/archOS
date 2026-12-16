import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { ExpenseList, ExpenseRow, FirmMonth, ProjectCosts } from "@/services/expense.service";

/** Expenses, consultant payments, fixed costs and project profit (step 5). Who sees what is decided on the server; these hooks only transport. */
export type { ExpenseList, ExpenseRow, FirmMonth, ProjectCosts } from "@/services/expense.service";

/** An approved expense to charge shows in invoice drafts, and every cost counts in the project and month figures. */
const refresh = (qc: QueryClient) => { for (const root of ["expenses", "project-costs", "firm-costs", "invoices"]) qc.invalidateQueries({ queryKey: [root] }); };

export const useExpenses = () => useQuery({ queryKey: ["expenses", "list"], queryFn: () => api.get<ExpenseList>("/api/v1/expenses") });

export function useExpenseAction() {
  const qc = useQueryClient();
  const done = () => refresh(qc);
  return {
    create: useMutation({ mutationFn: (data: Record<string, unknown>) => api.post<ExpenseRow>("/api/v1/expenses", data), onSuccess: done }),
    update: useMutation({ mutationFn: ({ id, ...data }: Record<string, unknown> & { id: string }) => api.put<ExpenseRow>(`/api/v1/expenses/${id}`, data), onSuccess: done }),
    remove: useMutation({ mutationFn: (id: string) => api.delete(`/api/v1/expenses/${id}`), onSuccess: done }),
    review: useMutation({ mutationFn: ({ id, ...data }: { id: string; approve: boolean; reason?: string }) => api.post<ExpenseRow>(`/api/v1/expenses/${id}/review`, data), onSuccess: done }),
    payBack: useMutation({ mutationFn: ({ id, ...data }: { id: string; paidBackOn: string; note: string }) => api.post<ExpenseRow>(`/api/v1/expenses/${id}/pay-back`, data), onSuccess: done }),
  };
}

export const useProjectCosts = (projectId: string) =>
  useQuery({ queryKey: ["project-costs", projectId], queryFn: () => api.get<ProjectCosts>(`/api/v1/projects/${projectId}/costs`), enabled: !!projectId });

export function useConsultantPaymentAction(projectId: string) {
  const qc = useQueryClient();
  const done = () => refresh(qc);
  return {
    add: useMutation({ mutationFn: (data: Record<string, unknown>) => api.post(`/api/v1/projects/${projectId}/consultant-payments`, data), onSuccess: done }),
    remove: useMutation({ mutationFn: (id: string) => api.delete(`/api/v1/projects/${projectId}/consultant-payments/${id}`), onSuccess: done }),
  };
}

export const useFirmMonth = (month: string) =>
  useQuery({ queryKey: ["firm-costs", month], queryFn: () => api.get<FirmMonth>(`/api/v1/firm-costs${month ? `?month=${month}` : ""}`) });

export function useFirmCostAction() {
  const qc = useQueryClient();
  const done = () => refresh(qc);
  return {
    add: useMutation({ mutationFn: (data: Record<string, unknown>) => api.post("/api/v1/firm-costs", data), onSuccess: done }),
    remove: useMutation({ mutationFn: (id: string) => api.delete(`/api/v1/firm-costs/${id}`), onSuccess: done }),
  };
}
