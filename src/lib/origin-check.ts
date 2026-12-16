/**
 * Cross-site request check for state-changing API calls (audit SEC-08). The session cookie is sameSite=lax, which already stops
 * most cross-site posts; this adds the Origin check on top. A request is refused when its Origin names another site than the one
 * it was sent to. Requests with no Origin (same-origin GETs, server tools) pass, as browsers send Origin on every cross-site POST.
 * When the server only sees a loopback host (no proxy header), it cannot tell its own address, so it does not block.
 */
const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

const hostOf = (value: string | null | undefined) => (value ?? "").split(",")[0].trim().toLowerCase();
const isLoopback = (host: string) => /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:\d+)?$/.test(host);

export function isCrossSiteWrite(
  method: string,
  headers: { get(name: string): string | null },
  extraAllowed: string | undefined = process.env.ALLOWED_ORIGINS,
): boolean {
  if (!UNSAFE.has(method.toUpperCase())) return false;
  const origin = headers.get("origin");
  if (!origin) return false;
  if (origin === "null") return true; // sandboxed frames and data: pages
  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return true;
  }
  const allowed = new Set(
    (extraAllowed ?? "").split(",").map((o) => o.trim()).filter(Boolean).map((o) => { try { return new URL(o).host.toLowerCase(); } catch { return o.toLowerCase(); } }),
  );
  if (allowed.has(originHost)) return false;
  const hosts = [hostOf(headers.get("x-forwarded-host")), hostOf(headers.get("host"))].filter(Boolean);
  if (hosts.includes(originHost)) return false;
  if (hosts.length === 0 || hosts.every(isLoopback)) return false; // cannot tell this server's own address
  return true;
}
