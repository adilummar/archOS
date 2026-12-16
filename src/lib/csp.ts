/**
 * Content-Security-Policy for pages (audit SEC-03). Scripts need this request's nonce: Next adds it to its own bootstrap and chunk
 * scripts when the page renders, and 'strict-dynamic' lets those scripts load the rest. No 'unsafe-inline' for scripts.
 * Styles keep 'unsafe-inline' (React style attributes). Dev mode also needs 'unsafe-eval' for fast refresh.
 */
export function buildCsp(nonce: string, isDev = process.env.NODE_ENV !== "production"): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** A fresh, unguessable nonce for one request (Web Crypto, so it works in the edge middleware). */
export function newNonce(): string {
  return btoa(crypto.randomUUID());
}
