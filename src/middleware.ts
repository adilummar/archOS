import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getIronSession } from "iron-session";
import { sessionOptions, type SessionData, platformSessionOptions, type PlatformSessionData } from "@/lib/session";
import { demoPortalsEnabled, isDemoPortalPath, isPlatformPath, isPublicPath } from "@/lib/public-paths";
import { isReservedSlug } from "@/lib/platform-firm-input";

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // Platform routes
  if (isPlatformPath(pathname)) {
    if (pathname === "/super-admin/login") {
      return NextResponse.next();
    }
    const platformSession = await getIronSession<PlatformSessionData>(await cookies(), platformSessionOptions);
    if (!platformSession.platformAdminId) {
      if (pathname.startsWith("/api/")) {
        // If they have a regular tenant session, it's 403 Forbidden. Otherwise 401.
        const tenantSession = await getIronSession<SessionData>(await cookies(), sessionOptions);
        if (tenantSession.userId) {
          return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
      return NextResponse.redirect(new URL("/super-admin/login", req.url));
    }
    return NextResponse.next();
  }


  // The mock client / contractor portals are closed unless a server opts in (PORT-01).
  if (isDemoPortalPath(pathname) && !demoPortalsEnabled()) {
    return new NextResponse("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  }

  // Always allow public paths through
  if (isPublicPath(pathname)) {
    return NextResponse.next();
  }

  // Read session — iron-session decrypts and verifies the cookie server-side
  const res = NextResponse.next();
  const session = await getIronSession<SessionData>(await cookies(), sessionOptions);

  // No valid session → redirect to login
  if (!session.userId) {
    // Determine firm slug from path for redirect. The bare firm address (/<slug>, no trailing slash) counts too: it used to fall
    // back to /login/login, a sign-in page that belongs to no firm.
    const slugMatch = pathname.match(/^\/([^/]+)(?:\/|$)/);
    // A name the app itself uses (super, client, api...) is never a firm: keep the old fallback for those.
    const firmSlug = slugMatch && !isReservedSlug(slugMatch[1]) ? slugMatch[1] : "login";

    // Avoid redirect loops for API routes
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const loginUrl = new URL(`/${firmSlug}/login`, req.url);
    return NextResponse.redirect(loginUrl);
  }

  return res;
}

export const config = {
  matcher: [
    /*
     * Match all paths except:
     * - Static files (_next/static, _next/image, favicon, etc.)
     * - The root landing page (/)
     */
    "/((?!_next/static|_next/image|favicon.ico|$).*)",
  ],
};
