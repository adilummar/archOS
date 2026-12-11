import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { platformPrisma } from "@/lib/platform-db";
import { headers } from "next/headers";
import { assertPassword } from "@/lib/password-policy";
import { getPlatformSession } from "@/lib/session";
import { clientIp } from "@/lib/client-ip";
import { recordPlatformAudit } from "@/services/platform-audit.service";
import { platformErrorResponse } from "@/lib/platform-api";
import { requirePlatformAuth } from "@/services/platform.service";

export async function PATCH(req: NextRequest) {
  try {
    const admin = await requirePlatformAuth();
    const { currentPassword, newPassword } = await req.json();

    if (!currentPassword || !newPassword) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    // Verify current password
    const isValid = await bcrypt.compare(currentPassword, admin.passwordHash);
    if (!isValid) {
      return NextResponse.json({ error: "Incorrect current password" }, { status: 401 });
    }

    // Hash new password and save
    const passwordHash = await bcrypt.hash(assertPassword(newPassword), 10);
    const ip = clientIp(await headers());
    const sessionVersion = await platformPrisma.$transaction(async (tx) => {
      const updated = await tx.platformAdmin.update({ where: { id: admin.id }, data: { passwordHash, sessionVersion: { increment: 1 } }, select: { sessionVersion: true } });
      await recordPlatformAudit(tx, { id: admin.id, email: admin.email, ip }, "password_changed");
      return updated.sessionVersion;
    });
    // Every other device is signed out; this one stays.
    const session = await getPlatformSession();
    session.sessionVersion = sessionVersion;
    await session.save();

    return NextResponse.json({ success: true });
  } catch (err) {
    return platformErrorResponse(err, "own password");
  }
}
