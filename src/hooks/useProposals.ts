import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { ProposalList, ProposalSettingsView, ProposalView } from "@/services/proposal.service";

/** Proposals (step 4). Who may see them is decided on the server; these hooks only transport. */
export type { LeadProposalNote, ProposalList, ProposalRow, ProposalSettingsView, ProposalView } from "@/services/proposal.service";

/** Sending or accepting a proposal moves the lead on, and the lead shows its proposals. */
const refresh = (qc: QueryClient) => { for (const root of ["proposals", "leads", "lead"]) qc.invalidateQueries({ queryKey: [root] }); };

export const useProposals = (enabled = true) =>
  useQuery({ queryKey: ["proposals", "list"], queryFn: () => api.get<ProposalList>("/api/v1/proposals"), enabled });
export const useProposal = (id: string) =>
  useQuery({ queryKey: ["proposals", "one", id], queryFn: () => api.get<ProposalView>(`/api/v1/proposals/${id}`), enabled: !!id });
export const useProposalSettings = (enabled = true) =>
  useQuery({ queryKey: ["proposals", "settings"], queryFn: () => api.get<ProposalSettingsView>("/api/v1/proposal-settings"), enabled });

export function useSaveProposalSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => api.put<ProposalSettingsView>("/api/v1/proposal-settings", data),
    onSuccess: (v) => qc.setQueryData(["proposals", "settings"], v),
  });
}

export function useCreateProposal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (leadId: string) => api.post<ProposalView>("/api/v1/proposals", { leadId }),
    onSuccess: (p) => { qc.setQueryData(["proposals", "one", p.id], p); refresh(qc); },
  });
}

/** Save, send, revise and accept answer with a proposal (revise: the new draft). */
export function useProposalAction(id: string) {
  const qc = useQueryClient();
  const done = (p: ProposalView) => { qc.setQueryData(["proposals", "one", p.id], p); refresh(qc); };
  return {
    save: useMutation({ mutationFn: (data: Record<string, unknown>) => api.put<ProposalView>(`/api/v1/proposals/${id}`, data), onSuccess: done }),
    send: useMutation({ mutationFn: () => api.post<ProposalView>(`/api/v1/proposals/${id}/send`, {}), onSuccess: done }),
    revise: useMutation({ mutationFn: () => api.post<ProposalView>(`/api/v1/proposals/${id}/revise`, {}), onSuccess: done }),
    accept: useMutation({ mutationFn: (body: { acceptedOn: string; how: string; note: string }) => api.post<ProposalView>(`/api/v1/proposals/${id}/accept`, body), onSuccess: done }),
    remove: useMutation({ mutationFn: () => api.delete<{ ok: true }>(`/api/v1/proposals/${id}`), onSuccess: () => { qc.removeQueries({ queryKey: ["proposals", "one", id] }); refresh(qc); } }),
  };
}
