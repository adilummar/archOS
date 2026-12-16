import type { NextConfig } from "next";

/**
 * The Content-Security-Policy is not set here: src/middleware.ts sets it per request with a nonce (audit SEC-03, src/lib/csp.ts),
 * so scripts need no 'unsafe-inline'. Static files under /_next/static are not documents and need none.
 */
const securityHeaders = [
  // Browsers only honour HSTS on https, so sending it on plain-http local runs is harmless. includeSubDomains covers only names
  // under the app's own host (for example *.archos.zainfoods.in), never sibling sites on the parent domain (SEC-07).
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
