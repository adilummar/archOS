/** Paths reachable without a firm session (used by the middleware). */
const PUBLIC_PATHS = [
  "/api/health",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/super-admin/login",
  "/api/auth/super-admin/logout",
  "/client",
  "/contractor",
  "/_next",
  "/favicon.ico",
];

/** `base` itself or something below it. A plain startsWith would also match a firm called "client-works" for "/client". */
export function isAtOrUnder(pathname: string, base: string): boolean {
  return pathname === base || pathname.startsWith(`${base}/`);
}

export function isPublicPath(pathname: string): boolean {
  // Login pages: /<firmSlug>/login
  if (/^\/[^/]+\/login$/.test(pathname)) return true;
  return PUBLIC_PATHS.some((p) => isAtOrUnder(pathname, p));
}

/**
 * The client and contractor portals are browser-only mock screens (simulated login, seeded fake data, no API). They stay
 * closed (404) unless a server explicitly opts in with ENABLE_DEMO_PORTALS=true, e.g. for a local demo (audit PORT-01).
 */
export function isDemoPortalPath(pathname: string): boolean {
  return isAtOrUnder(pathname, "/client") || isAtOrUnder(pathname, "/contractor");
}

export function demoPortalsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.ENABLE_DEMO_PORTALS === "true";
}

export function isPlatformPath(pathname: string): boolean {
  return isAtOrUnder(pathname, "/super-admin") || isAtOrUnder(pathname, "/api/v1/platform");
}
