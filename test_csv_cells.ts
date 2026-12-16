/** STAFF-04: CSV cells stay text in Excel. Run: npx ts-node -r tsconfig-paths/register --transpile-only test_csv_cells.ts */
import { csvCell, toCsv } from "./src/lib/csv";
let failed = 0;
const check = (ok: boolean, label: string) => { console.log(`${ok ? "PASS" : "FAIL"} ${label}`); if (!ok) failed++; };
check(csvCell('=HYPERLINK("http://x","y")') === `"'=HYPERLINK(""http://x"",""y"")"`, "a formula gets an apostrophe and its quotes doubled");
check(csvCell("@SUM(A1)") === "'@SUM(A1)", "an @ formula gets an apostrophe");
check(csvCell("+91 9876543210") === "+91 9876543210", "a phone number is left alone");
check(csvCell("Room #4, East") === `"Room #4, East"`, "a comma is quoted and # kept");
check(csvCell("Aarav") === "Aarav", "plain text is unchanged");
check(toCsv([["a", "b"]]) === "﻿a,b\r\n", "rows start with the UTF-8 mark");
console.log(`\n=== test_csv_cells: ${failed ? `${failed} failed` : "all passed"} ===`);
process.exit(failed ? 1 : 0);
