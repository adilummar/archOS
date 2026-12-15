import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { CreditNoteView, ReceiptPrepare, ReceiptsOverview, ReceiptView, TdsYear } from "@/services/receipt.service";

/** Money received, TDS, advances and credit notes (step 3b). Who may see them is decided on the server; these hooks only transport. */
export type { CreditNoteView, ReceiptListRow, ReceiptPrepare, ReceiptsOverview, ReceiptView, TdsYear } from "@/services/receipt.service";

/** Money received changes what invoices, the payment schedule and Finance show. */
const refresh = (qc: QueryClient) => {
  qc.invalidateQueries({ queryKey: ["receipts"] });
  qc.invalidateQueries({ queryKey: ["invoices"] });
  qc.invalidateQueries({ queryKey: ["payments"] });
};

export const useReceipts = (projectId?: string) =>
  useQuery({ queryKey: ["receipts", "list", projectId ?? "all"], queryFn: () => api.get<ReceiptsOverview>("/api/v1/receipts", projectId ? { projectId } : undefined) });
export const useReceipt = (id: string) =>
  useQuery({ queryKey: ["receipts", "one", id], queryFn: () => api.get<ReceiptView>(`/api/v1/receipts/${id}`), enabled: !!id });
export const useReceiptPrepare = (projectId: string) =>
  useQuery({ queryKey: ["receipts", "prepare", projectId], queryFn: () => api.get<ReceiptPrepare>("/api/v1/receipts/prepare", { projectId }), enabled: !!projectId });
export const useTdsYear = (fy: string) =>
  useQuery({ queryKey: ["receipts", "tds", fy || "current"], queryFn: () => api.get<TdsYear>("/api/v1/receipts/tds", fy ? { fy } : undefined) });
export const useCreditNote = (id: string) =>
  useQuery({ queryKey: ["receipts", "credit-note", id], queryFn: () => api.get<CreditNoteView>(`/api/v1/credit-notes/${id}`), enabled: !!id });

export function useCreateReceipt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => api.post<ReceiptView>("/api/v1/receipts", data),
    onSuccess: (r) => { qc.setQueryData(["receipts", "one", r.id], r); refresh(qc); },
  });
}

export function useReceiptAction(id: string) {
  const qc = useQueryClient();
  const done = (r: ReceiptView) => { qc.setQueryData(["receipts", "one", id], r); refresh(qc); };
  return {
    cancel: useMutation({ mutationFn: (reason: string) => api.post<ReceiptView>(`/api/v1/receipts/${id}/cancel`, { reason }), onSuccess: done }),
    certificate: useMutation({ mutationFn: (received: boolean) => api.put<ReceiptView>(`/api/v1/receipts/${id}/tds-certificate`, { received }), onSuccess: done }),
  };
}

/** For the TDS list: tick a certificate of any receipt. */
export function useTdsCertificate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; received: boolean }) => api.put<ReceiptView>(`/api/v1/receipts/${v.id}/tds-certificate`, { received: v.received }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["receipts"] }),
  });
}

export function useInvoiceMoney(invoiceId: string) {
  const qc = useQueryClient();
  return {
    useAdvance: useMutation({ mutationFn: () => api.post<{ used: number }>(`/api/v1/invoices/${invoiceId}/use-advance`, {}), onSuccess: () => refresh(qc) }),
    creditNote: useMutation({
      mutationFn: (data: { noteDate: string; taxable: number; reason: string }) => api.post<CreditNoteView>(`/api/v1/invoices/${invoiceId}/credit-notes`, data),
      onSuccess: () => refresh(qc),
    }),
  };
}
