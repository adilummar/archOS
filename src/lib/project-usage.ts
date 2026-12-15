/** Live-project counting and the plan limit. Pure: shared by the server check and the screens. */

/** These give their slot back. Every other status counts, so an unexpected value can never escape the limit. */
export const NON_LIVE_STATUSES = ["completed", "cancelled"] as const;
export const isLiveStatus = (status: string) => !(NON_LIVE_STATUSES as readonly string[]).includes(status);

/** Screens hide editing for these. The server enforces it: the database refuses changes inside a completed project. */
export const isReadOnlyProject = (status: string) => status === "completed" || status === "cancelled";

export interface ProjectUsage {
  planName: string;
  /** Projects that are Active or On hold. */
  live: number;
  /** null = no limit. */
  limit: number | null;
}

export const liveProjectsText = (n: number) => `${n} live project${n === 1 ? "" : "s"}`;
export const effectiveLimit = (planLimit: number | null, override: number | null) => override ?? planLimit;
export const isAtLimit = (u: Pick<ProjectUsage, "live" | "limit">) => u.limit !== null && u.live >= u.limit;

export function usageText(u: Pick<ProjectUsage, "live" | "limit">): string {
  return u.limit === null ? `${u.live} live project${u.live === 1 ? "" : "s"}, no limit` : `${u.live} of ${u.limit} live project${u.limit === 1 ? "" : "s"} used`;
}

export function limitMessage(u: ProjectUsage): string {
  return `Your ${u.planName} plan allows ${u.limit} live project${u.limit === 1 ? "" : "s"} and ${u.live} ${u.live === 1 ? "is" : "are"} in use. Complete a project, or ask ARCH OS to upgrade your plan.`;
}

export const PROJECT_COMPLETED_MESSAGE = "This project is completed and read-only. Reopen it (set its status to Active) to make changes.";
