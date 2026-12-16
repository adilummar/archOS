import { NextResponse } from "next/server";
import { getIronSession } from "iron-session";
import { cookies } from "next/headers";
import { sessionOptions, sessionVersionOf, type SessionData } from "@/lib/session";
import { platformPrisma } from "@/lib/platform-db";
import { invalidateUserCaches } from "@/lib/tenant-cache";

export async function POST() {
  try {
    const cookieStore = await cookies();
    const session = await getIronSession<SessionData>(cookieStore, sessionOptions);
    // SEC-02: raise the version so this cookie, and any copy of it, stops working on the server too.
    // Only when the cookie is still current, so an old copy cannot be used to sign the user out elsewhere.
    if (session.userId) {
      await platformPrisma.user.updateMany({
        where: { id: session.userId, sessionVersion: sessionVersionOf(session) },
        data: { sessionVersion: { increment: 1 } },
      });
      invalidateUserCaches(session.userId);
    }
    session.destroy();
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[auth/logout] error:", err);
    return NextResponse.json({ error: "Logout failed." }, { status: 500 });
  }
}
