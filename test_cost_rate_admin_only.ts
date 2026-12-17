// ROLE-04: the hourly cost rate is Admin-only, even on a person's own row. crmAccess stays visible on the own row.
// Run: DATABASE_URL and PLATFORM_DATABASE_URL set to any dummy URL (nothing connects), TS_NODE_BASEURL=. ts-node -r tsconfig-paths/register
import { redactDirectoryRow } from "./src/services/staff.service";

let pass = 0, fail = 0;
const check = (ok: boolean, msg: string) => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${msg}`); };
const ctx = (role: string, userId = "me") => ({ role, userId, firmId: "f" } as any);
const row = (id: string) => ({ id, name: "X", role: "staff", costRatePerHour: 500, crmAccess: true, passwordHash: "h" });

const adminOwn = redactDirectoryRow(ctx("admin"), row("me"));
check(adminOwn.costRatePerHour === 500 && !("passwordHash" in adminOwn), "admin own row: rate kept, hash gone");
check(redactDirectoryRow(ctx("admin"), row("other")).costRatePerHour === 500, "admin colleague row: rate kept");
for (const role of ["team_lead", "staff", "accounts"]) {
  const own = redactDirectoryRow(ctx(role), row("me"));
  check(!("costRatePerHour" in own), `${role} own row: no cost rate`);
  check(own.crmAccess === true, `${role} own row: Leads access flag kept`);
  const other = redactDirectoryRow(ctx(role), row("other"));
  check(!("costRatePerHour" in other) && !("crmAccess" in other), `${role} colleague row: no rate, no Leads flag`);
}
// Retest finds (round 3): no sessionVersion anywhere; a Team Lead's colleague rows carry no phone number.
const full = (id: string) => ({ ...row(id), phone: "98", sessionVersion: 2 });
for (const role of ["admin", "team_lead", "staff", "accounts"]) {
  check(!("sessionVersion" in redactDirectoryRow(ctx(role), full("me"))), `${role} own row: no session field`);
  check(!("sessionVersion" in redactDirectoryRow(ctx(role), full("other"))), `${role} colleague row: no session field`);
}
check(!("phone" in redactDirectoryRow(ctx("team_lead"), full("other"))), "team_lead colleague row: no phone");
check(redactDirectoryRow(ctx("team_lead"), full("me")).phone === "98", "team_lead own row: phone kept");
check(redactDirectoryRow(ctx("admin"), full("other")).phone === "98", "admin colleague row: phone kept");
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
