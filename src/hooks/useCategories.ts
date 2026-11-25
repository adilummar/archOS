import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { ProjectCategory } from "@/lib/store/types";
import { projectKeys } from "./useProjects";

export const categoryKeys = {
  all: (firmId: string) => ["categories", firmId] as const,
  list: (
    firmId: string,
    options?: { includeInactive?: boolean; hasProjects?: boolean }
  ) =>
    [
      "categories",
      firmId,
      {
        includeInactive: options?.includeInactive ?? false,
        hasProjects: options?.hasProjects ?? false,
      },
    ] as const,
};

export function useCategories(
  firmId: string,
  options: { includeInactive?: boolean; hasProjects?: boolean; enabled?: boolean } = {}
) {
  const includeInactive = options.includeInactive ?? false;
  const hasProjects = options.hasProjects ?? false;
  return useQuery({
    queryKey: categoryKeys.list(firmId, { includeInactive, hasProjects }),
    queryFn: () =>
      api.get<ProjectCategory[]>("/api/v1/categories", {
        includeInactive: String(includeInactive),
        hasProjects: String(hasProjects),
      }),
    enabled: !!firmId && (options.enabled ?? true),
  });
}

export function useCreateCategory(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { name: string; description?: string; isActive?: boolean }) =>
      api.post<ProjectCategory>("/api/v1/categories", data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["categories", firmId] });
    },
  });
}

export function useUpdateCategory(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      categoryId,
      data,
    }: {
      categoryId: string;
      data: { name?: string; description?: string | null; isActive?: boolean };
    }) => api.patch<ProjectCategory>(`/api/v1/categories/${categoryId}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["categories", firmId] });
      queryClient.invalidateQueries({ queryKey: projectKeys.all(firmId) });
    },
  });
}

export function useDeleteCategory(firmId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      categoryId,
      replacementCategoryId,
    }: {
      categoryId: string;
      replacementCategoryId?: string;
    }) => {
      const url = replacementCategoryId
        ? `/api/v1/categories/${categoryId}?replacementCategoryId=${encodeURIComponent(
            replacementCategoryId
          )}`
        : `/api/v1/categories/${categoryId}`;
      return api.delete<any>(url);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["categories", firmId] });
      queryClient.invalidateQueries({ queryKey: projectKeys.all(firmId) });
    },
  });
}
