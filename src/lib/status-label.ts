/** Words shown to people for stored status codes such as NOT_STARTED or on_hold. Unknown codes are made readable, never shown raw. */
const LABELS: Record<string, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  completed: "Completed",
  active: "Active",
  suspended: "Suspended",
  on_hold: "On hold",
  submitted_for_review: "In review",
  revision_requested: "Rework required",
};

export function statusLabel(raw: string | null | undefined): string {
  if (!raw) return "";
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (LABELS[key]) return LABELS[key];
  const words = key.replace(/_/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
