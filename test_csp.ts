// SEC-03: the page Content-Security-Policy needs a per-request nonce for scripts and never allows inline scripts (no database).
import { buildCsp, newNonce } from "./src/lib/csp";

let passed = 0, failed = 0;
const check = (ok: boolean, label: string) => { if (ok) passed++; else failed++; console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}`); };

const prod = buildCsp("abc123", false);
const script = prod.split("; ").find((d) => d.startsWith("script-src")) ?? "";
check(script.includes("'nonce-abc123'"), "scripts need this request's nonce");
check(!script.includes("'unsafe-inline'"), "inline scripts without the nonce are not allowed");
check(!script.includes("'unsafe-eval'"), "production allows no eval");
check(buildCsp("x", true).includes("'unsafe-eval'"), "dev mode keeps eval for fast refresh");
for (const d of ["object-src 'none'", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "default-src 'self'"]) check(prod.includes(d), `keeps ${d}`);
const a = newNonce(), b = newNonce();
check(a !== b && a.length >= 20 && /^[A-Za-z0-9+/=]+$/.test(a), "every request gets a different, header-safe nonce");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
