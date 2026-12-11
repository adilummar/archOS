import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { InvoiceListRow, InvoiceSettingsView, InvoiceView } from "@/services/invoice.service";

/** The firm's invoices (step 3a). Who may see them is decided on the server; these hooks only transport. */
export type { InvoiceListRow, InvoiceSettingsView, InvoiceView } from "@/services/invoice.service";

/** An invoice changes what the payment schedule and Finance show as billed. */
const refresh = (qc: QueryClient) => { qc.invalidateQueries({ queryKey: ["invoices"] }); qc.invalidateQueries({ queryKey: ["payments"] }); };

export const useInvoices = (projectId?: string) =>
  useQuery({ queryKey: ["invoices", "list", projectId ?? "all"], queryFn: () => api.get<InvoiceListRow[]>("/api/v1/invoices", projectId ? { projectId } : undefined) });
export const useInvoice = (id: string) =>
  useQuery({ queryKey: ["invoices", "one", id], queryFn: () => api.get<InvoiceView>(`/api/v1/invoices/${id}`), enabled: !!id });
export const useInvoiceSettings = (enabled = true) =>
  useQuery({ queryKey: ["invoices", "settings"], queryFn: () => api.get<InvoiceSettingsView>("/api/v1/invoice-settings"), enabled });

export function useSaveInvoiceSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => api.put<InvoiceSettingsView>("/api/v1/invoice-settings", data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["invoices"] }),
  });
}

export function useCreateInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { projectId: string; milestoneIds: string[] }) => api.post<InvoiceView>("/api/v1/invoices", data),
    onSuccess: (inv) => { qc.setQueryData(["invoices", "one", inv.id], inv); refresh(qc); },
  });
}

/** Save, issue and cancel all answer with the invoice as it is now. */
export function useInvoiceAction(id: string) {
  const qc = useQueryClient();
  const done = (inv: InvoiceView) => { qc.setQueryData(["invoices", "one", id], inv); refresh(qc); };
  return {
    save: useMutation({ mutationFn: (data: Record<string, unknown>) => api.put<InvoiceView>(`/api/v1/invoices/${id}`, data), onSuccess: done }),
    issue: useMutation({ mutationFn: (version: string) => api.post<InvoiceView>(`/api/v1/invoices/${id}/issue`, { version }), onSuccess: done }),
    cancel: useMutation({ mutationFn: (reason: string) => api.post<InvoiceView>(`/api/v1/invoices/${id}/cancel`, { reason }), onSuccess: done }),
    remove: useMutation({ mutationFn: () => api.delete<{ ok: true }>(`/api/v1/invoices/${id}`), onSuccess: () => { qc.removeQueries({ queryKey: ["invoices", "one", id] }); refresh(qc); } }),
  };
}
