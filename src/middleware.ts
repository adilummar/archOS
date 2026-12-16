import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getIronSession } from "iron-session";
import { sessionOptions, type SessionData, platformSessionOptions, type PlatformSessionData } from "@/lib/session";
import { demoPortalsEnabled, isDemoPortalPath, isPlatformPath, isPublicPath } from "@/lib/public-paths";
import { isReservedSlug } from "@/lib/platform-firm-input";
import { buildCsp, newNonce } from "@/lib/csp";
import { isCrossSiteWrite } from "@/lib/origin-check";
import { retiredPathRedirect } from "@/lib/retired-paths";

/**
 * Lets the request through with a per-request nonce CSP (SEC-03). The policy goes on the request too, because that is where Next
 * reads the nonce it adds to the page's scripts, and on the response, where the browser enforces it.
 */
function pass(req: NextRequest): NextResponse {
  const nonce = newNonce();
  const csp = buildCsp(nonce);
  const headers = new Headers(req.headers);
  headers.set("x-nonce", nonce);
  headers.set("x-pathname", req.nextUrl.pathname); // for server layouts, which are not told the path (ISO-01)
  headers.set("Content-Security-Policy", csp);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("Content-Security-Policy", csp);
  return res;
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // SEC-08: a change sent from another site is refused before anything else runs.
  if (pathname.startsWith("/api/") && isCrossSiteWrite(req.method, req.headers)) {
    return NextResponse.json({ error: "Cross-site request refused" }, { status: 403 });
  }

  // The public front door.
  if (pathname === "/") return pass(req);

  // Platform routes
  if (isPlatformPath(pathname)) {
    if (pathname === "/super-admin/login") {
      return pass(req);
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
    return pass(req);
  }


  // The mock client / contractor portals are closed unless a server opts in (PORT-01).
  if (isDemoPortalPath(pathname) && !demoPortalsEnabled()) {
    return new NextResponse("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  }

  // Always allow public paths through
  if (isPublicPath(pathname)) {
    return pass(req);
  }

  // Read session — iron-session decrypts and verifies the cookie server-side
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

  // Retired pages go straight to their new home, before the app frame renders (PORT-03).
  const moved = retiredPathRedirect(pathname, req.nextUrl.search);
  if (moved && !isReservedSlug(pathname.split("/")[1] ?? "")) return NextResponse.redirect(new URL(moved, req.url));

  return pass(req);
}

export const config = {
  matcher: [
    /*
     * Match all paths except:
     * - Static files (_next/static, _next/image, favicon, etc.)
     * The root landing page (/) is matched too, so it gets the nonce CSP (SEC-03).
     */
    "/",
    "/((?!_next/static|_next/image|favicon.ico|$).*)",
  ],
};
