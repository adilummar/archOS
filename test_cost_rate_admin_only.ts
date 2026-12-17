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
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
