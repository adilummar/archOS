/**
 * Pure tests for src/lib/leave-balance.ts (Leave module + Me tab). No database. Run: npx ts-node --transpile-only test_leave_balance.ts
 */
import {
  leaveYearOf, leaveYearRange, leaveYearLabel, requestDays, splitRequestByYear, computeBalances, checkAgainstBalance,
  normalizeStartMonth, roundHalf, type LeaveTypeRule,
} from "./src/lib/leave-balance";

let pass = 0, fail = 0;
const check = (c: unknown, l: string) => { if (c) { pass++; console.log("  PASS  " + l); } else { fail++; console.log("  FAIL  " + l); } };

console.log("\n[leave year]");
check(leaveYearOf("2026-12-31", 1) === 2026 && leaveYearOf("2027-01-01", 1) === 2027, "January year: Dec 31 and Jan 1 fall in different years");
check(leaveYearOf("2027-03-31", 4) === 2026 && leaveYearOf("2027-04-01", 4) === 2027, "April year: Mar 31 2027 is still 2026-27, Apr 1 starts 2027-28");
check(JSON.stringify(leaveYearRange(2026, 1)) === JSON.stringify({ start: "2026-01-01", end: "2026-12-31" }), "January year range");
check(JSON.stringify(leaveYearRange(2026, 4)) === JSON.stringify({ start: "2026-04-01", end: "2027-03-31" }), "April year range ends Mar 31 next year");
check(leaveYearRange(2027, 3).end === "2028-02-29", "a March year ending in a leap February ends on the 29th");
check(leaveYearLabel(2026, 1) === "2026" && leaveYearLabel(2026, 4) === "2026-27" && leaveYearLabel(2099, 4) === "2099-00", "labels");
check(normalizeStartMonth(0) === 1 && normalizeStartMonth(13) === 1 && normalizeStartMonth("4") === 4 && normalizeStartMonth(null) === 1, "bad start month falls back to January");

console.log("\n[request days]");
check(requestDays({ days: 3 }) === 3 && requestDays({ days: 1, halfDay: "first" }) === 0.5 && requestDays({ days: -2 }) === 0, "whole, half, never negative");
check(roundHalf(0.1 + 0.2 + 0.2) === 0.5 && roundHalf(2.75) === 3, "rounding to half days");

// Working days for split tests: every day Mon-Fri counts (no holidays).
const weekdays = (from: string, to: string) => {
  let n = 0; const d = new Date(from + "T00:00:00Z"); const end = new Date(to + "T00:00:00Z");
  while (d <= end) { const w = d.getUTCDay(); if (w !== 0 && w !== 6) n++; d.setUTCDate(d.getUTCDate() + 1); }
  return n;
};

console.log("\n[split across leave years]");
check(JSON.stringify(splitRequestByYear({ startDate: "2026-06-01", endDate: "2026-06-05", days: 5 }, 1, weekdays)) === JSON.stringify([{ year: 2026, days: 5 }]), "inside one year: the stored count is kept");
// Tue 29 Dec 2026 - Fri 1 Jan 2027: 3 days in 2026 (Tue, Wed, Thu), 1 in 2027
check(JSON.stringify(splitRequestByYear({ startDate: "2026-12-29", endDate: "2027-01-01", days: 4 }, 1, weekdays)) === JSON.stringify([{ year: 2026, days: 3 }, { year: 2027, days: 1 }]), "crossing Jan 1: split by working days");
// stored count lower than the calendar says (a holiday was added later): the parts still add up to the stored count
const s2 = splitRequestByYear({ startDate: "2026-12-29", endDate: "2027-01-01", days: 3 }, 1, weekdays);
check(s2.reduce((a, p) => a + p.days, 0) === 3 && s2[0].days === 3 && s2.length === 1, "parts never exceed the stored count (empty last part dropped)");
check(JSON.stringify(splitRequestByYear({ startDate: "2027-03-30", endDate: "2027-04-02", days: 4 }, 4, weekdays)) === JSON.stringify([{ year: 2026, days: 2 }, { year: 2027, days: 2 }]), "crossing Apr 1 for an April year");
check(JSON.stringify(splitRequestByYear({ startDate: "2026-12-31", endDate: "2026-12-31", days: 1, halfDay: "second" }, 1, weekdays)) === JSON.stringify([{ year: 2026, days: 0.5 }]), "half day stays 0.5 in its year");

console.log("\n[balances]");
const annual: LeaveTypeRule = { code: "annual", name: "Annual", yearlyDays: 21, carryForwardMax: 0, startYear: 2026 };
const sick: LeaveTypeRule = { code: "sick", name: "Sick", yearlyDays: null, carryForwardMax: 0, startYear: 2026 };
const casual: LeaveTypeRule = { code: "casual", name: "Casual", yearlyDays: 6, carryForwardMax: 3, startYear: 2025 };
const empty = { allowances: [], adjustments: [], taken: [], pending: [] };

let b = computeBalances({ year: 2026, types: [annual, sick], ...empty });
check(b[0].allowed === 21 && b[0].left === 21 && b[0].taken === 0 && b[0].limited, "nothing taken: all 21 left");
check(b[1].limited === false && b[1].left === null && b[1].allowed === null, "no-limit type: no allowed / left");

b = computeBalances({ year: 2026, types: [annual, sick], ...empty,
  taken: [{ typeCode: "annual", year: 2026, days: 5 }, { typeCode: "sick", year: 2026, days: 3 }, { typeCode: "annual", year: 2025, days: 9 }],
  pending: [{ typeCode: "annual", year: 2026, days: 2 }] });
check(b[0].taken === 5 && b[0].left === 16 && b[0].pending === 2, "only this year's ANNUAL days come off Annual; pending shown, not subtracted");
check(b[1].taken === 3, "sick days are counted on their own (the old formula took them off Annual)");

b = computeBalances({ year: 2026, types: [annual], ...empty,
  allowances: [{ typeCode: "annual", year: 2026, days: 10 }],
  adjustments: [{ typeCode: "annual", year: 2026, days: 2 }, { typeCode: "annual", year: 2026, days: -0.5 }, { typeCode: "annual", year: 2027, days: 5 }],
  taken: [{ typeCode: "annual", year: 2026, days: 0.5 }] });
check(b[0].allowed === 10 && b[0].extra === 1.5 && b[0].left === 11, "own allowance replaces the type's number; extra +2 −0.5; another year's extra ignored");

b = computeBalances({ year: 2026, types: [annual], ...empty,
  allowances: [{ typeCode: "annual", year: 2026, days: 10 }, { typeCode: "annual", year: 2026, days: 12 }] });
check(b[0].allowed === 12, "the latest allowance wins");

b = computeBalances({ year: 2026, types: [annual], ...empty, taken: [{ typeCode: "annual", year: 2026, days: 23 }] });
check(b[0].left === -2, "over-taken shows a negative balance (never hidden)");

console.log("\n[carry forward]");
// casual: 6 a year, carry up to 3, policy from 2025
b = computeBalances({ year: 2026, types: [casual], ...empty, taken: [{ typeCode: "casual", year: 2025, days: 1 }] });
check(b[0].carried === 3 && b[0].left === 9, "5 left in 2025, carry capped at 3 → 6 + 3 = 9");
b = computeBalances({ year: 2026, types: [casual], ...empty, taken: [{ typeCode: "casual", year: 2025, days: 5 }] });
check(b[0].carried === 1 && b[0].left === 7, "1 left in 2025 → 1 carried");
b = computeBalances({ year: 2026, types: [casual], ...empty, taken: [{ typeCode: "casual", year: 2025, days: 8 }] });
check(b[0].carried === 0 && b[0].left === 6, "over-taken last year: nothing carried, nothing deducted");
b = computeBalances({ year: 2025, types: [casual], ...empty });
check(b[0].carried === 0, "first policy year: nothing carried from before the policy existed");
b = computeBalances({ year: 2027, types: [casual], ...empty, taken: [{ typeCode: "casual", year: 2026, days: 6 }] });
check(b[0].carried === 3 && b[0].left === 9, "chained: 2025 carries 3 into 2026 (9), 6 taken in 2026 → 3 left → 3 carried into 2027");
b = computeBalances({ year: 2026, types: [annual], ...empty, taken: [{ typeCode: "annual", year: 2025, days: 0 }] });
check(b[0].carried === 0, "carry limit 0: unused days lapse");
b = computeBalances({ year: 2026, types: [{ ...casual, startYear: -100000 }], ...empty });
check(b[0].carried === 3, "a corrupt start year does not recurse forever");

console.log("\n[over-balance check]");
const row = computeBalances({ year: 2026, types: [annual], ...empty, taken: [{ typeCode: "annual", year: 2026, days: 18 }], pending: [{ typeCode: "annual", year: 2026, days: 2 }] })[0];
check(JSON.stringify(checkAgainstBalance(row, 1)) === JSON.stringify({ over: false, leftAfter: 0 }), "3 left, 2 pending, asking 1 → exactly 0, allowed");
check(checkAgainstBalance(row, 1.5).over === true, "asking 1.5 → over");
check(JSON.stringify(checkAgainstBalance(row, 2, true)) === JSON.stringify({ over: false, leftAfter: 1 }), "approver of a pending 2-day request: its days are not counted twice");
check(checkAgainstBalance(computeBalances({ year: 2026, types: [sick], ...empty })[0], 99).over === false, "no-limit type is never over");
check(checkAgainstBalance(undefined, 3).over === false, "unknown type: not over (the server checks the type exists separately)");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
