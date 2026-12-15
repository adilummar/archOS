import { platformPrisma } from "@/lib/platform-db";
import { authCache } from "@/lib/tenant-cache";
import { firmStatusOf, SUBSCRIPTION_SELECT } from "./subscription.service";

export interface AuthContext {
  userId: string;
  firmId: string;
  role: string;
  /** The subscription ended: withAuth refuses every change and withAuthTx opens read-only transactions. */
  readOnly?: true;
}

/**
 * Resolves and validates the caller from the database-verified session user id.
 * Perf audit C3: cached in-process per user (TTL 15 s). Only successful resolutions are cached;
 * "not found", deactivated users and suspended firms always throw and are re-checked on the next call.
 * Every write that can change this answer (user deactivate/reactivate/role change, firm suspend/
 * features/delete) calls invalidateUserCaches / invalidateFirmCaches after committing.
 */
export async function getAuthContext(userId: string): Promise<AuthContext> {
  const ctx = await authCache.getOrLoad(userId, async () => {
    const user = await platformPrisma.user.findUnique({
      where: { id: userId },
      select: { id: true, firmId: true, role: true, status: true, mustChangePassword: true, firm: { select: { status: true, subscription: { select: SUBSCRIPTION_SELECT } } } }
    });
    if (!user) throw new Error("Unauthorized");
    if (user.status !== "active") throw new Error("USER_DEACTIVATED");
    const { state } = firmStatusOf(user.firm); // by hand, or the subscription ended too long ago
    if (state === "suspended") throw new Error("FIRM_SUSPENDED");
    // Temporary password: every API and server action stops here; only /api/auth/change-password works (it does not use this).
    if (user.mustChangePassword) throw new Error("PASSWORD_CHANGE_REQUIRED");
    return { value: { userId: user.id, firmId: user.firmId, role: user.role, ...(state === "read_only" ? { readOnly: true as const } : {}) }, firmId: user.firmId };
  });
  // Hand out a copy so a handler mutating its ctx can never corrupt the shared cache entry.
  return { ...ctx };
}
