import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api-client";
import { invalidateProjectData } from "@/lib/query-invalidation";
import type { LeadDetail, LeadList } from "@/services/lead.service";
import type { ClientDetail, ClientListItem, ClientRecord } from "@/services/client.service";

/** Leads and the client directory. Who sees what is decided on the server; these hooks only transport. */
export type { LeadDetail, LeadList, LeadRecord } from "@/services/lead.service";
export type { ClientDetail, ClientListItem, ClientRecord } from "@/services/client.service";

/** The server found an existing client with the same phone, email or GSTIN; sending `allowDuplicate` saves anyway. */
export const isDuplicateClient = (e: unknown): boolean => e instanceof ApiError && e.data?.code === "DUPLICATE_CLIENT";

export const useLeads = (firmId: string) =>
  useQuery({ queryKey: ["leads", firmId], queryFn: () => api.get<LeadList>("/api/v1/leads"), enabled: !!firmId });
export const useLead = (id: string | null) =>
  useQuery({ queryKey: ["lead", id], queryFn: () => api.get<LeadDetail>(`/api/v1/leads/${id}`), enabled: !!id });

export function useLeadActions(firmId: string) {
  const qc = useQueryClient();
  const refresh = () => {
    for (const root of ["leads", "alerts"]) qc.invalidateQueries({ queryKey: [root] });
  };
  const changed = (lead: LeadDetail) => { qc.setQueryData(["lead", lead.id], lead); refresh(); };
  const save = useMutation({
    mutationFn: ({ id, ...data }: { id?: string } & Record<string, unknown>) => (id ? api.patch<LeadDetail>(`/api/v1/leads/${id}`, data) : api.post<LeadDetail>("/api/v1/leads", data)),
    onSuccess: changed,
  });
  const post = useMutation({
    mutationFn: ({ id, action, ...data }: { id: string; action: "stage" | "notes" | "client" } & Record<string, unknown>) => api.post<LeadDetail>(`/api/v1/leads/${id}/${action}`, data),
    onSuccess: (lead, { action }) => {
      changed(lead);
      if (action === "client") { qc.invalidateQueries({ queryKey: ["client-options", firmId] }); qc.invalidateQueries({ queryKey: ["clients"] }); }
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/api/v1/leads/${id}`),
    onSuccess: (_r, id) => { qc.removeQueries({ queryKey: ["lead", id] }); refresh(); },
  });
  return { save, post, remove };
}

export const useClients = (firmId: string) =>
  useQuery({ queryKey: ["clients", firmId], queryFn: () => api.get<ClientListItem[]>("/api/v1/clients/directory"), enabled: !!firmId });
export const useClient = (id: string | null) =>
  useQuery({ queryKey: ["clients", "one", id], queryFn: () => api.get<ClientDetail>(`/api/v1/clients/${id}`), enabled: !!id });

export function useClientActions() {
  const qc = useQueryClient();
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["clients"] });
    qc.invalidateQueries({ queryKey: ["client-options"] });
    invalidateProjectData(qc); // projects show their client
  };
  const save = useMutation({
    mutationFn: ({ id, ...data }: { id?: string } & Record<string, unknown>) =>
      id ? api.patch<ClientRecord>(`/api/v1/clients/${id}`, data) : api.post<ClientRecord>("/api/v1/clients/directory", data),
    onSuccess: refresh,
  });
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/api/v1/clients/${id}`), onSuccess: refresh });
  return { save, remove };
}
