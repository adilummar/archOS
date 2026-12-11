import bcrypt from "bcryptjs";
import { platformPrisma } from "@/lib/platform-db";
import { beginLoginAttempt, tooManyAttemptsMessage } from "@/lib/login-throttle";
import { hashRecoveryCode, matchTotp, newRecoveryCodes, newTotpSecret, openSecret, otpauthUri, sealSecret } from "@/lib/totp";
import { recordPlatformAudit, type PlatformActor } from "./platform-audit.service";

type Actor = PlatformActor & { id: string };
const fail = (message: string, statusCode = 400) => Object.assign(new Error(message), { statusCode, safe: true });
const WRONG_CODE = "That code is not right. Use the newest code from your app";

/** Counted per admin, so knowing the password does not give unlimited tries at the code. */
function begin(adminId: string, ip: string | null) {
  const attempt = beginLoginAttempt("platform-two-step", adminId, ip);
  if (!attempt.allowed) throw fail(tooManyAttemptsMessage(attempt.retryAfterSeconds), 429);
  return attempt;
}

/** Accept a current app code, once. The condition in the update makes two requests with the same code race safely. */
async function consumeTotp(adminId: string, sealed: string, code: string): Promise<boolean> {
  const step = matchTotp(openSecret(sealed), code);
  if (step === null) return false;
  const used = await platformPrisma.platformAdmin.updateMany({
    where: { id: adminId, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
    data: { totpLastStep: step },
  });
  return used.count === 1;
}

async function consumeRecoveryCode(adminId: string, code: string): Promise<boolean> {
  const hash = hashRecoveryCode(code);
  const used = await platformPrisma.$executeRaw`
    UPDATE "PlatformAdmin" SET "recoveryCodes" = array_remove("recoveryCodes", ${hash}) WHERE "id" = ${adminId} AND ${hash} = ANY("recoveryCodes")`;
  return used === 1;
}

/** Second step of a sign-in: an app code or a recovery code. */
export async function verifySecondStep(adminId: string, input: unknown, ip: string | null) {
  const code = typeof input === "string" ? input.trim() : "";
  if (!code || code.length > 40) throw fail("Enter the code");
  const attempt = begin(adminId, ip);
  const admin = await platformPrisma.platformAdmin.findUnique({ where: { id: adminId } });
  if (!admin || !admin.active || !admin.totpEnabledAt || !admin.totpSecret) throw fail("Sign in again", 401);
  const actor: Actor = { id: admin.id, email: admin.email, ip };

  const digits = code.replace(/\s/g, "");
  const isAppCode = /^\d{6}$/.test(digits);
  if (!(isAppCode ? await consumeTotp(admin.id, admin.totpSecret, digits) : await consumeRecoveryCode(admin.id, code))) {
    await recordPlatformAudit(platformPrisma, actor, attempt.justBlocked ? "sign_in_blocked" : "sign_in_failed", { detail: "Wrong two-step code" });
    throw fail(WRONG_CODE);
  }
  attempt.succeeded();
  if (!isAppCode) await recordPlatformAudit(platformPrisma, actor, "recovery_code_used", { detail: `${admin.recoveryCodes.length - 1} left` });
  return admin;
}

async function checkPassword(adminId: string, password: unknown, ip: string | null) {
  const attempt = begin(adminId, ip);
  const admin = await platformPrisma.platformAdmin.findUniqueOrThrow({ where: { id: adminId } });
  if (typeof password !== "string" || !(await bcrypt.compare(password, admin.passwordHash))) throw fail("Your password is not right");
  attempt.succeeded();
  return admin;
}

export async function getTwoStepStatus(adminId: string) {
  const a = await platformPrisma.platformAdmin.findUniqueOrThrow({ where: { id: adminId }, select: { totpEnabledAt: true, recoveryCodes: true } });
  return { enabled: !!a.totpEnabledAt, enabledAt: a.totpEnabledAt, recoveryCodesLeft: a.totpEnabledAt ? a.recoveryCodes.length : 0 };
}

/** Make a new secret to add to the app. Nothing is switched on until a code from the app proves it works. */
export async function startTwoStep(actor: Actor, password: unknown) {
  const admin = await checkPassword(actor.id, password, actor.ip);
  const secret = newTotpSecret();
  // Conditional, so it can never replace the secret of a login that is already protected.
  const saved = await platformPrisma.platformAdmin.updateMany({ where: { id: admin.id, totpEnabledAt: null }, data: { totpSecret: sealSecret(secret), totpLastStep: null } });
  if (saved.count !== 1) throw fail("Two-step login is already on", 409);
  return { secret, uri: otpauthUri(secret, admin.email) };
}

/** Returns the recovery codes (shown once) and the new session version: every other session is signed out. */
export async function confirmTwoStep(actor: Actor, code: unknown) {
  const attempt = begin(actor.id, actor.ip);
  const admin = await platformPrisma.platformAdmin.findUniqueOrThrow({ where: { id: actor.id } });
  if (admin.totpEnabledAt) throw fail("Two-step login is already on", 409);
  if (!admin.totpSecret) throw fail("Start the setup again");
  const step = typeof code === "string" ? matchTotp(openSecret(admin.totpSecret), code.replace(/\s/g, "")) : null;
  if (step === null) throw fail(WRONG_CODE);
  attempt.succeeded();
  const recoveryCodes = newRecoveryCodes();
  const sessionVersion = await platformPrisma.$transaction(async (tx) => {
    const on = await tx.platformAdmin.updateMany({
      where: { id: admin.id, totpEnabledAt: null, totpSecret: admin.totpSecret },
      data: { totpEnabledAt: new Date(), totpLastStep: step, recoveryCodes: recoveryCodes.map(hashRecoveryCode), sessionVersion: { increment: 1 } },
    });
    if (on.count !== 1) throw fail("Start the setup again", 409);
    await recordPlatformAudit(tx, actor, "two_step_enabled");
    return (await tx.platformAdmin.findUniqueOrThrow({ where: { id: admin.id }, select: { sessionVersion: true } })).sessionVersion;
  });
  return { recoveryCodes, sessionVersion };
}

/** Switching it off needs the password AND a code, so an unattended screen is not enough. */
export async function disableTwoStep(actor: Actor, password: unknown, code: unknown) {
  const admin = await checkPassword(actor.id, password, actor.ip);
  if (!admin.totpEnabledAt) throw fail("Two-step login is already off", 409);
  await verifySecondStep(actor.id, code, actor.ip);
  await platformPrisma.$transaction(async (tx) => {
    await tx.platformAdmin.update({ where: { id: actor.id }, data: { totpEnabledAt: null, totpSecret: null, totpLastStep: null, recoveryCodes: [] } });
    await recordPlatformAudit(tx, actor, "two_step_disabled");
  });
}
