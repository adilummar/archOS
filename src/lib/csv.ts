/** CSV text that opens safely in Excel. No Node imports, so screens can use it too (audit STAFF-04). */

/** Quoted where needed. Text that a spreadsheet would run as a formula gets an apostrophe in front; phone numbers are left alone. */
export function csvCell(value: string): string {
  const v = /^[=+\-@\t\r]/.test(value) && !/^[+-]?[\d\s().,-]*$/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** The mark at the start tells Excel that the file is UTF-8. */
export const toCsv = (rows: string[][]): string => "﻿" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

/** Saves rows as a .csv download in the browser. A Blob keeps every character, # included. */
export function downloadCsv(filename: string, rows: string[][]): void {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
