/**
 * Deep link to a project's Task tab: /{firmSlug}/projects/{projectId}?tab=tasks (the project page reads ?tab=).
 * Returns null when either part is missing so callers render plain text instead of a broken link.
 */
export function projectTasksHref(firmSlug: string | null | undefined, projectId: string | null | undefined): string | null {
  const slug = (firmSlug ?? "").trim();
  const id = (projectId ?? "").trim();
  if (!slug || !id) return null;
  return `/${encodeURIComponent(slug)}/projects/${encodeURIComponent(id)}?tab=tasks`;
}
