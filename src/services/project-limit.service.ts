import type { AuthTx } from "@/lib/db-tx";
import { effectiveLimit, isAtLimit, limitMessage, NON_LIVE_STATUSES, type ProjectUsage } from "@/lib/project-usage";

export async function getProjectUsageTx(tx: AuthTx, firmId: string): Promise<ProjectUsage> {
  const [firm, live] = await Promise.all([
    tx.firm.findUnique({ where: { id: firmId }, select: { projectLimitOverride: true, plan: { select: { name: true, projectLimit: true } } } }),
    tx.project.count({ where: { firmId, status: { notIn: [...NON_LIVE_STATUSES] } } }),
  ]);
  if (!firm) throw new Error("Firm not found");
  return { planName: firm.plan.name, live, limit: effectiveLimit(firm.plan.projectLimit, firm.projectLimitOverride) };
}

/**
 * Refuses (409) when the firm has no free live-project slot. Call it before a project becomes live (created or reopened).
 * The per-firm lock is held until the transaction ends, so two people acting at the same moment cannot share the last slot.
 */
export async function assertProjectSlotTx(tx: AuthTx, firmId: string): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${"project_slot:" + firmId}))::text AS locked`;
  const usage = await getProjectUsageTx(tx, firmId);
  if (isAtLimit(usage)) throw Object.assign(new Error(limitMessage(usage)), { statusCode: 409, safe: true, code: "PROJECT_LIMIT" });
}
