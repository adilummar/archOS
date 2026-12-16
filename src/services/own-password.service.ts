import bcrypt from "bcryptjs";
import { platformPrisma } from "@/lib/platform-db";
import { invalidateUserCaches } from "@/lib/tenant-cache";
import { assertPassword } from "@/lib/password-policy";
import { beginLoginAttempt, tooManyAttemptsMessage } from "@/lib/login-throttle";

const fail = (message: string, statusCode: number) => Object.assign(new Error(message), { statusCode, safe: true });

/**
 * A firm user changes their own password. This is the one thing a person with a temporary password may do, so it does not go
 * through getAuthContext (which refuses them). `userId` must come from the signed session, never from the request.
 */
export async function changeOwnPassword(userId: string, currentPassword: unknown, newPassword: unknown, ip: string | null) {
  if (typeof currentPassword !== "string" || !currentPassword) throw fail("Enter your current password", 400);
  const next = assertPassword(newPassword);

  const attempt = beginLoginAttempt("change-password", userId, ip);
  if (!attempt.allowed) throw fail(tooManyAttemptsMessage(attempt.retryAfterSeconds), 429);

  const user = await platformPrisma.user.findUnique({
    where: { id: userId },
    select: { id: true, firmId: true, status: true, passwordHash: true, firm: { select: { status: true } } },
  });
  if (!user || user.status !== "active" || user.firm.status === "SUSPENDED") throw fail("Unauthorized", 401);
  if (!user.passwordHash || !(await bcrypt.compare(currentPassword, user.passwordHash))) throw fail("Your current password is not right", 400);
  attempt.succeeded();
  if (currentPassword === next) throw fail("Choose a password different from the current one", 400);

  const passwordHash = await bcrypt.hash(next, 10);
  const sessionVersion = await platformPrisma.$transaction(async (tx) => {
    // Only if the password is still the one just checked: a reset by an Admin in the same moment must win.
    // SEC-02: raising sessionVersion ends every other session; the caller re-seals this one with the returned version.
    const changed = await tx.user.updateMany({ where: { id: user.id, passwordHash: user.passwordHash }, data: { passwordHash, mustChangePassword: false, sessionVersion: { increment: 1 } } });
    if (changed.count !== 1) throw fail("Your password was changed by somebody else. Sign in again", 409);
    await tx.activityLog.create({
      data: { firmId: user.firmId, userId: user.id, entity: "user", entityId: user.id, action: "password_changed", description: "Changed own password" },
    });
    return (await tx.user.findUniqueOrThrow({ where: { id: user.id }, select: { sessionVersion: true } })).sessionVersion;
  });
  invalidateUserCaches(user.id);
  return { sessionVersion };
}
