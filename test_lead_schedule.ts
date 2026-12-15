/**
 * Pure tests for src/lib/lead-schedule.ts (Team Lead "Schedule" tab). No database. Run: ts-node --transpile-only test_lead_schedule.ts
 */
import { splitEvents, teamLeave, holidaysAhead, groupByDate, addDaysStr } from "./src/lib/lead-schedule";
import { summarizeAttendanceWeek } from "./src/lib/my-work";

let pass = 0, fail = 0;
const check = (c: unknown, l: string) => { if (c) { pass++; console.log("  PASS  " + l); } else { fail++; console.log("  FAIL  " + l); } };

const NOW = Date.parse("2026-12-01T10:00:00Z");
const ev = (id: string, startsAt: string, status = "scheduled", title = id) => ({ id, projectId: "p", projectName: "P", title, date: startsAt.slice(0, 10), time: "10:00", startsAt, status });

console.log("\n[events]");
const r = splitEvents([
  { kind: "meeting", e: ev("past-sched", "2026-11-30T09:00:00Z") },
  { kind: "siteVisit", e: ev("held", "2026-11-29T09:00:00Z", "held") },
  { kind: "meeting", e: ev("cancelled", "2026-12-02T09:00:00Z", "cancelled") },
  { kind: "meeting", e: ev("soon", "2026-12-02T09:00:00Z") },
  { kind: "siteVisit", e: ev("sooner", "2026-12-01T11:00:00Z") },
  { kind: "meeting", e: ev("far", "2026-12-30T09:00:00Z") },
  { kind: "meeting", e: ev("edge", "2026-12-15T10:00:00Z") },
  { kind: "meeting", e: { ...ev("bad", "not-a-date") } },
], NOW, 14);
check(r.needsAction.map((x) => x.id).join() === "past-sched", "a scheduled event whose start has passed needs action; held / cancelled never do");
check(r.upcoming.map((x) => x.id).join() === "sooner,soon,edge", "upcoming = scheduled within 14 days, soonest first (the 14-day edge is included, far / cancelled are not)");
check(r.upcoming[0].kind === "siteVisit" && r.upcoming[1].kind === "meeting", "the kind is kept");
check(!r.upcoming.some((x) => x.id === "bad") && !r.needsAction.some((x) => x.id === "bad"), "an unparseable start is dropped, not guessed");
check(splitEvents([], NOW, 14).upcoming.length === 0, "no events -> empty (no filler)");

console.log("\n[leave]");
const L = [
  { id: "a", userId: "u1", type: "casual", startDate: "2026-12-01", endDate: "2026-12-02", status: "approved", user: { name: "Asha" } },
  { id: "me", userId: "me", type: "casual", startDate: "2026-12-03", endDate: "2026-12-03", status: "approved", user: { name: "Me" } },
  { id: "pend", userId: "u2", type: "sick", startDate: "2026-12-03", endDate: "2026-12-03", status: "pending", user: { name: "Ben" } },
  { id: "past", userId: "u3", type: "sick", startDate: "2026-11-20", endDate: "2026-11-21", status: "approved", user: { name: "Cy" } },
  { id: "later", userId: "u4", type: "annual", startDate: "2026-12-10", endDate: "2026-12-12", status: "approved", user: { name: "Dee" } },
  { id: "toofar", userId: "u5", type: "annual", startDate: "2027-01-10", endDate: "2027-01-12", status: "approved", user: { name: "Eli" } },
  { id: "ongoing", userId: "u6", type: "annual", startDate: "2026-11-28", endDate: "2026-12-05", status: "approved", user: { name: "Flo" } },
];
const tl = teamLeave(L, "me", "2026-12-01", 14);
check(tl.map((x) => x.id).join() === "ongoing,a,later", "approved, not mine, not ended, within 14 days, ordered by start (pending / past / too far / mine excluded)");
check(tl.find((x) => x.id === "a")!.now === true && tl.find((x) => x.id === "later")!.now === false, "'now' is true only when the leave has started");
check(teamLeave([], "me", "2026-12-01", 14).length === 0, "no leave -> empty");

console.log("\n[holidays / grouping]");
const h = holidaysAhead([{ name: "Past", date: "2026-11-30" }, { name: "Today", date: "2026-12-01" }, { name: "Soon", date: "2026-12-10" }, { name: "Far", date: "2027-02-01" }], "2026-12-01", 14);
check(h.map((x) => x.name).join() === "Today,Soon", "holidays from today to the window end only");
const g = groupByDate([{ date: "2026-12-01", n: 1 }, { date: "2026-12-01", n: 2 }, { date: "2026-12-02", n: 3 }]);
check(g.length === 2 && g[0].items.length === 2 && g[1].date === "2026-12-02", "groupByDate keeps order and groups by day");
check(addDaysStr("2026-12-30", 3) === "2027-01-02" && addDaysStr("2026-03-01", -1) === "2026-02-28", "addDaysStr crosses month / year boundaries");

console.log("\n[attendance week summary (My Desk workday block)]");
const W = summarizeAttendanceWeek([
  { date: "2026-11-30", effectiveWorkMinutes: 300, lateStatus: "on_time" },   // Monday
  { date: "2026-12-01", effectiveWorkMinutes: 200, lateStatus: "late" },
  { date: "2026-11-29", effectiveWorkMinutes: 999, lateStatus: "late" },      // last Sunday: not this week
  { date: "2026-12-04", effectiveWorkMinutes: 999, lateStatus: "late" },      // future: not counted
  { date: "2026-12-01", totalWorkMinutes: 50, lateStatus: null },             // second row same day (stored total used when no effective)
], "2026-12-02");
check(W.minutes === 550 && W.days === 2 && W.late === 1, `Monday to today only: 550 min, 2 days, 1 late (got ${JSON.stringify(W)})`);
const E0 = summarizeAttendanceWeek([], "2026-12-02");
check(E0.minutes === 0 && E0.days === 0 && E0.late === 0, "no history -> zeros (the UI shows a dash until history loads, never a made-up number)");

console.log(`\n=== lead schedule: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
