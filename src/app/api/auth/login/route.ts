import { NextRequest, NextResponse } from "next/server";
import { getIronSession } from "iron-session";
import { cookies } from "next/headers";
import { platformPrisma } from "@/lib/platform-db";
import { clientIp } from "@/lib/client-ip";
import { beginLoginAttempt, tooManyAttemptsMessage } from "@/lib/login-throttle";
import { verifyPassword } from "@/lib/password-check";
import { sessionOptions, type SessionData } from "@/lib/session";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { email, password } = body as { email: string; password: string };

    if (typeof email !== "string" || typeof password !== "string" || !email || !password) {
      return NextResponse.json(
        { error: "Email and password are required." },
        { status: 400 }
      );
    }

    const attempt = beginLoginAttempt("firm", email, clientIp(req.headers));
    if (!attempt.allowed) {
      return NextResponse.json(
        { error: tooManyAttemptsMessage(attempt.retryAfterSeconds) },
        { status: 429, headers: { "Retry-After": String(attempt.retryAfterSeconds) } }
      );
    }

    // 1. Resolve user by email — never expose which part failed
    const user = await platformPrisma.user.findUnique({
      where: { email: email.toLowerCase().trim() },
      select: {
        id: true,
        firmId: true,
        name: true,
        role: true,
        status: true,
        passwordHash: true,
        mustChangePassword: true,
        firm: { select: { id: true, name: true, slug: true, status: true, onboardingState: true, enabledFeatures: true } },
      },
    });

    // 2. Verify the password first. Unknown, disabled and not-yet-activated accounts all give the same answer, in the same
    //    time, so this page never tells a stranger which accounts exist or which firms are suspended.
    const passwordMatch = await verifyPassword(password, user?.passwordHash);
    if (!user || user.status !== "active" || !passwordMatch) {
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 }
      );
    }
    attempt.succeeded();

    // 3. Guard: the firm is suspended (told only to somebody who knows the password)
    if (user.firm.status === "SUSPENDED") {
      return NextResponse.json({ error: "Workspace is suspended." }, { status: 403 });
    }

    // 4. Replace session identity — store ONLY userId, never password or role
    const cookieStore = await cookies();
    const session = await getIronSession<SessionData>(cookieStore, sessionOptions);
    session.userId = user.id;
    await session.save();

    // 5. Return safe user data (no passwordHash)
    return NextResponse.json({
      user: {
        id: user.id,
        firmId: user.firmId,
        name: user.name,
        role: user.role,
        mustChangePassword: user.mustChangePassword,
        firm: user.firm,
      },
    });
  } catch (err) {
    console.error("[auth/login] error:", err);
    return NextResponse.json(
      { error: "An unexpected error occurred. Please try again." },
      { status: 500 }
    );
  }
}
