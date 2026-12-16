// ISO-03: a firm page's module comes from the first segment after the slug, so deep links count too (no database).
import { firmHasModuleFor, requiredFeatureForPath } from "./src/lib/module-routes";

let passed = 0, failed = 0;
const check = (ok: boolean, label: string) => { if (ok) passed++; else failed++; console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}`); };

check(requiredFeatureForPath("/archdemo/finance") === "FINANCE", "the Finance page needs Finance");
check(requiredFeatureForPath("/archdemo/finance/invoices/abc") === "FINANCE", "a deep Finance link needs Finance too");
check(requiredFeatureForPath("/archdemo/projects/p1/meetings") === "PROJECTS", "a project's Meetings tab is a Projects page");
check(requiredFeatureForPath("/archdemo/settings") === null, "settings belongs to no module");
check(requiredFeatureForPath("/archdemo/constructor") === null, "an object property name is not a module");
check(firmHasModuleFor("/a/clients", ["FINANCE"]) && firmHasModuleFor("/a/clients", ["CRM"]) && !firmHasModuleFor("/a/clients", ["TASKS"]), "Clients opens with CRM or Finance");
check(!firmHasModuleFor("/a/crm/leads/1", ["DASHBOARD"]), "a firm without CRM is kept off CRM deep links");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
