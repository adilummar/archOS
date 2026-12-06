import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import type { Project, ActivityLog, ProjectStage } from '@/lib/store/types';

export const projectKeys = {
  all: (firmId: string) => ['projects', firmId] as const,
  detail: (firmId: string, projectId: string) => ['projects', firmId, projectId] as const,
  stages: (firmId: string, projectId: string) => ['project-stages', firmId, projectId] as const,
  logs: (firmId: string, projectId: string) => ['project-logs', firmId, projectId] as const,
};

export function useProjects(firmId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: projectKeys.all(firmId),
    queryFn: () => api.get<Project[]>('/api/v1/projects', { firmId }),
    // `enabled: false` still serves already-cached data; it only suppresses the network fetch.
    enabled: (options?.enabled ?? true) && !!firmId,
  });
}

export interface ProjectSetupContext {
  nextCode: string;
  workload: Record<string, number>;
  draft: { data: Record<string, unknown>; updatedAt: string } | null;
}

/** New project form context (next code preview, live-project counts per person, the caller's saved draft). */
export function useProjectSetupContext(firmId: string, enabled = true) {
  return useQuery({
    queryKey: ['project-setup-context', firmId] as const,
    queryFn: () => api.get<ProjectSetupContext>('/api/v1/projects/setup-context', { firmId }),
    enabled: enabled && !!firmId,
    staleTime: 0,
  });
}

export interface ClientOption {
  id: string;
  firmId: string;
  name: string;
  company?: string | null;
}

/** Firm clients for the project client picker. */
export function useClientOptions(firmId: string, enabled = true) {
  return useQuery({
    queryKey: ['client-options', firmId] as const,
    queryFn: () => api.get<ClientOption[]>('/api/v1/clients', { firmId }),
    enabled: enabled && !!firmId,
  });
}

export function useSaveProjectDraft(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => api.put<{ updatedAt: string }>('/api/v1/projects/draft', { data }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['project-setup-context', firmId] }),
  });
}

export function useDeleteProjectDraft(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete<{ ok: boolean }>('/api/v1/projects/draft'),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['project-setup-context', firmId] }),
  });
}

export function useProjectStages(firmId: string, projectId: string) {
  return useQuery({
    queryKey: projectKeys.stages(firmId, projectId),
    queryFn: () => api.get<ProjectStage[]>(`/api/v1/projects/${projectId}/stages`, { firmId }),
    enabled: !!firmId && !!projectId,
  });
}

export function useProject(firmId: string, projectId: string) {
  return useQuery({
    queryKey: projectKeys.detail(firmId, projectId),
    queryFn: () => api.get<Project>(`/api/v1/projects/${projectId}`, { firmId }),
    enabled: !!firmId && !!projectId,
  });
}

export function useProjectLogs(firmId: string, projectId: string) {
  return useQuery({
    queryKey: projectKeys.logs(firmId, projectId),
    queryFn: () => api.get<ActivityLog[]>(`/api/v1/projects/${projectId}/logs`, { firmId }),
    enabled: !!firmId && !!projectId,
  });
}

export function useInstantiateProject(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: any) => api.post<any>('/api/v1/projects/instantiate', { ...data, firmId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: projectKeys.all(firmId) });
      queryClient.invalidateQueries({ queryKey: ["categories", firmId] });
    },
  });
}

export function useUpdateProject(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ projectId, data }: { projectId: string; data: any }) => 
      api.patch<any>(`/api/v1/projects/${projectId}`, data),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: projectKeys.all(firmId) });
      queryClient.invalidateQueries({ queryKey: projectKeys.detail(firmId, variables.projectId) });
      queryClient.invalidateQueries({ queryKey: projectKeys.logs(firmId, variables.projectId) });
      queryClient.invalidateQueries({ queryKey: ["categories", firmId] });
    },
  });
}

export function useDeleteProject(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (projectId: string) => api.delete<any>(`/api/v1/projects/${projectId}?firmId=${firmId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: projectKeys.all(firmId) });
      queryClient.invalidateQueries({ queryKey: ["categories", firmId] });
    },
  });
}

export function useCancelProject(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ projectId, reason }: { projectId: string; reason: string }) =>
      api.post<any>(`/api/v1/projects/${projectId}/cancel`, { reason }),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: projectKeys.all(firmId) });
      queryClient.invalidateQueries({ queryKey: projectKeys.detail(firmId, variables.projectId) });
      queryClient.invalidateQueries({ queryKey: projectKeys.logs(firmId, variables.projectId) });
      queryClient.invalidateQueries({ queryKey: ["categories", firmId] });
    },
  });
}

export function useCreateClient(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: any) => api.post<any>('/api/v1/clients', { ...data, firmId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['client-options', firmId] });
      queryClient.invalidateQueries({ queryKey: projectKeys.all(firmId) });
    },
  });
}

export function useProjectMemberMutations(firmId: string, projectId: string) {
  const queryClient = useQueryClient();
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: projectKeys.all(firmId) });
    queryClient.invalidateQueries({ queryKey: projectKeys.detail(firmId, projectId) });
    queryClient.invalidateQueries({ queryKey: projectKeys.logs(firmId, projectId) });
  };

  const addMember = useMutation({
    mutationFn: (userId: string) => api.post<any>(`/api/v1/projects/${projectId}/members`, { userId }),
    onSuccess: invalidate,
  });

  const deactivateMember = useMutation({
    mutationFn: (userId: string) => api.patch<any>(`/api/v1/projects/${projectId}/members/${userId}`, { action: "deactivate" }),
    onSuccess: invalidate,
  });

  const reactivateMember = useMutation({
    mutationFn: (userId: string) => api.patch<any>(`/api/v1/projects/${projectId}/members/${userId}`, { action: "reactivate" }),
    onSuccess: invalidate,
  });

  return { addMember, deactivateMember, reactivateMember };
}

export interface ProjectWorkTime {
  projectId: string;
  totalSeconds: number;
  taskSeconds: number;
  revisionSeconds: number;
  sessionCount: number;
  taskCount: number;
  hasOpenSession: boolean;
  /** Everyone who logged time plus every current member and the team lead (0 s); seconds add up to totalSeconds. */
  byUser: { userId: string; name: string; seconds: number; isMember: boolean }[];
  /** Stale / ambiguous open timers left out of every number (they need a declaration or an Admin resolution). */
  ignoredStaleSessions: number;
}

/** Total tracked work time of a project (Admin / Accounts / Team Lead only; Staff get 403, so the query is disabled). */
export function useProjectWorkTime(firmId: string, projectId: string, enabled = true) {
  return useQuery({
    queryKey: ['project-work-time', firmId, projectId] as const,
    queryFn: () => api.get<ProjectWorkTime>(`/api/v1/projects/${projectId}/work-time`, { firmId }),
    enabled: enabled && !!firmId && !!projectId,
    refetchInterval: 30000,
    retry: false,
  });
}

/** Tracked work time per task for a project (seconds by task id). Admin / Accounts / Team Lead only. */
export function useTaskWorkTimes(firmId: string, projectId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ['task-work-times', firmId, projectId ?? 'all'] as const,
    queryFn: () => api.get<{ byTask: Record<string, number> }>('/api/v1/tasks/work-time', { firmId, ...(projectId ? { projectId } : {}) }),
    enabled: enabled && !!firmId,
    refetchInterval: 30000,
    retry: false,
  });
}

export interface StaffProjectTime { projectId: string; projectName: string; seconds: number; taskCount: number; lastWorkedAt: string | null; working: boolean }
export interface StaffWorkTime {
  userId: string;
  totalSeconds: number;
  projects: StaffProjectTime[];
  current: { projectId: string; projectName: string; taskId: string; taskTitle: string; startedAt: string } | null;
}

/** Work time per team member, broken down by project. Admin / Accounts / Team Lead only. */
export function useStaffWorkTime(firmId: string, enabled = true) {
  return useQuery({
    queryKey: ['staff-work-time', firmId] as const,
    queryFn: () => api.get<{ users: Record<string, StaffWorkTime> }>('/api/v1/staff/work-time', { firmId }),
    enabled: enabled && !!firmId,
    refetchInterval: 30000,
    retry: false,
  });
}

/** Format seconds as "Xh YYm" (under a minute shows "0h 00m"). */
export function formatWorkSeconds(secs: number): string {
  const m = Math.floor(Math.max(0, secs) / 60);
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

export interface StaffProjectStat {
  projectId: string;
  myTasks: number;
  myDoneTasks: number;
  projectTasks: number;
  projectDoneTasks: number;
  mySeconds: number;
  working: boolean;
  /** held (attended) / scheduled (invited, overdue included); null = the feature is off for the firm */
  meetings: { held: number; scheduled: number } | null;
  siteVisits: { held: number; scheduled: number } | null;
}

/** Per-project numbers of one person (tasks theirs / project, their time). Scoped server-side by role. */
export function useStaffProjectStats(firmId: string, staffId: string, enabled = true) {
  return useQuery({
    queryKey: ['staff-project-stats', firmId, staffId] as const,
    queryFn: () => api.get<{ userId: string; projects: StaffProjectStat[] }>(`/api/v1/staff/${staffId}/project-stats`, { firmId }),
    enabled: enabled && !!firmId && !!staffId,
    refetchInterval: 30000,
    retry: false,
  });
}
