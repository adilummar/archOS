/**
 * Guard: the platform-admin login page must not contain a quick-login shortcut or any hard-coded credentials, and it must still post
 * the typed email / password to the login endpoint. Pure (reads the source file). Run: .\scripts\predeploy-check.ps1 -Tests test_no_hardcoded_login.ts
 */
import fs from "fs";
import path from "path";

let passed = 0, failed = 0;
function assert(cond: boolean, msg: string) { if (cond) { passed++; console.log(`  ✓ ${msg}`); } else { failed++; console.error(`  ✗ ${msg}`); } }

const src = fs.readFileSync(path.join(__dirname, "src", "app", "super-admin", "login", "page.tsx"), "utf8");
assert(!/quick\s*login/i.test(src), "no 'Quick Login' control");
assert(!/dev only/i.test(src), "no 'dev only' shortcut");
assert(!/setPassword\(\s*["'`][^"'`]+["'`]/.test(src) && !/setEmail\(\s*["'`][^"'`]+["'`]/.test(src), "no state is pre-filled with a literal email / password");
assert(!/password\s*:\s*["'`][^"'`]+["'`]/i.test(src), "no password literal in a request body");
assert(!/@[a-z0-9-]+\.[a-z]{2,}/i.test(src), "no email address literal at all");
assert(/JSON\.stringify\(\{\s*email,\s*password\s*\}\)/.test(src) && /\/api\/auth\/super-admin\/login/.test(src), "the form still posts the typed email and password to the login endpoint");
assert(/<form onSubmit=\{handleLogin\}/.test(src), "normal form submit is intact");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
