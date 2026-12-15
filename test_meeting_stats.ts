/**
 * Meetings tab numbers (src/lib/meeting-stats.ts). Pure functions: no database.
 * Run: npx ts-node --transpile-only --compiler-options '{"module":"CommonJS","moduleResolution":"node"}' test_meeting_stats.ts
 */
import { actualMinutesOf, agendaSummary, hm, meetingStats, rangesFor, startsIn, timeRange, type MeetingLike } from "./src/lib/meeting-stats";

let pass = 0, fail = 0;
function check(cond: unknown, label: string) { if (cond) { pass++; console.log(`  PASS  ${label}`); } else { fail++; console.log(`  FAIL  ${label}`); } }

const TODAY = "2026-12-10"; // a Thursday; week Mon 7 - Sun 13 Dec
const mk = (over: Partial<MeetingLike>): MeetingLike => ({ status: "scheduled", date: TODAY, time: "10:00", startsAt: `${TODAY}T04:30:00.000Z`, durationMinutes: 60, overdue: false, meetingTypeName: null, attendees: [], ...over });
const att = (name: string, attended: boolean | null) => ({ userId: name, name, attended });

console.log("\n[1] Ranges");
const r = rangesFor(TODAY);
check(r.weekStart === "2026-12-07" && r.weekEnd === "2026-12-13", "the week runs Monday 7 to Sunday 13 Dec");
check(r.monthStart === "2026-12-01" && r.monthEnd === "2026-12-31", "the month is December");
check(rangesFor("2026-12-07").weekStart === "2026-12-07" && rangesFor("2026-12-13").weekStart === "2026-12-07", "a Monday and a Sunday belong to the same week");

console.log("\n[2] Counts and time");
const list: MeetingLike[] = [
  mk({ status: "held", date: "2026-12-07", durationMinutes: 60, meetingTypeName: "Client discussion", attendees: [att("Ziyad", true), att("Fathima", true)] }),
  mk({ status: "held", date: "2026-11-28", durationMinutes: 90, meetingTypeName: "Client discussion", attendees: [att("Ziyad", true), att("Fathima", false)] }),
  mk({ status: "held", date: "2026-11-20", durationMinutes: 75, meetingTypeName: null, attendees: [att("Malik", true), att("Ziyad", null)] }),
  mk({ status: "scheduled", date: "2026-12-10", durationMinutes: 60 }),
  mk({ status: "scheduled", date: "2026-12-12", durationMinutes: 45 }),
  mk({ status: "scheduled", date: "2026-12-21", durationMinutes: 90 }),
  mk({ status: "cancelled", date: "2026-12-09", durationMinutes: 30 }),
  mk({ status: "scheduled", date: "2027-01-04", durationMinutes: 60 }),
];
const s = meetingStats(list, TODAY);
check(s.thisWeek === 3, `this week counts held + scheduled, not cancelled (got ${s.thisWeek})`);
check(s.thisMonth === 4, `this month counts December only, not cancelled (got ${s.thisMonth})`);
check(s.held === 3 && s.heldMinutes === 225, `held: 3 meetings, 225 min (got ${s.held}, ${s.heldMinutes})`);
check(s.avgHeldMinutes === 75, "average 75 min per held meeting");
check(s.scheduledThisWeekMinutes === 105, `scheduled this week: 60 + 45 = 105 min (got ${s.scheduledThisWeekMinutes})`);
check(JSON.stringify(s.byType) === JSON.stringify([{ label: "Client discussion", minutes: 150 }, { label: "No type", minutes: 75 }]), "by type, largest first; untyped meetings grouped as 'No type'");
check(JSON.stringify(s.byPerson) === JSON.stringify([{ label: "Ziyad", minutes: 150 }, { label: "Malik", minutes: 75 }, { label: "Fathima", minutes: 60 }]), "by person counts only meetings they attended (absent and unmarked skipped)");
const none = meetingStats([], TODAY);
check(none.held === 0 && none.avgHeldMinutes === null && none.byType.length === 0, "no meetings: zeros, no average");

console.log("\n[3] Formatting");
check(hm(225) === "3h 45m" && hm(45) === "45m" && hm(120) === "2h" && hm(0) === "0m", "hm");
const now = new Date("2026-12-10T02:15:00.000Z").getTime();
check(startsIn("2026-12-10T04:30:00.000Z", now) === "starts in 2h 15m", "starts in 2h 15m");
check(startsIn("2026-12-10T02:20:00.000Z", now) === "starts in 5 min", "starts in 5 min");
check(startsIn("2026-12-11T02:15:00.000Z", now) === "starts tomorrow", "starts tomorrow");
check(startsIn("2026-12-14T02:15:00.000Z", now) === "starts in 4 days", "starts in 4 days");
check(startsIn("2026-12-10T02:00:00.000Z", now) === "started 15 min ago", "started 15 min ago");
check(timeRange("10:00", 60) === "10:00 – 11:00" && timeRange("23:30", 60) === "23:30 – 00:30" && timeRange("15:00", 45) === "15:00 – 15:45", "time range (wraps past midnight)");
check(agendaSummary("1. Site brief\n2. Client requirements\n3. Scope & fee") === "Site brief · client requirements · scope & fee", "agenda summary drops list numbers");
check(agendaSummary("- a\n- b\n- c\n- d\n- e\n- f") === "a · b · c · d · +2 more", "agenda summary caps at 4 items");
check(agendaSummary(null) === "" && agendaSummary("  \n ") === "", "empty agenda");

console.log("\n[4] Actual times (step 4 timer)");
const timedList: MeetingLike[] = [
  mk({ status: "held", durationMinutes: 60, meetingTypeName: "Design review", attendees: [att("Ziyad", true)], actualStartAt: "2026-12-08T04:30:00.000Z", actualEndAt: "2026-12-08T05:45:00.000Z" }),
  mk({ status: "held", durationMinutes: 60, meetingTypeName: "Design review", attendees: [att("Ziyad", true)], actualStartAt: "2026-12-09T04:30:00.000Z", actualEndAt: "2026-12-09T05:15:00.000Z" }),
  mk({ status: "held", durationMinutes: 30, meetingTypeName: null, attendees: [] }),
  mk({ status: "held", durationMinutes: 45, attendees: [], actualStartAt: "2026-12-09T04:30:00.000Z", actualEndAt: null }),
];
const t = meetingStats(timedList, TODAY);
check(t.heldMinutes === 75 + 45 + 30 + 45, `timed meetings count their actual minutes, the rest their scheduled length (got ${t.heldMinutes})`);
check(t.timed === 2 && t.pctOfPlanned === 100, `% of planned covers timed meetings only: 120 of 120 min = 100% (got ${t.timed}, ${t.pctOfPlanned})`);
check(t.byType[0].label === "Design review" && t.byType[0].minutes === 120 && t.byPerson[0].minutes === 120, "by type and by person use actual minutes too");
check(meetingStats(list, TODAY).pctOfPlanned === null && meetingStats(list, TODAY).timed === 0, "no timed meetings: no % of planned");
check(actualMinutesOf({ actualStartAt: "2026-12-09T04:30:00.000Z", actualEndAt: "2026-12-09T05:10:00.000Z" }) === 40 && actualMinutesOf({ actualStartAt: "2026-12-09T04:30:00.000Z" }) === null, "actualMinutesOf");

console.log(`\n=== meeting stats: ${pass} passed, ${fail} failed ===`);
if (fail) process.exit(1);
