/**
 * Pure tests for src/lib/staff-calendar.ts (Staff dashboard calendar). No database. Run: ts-node --transpile-only test_staff_calendar.ts
 */
import { addDays, weekStart, weekDates, monthGrid, shiftAnchor, visibleRange, rangeTitle, buildCalendar, summarize } from "./src/lib/staff-calendar";

let pass = 0, fail = 0;
const check = (c: unknown, l: string) => { if (c) { pass++; console.log("  PASS  " + l); } else { fail++; console.log("  FAIL  " + l); } };

const TZ = "Asia/Kolkata", ME = "me", OTHER = "other", TODAY = "2026-11-30"; // a Monday

console.log("\n[dates]");
check(weekStart("2026-11-30") === "2026-11-30" && weekStart("2026-12-06") === "2026-11-30" && weekStart("2026-12-07") === "2026-12-07", "weeks start on Monday (Sunday belongs to the week before)");
check(weekDates("2026-12-02").join() === "2026-11-30,2026-12-01,2026-12-02,2026-12-03,2026-12-04,2026-12-05,2026-12-06", "week = 7 days Mon..Sun");
const g = monthGrid("2026-11-15");
check(g.length === 6 && g[0][0] === "2026-10-26" && g[5][6] === "2026-12-06" && g.every((r) => r.length === 7), "Nov 2026 (starts on a Sunday, ends on a Monday): 6 rows, Oct 26 .. Dec 6");
check(monthGrid("2026-02-10").length === 5 && monthGrid("2026-02-10")[0][0] === "2026-01-26" && monthGrid("2026-02-10")[4][6] === "2026-03-01", "Feb 2026: 5 rows, Jan 26 .. Mar 1");
check(monthGrid("2026-08-10").length === 6, "Aug 2026 needs 6 rows");
check(shiftAnchor("2026-01-31", "month", 1) === "2026-02-01" && shiftAnchor("2026-03-31", "month", -1) === "2026-02-01", "month step lands on the 1st (no overflow from a 31st)");
check(shiftAnchor("2026-12-01", "month", 1) === "2027-01-01" && shiftAnchor("2026-01-15", "month", -1) === "2025-12-01", "month step crosses the year both ways");
check(shiftAnchor("2026-11-30", "week", 1) === "2026-12-07" && shiftAnchor("2026-11-30", "week", -1) === "2026-11-23", "week step = 7 days");
check(visibleRange("2026-11-30", "week").from === "2026-11-30" && visibleRange("2026-11-30", "month").to === "2026-12-06", "visible range: the week / the whole grid");
check(rangeTitle("2026-11-30", "month") === "November 2026" && rangeTitle("2026-11-30", "week") === "30 Nov – 6 Dec 2026" && rangeTitle("2026-12-02", "week") === "30 Nov – 6 Dec 2026" && rangeTitle("2026-11-10", "week") === "9 – 15 Nov 2026", "titles");
check(addDays("2026-02-28", 1) === "2026-03-01" && addDays("2026-12-31", 1) === "2027-01-01", "addDays handles month / year ends");

console.log("\n[items]");
const range = { from: "2026-10-26", to: "2026-12-06" };
const task = (id: string, due: string | null, status = "in_progress", assigneeId: string | null | undefined = ME) => ({ id, title: id, status, dueDate: due, projectId: "p1", projectName: "Villa", assigneeId });
const ev = (id: string, date: string, status = "scheduled", attendees = [{ userId: ME }], time = "10:00") => ({ id, projectId: "p1", projectName: "Villa", title: id, date, time, status, attendees });
const cal = buildCalendar({
  meId: ME, tz: TZ, today: TODAY, ...range,
  tasks: [
    task("due-today", "2026-11-30T18:29:00.000Z"), // 30 Nov 23:59 IST
    task("late-evening-utc", "2026-12-01T20:00:00.000Z"), // = 2 Dec 01:30 IST: the FIRM day, not the UTC day
    task("overdue", "2026-11-25T06:00:00.000Z"),
    task("done", "2026-11-26T06:00:00.000Z", "completed"),
    task("cancelled", "2026-11-26T06:00:00.000Z", "cancelled"),
    task("no-date", null),
    task("someone-elses", "2026-11-30T06:00:00.000Z", "in_progress", OTHER),
    task("outside", "2027-03-01T06:00:00.000Z"),
  ],
  meetings: [ev("m-future", "2026-12-02"), ev("m-held", "2026-11-27", "held"), ev("m-cancelled", "2026-12-03", "cancelled"), ev("m-not-invited", "2026-12-03", "scheduled", [{ userId: OTHER }]), ev("m-past-sched", "2026-11-20", "scheduled")],
  visits: [ev("v-1", "2026-12-02", "scheduled", [{ userId: ME }], "09:00")],
  leave: [{ id: "L1", userId: ME, type: "casual", startDate: "2026-12-03", endDate: "2026-12-05", status: "approved" }, { id: "L2", userId: ME, type: "sick", startDate: "2026-12-04", endDate: "2026-12-04", status: "pending" }, { id: "L3", userId: ME, type: "x", startDate: "2026-12-04", endDate: "2026-12-04", status: "rejected" }, { id: "L4", userId: OTHER, type: "casual", startDate: "2026-12-03", endDate: "2026-12-03", status: "approved" }],
  holidays: [{ name: "Winter break", date: "2026-12-01" }, { name: "New Year", date: "2020-11-27", isRecurring: true }, { name: "Elsewhere", date: "2026-12-20" }],
});
const titles = (d: string) => (cal.get(d) ?? []).map((i) => i.title);
check(titles("2026-11-30").includes("due-today") && !titles("2026-11-30").includes("someone-elses"), "a task due today shows on today; someone else's task never does");
check(titles("2026-12-02").includes("late-evening-utc") && !titles("2026-12-01").includes("late-evening-utc"), "a due time is placed on the FIRM-timezone day (not the UTC day)");
check((cal.get("2026-11-25") ?? []).find((i) => i.title === "overdue")?.tone === "overdue", "open and past due = overdue");
check((cal.get("2026-11-26") ?? []).map((i) => i.title).join() === "done" && cal.get("2026-11-26")![0].tone === "done", "a completed task is shown muted (done); a cancelled one is not shown");
const all = [...cal.values()].flat().map((i) => i.title);
check(!all.includes("no-date") && !all.includes("outside"), "a task without a due date, or outside the visible range, is not shown");
check(titles("2026-12-02").includes("m-future") && titles("2026-11-27").includes("m-held") && !all.includes("m-cancelled") && !all.includes("m-not-invited"), "meetings: only the ones I'm invited to, never cancelled; held kept");
check((cal.get("2026-11-27") ?? []).find((i) => i.title === "m-held")?.tone === "done" && (cal.get("2026-11-20") ?? []).find((i) => i.title === "m-past-sched")?.tone === "overdue", "held = done; scheduled in the past = overdue");
check((cal.get("2026-12-02") ?? []).map((i) => i.title).join() === "v-1,m-future,late-evening-utc" || (cal.get("2026-12-02") ?? []).map((i) => i.kind).join() === "meeting,siteVisit,task", "a day lists meetings, then site visits, then tasks");
check(titles("2026-12-03").join() === "On leave" && titles("2026-12-05").join() === "On leave", "approved leave covers every day of its range; another person's leave never shows");
check(titles("2026-12-04").slice().sort().join() === "Leave (pending),On leave" && !titles("2026-12-04").includes("x"), "pending leave shown as pending; rejected never");
check(titles("2026-12-01").includes("Winter break") && titles("2026-11-27").includes("New Year") && !all.includes("Elsewhere"), "holidays: exact date, and a recurring one repeats on its month-day; outside the range is dropped");
check((cal.get("2026-12-01") ?? [])[0].kind === "holiday", "a holiday sorts first in its day");

console.log("\n[no data / flags off]");
const empty = buildCalendar({ meId: ME, tz: TZ, today: TODAY, ...range, tasks: [], meetings: null, visits: null, leave: null, holidays: null });
check(empty.size === 0, "nothing (or null = feature off) gives an empty calendar, not an error");
const noMeet = buildCalendar({ meId: ME, tz: TZ, today: TODAY, ...range, meetings: null, visits: [ev("v", "2026-12-02")] });
check([...noMeet.values()].flat().every((i) => i.kind === "siteVisit"), "meetings off (null): only visits appear");

console.log("\n[summary]");
const s = summarize([...cal.values()].flat());
check(s.meetings === 2 && s.visits === 1 && s.tasks === 3 && s.overdue === 2, `summary counts open items only (got ${JSON.stringify(s)})`);

console.log(`\n=== staff calendar: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
