import { NextRequest, NextResponse } from "next/server";
import { platformPrisma } from "@/lib/platform-db";
import { clientIp } from "@/lib/client-ip";
import { platformErrorResponse } from "@/lib/platform-api";
import { getPlatformSession } from "@/lib/session";
import { recordPlatformAudit } from "@/services/platform-audit.service";
import { verifySecondStep } from "@/services/platform-two-step.service";

/** Second step of a Super Admin sign-in. Only reachable with the short-lived session the password step created. */
export async function POST(req: NextRequest) {
  try {
    const session = await getPlatformSession();
    const pending = session.pending;
    if (!pending || pending.expiresAt < Date.now()) {
      session.destroy();
      return NextResponse.json({ error: "That took too long. Sign in again", restart: true }, { status: 401 });
    }
    const body = await req.json().catch(() => null);
    const ip = clientIp(req.headers);
    const admin = await verifySecondStep(pending.adminId, body?.code, ip);
    // The password changed since the first step: start over.
    if (admin.sessionVersion !== pending.sessionVersion) {
      session.destroy();
      return NextResponse.json({ error: "Sign in again", restart: true }, { status: 401 });
    }
    session.pending = undefined;
    session.platformAdminId = admin.id;
    session.sessionVersion = admin.sessionVersion;
    await session.save();
    await recordPlatformAudit(platformPrisma, { id: admin.id, email: admin.email, ip }, "signed_in", { detail: "With two-step login" });
    return NextResponse.json({ success: true });
  } catch (err) {
    return platformErrorResponse(err, "two-step sign-in");
  }
}
