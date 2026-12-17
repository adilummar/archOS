import { leaveTypeLabel as l } from "./src/lib/leave-type-label";
let f = 0; const eq = (a: unknown, b: unknown, n: string) => { if (a !== b) { f++; console.log("FAIL", n, a, b); } else console.log("ok", n); };
eq(l("annual"), "Annual", "lower-case code gets a capital");
eq(l("sick"), "Sick", "sick");
eq(l("comp_off"), "Comp off", "underscores become spaces");
eq(l("Annual"), "Annual", "already capitalised stays");
eq(l(""), "Leave", "empty code");
eq(l(null), "Leave", "no code");
console.log(f ? `${f} failed` : "all passed"); process.exit(f ? 1 : 0);
