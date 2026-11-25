/**
 * Unit tests for src/lib/event-counts-format.ts (pure). Run: .\scripts\predeploy-check.ps1 -Tests test_event_counts_format.ts
 */
import { formatHeldScheduled, describeCounts } from "./src/lib/event-counts-format";

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}

assert(formatHeldScheduled({ held: 3, scheduled: 1 }) === "3 held · 1 scheduled", "'3 held · 1 scheduled'");
assert(formatHeldScheduled({ held: 0, scheduled: 0 }) === "0 held · 0 scheduled", "a project with none: zeros, not hidden");
assert(formatHeldScheduled(null) === null && formatHeldScheduled(undefined) === null, "feature off / not loaded => null (show nothing)");
assert(formatHeldScheduled({ held: -2, scheduled: NaN }) === "0 held · 0 scheduled", "negative / NaN never leak into the text");
assert(formatHeldScheduled({ held: 2.9, scheduled: 1 }) === "2 held · 1 scheduled", "whole numbers");
assert(!/cancel/.test(formatHeldScheduled({ held: 1, scheduled: 1 })!), "cancelled is never part of the main text");
assert(describeCounts({ held: 3, scheduled: 2, overdue: 1, cancelled: 4 }) === "3 held · 2 scheduled (1 of the scheduled are overdue, 4 cancelled (not counted))", "tooltip: overdue is explained as part of scheduled, cancelled as not counted");
assert(describeCounts({ held: 1, scheduled: 0 }) === "1 held · 0 scheduled", "tooltip without extras");
assert(describeCounts(null) === null, "tooltip null when off");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
