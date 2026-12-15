// A project with an area but no brief must not show its stored meta text as the description.
import { briefWhenNoClean } from "./src/lib/project-brief";
let failed = 0;
const check = (ok: boolean, label: string) => { if (!ok) failed++; console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}`); };
check(briefWhenNoClean('<!-- meta: {"plotArea":"10 cents"} -->') === "", "meta-only text becomes an empty brief");
check(briefWhenNoClean(null) === null && briefWhenNoClean(undefined) === undefined, "no description stays as it was");
check(briefWhenNoClean("Villa for the Nair family") === "Villa for the Nair family", "a plain brief is untouched");
console.log(`\n=== test_project_brief_clean: ${failed ? failed + " failed" : "all passed"} ===`);
process.exit(failed ? 1 : 0);
