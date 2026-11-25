/**
 * gzip for large API JSON responses (perf audit C9).
 *
 * Why this exists: Next 16's built-in compression middleware silently skips every Route Handler response
 * (it receives `Content-Type` as an array, which its filter rejects), so /api/v1/* was served uncompressed
 * while pages and static assets were gzipped. Compressing here is transparent to `fetch` and costs about
 * 40 ms of threadpool CPU for a 2.7 MB list, which shrinks about 5.6x.
 *
 * Rules (all must hold, otherwise the response is returned untouched):
 *  - production only (loopback/dev gain nothing) and not disabled with ARCHOS_API_COMPRESSION=0
 *  - 2xx status, not 204/205, request method is not HEAD
 *  - JSON content type, no existing Content-Encoding
 *  - the client's Accept-Encoding allows gzip (q-values honoured; `gzip;q=0` / `identity` are respected)
 *  - body >= 4 KB
 * Compression is asynchronous (libuv threadpool) so the event loop is never blocked. If Next ever fixes its
 * own filter, its middleware skips responses that already carry Content-Encoding, so nothing is double-encoded.
 */

import { gzip } from "zlib";
import { promisify } from "util";

const gzipAsync = promisify(gzip);

export const COMPRESS_MIN_BYTES = 4096;
const GZIP_LEVEL = 4; // measured: ~5.6x on JSON lists at ~39 ms for 2.7 MB; level 6 gains <10% for more CPU

function enabled(): boolean {
  return process.env.NODE_ENV === "production" && process.env.ARCHOS_API_COMPRESSION !== "0";
}

/** True if the Accept-Encoding header allows the gzip content coding (RFC 9110 §12.5.3). */
export function acceptsGzip(header: string | null | undefined): boolean {
  if (!header) return false;
  let gzipQ: number | undefined;
  let starQ: number | undefined;
  for (const part of header.split(",")) {
    const [rawName, ...params] = part.trim().split(";");
    const name = rawName.trim().toLowerCase();
    if (name !== "gzip" && name !== "x-gzip" && name !== "*") continue;
    let q = 1;
    for (const p of params) {
      const m = p.trim().match(/^q\s*=\s*([0-9.]+)$/i);
      if (m) q = Number(m[1]);
    }
    if (name === "*") starQ = q;
    else gzipQ = q;
  }
  if (gzipQ !== undefined) return gzipQ > 0;
  return starQ !== undefined && starQ > 0;
}

function mergeVary(existing: string | null): string {
  if (!existing) return "Accept-Encoding";
  if (existing.trim() === "*") return existing;
  return /(^|,)\s*accept-encoding\s*(,|$)/i.test(existing) ? existing : `${existing}, Accept-Encoding`;
}

export async function compressJsonResponse(req: Request, res: Response): Promise<Response> {
  if (!enabled()) return res;
  if (req.method === "HEAD" || res.status < 200 || res.status > 299 || res.status === 204 || res.status === 205) return res;
  if (res.headers.get("content-encoding")) return res;
  if (!(res.headers.get("content-type") || "").toLowerCase().includes("application/json")) return res;
  if (!acceptsGzip(req.headers.get("accept-encoding"))) return res;
  if (!res.body) return res;

  // The body is consumed from here on, so every exit path rebuilds an equivalent response from `raw`.
  const raw = Buffer.from(await res.arrayBuffer());
  const passthrough = () => new Response(raw, { status: res.status, statusText: res.statusText, headers: new Headers(res.headers) });
  if (raw.length < COMPRESS_MIN_BYTES) return passthrough();

  try {
    const compressed = await gzipAsync(raw, { level: GZIP_LEVEL });
    if (compressed.length >= raw.length) return passthrough();
    const headers = new Headers(res.headers);
    headers.set("content-encoding", "gzip");
    headers.set("content-length", String(compressed.length));
    headers.set("vary", mergeVary(headers.get("vary")));
    return new Response(compressed, { status: res.status, statusText: res.statusText, headers });
  } catch {
    return passthrough();
  }
}
