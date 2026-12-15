/**
 * Unit tests for src/lib/safe-link.ts (pure). Run: .\scripts\predeploy-check.ps1 -Tests test_safe_link.ts
 */
import { isHttpUrl } from "./src/lib/safe-link";

let passed = 0, failed = 0;
function assert(cond: boolean, msg: string) { if (cond) { passed++; console.log(`  ✓ ${msg}`); } else { failed++; console.error(`  ✗ ${msg}`); } }

console.log("\n[1] accepted");
for (const ok of ["https://meet.google.com/abc-defg-hij", "http://example.com", "HTTPS://Teams.Microsoft.com/l/meetup-join/19%3a", "https://zoom.us/j/123456789?pwd=abc#x", "http://localhost:3000/room", "http://10.0.0.5/join", "  https://example.com/a  "]) {
  assert(isHttpUrl(ok), `accepts ${JSON.stringify(ok)}`);
}
console.log("\n[2] rejected");
for (const bad of [
  "javascript:alert(1)", "JaVaScRiPt:alert(1)", "  javascript:alert(1)", "java\tscript:alert(1)", "javascript://example.com/%0aalert(1)",
  "data:text/html,<script>alert(1)</script>", "vbscript:msgbox(1)", "file:///etc/passwd", "ftp://example.com/x", "mailto:a@b.c", "tel:+911234",
  "//example.com/x", "/relative/path", "example.com/room", "www.example.com", "https:example.com", "https:/example.com", "https://", "http://:80", "https:// example.com",
  "https://exa mple.com", "https://example.com/a b", "https://example.com/\u0000", "https://example.com/\nX-Injected: 1", "\u0001https://example.com",
  "", "   ", "https://" + "a".repeat(1000) + ".com",
]) {
  assert(!isHttpUrl(bad), `rejects ${JSON.stringify(bad).slice(0, 60)}`);
}
console.log("\n[3] not text");
for (const v of [null, undefined, 5, {}, [], true]) assert(!isHttpUrl(v as unknown), `rejects non-string ${JSON.stringify(v)}`);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
