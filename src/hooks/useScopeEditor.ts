import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import { projectKeys } from "./useProjects";
import { templateKeys } from "./useTemplates";
import type { ProjectStage, Task, ProjectTemplate } from "@/lib/store/types";

export function useScopeEditor(projectId: string, firmId: string) {
  const queryClient = useQueryClient();

  const invalidateScope = () => {
    queryClient.invalidateQueries({ queryKey: projectKeys.detail(firmId, projectId) });
    queryClient.invalidateQueries({ queryKey: projectKeys.stages(firmId, projectId) });
    queryClient.invalidateQueries({ queryKey: projectKeys.all(firmId) });
    queryClient.invalidateQueries({ queryKey: ["tasks", firmId] });
  };

  const createStage = useMutation({
    mutationFn: (data: {
      name: string;
      order?: number;
      description?: string;
      isClientApprovalRequired?: boolean;
      plannedEndDate?: string;
    }) => api.post<ProjectStage>(`/api/v1/projects/${projectId}/stages`, data),
    onSuccess: invalidateScope,
  });

  const updateStage = useMutation({
    mutationFn: ({
      stageId,
      data,
    }: {
      stageId: string;
      data: {
        name?: string;
        description?: string;
        order?: number;
        isClientApprovalRequired?: boolean;
        expectedUpdatedAt?: string | Date;
      };
    }) => api.patch<ProjectStage>(`/api/v1/projects/${projectId}/stages/${stageId}`, data),
    onSuccess: invalidateScope,
  });

  const reorderStages = useMutation({
    mutationFn: (orderedStageIds: string[]) =>
      api.patch<ProjectStage[]>(`/api/v1/projects/${projectId}/stages`, { orderedStageIds }),
    onSuccess: invalidateScope,
  });

  const deleteStage = useMutation({
    mutationFn: ({ stageId, mode = "archive" }: { stageId: string; mode?: "archive" | "hard" }) =>
      api.delete<{ success?: boolean; deleted?: boolean }>(
        `/api/v1/projects/${projectId}/stages/${stageId}?mode=${mode}`
      ),
    onSuccess: invalidateScope,
  });

  const reorderTasks = useMutation({
    mutationFn: ({ stageId, orderedTaskIds }: { stageId: string; orderedTaskIds: string[] }) =>
      api.patch<Task[]>(`/api/v1/projects/${projectId}/stages/${stageId}/tasks`, { orderedTaskIds }),
    onSuccess: invalidateScope,
  });

  const createTask = useMutation({
    mutationFn: (data: {
      stageId: string;
      title: string;
      description?: string;
      order?: number;
      priority?: string;
    }) =>
      api.post<Task>("/api/v1/tasks", {
        firmId,
        projectId,
        ...data,
      }),
    onSuccess: invalidateScope,
  });

  const updateTask = useMutation({
    mutationFn: ({
      taskId,
      data,
    }: {
      taskId: string;
      data: {
        title?: string;
        description?: string;
        priority?: string;
        dueDate?: string | null;
      };
    }) => api.patch<Task>(`/api/v1/tasks/${taskId}`, data),
    onSuccess: invalidateScope,
  });

  const deleteTask = useMutation({
    mutationFn: ({ taskId, mode = "archive" }: { taskId: string; mode?: "archive" | "hard" }) =>
      api.delete<{ success?: boolean; deleted?: boolean }>(`/api/v1/tasks/${taskId}?mode=${mode}`),
    onSuccess: invalidateScope,
  });

  const addSubtask = useMutation({
    mutationFn: ({ taskId, title }: { taskId: string; title: string }) =>
      api.post<any>(`/api/v1/tasks/${taskId}/subtasks`, { title }),
    onSuccess: invalidateScope,
  });

  const saveAsTemplate = useMutation({
    mutationFn: (data: {
      templateName: string;
      description?: string;
      feeStructure?: string;
      defaultFileRequestWindowDays?: number;
      isDefault?: boolean;
    }) => api.post<ProjectTemplate>(`/api/v1/projects/${projectId}/save-as-template`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: templateKeys.all(firmId) });
    },
  });

  return {
    createStage,
    updateStage,
    reorderStages,
    deleteStage,
    reorderTasks,
    createTask,
    updateTask,
    deleteTask,
    addSubtask,
    saveAsTemplate,
    invalidateScope,
  };
}
