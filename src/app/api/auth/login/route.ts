import { NextRequest, NextResponse } from "next/server";
import { getIronSession } from "iron-session";
import { cookies } from "next/headers";
import { platformPrisma } from "@/lib/platform-db";
import { clientIp } from "@/lib/client-ip";
import { beginLoginAttempt, tooManyAttemptsMessage } from "@/lib/login-throttle";
import { verifyPassword } from "@/lib/password-check";
import { sessionOptions, type SessionData } from "@/lib/session";
import { SUSPENDED_MESSAGE } from "@/lib/subscription";
import { firmStatusOf, SUBSCRIPTION_SELECT } from "@/services/subscription.service";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { email, password, firmSlug } = body as { email: string; password: string; firmSlug?: unknown };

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
        sessionVersion: true,
        firm: { select: { id: true, name: true, slug: true, status: true, onboardingState: true, enabledFeatures: true, subscription: { select: SUBSCRIPTION_SELECT } } },
      },
    });

    // 2. Verify the password first. Unknown, disabled and not-yet-activated accounts all give the same answer, in the same
    //    time, so this page never tells a stranger which accounts exist or which firms are suspended.
    const passwordMatch = await verifyPassword(password, user?.passwordHash);
    // SEC-06: the sign-in page of one firm signs in only that firm's people. A mismatch gets the same answer as a wrong password,
    // so this check tells nobody which firm an account belongs to. (A caller that sends no firmSlug is not checked.)
    const wrongFirm = typeof firmSlug === "string" && !!user && user.firm.slug !== firmSlug.trim().toLowerCase();
    if (!user || user.status !== "active" || !passwordMatch || wrongFirm) {
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 }
      );
    }
    attempt.succeeded();

    // 3. Guard: the firm is suspended (told only to somebody who knows the password)
    const { subscription, ...firm } = user.firm;
    if (firmStatusOf({ status: firm.status, subscription }).state === "suspended") {
      return NextResponse.json({ error: SUSPENDED_MESSAGE }, { status: 403 });
    }

    // 4. Replace session identity — store ONLY userId, never password or role
    const cookieStore = await cookies();
    const session = await getIronSession<SessionData>(cookieStore, sessionOptions);
    session.userId = user.id;
    session.sessionVersion = user.sessionVersion;
    await session.save();

    // 5. Return safe user data (no passwordHash)
    return NextResponse.json({
      user: {
        id: user.id,
        firmId: user.firmId,
        name: user.name,
        role: user.role,
        mustChangePassword: user.mustChangePassword,
        firm,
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
