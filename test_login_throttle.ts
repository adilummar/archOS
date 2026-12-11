// Sign-in limits and the caller's address (pure, no database; time is passed in).
import { beginLoginAttempt, resetLoginThrottle, tooManyAttemptsMessage, LIMITS } from "./src/lib/login-throttle";
import { clientIp } from "./src/lib/client-ip";
import { verifyPassword } from "./src/lib/password-check";
import bcrypt from "bcryptjs";

let passed = 0, failed = 0;
const check = (ok: boolean, label: string) => { if (ok) passed++; else failed++; console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}`); };
const T = 1_000_000, MIN = 60_000;
const times = (n: number, f: (i: number) => ReturnType<typeof beginLoginAttempt>) => Array.from({ length: n }, (_, i) => f(i));
const h = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null });

async function main() {
  console.log("[1] One account from one address");
  const a = times(LIMITS.accountAndIp, () => beginLoginAttempt("firm", "a@x.com", "1.1.1.1", T));
  check(a.every((x) => x.allowed) && a.filter((x) => x.justBlocked).length === 1 && a[a.length - 1].justBlocked, "5 tries are allowed; only the 5th reports the lock");
  const b = beginLoginAttempt("firm", " A@X.com ", "1.1.1.1", T + MIN);
  check(!b.allowed && !b.justBlocked && b.retryAfterSeconds === 14 * 60, "the 6th is refused, whatever the capitals, with the time left");
  check(beginLoginAttempt("firm", "a@x.com", "2.2.2.2", T).allowed, "the same person at another address still gets in");
  check(beginLoginAttempt("platform", "a@x.com", "1.1.1.1", T).allowed, "Super Admin sign-ins are counted apart");
  check(beginLoginAttempt("firm", "a@x.com", "1.1.1.1", T + 15 * MIN).allowed, "after 15 minutes it opens again");

  console.log("[2] Right password");
  resetLoginThrottle();
  times(4, () => beginLoginAttempt("firm", "b@x.com", "1.1.1.1", T));
  beginLoginAttempt("firm", "b@x.com", "1.1.1.1", T).succeeded();
  check(times(5, () => beginLoginAttempt("firm", "b@x.com", "1.1.1.1", T)).every((x) => x.allowed), "a success clears the earlier mistakes");
  resetLoginThrottle();
  times(200, (i) => { const x = beginLoginAttempt("firm", `p${i}@x.com`, "9.9.9.9", T); x.succeeded(); return x; });
  check(beginLoginAttempt("firm", "new@x.com", "9.9.9.9", T).allowed, "200 people signing in from one office never lock it");

  console.log("[3] Wider guessing");
  resetLoginThrottle();
  check(times(LIMITS.account + 1, (i) => beginLoginAttempt("firm", "c@x.com", `5.5.5.${i}`, T)).map((x) => x.allowed).lastIndexOf(true) === LIMITS.account - 1, "one account from many addresses stops at 25");
  resetLoginThrottle();
  check(times(LIMITS.ip + 1, (i) => beginLoginAttempt("firm", `d${i}@x.com`, "6.6.6.6", T)).map((x) => x.allowed).lastIndexOf(true) === LIMITS.ip - 1, "many accounts from one address stop at 50");
  resetLoginThrottle();
  check(times(200, (i) => beginLoginAttempt("firm", `e${i}@x.com`, null, T)).every((x) => x.allowed), "an unknown address never locks everybody out together");
  check(!times(6, () => beginLoginAttempt("firm", "e@x.com", null, T))[5].allowed, "but one account is still limited");
  check(tooManyAttemptsMessage(61).includes("2 minutes") && tooManyAttemptsMessage(5).includes("1 minute."), "the message says how long");

  console.log("[4] The caller's address");
  check(clientIp(h({ "x-real-ip": "1.2.3.4", "x-forwarded-for": "8.8.8.8" })) === "1.2.3.4", "nginx's X-Real-IP wins");
  check(clientIp(h({ "x-forwarded-for": "8.8.8.8, 1.2.3.4" })) === "1.2.3.4", "a forged first entry is ignored");
  check(clientIp(h({ "x-forwarded-for": "::ffff:127.0.0.1" })) === null && clientIp(h({ "x-real-ip": "::1" })) === null && clientIp(h({})) === null, "loopback and nothing are unknown");

  console.log("[5] Password check");
  const hash = await bcrypt.hash("right-one", 10);
  check((await verifyPassword("right-one", hash)) && !(await verifyPassword("wrong", hash)), "right and wrong");
  await verifyPassword("warm-up", null);
  const t0 = performance.now(); const none = await verifyPassword("right-one", null); const ms = performance.now() - t0;
  check(!none && ms > 15, `an unknown account is refused and takes as long (${Math.round(ms)} ms)`);

  console.log(`\n=== test_login_throttle: ${passed} passed, ${failed} failed ===`);
  process.exit(failed ? 1 : 0);
}
void main();
