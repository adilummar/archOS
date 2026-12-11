/**
 * The caller's address as our own nginx reports it. X-Real-IP is always overwritten by nginx; in X-Forwarded-For only the
 * LAST entry was added by it (earlier ones come from the caller). Loopback means "behind a proxy that told us nothing", so it
 * is reported as unknown: otherwise everybody would share one address, and one sign-in limit.
 */
export function clientIp(headers: { get(name: string): string | null }): string | null {
  const raw = headers.get("x-real-ip") || headers.get("x-forwarded-for")?.split(",").pop() || "";
  const ip = raw.trim().replace(/^::ffff:/, "").slice(0, 64);
  if (!ip || ip === "::1" || ip.startsWith("127.")) return null;
  return ip;
}
