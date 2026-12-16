import { retiredPathRedirect as r } from "./src/lib/retired-paths";
let f = 0; const eq = (a: unknown, b: unknown, n: string) => { if (a !== b) { f++; console.log("FAIL", n, a, b); } else console.log("ok", n); };
eq(r("/archdemo/time", ""), "/archdemo/attendance", "time");
eq(r("/archdemo/workspace/", ""), "/archdemo/dashboard", "workspace slash");
eq(r("/archdemo/my-desk", "?tab=tasks&x=1"), "/archdemo/me?x=1&tab=work", "my-desk tab");
eq(r("/archdemo/my-desk", ""), "/archdemo/me", "my-desk plain");
eq(r("/archdemo/timeline", ""), null, "not timeline");
eq(r("/archdemo/projects/time", ""), null, "nested");
console.log(f ? `${f} failed` : "all passed"); process.exit(f ? 1 : 0);
