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

export function isPlatformPath(pathname: string): boolean {
  return isAtOrUnder(pathname, "/super-admin") || isAtOrUnder(pathname, "/api/v1/platform");
}
