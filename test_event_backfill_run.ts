/**
 * End-to-end rehearsal of scripts/backfill_events_from_activitylog.ts against a scratch firm with synthetic legacy ActivityLog entries in the
 * demo-seed shape: dry run writes nothing, apply imports exactly the mapped entries with correct dates / attendees, a second apply changes
 * nothing, other firms are untouched, refusals work, and no output ever contains a connection string.
 * Disposable-DB only (archos_cr_test). Run: node run_db_test.cjs test_event_backfill_run.ts (scratchpad runner)
 */
import path from "path";
import { spawnSync } from "child_process";
import { prisma, check, summary, ctxOf, mkFirm, mkUser, mkProject } from "./test_ws_kit";
import * as M from "./src/services/meeting.service";

const ROOT = __dirname;
const TSNODE = path.join(ROOT, "node_modules", "ts-node", "dist", "bin.js");
function run(args: string[], env: Record<string, string | undefined> = {}) {
  const r = spawnSync(process.execPath, [TSNODE, "--compiler-options", '{"module":"CommonJS","moduleResolution":"node"}', "scripts/backfill_events_from_activitylog.ts", ...args], {
    cwd: ROOT, env: { ...process.env, ...env }, encoding: "utf8",
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

async function main() {
  const F = await mkFirm();
  const asha = await mkUser(F.id, "admin", "Asha Rao");
  const ravi = await mkUser(F.id, "staff", "Ravi Nair");
  const meera = await mkUser(F.id, "staff", "Meera Das");
  await mkUser(F.id, "staff", "Sam Lee"); await mkUser(F.id, "staff", "Sam Lee");
  const F2 = await mkFirm();
  const foreign = await mkUser(F2.id, "staff", "Kiran Foreign");
  const { project: P } = await mkProject(F.id, asha.id, [ravi.id, meera.id]);
  const { project: PC } = await mkProject(F.id, asha.id, [ravi.id]);
  await prisma.project.update({ where: { id: PC.id }, data: { status: "cancelled" } });
  const admin2 = await mkUser(F2.id, "admin");
  const { project: P2 } = await mkProject(F2.id, admin2.id, [foreign.id]);

  let n = 0;
  const mk = (firmId: string, userId: string | null, projectId: string | null, entity: string, action: string, metadata: unknown, createdAt: string, entityId?: string) =>
    prisma.activityLog.create({ data: { firmId, userId, projectId, entity, entityId: entityId ?? `legacy-${++n}`, action, description: `${entity} ${action}`, metadata: metadata as any, createdAt: new Date(createdAt) } as any });
  const HELD1 = "2026-11-03T05:50:00.000Z"; // 11:20 in Asia/Kolkata
  await mk(F.id, asha.id, P.id, "meeting", "completed", { kind: "meeting", title: "Design review", attendees: ["Asha Rao", "Ravi Nair", "Meera Das"], durationMinutes: 45, outcome: "Approved" }, HELD1);
  await mk(F.id, asha.id, P.id, "meeting", "completed", { kind: "meeting", title: "Coordination", attendees: ["Asha Rao", "Sam Lee", "Nobody Known", "Kiran Foreign"] }, "2026-11-05T09:30:00.000Z");
  await mk(F.id, asha.id, P.id, "meeting", "scheduled", { kind: "meeting", title: "Next review", date: "2026-12-04", time: "11:00" }, "2026-11-24T11:00:00.000Z");
  await mk(F.id, asha.id, PC.id, "meeting", "scheduled", { kind: "meeting", title: "Cancelled project", date: "2026-12-06", time: "10:00" }, "2026-11-20T11:00:00.000Z");
  await mk(F.id, ravi.id, P.id, "site_visit", "completed", { kind: "site_visit", purpose: "Foundation check", visitedBy: "Ravi Nair", observations: "OK" }, "2026-11-06T06:15:00.000Z");
  await mk(F.id, asha.id, P.id, "site_visit", "completed", { kind: "site_visit", purpose: "Snag walk", visitedBy: "Unknown Visitor" }, "2026-11-12T08:40:00.000Z");
  await mk(F.id, asha.id, P.id, "site_visit", "scheduled", { kind: "site_visit", purpose: "Planned", date: "2026-12-10", time: "09:00" }, "2026-11-22T08:00:00.000Z");
  await mk(F.id, null, P.id, "meeting", "completed", { kind: "meeting", title: "No organiser" }, "2026-11-07T08:00:00.000Z");
  await mk(F.id, asha.id, null, "meeting", "completed", { kind: "meeting", title: "No project" }, "2026-11-08T08:00:00.000Z");
  await mk(F.id, asha.id, P.id, "meeting", "completed", { title: "No kind" }, "2026-11-09T08:00:00.000Z");
  await mk(F.id, asha.id, P.id, "meeting", "scheduled", { kind: "meeting", title: "Bad date", date: "2026-02-30", time: "11:00" }, "2026-11-10T08:00:00.000Z");
  await mk(F.id, asha.id, P.id, "meeting", "scheduled", { kind: "meeting", title: "Pair", date: "2026-11-11", time: "10:00" }, "2026-11-01T08:00:00.000Z", "pair");
  await mk(F.id, asha.id, P.id, "meeting", "completed", { kind: "meeting", title: "Pair", attendees: ["Meera Das"] }, "2026-11-11T05:00:00.000Z", "pair");
  const real = await M.createMeeting(ctxOf(asha), P.id, { title: "Created in the app", mode: "in_person", date: "2026-12-15", time: "10:00" } as any);
  await mk(F.id, asha.id, P.id, "meeting", "scheduled", { kind: "meeting", title: "Created in the app", date: "2026-12-15", time: "10:00" }, "2026-11-25T08:00:00.000Z", real.id);
  // another firm's legacy entry: must never be imported by a run for F
  await mk(F2.id, admin2.id, P2.id, "meeting", "completed", { kind: "meeting", title: "Other firm", attendees: ["Kiran Foreign"] }, "2026-11-04T05:00:00.000Z");

  const counts = async (firmId: string) => ({
    meetings: await prisma.meeting.count({ where: { firmId, sourceRef: { not: null } } }),
    visits: await prisma.siteVisit.count({ where: { firmId, sourceRef: { not: null } } }),
    attendees: await prisma.meetingAttendee.count({ where: { meeting: { firmId, sourceRef: { not: null } } } }) + (await prisma.siteVisitAttendee.count({ where: { siteVisit: { firmId, sourceRef: { not: null } } } })),
  });

  console.log("\n[1] Refusals (no connection is opened for a refused target)");
  let r = run(["--firm", F.id], { DATABASE_URL: "postgresql://user:hunter2@localhost:5432/archos_production" });
  check(r.code === 2 && /REFUSED: database name is not archos_cr_test/.test(r.out), "other database name: refused, exit 2");
  r = run(["--firm", F.id], { DATABASE_URL: "postgresql://user:hunter2@db.internal.example:5432/archos_cr_test" });
  check(r.code === 2 && /REFUSED: database host is not this machine/.test(r.out), "right name on another host: refused");
  r = run(["--firm", F.id, "--apply"], { NODE_ENV: "production" });
  check(r.code === 2 && /NODE_ENV is production/.test(r.out), "production environment: refused (also with --apply)");
  r = run([]);
  check(r.code === 2 && /--firm/.test(r.out), "no --firm: refused");
  check(!/hunter2|db\.internal|postgresql:\/\//.test(r.out), "refusal output carries no credentials or connection string");
  check((await counts(F.id)).meetings === 0, "nothing written by any refused run");

  console.log("\n[2] Dry run (default) writes nothing");
  r = run(["--firm", F.id]);
  check(r.code === 0 && /DRY RUN/.test(r.out) && /WOULD CREATE: 6/.test(r.out) && /SKIPPED: 9/.test(r.out), `plan: 6 to create, 9 skipped (exit ${r.code})`);
  check(/"Nobody Known"/.test(r.out) && /"Kiran Foreign"/.test(r.out) && /"Unknown Visitor"/.test(r.out) && /ambiguous:\s+1/.test(r.out) && /"Sam Lee"/.test(r.out), "unmatched and ambiguous names are listed");
  check(!/postgresql:\/\/|password/i.test(r.out), "output carries no connection string");
  const c0 = await counts(F.id);
  check(c0.meetings === 0 && c0.visits === 0 && c0.attendees === 0, "no rows written by the dry run");

  console.log("\n[3] Apply");
  r = run(["--firm", F.id, "--apply"]);
  check(r.code === 0 && /CREATED: 6/.test(r.out) && /COMMITTED/.test(r.out), `applied (exit ${r.code})`);
  const c1 = await counts(F.id);
  check(c1.meetings === 4 && c1.visits === 2, `4 meetings + 2 site visits created (got ${c1.meetings} + ${c1.visits})`);
  const held1 = await prisma.meeting.findFirst({ where: { firmId: F.id, title: "Design review" }, include: { attendees: true } });
  check(held1?.status === "held" && held1.sourceRef?.startsWith("activitylog:") === true, "held meeting from meeting/completed, sourceRef activitylog:<id>");
  check(held1?.date === "2026-11-03" && held1.time === "11:20", `date/time are the recorded moment in the firm timezone, not UTC (got ${held1?.date} ${held1?.time})`);
  check(held1?.startsAt.toISOString() === HELD1 && held1?.heldAt?.toISOString() === HELD1, "startsAt and heldAt are exactly the recorded instant");
  check(held1?.heldById === asha.id && held1?.createdById === asha.id && held1?.outcome === "Approved" && held1?.durationMinutes === 45, "organiser, outcome, duration");
  check(held1?.attendees.length === 3 && held1.attendees.every((a) => a.attended === true), "three matched attendees, all marked attended");
  const coord = await prisma.meeting.findFirst({ where: { firmId: F.id, title: "Coordination" }, include: { attendees: true } });
  check(coord?.status === "held" && coord.attendees.length === 1 && coord.attendees[0].userId === asha.id, "unmatched / ambiguous / other-firm names skipped; the event and the one match are kept");
  const sched = await prisma.meeting.findFirst({ where: { firmId: F.id, title: "Next review" }, include: { attendees: true } });
  check(sched?.status === "scheduled" && sched.date === "2026-12-04" && sched.time === "11:00" && sched.startsAt.toISOString() === "2026-12-04T05:30:00.000Z" && sched.heldAt === null && sched.attendees.length === 0, "scheduled meeting keeps its own date/time (11:00 IST = 05:30Z), no held fields");
  check((await prisma.meeting.count({ where: { firmId: F.id, title: "Pair" } })) === 1 && (await prisma.meeting.findFirst({ where: { firmId: F.id, title: "Pair" } }))?.status === "held", "scheduled + completed pair of one meeting: only the held one imported");
  const v1 = await prisma.siteVisit.findFirst({ where: { firmId: F.id, purpose: "Foundation check" }, include: { attendees: true } });
  check(v1?.status === "held" && v1.date === "2026-11-06" && v1.time === "11:45" && v1.observations === "OK" && v1.attendees.length === 1 && v1.attendees[0].userId === ravi.id && v1.attendees[0].attended === true, "held site visit with its visitor (06:15Z = 11:45 IST)");
  const v2 = await prisma.siteVisit.findFirst({ where: { firmId: F.id, purpose: "Snag walk" }, include: { attendees: true } });
  check(v2?.status === "held" && v2.attendees.length === 0, "visit with an unknown visitor is still imported, without an attendee");
  check((await prisma.siteVisit.count({ where: { firmId: F.id, purpose: "Planned" } })) === 0, "site_visit/scheduled is not imported");
  check((await prisma.meeting.count({ where: { firmId: F.id, title: { in: ["Cancelled project", "No organiser", "No project", "No kind", "Bad date"] } } })) === 0, "entries that fail a rule are not imported");
  const nativeRow = await prisma.meeting.findUnique({ where: { id: real.id } });
  check(nativeRow?.sourceRef === null && (await prisma.meeting.count({ where: { firmId: F.id, title: "Created in the app" } })) === 1, "a meeting created in the app is untouched and not duplicated");
  check((await counts(F2.id)).meetings === 0, "the other firm received nothing");

  console.log("\n[4] Second apply: idempotent");
  r = run(["--firm", F.id, "--apply"]);
  check(r.code === 0 && /CREATED: 0/.test(r.out) && /6\s+already imported/.test(r.out), "second run creates 0 and reports 6 already imported");
  const c2 = await counts(F.id);
  check(c2.meetings === c1.meetings && c2.visits === c1.visits && c2.attendees === c1.attendees, "row counts unchanged");
  check((await prisma.meeting.count({ where: { firmId: F.id, sourceRef: { startsWith: "activitylog:" } } })) === (await prisma.meeting.groupBy({ by: ["sourceRef"], where: { firmId: F.id, sourceRef: { not: null } } })).length, "no duplicated sourceRef");

  console.log("\n[5] Atomic: a failure half way rolls the whole run back");
  const F3 = await mkFirm();
  const a3 = await mkUser(F3.id, "admin", "Zed One");
  const { project: P3 } = await mkProject(F3.id, a3.id, []);
  await mk(F3.id, a3.id, P3.id, "meeting", "completed", { kind: "meeting", title: "First fine" }, "2026-11-03T05:50:00.000Z");
  await mk(F3.id, a3.id, P3.id, "meeting", "completed", { kind: "meeting", title: "BOOM" }, "2026-11-04T05:50:00.000Z");
  // test-only trigger: the second insert of this firm fails (dropped again below)
  await prisma.$executeRawUnsafe(
    "CREATE OR REPLACE FUNCTION bf_test_boom() RETURNS trigger AS $$ BEGIN IF NEW.\"title\" = 'BOOM' AND NEW.\"firmId\" = '" + F3.id + "' THEN RAISE EXCEPTION 'bf test failure'; END IF; RETURN NEW; END; $$ LANGUAGE plpgsql",
  );
  await prisma.$executeRawUnsafe('CREATE TRIGGER bf_test_boom BEFORE INSERT ON "Meeting" FOR EACH ROW EXECUTE FUNCTION bf_test_boom()');
  try {
    r = run(["--firm", F3.id, "--apply"]);
    check(r.code === 1 && /FAILED, nothing was written \(rolled back\)/.test(r.out), `the run reports the failure and exits 1 (exit ${r.code})`);
    check((await counts(F3.id)).meetings === 0, "the first entry, already inserted before the failure, was rolled back too: 0 rows");
  } finally {
    await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS bf_test_boom ON "Meeting"');
    await prisma.$executeRawUnsafe("DROP FUNCTION IF EXISTS bf_test_boom()");
  }
  r = run(["--firm", F3.id, "--apply"]);
  check(r.code === 0 && (await counts(F3.id)).meetings === 2, "after the cause is removed the same run succeeds and imports both (nothing was left half done)");

  summary("event backfill rehearsal");
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
