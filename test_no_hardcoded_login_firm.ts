/**
 * Guard: the firm login page must not contain a quick-login shortcut or any hard-coded credentials, the form must still log in with
 * what was typed, and no page anywhere in src/ may carry a "quick login" / "dev only" login shortcut.
 * Pure (reads source files). Run: .\scripts\predeploy-check.ps1 -Tests test_no_hardcoded_login_firm.ts
 */
import fs from "fs";
import path from "path";

let passed = 0, failed = 0;
function assert(cond: boolean, msg: string) { if (cond) { passed++; console.log(`  ✓ ${msg}`); } else { failed++; console.error(`  ✗ ${msg}`); } }

const page = fs.readFileSync(path.join(__dirname, "src", "app", "[firmSlug]", "login", "page.tsx"), "utf8");

console.log("\n[1] firm login page: no shortcut, no credentials");
assert(!/quick\s*login/i.test(page), "no 'Quick Login' control");
assert(!/dev\s*only/i.test(page), "no 'dev only' shortcut");
assert(!/setPassword\(\s*["'`]/.test(page), "state is never pre-filled with a literal password");
assert(!/setEmail\(\s*["'`][^"'`]+["'`]/.test(page), "state is never pre-filled with a literal email");
assert(!/doLogin\([^)]*["'`][^"'`]+["'`]\s*\)/.test(page), "doLogin is never called with a literal argument");
assert(!/password\s*:\s*["'`][^"'`]+["'`]/i.test(page), "no password literal in an object");
const withoutPlaceholders = page.replace(/placeholder=(\{?)(["'`])[^"'`]*\2\}?/g, "placeholder=");
assert(!/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/.test(withoutPlaceholders), "no email address literal (input placeholders excluded)");
assert(!/\.local\.test|@archos|archos@/i.test(page), "no demo-account domain or password-looking token");

console.log("\n[2] the real form still works");
assert(/<form onSubmit=\{handleSubmit\}/.test(page), "the form submits through handleSubmit");
assert(/await doLogin\(email,\s*password\)/.test(page), "handleSubmit logs in with the typed email and password");
assert(/const doLogin = async \(loginEmail: string, loginPass: string\)/.test(page), "doLogin still takes its credentials as arguments");

console.log("\n[3] nowhere in src/");
const hits: string[] = [];
function walk(dir: string) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "node_modules" && e.name !== ".next") walk(f); }
    else if (/\.(tsx|ts|jsx|js)$/.test(e.name)) {
      const t = fs.readFileSync(f, "utf8");
      if (/quick\s*login/i.test(t) || /\(dev only\)/i.test(t)) hits.push(path.relative(__dirname, f).split(path.sep).join("/"));
    }
  }
}
walk(path.join(__dirname, "src"));
assert(hits.length === 0, `no 'Quick Login' / '(Dev Only)' shortcut in any source file${hits.length ? " — found in: " + hits.join(", ") : ""}`);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
