import { NextResponse } from "next/server";
import { getIronSession } from "iron-session";
import { cookies } from "next/headers";
import { platformPrisma } from "@/lib/platform-db";
import { sessionOptions, sessionVersionOf, type SessionData } from "@/lib/session";
import { billingContact, firmStatusOf, SUBSCRIPTION_SELECT } from "@/services/subscription.service";

export async function GET() {
  try {
    const cookieStore = await cookies();
    const session = await getIronSession<SessionData>(cookieStore, sessionOptions);

    if (!session.userId) {
      return NextResponse.json({ user: null }, { status: 401 });
    }

    // Resolve full user + firm from DB — never trust client-supplied values
    const user = await platformPrisma.user.findUnique({
      where: { id: session.userId },
      select: {
        id: true,
        firmId: true,
        name: true,
        email: true,
        role: true,
        status: true,
        mustChangePassword: true,
        crmAccess: true,
        sessionVersion: true,
        designation: true,
        avatarInitials: true,
        avatarColor: true,
        costRatePerHour: true,
        joinedAt: true,
        // passwordHash intentionally omitted
        firm: {
          select: {
            id: true,
            name: true,
            slug: true,
            status: true,
            subscription: { select: SUBSCRIPTION_SELECT },
            email: true,
            phone: true,
            address: true,
            gstin: true,
            website: true,
            logo: true,
            planType: true,
            onboardingState: true,
            enabledFeatures: true,
            createdAt: true,
            minimumTaskLeadTimeDays: true,
            priorityPeriodDays: true,
            timezone: true,
          },
        },
      },
    });

    if (!user || user.status !== "active" || user.sessionVersion !== sessionVersionOf(session)) {
      // User deactivated, signed out or changed password since this session was created (SEC-02): invalidate
      const freshSession = await getIronSession<SessionData>(cookieStore, sessionOptions);
      freshSession.destroy();
      return NextResponse.json({ user: null }, { status: 401 });
    }

    // What the banner needs; only an Admin is told when it ends and whom to contact.
    const { subscription: row, ...firm } = user.firm;
    const status = firmStatusOf({ status: firm.status, subscription: row });
    const isAdmin = user.role === "admin";
    const subscription = isAdmin || status.state === "read_only" || status.state === "suspended" ? status : null;
    const contact = isAdmin && subscription ? await billingContact() : null;
    const { sessionVersion: _version, costRatePerHour, ...rest } = user;
    // The hourly cost rate is firm finance data: only an Admin gets it, not even for themselves (ROLE-04).
    const safeUser = isAdmin ? { ...rest, costRatePerHour } : rest;
    return NextResponse.json({ user: { ...safeUser, firm: { ...firm, subscription, billingContact: contact } } });
  } catch (err) {
    console.error("[auth/me] error:", err);
    return NextResponse.json({ user: null }, { status: 500 });
  }
}
