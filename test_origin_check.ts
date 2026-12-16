// SEC-08: state-changing API calls from another site are refused (no database).
import { isCrossSiteWrite } from "./src/lib/origin-check";

let passed = 0, failed = 0;
const check = (ok: boolean, label: string) => { if (ok) passed++; else failed++; console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}`); };
const h = (o: Record<string, string>) => ({ get: (n: string) => o[n.toLowerCase()] ?? null });
const site = { host: "archos.zainfoods.in" };

check(!isCrossSiteWrite("POST", h({ ...site, origin: "https://archos.zainfoods.in" }), ""), "a post from the app itself passes");
check(isCrossSiteWrite("POST", h({ ...site, origin: "https://evil.example" }), ""), "a post from another site is refused");
check(isCrossSiteWrite("DELETE", h({ ...site, origin: "https://archos.zainfoods.in.evil.example" }), ""), "a look-alike host is refused");
check(isCrossSiteWrite("PATCH", h({ ...site, origin: "null" }), ""), "a sandboxed frame (Origin null) is refused");
check(!isCrossSiteWrite("GET", h({ ...site, origin: "https://evil.example" }), ""), "reads are not checked");
check(!isCrossSiteWrite("POST", h(site), ""), "no Origin header passes (sameSite cookie still applies)");
check(!isCrossSiteWrite("POST", h({ host: "127.0.0.1:8092", "x-forwarded-host": "archos.zainfoods.in", origin: "https://archos.zainfoods.in" }), ""), "behind a proxy the forwarded host counts");
check(isCrossSiteWrite("POST", h({ host: "127.0.0.1:8092", "x-forwarded-host": "archos.zainfoods.in", origin: "https://evil.example" }), ""), "behind a proxy another site is still refused");
check(!isCrossSiteWrite("POST", h({ host: "127.0.0.1:8092", origin: "https://archos.zainfoods.in" }), ""), "with only a loopback host the server cannot tell, so it does not block");
check(!isCrossSiteWrite("PUT", h({ ...site, origin: "https://admin.example" }), "https://admin.example"), "ALLOWED_ORIGINS adds trusted sites");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
