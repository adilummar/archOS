import { NextRequest, NextResponse } from "next/server";
import { platformPrisma } from "@/lib/platform-db";
import { getPlatformSession } from "@/lib/session";
import { clientIp } from "@/lib/client-ip";
import { beginLoginAttempt, tooManyAttemptsMessage } from "@/lib/login-throttle";
import { verifyPassword } from "@/lib/password-check";
import { recordPlatformAudit } from "@/services/platform-audit.service";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    const email = typeof body?.email === "string" ? body.email.toLowerCase().trim() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    if (!email || !password) return NextResponse.json({ error: "Email and password are required" }, { status: 400 });

    const ip = clientIp(req.headers);
    const attempt = beginLoginAttempt("platform", email, ip);
    if (!attempt.allowed) {
      return NextResponse.json({ error: tooManyAttemptsMessage(attempt.retryAfterSeconds) }, { status: 429, headers: { "Retry-After": String(attempt.retryAfterSeconds) } });
    }

    const admin = await platformPrisma.platformAdmin.findUnique({ where: { email } });
    const passwordOk = await verifyPassword(password, admin?.passwordHash);
    if (!admin || !admin.active || !passwordOk) {
      await recordPlatformAudit(platformPrisma, { id: null, email, ip }, attempt.justBlocked ? "sign_in_blocked" : "sign_in_failed");
      return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
    }
    attempt.succeeded();

    const session = await getPlatformSession();
    if (admin.totpEnabledAt) {
      // Not destroy(): a destroyed session ignores save(), and the code step would find nothing.
      session.platformAdminId = undefined;
      session.sessionVersion = undefined;
      session.pending = { adminId: admin.id, sessionVersion: admin.sessionVersion, expiresAt: Date.now() + 5 * 60_000 };
      await session.save();
      return NextResponse.json({ twoStepRequired: true });
    }
    session.pending = undefined;
    session.platformAdminId = admin.id;
    session.sessionVersion = admin.sessionVersion;
    await session.save();
    await recordPlatformAudit(platformPrisma, { id: admin.id, email: admin.email, ip }, "signed_in");

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("[platform] sign-in:", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
