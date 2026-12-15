/**
 * Unit tests for src/lib/event-backfill.ts (pure): legacy ActivityLog -> Meeting / SiteVisit mapping, skip reasons, exact-name matching,
 * and the database-target guard. Run: .\scripts\predeploy-check.ps1 -Tests test_event_backfill.ts
 */
import { planFromLog, buildNameIndex, matchNames, checkTarget, sourceRefOf, type LegacyLog, type PlanContext } from "./src/lib/event-backfill";

let passed = 0, failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); } else { failed++; console.error(`  ✗ ${msg}`); }
}

const TZ = "Asia/Kolkata";
const ctx = (over: Partial<PlanContext> = {}): PlanContext => ({
  timezone: TZ,
  projects: new Map([["P1", "active"], ["PX", "cancelled"]]),
  userIds: new Set(["U1", "U2"]),
  existingSourceRefs: new Set(),
  nativeEntityIds: new Set(),
  completedEntityIds: new Set(),
  ...over,
});
// 2026-11-10 10:45 IST = 05:15Z
const HELD_AT = new Date("2026-11-10T05:15:00.000Z");
const log = (over: Partial<LegacyLog> = {}): LegacyLog => ({
  id: "L1", userId: "U1", projectId: "P1", entity: "meeting", entityId: "E1", action: "completed", description: "Meeting held: Client design review",
  metadata: { kind: "meeting", title: "Client design review", location: "Client office", attendees: ["Asha Rao", "Ravi Nair"], durationMinutes: 45, outcome: "Approved as presented" },
  createdAt: HELD_AT, ...over,
});
const visit = (over: Partial<LegacyLog> = {}): LegacyLog => log({
  id: "L2", entity: "site_visit", entityId: "E2", description: "Site visit: Foundation inspection",
  metadata: { kind: "site_visit", purpose: "Foundation inspection", location: "Plot 4", visitedBy: "Ravi Nair", durationMinutes: 90, observations: "Work matches the drawings" }, ...over,
});
const skipOf = (l: LegacyLog, c = ctx()) => { const r = planFromLog(l, c); return "skip" in r ? r.skip : null; };
const planOf = (l: LegacyLog, c = ctx()) => { const r = planFromLog(l, c); if (!("plan" in r)) throw new Error("expected a plan, got skip " + r.skip); return r.plan; };

console.log("\n[1] meeting / completed -> HELD meeting");
let p = planOf(log());
assert(p.kind === "meeting" && p.status === "held", "held meeting");
assert(p.sourceRef === "activitylog:L1" && sourceRefOf("L1") === "activitylog:L1", "sourceRef is activitylog:<log id>");
assert(p.title === "Client design review" && p.location === "Client office" && p.durationMinutes === 45 && p.notes === "Approved as presented", "title, location, duration, outcome carried over");
assert(p.date === "2026-11-10" && p.time === "10:45", `date/time are the recorded moment in the firm timezone (got ${p.date} ${p.time})`);
assert(p.startsAt.toISOString() === HELD_AT.toISOString(), "startsAt is the same instant");
assert(p.heldAt?.toISOString() === HELD_AT.toISOString() && p.createdById === "U1", "heldAt = recorded moment, organiser = the log's user");
assert(p.mode === "in_person" && p.modeDefaulted, "no mode recorded: in_person, flagged as defaulted");
assert(p.attendeeNames.join("|") === "Asha Rao|Ravi Nair", "attendee names collected for matching");
assert(planOf(log({ metadata: { kind: "meeting", title: "X", mode: "teams" } })).mode === "teams", "a valid recorded mode is kept");
assert(planOf(log({ metadata: { kind: "meeting", title: "X", mode: "site_visit" } })).mode === "in_person", "an invalid mode ('site_visit' is not a meeting mode) falls back");
assert(planOf(log({ metadata: { kind: "meeting", title: "X", durationMinutes: 2 } })).durationMinutes === 60, "out-of-range duration falls back to the default");
assert(planOf(log({ metadata: { kind: "meeting", title: "X", attendees: ["A", "A", " ", 5] } })).attendeeNames.join("|") === "A", "duplicate / blank / non-text attendees dropped");

console.log("\n[2] meeting / scheduled -> SCHEDULED meeting");
p = planOf(log({ id: "L3", action: "scheduled", metadata: { kind: "meeting", title: "Client design review", date: "2026-12-02", time: "11:00", location: "Client office" } }));
assert(p.status === "scheduled" && p.heldAt === null && p.notes === null, "scheduled, no held fields");
assert(p.date === "2026-12-02" && p.time === "11:00" && p.startsAt.toISOString() === "2026-12-02T05:30:00.000Z", "date/time from the entry; 11:00 IST = 05:30Z");
assert(p.attendeeNames.length === 0, "a scheduled entry lists no attendees");
assert(skipOf(log({ action: "scheduled", metadata: { kind: "meeting", title: "X", date: "2026-02-30", time: "11:00" } })) === "bad_date_or_time", "impossible date skipped");
assert(skipOf(log({ action: "scheduled", metadata: { kind: "meeting", title: "X", date: "2026-12-02", time: "25:00" } })) === "bad_date_or_time", "impossible time skipped");
assert(skipOf(log({ action: "scheduled", metadata: { kind: "meeting", title: "X" } })) === "bad_date_or_time", "missing date skipped");
assert(skipOf(log({ action: "scheduled", projectId: "PX", metadata: { kind: "meeting", title: "X", date: "2026-12-02", time: "11:00" } })) === "project_cancelled", "scheduled on a cancelled project skipped");
assert(!!planOf(log({ projectId: "PX" })) , "a held (past) meeting on a cancelled project is still history: imported");
assert(skipOf(log({ action: "scheduled", metadata: { kind: "meeting", title: "X", date: "2026-12-02", time: "11:00" } }), ctx({ completedEntityIds: new Set(["E1"]) })) === "superseded_by_completed", "scheduled entry superseded by a completed entry of the same meeting");

console.log("\n[3] site_visit / completed -> HELD site visit");
p = planOf(visit());
assert(p.kind === "siteVisit" && p.status === "held" && p.mode === null, "held site visit, no meeting mode");
assert(p.title === "Foundation inspection" && p.notes === "Work matches the drawings" && p.durationMinutes === 90, "purpose, observations, duration");
assert(p.attendeeNames.join("|") === "Ravi Nair", "the visitor is the attendee");
assert(planOf(visit({ metadata: { kind: "site_visit", purpose: "P" } })).durationMinutes === 120, "visit default duration 120");
assert(skipOf(visit({ action: "scheduled" })) === "action_not_mapped", "site_visit / scheduled has no mapping: skipped");

console.log("\n[4] skip reasons");
assert(skipOf(log({ action: "rescheduled" })) === "action_not_mapped", "other actions are not mapped");
assert(skipOf(log({ action: "held" })) === "action_not_mapped", "native action names are not mapped");
assert(skipOf(log({ metadata: { title: "no kind" } })) === "not_legacy_shape", "no metadata.kind: not legacy (the app's own entries look like this)");
assert(skipOf(log({ metadata: null })) === "not_legacy_shape", "null metadata: not legacy");
assert(skipOf(log({ metadata: { kind: "site_visit", title: "x" } })) === "not_legacy_shape", "kind that disagrees with the entity: not legacy");
assert(skipOf(log({ entity: "task" })) === "not_legacy_shape", "other entities ignored");
assert(skipOf(log(), ctx({ nativeEntityIds: new Set(["E1"]) })) === "native_record", "an entry about a record that exists in the app: skipped");
assert(skipOf(log(), ctx({ existingSourceRefs: new Set(["activitylog:L1"]) })) === "already_imported", "sourceRef already present: skipped (idempotency)");
assert(skipOf(log({ projectId: null })) === "no_project" && skipOf(log({ projectId: "GONE" })) === "no_project", "no / unknown project skipped");
assert(skipOf(log({ userId: null })) === "no_organiser" && skipOf(log({ userId: "OTHER-FIRM-USER" })) === "no_organiser", "no / foreign organiser skipped (never borrows another user)");
assert(skipOf(log({ metadata: { kind: "meeting", title: "   " } })) === "no_title", "blank title skipped");

console.log("\n[5] exact unique name matching");
const idx = buildNameIndex([
  { id: "U1", name: "Asha Rao" }, { id: "U2", name: "Ravi Nair" }, { id: "U3", name: "Sam Lee" }, { id: "U4", name: "Sam Lee" },
  { id: "U5", name: "  Padded Name  " }, { id: "U6", name: "Case Sensitive" }, { id: "U7", name: null },
]);
let m = matchNames(["Asha Rao", "Ravi Nair"], idx);
assert(m.userIds.join() === "U1,U2" && m.unmatched.length === 0 && m.ambiguous.length === 0, "unique exact names match");
m = matchNames(["Asha Rao", "Nobody Here", "Sam Lee"], idx);
assert(m.userIds.join() === "U1" && m.unmatched.join() === "Nobody Here" && m.ambiguous.join() === "Sam Lee", "unmatched and ambiguous are reported and skipped; the others still match");
assert(matchNames(["Asha  Rao"], idx).unmatched.length === 1 && matchNames(["asha rao"], idx).unmatched.length === 1, "not fuzzy: different spacing or case does not match");
assert(matchNames(["Padded Name", "  Padded Name"], idx).userIds.join() === "U5", "surrounding whitespace is trimmed on both sides; the same person is listed once");
assert(matchNames([], idx).userIds.length === 0, "empty list");
assert(matchNames(["Case Sensitive"], idx).userIds.join() === "U6" && matchNames(["case sensitive"], idx).unmatched.length === 1, "case-sensitive");

console.log("\n[6] database target guard");
const ok = "postgresql://user:secret@localhost:5432/archos_cr_test?schema=public";
assert(checkTarget(ok, "development").ok && checkTarget(ok, "test").ok && checkTarget(ok, undefined).ok, "local archos_cr_test is allowed");
assert(checkTarget("postgresql://u:p@127.0.0.1:5432/archos_cr_test", undefined).ok, "127.0.0.1 allowed");
assert(checkTarget("postgresql://u:p@[::1]:5432/archos_cr_test", undefined).ok, "::1 allowed");
assert(!checkTarget(ok, "production").ok, "refused when NODE_ENV=production");
assert(!checkTarget("postgresql://u:p@localhost:5432/archos_staging", undefined).ok, "another database name refused");
assert(!checkTarget("postgresql://u:p@localhost:5432/archos_cr_test_copy", undefined).ok && !checkTarget("postgresql://u:p@localhost:5432/xarchos_cr_test", undefined).ok, "name must match exactly (no prefix / suffix)");
assert(!checkTarget("postgresql://u:p@db.example.com:5432/archos_cr_test", undefined).ok, "right name on a remote host refused");
assert(!checkTarget("postgresql://u:p@10.0.0.5:5432/archos_cr_test", undefined).ok, "private-network host refused");
assert(!checkTarget("postgresql://u:p@localhost.evil.com:5432/archos_cr_test", undefined).ok, "look-alike host refused");
assert(!checkTarget(undefined, undefined).ok && !checkTarget("", undefined).ok, "no connection refused");
assert(!checkTarget("not a url", undefined).ok && !checkTarget("mysql://u:p@localhost/archos_cr_test", undefined).ok, "garbage / non-postgres refused");
const refusals = [checkTarget("postgresql://admin:hunter2@db.prod.example.com:5432/prod", undefined), checkTarget("postgresql://admin:hunter2@localhost:5432/other", undefined)];
assert(refusals.every((r) => !r.ok && !JSON.stringify(r).includes("hunter2") && !JSON.stringify(r).includes("admin") && !JSON.stringify(r).includes("prod.example")), "a refusal never echoes credentials, host or database of the string");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
