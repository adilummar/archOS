// Pure rules for the Super Admin firm form and the middleware paths (no database).
import { parsePhone, parseEmail, normalizeFirmName, parseFirmPatch, parseNewFirm, parseNewPlan, parsePlanPatch, parseSlug, slugifyFirmName, isReservedSlug } from "./src/lib/platform-firm-input";
import { knownModules, MODULE_KEYS } from "./src/lib/modules";
import { demoPortalsEnabled, isDemoPortalPath, isPlatformPath, isPublicPath } from "./src/lib/public-paths";

let passed = 0, failed = 0;
const check = (ok: boolean, label: string) => { if (ok) passed++; else failed++; console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}`); };
const rejects = (fn: () => unknown, label: string, status = 400) => {
  try { fn(); check(false, `${label} (nothing thrown)`); } catch (e) { const x = e as { statusCode?: number; safe?: boolean }; check(x.statusCode === status && x.safe === true, label); }
};

console.log("[1] Editing a firm");
const p = parseFirmPatch({ name: "  New Name ", email: " A@B.com ", phone: "", address: "Kochi", planType: "professional" });
check(p.name === "New Name" && p.email === "a@b.com" && p.phone === "" && p.address === "Kochi" && p.planType === "professional", "the form fields are cleaned and accepted");
for (const key of ["id", "slug", "status", "enabledFeatures", "onboardingState", "users", "createdAt"]) rejects(() => parseFirmPatch({ name: "x", [key]: "y" }), `"${key}" is refused`);
rejects(() => parseFirmPatch({}), "an empty change is refused");
rejects(() => parseFirmPatch([]), "a list is refused");
rejects(() => parseFirmPatch(null), "null is refused");
rejects(() => parseFirmPatch({ name: "  " }), "a blank name is refused");
rejects(() => parseFirmPatch({ name: { set: "x" } }), "a database operation in a field is refused");
rejects(() => parseFirmPatch({ planType: 5 }), "a plan that is not text is refused (whether it exists is checked on save)");
check(parseFirmPatch({ projectLimitOverride: "" }).projectLimitOverride === null && parseFirmPatch({ projectLimitOverride: "12" }).projectLimitOverride === 12, "a firm's own limit: empty = none");
for (const bad of [0, -1, 1.5, "abc", "1e3", true, 100001]) rejects(() => parsePlanPatch({ projectLimit: bad }), `project limit ${JSON.stringify(bad)} is refused`);
for (const bad of [-1, "9.999", "abc", Infinity]) rejects(() => parsePlanPatch({ monthlyPrice: bad }), `price ${String(bad)} is refused`);
const np = parseNewPlan({ name: " Studio ", projectLimit: "5", monthlyPrice: "1999.50", description: "", isActive: true });
check(np.name === "Studio" && np.projectLimit === 5 && np.monthlyPrice === 1999.5, "a plan form is cleaned and accepted");
rejects(() => parseNewPlan({ projectLimit: 5 }), "a plan needs a name");
rejects(() => parsePlanPatch({ key: "x" }), "a plan's key cannot be changed");
check(parseFirmPatch({ email: "Old@123", phone: "TBD" }).email === "old@123", "an edit may send back an older saved email / phone (strict check happens only on change, in updateFirm)");

console.log("[2] Creating a firm");
const n = parseNewFirm({ name: "Z Studio", adminName: "Asha", adminEmail: "Asha@Z.com", planType: "enterprise" });
check(n.planType === "enterprise" && n.email === "asha@z.com" && n.slug === undefined, "the chosen plan is kept; the firm email falls back to the admin's");
check(parseNewFirm({ name: "Z", adminName: "A", adminEmail: "a@z.com" }).planType === "starter", "no plan means Starter");
rejects(() => parseNewFirm({ name: "Z", adminName: "A" }), "an admin email is required");

console.log("[3] Web addresses");
for (const s of ["client", "contractor", "api", "super-admin", "login"]) { check(isReservedSlug(slugifyFirmName(s.replace("-", " "))), `a firm called "${s}" is recognised as reserved`); rejects(() => parseSlug(s), `"${s}" cannot be typed in`, 409); }
check(parseSlug("client-works") === "client-works" && slugifyFirmName("--Ünique & Co.--") === "nique-co" && slugifyFirmName("***") === "firm", "ordinary addresses still work");
rejects(() => parseSlug("a/b"), "a slash is refused");

console.log("[3b] Email, phone and duplicate names");
for (const bad of ["test2@123", "a@b", "a@@b.com", "a b@c.com", "x@y..com", "@c.com", "x@.com", "abc"]) rejects(() => parseEmail(bad, "Admin email"), `email "${bad}" is refused`);
for (const good of ["a@b.com", " Person.Name+tag@Studio-1.co.in "]) check(parseEmail(good) === good.trim().toLowerCase(), `email "${good.trim()}" is accepted`);
for (const bad of ["abcxyz", "12345", "+91 98765 abcde", "1234567890123456", "++9198765432", "98765#43210"]) rejects(() => parsePhone(bad), `phone "${bad}" is refused`);
for (const good of ["+91 98765 43210", "0484-2345678", "(044) 2345 6789", "9876543210"]) check(parsePhone(good) === good, `phone "${good}" is accepted`);
check(parsePhone("") === "" && parsePhone(undefined) === "", "an empty phone is allowed");
check(normalizeFirmName("  Acme   STUDIO ") === normalizeFirmName("acme studio"), "firm names differing in case or spacing count as the same");
rejects(() => parseNewFirm({ name: "X", adminName: "A", adminEmail: "test2@123" }), "a new firm with a non-email admin login is refused");
rejects(() => parseNewFirm({ name: "X", adminName: "A", adminEmail: "a@b.com", phone: "abcxyz" }), "a new firm with a letters-only phone is refused");

console.log("[4] Which pages are public");
for (const s of ["/client", "/client/login", "/client/x/files", "/contractor/dashboard", "/cda/login", "/api/auth/login", "/api/auth/super-admin/login", "/api/health", "/_next/data"]) check(isPublicPath(s), `${s} is public`);
for (const s of ["/client-works/dashboard", "/clientele/projects", "/contractors-hub/staff", "/api/healthy", "/cda/dashboard", "/cda/login/x"]) check(!isPublicPath(s), `${s} needs a sign-in`);
// PORT-01: the mock portals are closed unless ENABLE_DEMO_PORTALS=true.
for (const s of ["/client", "/client/login", "/contractor/dashboard"]) check(isDemoPortalPath(s), `${s} is a demo portal path`);
for (const s of ["/client-works/dashboard", "/clientele", "/cda/login"]) check(!isDemoPortalPath(s), `${s} is not a demo portal path`);
check(!demoPortalsEnabled({}) && !demoPortalsEnabled({ ENABLE_DEMO_PORTALS: "1" }) && demoPortalsEnabled({ ENABLE_DEMO_PORTALS: "true" }), "demo portals open only with ENABLE_DEMO_PORTALS=true");
check(isPlatformPath("/super-admin") && isPlatformPath("/super-admin/firms") && isPlatformPath("/api/v1/platform/firms"), "Super Admin pages and APIs are recognised");
check(!isPlatformPath("/super-admin-works/dashboard") && !isPlatformPath("/api/v1/platforms"), "similar names are not");

console.log("[5] Retired modules");
check(knownModules(["DASHBOARD", "LEAVE_MANAGEMENT", "TASKS"]).join() === "DASHBOARD,TASKS" && knownModules([...MODULE_KEYS]).length === MODULE_KEYS.length, "a retired module name is left out, so the switches can be saved");

console.log(`\n=== test_platform_firm_input: ${passed} passed, ${failed} failed ===`);
process.exit(failed ? 1 : 0);
