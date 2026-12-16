/**
 * The stage a project is "in", the same for the project list and the project page (audit PROJ-01): the stage in progress, else the
 * first stage not yet completed, else (every stage done) the last stage. Stages come ordered by `order`.
 */
export function currentStageIdOf(stages: ReadonlyArray<{ id: string; status?: string | null }> | null | undefined): string {
  if (!stages || stages.length === 0) return "";
  return (
    stages.find((s) => s.status === "in_progress")?.id ??
    stages.find((s) => s.status !== "completed")?.id ??
    stages[stages.length - 1].id
  );
}
