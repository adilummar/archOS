// SEC-02: firm session cookies carry User.sessionVersion and expire on the server after a week (no database).
import { sessionOptions, sessionVersionOf } from "./src/lib/session";

let passed = 0, failed = 0;
const check = (ok: boolean, label: string) => { if (ok) passed++; else failed++; console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}`); };

console.log("[1] Version a cookie carries");
check(sessionVersionOf({}) === 1, "a cookie from before the change counts as version 1 (the column default)");
check(sessionVersionOf(undefined) === 1 && sessionVersionOf(null) === 1, "no session counts as 1");
check(sessionVersionOf({ sessionVersion: 4 }) === 4, "a stored version is used");
for (const bad of [0, -2, 1.5, NaN]) check(sessionVersionOf({ sessionVersion: bad }) === 1, `an unusable version (${bad}) counts as 1`);

console.log("[2] Lifetime");
const week = 60 * 60 * 24 * 7;
check(sessionOptions.ttl === week, "the server refuses cookies older than 7 days");
check(sessionOptions.cookieOptions?.maxAge === week, "the browser keeps the cookie 7 days, not 30");
check(sessionOptions.cookieOptions?.httpOnly === true, "the cookie stays httpOnly");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
