import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { Outstanding, Statement } from "@/services/collections.service";
import type { Channel } from "@/lib/collections";

/** Who owes what, statements and reminders (step 3c). Who may see them is decided on the server; these hooks only transport. */
export type { OwedClient, OwedInvoice, Outstanding, Reminded, Statement } from "@/services/collections.service";

export const useOutstanding = () => useQuery({ queryKey: ["invoices", "outstanding"], queryFn: () => api.get<Outstanding>("/api/v1/collections") });

export const useStatement = (q: { client: string; from: string; to: string; projectId: string }) =>
  useQuery({
    queryKey: ["invoices", "statement", q],
    queryFn: () => api.get<Statement>("/api/v1/collections/statement", Object.fromEntries(Object.entries(q).filter(([, v]) => v))),
    enabled: !!q.client,
  });

/** Under the "invoices" key, so the lists, the invoice page and who owes what all refresh. */
export function useRecordReminder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { invoiceIds: string[]; channel: Channel }) => api.post<{ sentOn: string; count: number }>("/api/v1/collections/reminders", v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["invoices"] }),
  });
}
