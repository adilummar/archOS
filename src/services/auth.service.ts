import { platformPrisma } from "@/lib/platform-db";
import { sessionVersionOf } from "@/lib/session";
import { authCache } from "@/lib/tenant-cache";
import { firmStatusOf, SUBSCRIPTION_SELECT } from "./subscription.service";

export interface AuthContext {
  userId: string;
  firmId: string;
  role: string;
  /** An Admin gave this person Leads (CRM). Admins need no grant (src/lib/crm-access.ts, ROLE-05). */
  crmAccess?: true;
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
export async function getAuthContext(userId: string, sessionVersion?: number): Promise<AuthContext> {
  const cached = await authCache.getOrLoad(userId, async () => {
    const user = await platformPrisma.user.findUnique({
      where: { id: userId },
      select: { id: true, firmId: true, role: true, status: true, mustChangePassword: true, sessionVersion: true, crmAccess: true, firm: { select: { status: true, subscription: { select: SUBSCRIPTION_SELECT } } } }
    });
    if (!user) throw new Error("Unauthorized");
    if (user.status !== "active") throw new Error("USER_DEACTIVATED");
    const { state } = firmStatusOf(user.firm); // by hand, or the subscription ended too long ago
    if (state === "suspended") throw new Error("FIRM_SUSPENDED");
    // Temporary password: every API and server action stops here; only /api/auth/change-password works (it does not use this).
    if (user.mustChangePassword) throw new Error("PASSWORD_CHANGE_REQUIRED");
    return { value: { userId: user.id, firmId: user.firmId, role: user.role, sessionVersion: user.sessionVersion, ...(user.crmAccess ? { crmAccess: true as const } : {}), ...(state === "read_only" ? { readOnly: true as const } : {}) }, firmId: user.firmId };
  });
  // SEC-02: a cookie from before the last sign-out or password change no longer works. Only the test header path passes no version.
  if (sessionVersion !== undefined && sessionVersion !== cached.sessionVersion) throw new Error("Unauthorized");
  // Hand out a copy so a handler mutating its ctx can never corrupt the shared cache entry.
  const { sessionVersion: _version, ...ctx } = cached;
  return ctx;
}

/** getAuthContext for a signed firm session: checks the session's version as well as its user. */
export async function getSessionAuthContext(session: { userId?: string; sessionVersion?: number }): Promise<AuthContext> {
  if (!session.userId) throw new Error("Unauthorized");
  return getAuthContext(session.userId, sessionVersionOf(session));
}
