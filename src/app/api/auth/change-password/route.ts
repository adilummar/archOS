import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { clientIp } from "@/lib/client-ip";
import { changeOwnPassword } from "@/services/own-password.service";

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const body = await req.json().catch(() => null);
    const { sessionVersion } = await changeOwnPassword(session.userId, body?.currentPassword, body?.newPassword, clientIp(req.headers));
    // Other devices are signed out; this browser stays signed in with the new version.
    session.sessionVersion = sessionVersion;
    await session.save();
    return NextResponse.json({ success: true });
  } catch (err) {
    const e = err as { message: string; statusCode?: number; safe?: boolean };
    if (e.safe && e.statusCode) return NextResponse.json({ error: e.message }, { status: e.statusCode });
    console.error("[auth/change-password] error:", err);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
