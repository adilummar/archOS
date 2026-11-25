/* eslint-disable @typescript-eslint/no-explicit-any -- raw pg rows are untyped */
/**
 * Backfill: legacy ActivityLog meeting / site_visit entries -> real Meeting / SiteVisit rows (+ attendees).
 *
 *   DRY RUN (default, writes nothing):
 *     npx ts-node --compiler-options '{"module":"CommonJS","moduleResolution":"node"}' scripts/backfill_events_from_activitylog.ts --firm <slug|id>
 *   APPLY (one transaction, all or nothing):
 *     ... --firm <slug|id> --apply
 *
 * SAFETY
 *  - LOCAL REHEARSAL ONLY. Before doing anything it checks the database it would connect to and aborts unless the database name is
 *    exactly "archos_cr_test" AND the host is this machine (see checkTarget in src/lib/event-backfill.ts). It also aborts when
 *    NODE_ENV=production. There is no flag to override this.
 *  - The connection string comes from DATABASE_URL (environment, else .env.local). It is never printed or stored.
 *  - Idempotent: every imported row carries sourceRef "activitylog:<log id>" (unique per firm); a second run skips what is already there.
 *  - One firm per run (--firm). Mapping and skip reasons: src/lib/event-backfill.ts.
 */
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { buildNameIndex, checkTarget, matchNames, planFromLog, ALLOWED_DATABASE, type EventPlan, type LegacyLog, type SkipReason } from "../src/lib/event-backfill";

// pg ships no types here (and adding a dependency is not needed for a one-off script): a minimal typed require.
interface PgClient { connect(): Promise<void>; end(): Promise<void>; query(sql: string, params?: unknown[]): Promise<{ rows: any[] }> }
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { Client, types } = require("pg") as { Client: new (o: { connectionString: string }) => PgClient; types: { setTypeParser(oid: number, fn: (v: string) => unknown): void } };
// The schema stores timestamps as "timestamp without time zone" holding UTC (that is how Prisma writes them). node-pg would read them as
// the machine local time and write Date objects the same way, shifting every value on a non-UTC machine: read them as UTC, and write ISO strings.
types.setTypeParser(1114, (v: string) => new Date(v.replace(" ", "T") + "Z"));
const iso = (d: Date | null) => (d ? d.toISOString() : null);

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const APPLY = process.argv.includes("--apply");

function connectionString(): string | undefined {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  try {
    const env = fs.readFileSync(path.join(__dirname, "..", ".env.local"), "utf8");
    return /^DATABASE_URL="?([^"\r\n]+)"?/m.exec(env)?.[1];
  } catch { return undefined; }
}

const SKIP_TEXT: Record<SkipReason, string> = {
  already_imported: "already imported (sourceRef exists)",
  native_record: "entry belongs to a record created in the app",
  not_legacy_shape: "not a legacy entry (no metadata.kind)",
  action_not_mapped: "action has no mapping (only meeting completed/scheduled and site_visit completed are imported)",
  superseded_by_completed: "scheduled entry superseded by a completed entry of the same meeting",
  no_project: "no project, or the project no longer exists in this firm",
  project_cancelled: "scheduled entry on a cancelled project",
  no_organiser: "no recorded user for the entry (organiser required)",
  no_title: "no title / purpose",
  bad_date_or_time: "date or time missing or invalid",
};

async function main() {
  console.log(`Meetings / site visits backfill — ${APPLY ? "APPLY" : "DRY RUN (nothing is written)"}`);

  // 1. Target check BEFORE any connection is opened.
  const url = connectionString();
  const target = checkTarget(url, process.env.NODE_ENV);
  if (!target.ok) { console.error(`REFUSED: ${target.reason}. This script only runs against the local ${ALLOWED_DATABASE} database.`); process.exit(2); }
  const firmArg = arg("--firm");
  if (!firmArg) { console.error("REFUSED: --firm <slug|id> is required (one firm per run)."); process.exit(2); }

  const client = new Client({ connectionString: url!.replace(/\?schema=.*$/, "") });
  await client.connect();
  try {
    // 2. Confirm what we are really connected to (not just what the URL said).
    const who = (await client.query("select current_database() as db")).rows[0];
    if (who.db !== ALLOWED_DATABASE) { console.error(`REFUSED: connected database is not ${ALLOWED_DATABASE}.`); process.exit(2); }
    console.log(`Database: ${who.db} (local)`);
    const have = (await client.query(`select to_regclass('"Meeting"') as m, to_regclass('"SiteVisit"') as s`)).rows[0];
    if (!have.m || !have.s) { console.error("REFUSED: the Meeting / SiteVisit tables do not exist (migration 20261126 is not applied here)."); process.exit(2); }

    await client.query(APPLY ? "BEGIN" : "BEGIN READ ONLY");

    const firm = (await client.query(`select id, name, slug, timezone from "Firm" where slug = $1 or id = $1`, [firmArg])).rows[0];
    if (!firm) { console.error(`REFUSED: no firm "${firmArg}".`); await client.query("ROLLBACK"); process.exit(2); }
    const tz: string = firm.timezone || "Asia/Kolkata";
    console.log(`Firm: ${firm.name} (${firm.slug}), timezone ${tz}`);

    // 3. Load what the plan needs.
    // one client = one query at a time
    const q = (sql: string, params: unknown[]) => client.query(sql, params);
    const users = await q(`select id, name from "User" where "firmId" = $1`, [firm.id]);
    const projects = await q(`select id, status from "Project" where "firmId" = $1`, [firm.id]);
    const logsRes = await q(`select id, "userId", "projectId", entity, "entityId", action, description, metadata, "createdAt" from "ActivityLog"
                    where "firmId" = $1 and entity in ('meeting','site_visit') order by "createdAt", id`, [firm.id]);
    const refs = await q(`select "sourceRef" from "Meeting" where "firmId" = $1 and "sourceRef" is not null union all select "sourceRef" from "SiteVisit" where "firmId" = $1 and "sourceRef" is not null`, [firm.id]);
    const nativeM = await q(`select id from "Meeting" where "firmId" = $1`, [firm.id]);
    const nativeV = await q(`select id from "SiteVisit" where "firmId" = $1`, [firm.id]);
    const logs: LegacyLog[] = logsRes.rows;
    const ctx = {
      timezone: tz,
      projects: new Map<string, string>(projects.rows.map((p: any) => [p.id, p.status])),
      userIds: new Set<string>(users.rows.map((u: any) => u.id)),
      existingSourceRefs: new Set<string>(refs.rows.map((r: any) => r.sourceRef)),
      nativeEntityIds: new Set<string>([...nativeM.rows, ...nativeV.rows].map((r: any) => r.id)),
      completedEntityIds: new Set<string>(logs.filter((l) => l.action === "completed").map((l) => l.entityId)),
    };
    const nameIdx = buildNameIndex(users.rows);

    // 4. Plan.
    const plans: EventPlan[] = [];
    const skips = new Map<SkipReason, number>();
    for (const l of logs) {
      const r = planFromLog(l, ctx);
      if ("plan" in r) plans.push(r.plan);
      else skips.set(r.skip, (skips.get(r.skip) ?? 0) + 1);
    }

    const unmatched = new Map<string, number>(), ambiguous = new Map<string, number>();
    let namesTotal = 0, namesMatched = 0, modeDefaulted = 0;
    const resolved = plans.map((p) => {
      const m = matchNames(p.attendeeNames, nameIdx);
      namesTotal += p.attendeeNames.length; namesMatched += m.userIds.length;
      m.unmatched.forEach((n) => unmatched.set(n, (unmatched.get(n) ?? 0) + 1));
      m.ambiguous.forEach((n) => ambiguous.set(n, (ambiguous.get(n) ?? 0) + 1));
      if (p.modeDefaulted) modeDefaulted++;
      return { p, attendees: m.userIds };
    });

    // 5. Apply (inside the transaction opened above).
    if (APPLY) {
      for (const { p, attendees } of resolved) {
        const id = randomUUID();
        const table = p.kind === "meeting" ? "Meeting" : "SiteVisit";
        const titleCol = p.kind === "meeting" ? "title" : "purpose";
        const cols = ["id", "firmId", "projectId", titleCol, "date", "time", "startsAt", "durationMinutes", "location", "createdById", "sourceRef", "createdAt", "updatedAt", "status"];
        const vals: unknown[] = [id, firm.id, p.projectId, p.title, p.date, p.time, iso(p.startsAt), p.durationMinutes, p.location, p.createdById, p.sourceRef, iso(p.createdAt), iso(new Date()), "scheduled"];
        if (p.kind === "meeting") { cols.push("mode"); vals.push(p.mode); }
        await client.query(`insert into "${table}" (${cols.map((c) => `"${c}"`).join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")})`, vals);
        // attendees can only be written while the event is still scheduled (database guard), so held events become held afterwards
        const attTable = p.kind === "meeting" ? "MeetingAttendee" : "SiteVisitAttendee";
        const fk = p.kind === "meeting" ? "meetingId" : "siteVisitId";
        for (const uid of attendees) {
          await client.query(`insert into "${attTable}" ("${fk}","userId","attended") values ($1,$2,$3)`, [id, uid, p.status === "held" ? true : null]);
        }
        if (p.status === "held") {
          const notesCol = p.kind === "meeting" ? "outcome" : "observations";
          await client.query(`update "${table}" set status='held', "heldAt"=$2, "heldById"=$3, "${notesCol}"=$4, "updatedAt"=$5 where id=$1`, [id, iso(p.heldAt), p.createdById, p.notes, iso(new Date())]);
        }
      }
    }

    // 6. Summary.
    const count = (k: EventPlan["kind"], s: EventPlan["status"]) => plans.filter((p) => p.kind === k && p.status === s).length;
    const verb = APPLY ? "created" : "to create";
    console.log(`\nActivityLog entries read (meeting / site_visit): ${logs.length}`);
    console.log(`\n${APPLY ? "CREATED" : "WOULD CREATE"}: ${plans.length}`);
    console.log(`  meetings, held:        ${count("meeting", "held")}   (${verb})`);
    console.log(`  meetings, scheduled:   ${count("meeting", "scheduled")}   (${verb})`);
    console.log(`  site visits, held:     ${count("siteVisit", "held")}   (${verb})`);
    const skipTotal = Array.from(skips.values()).reduce((a, b) => a + b, 0);
    console.log(`\nSKIPPED: ${skipTotal}`);
    for (const [r, n] of Array.from(skips.entries()).sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)}  ${SKIP_TEXT[r]}`);
    console.log(`\nATTENDEE / VISITOR NAMES (exact unique match within the firm): ${namesTotal} in the events above`);
    console.log(`  matched:    ${namesMatched}`);
    console.log(`  unmatched:  ${Array.from(unmatched.values()).reduce((a, b) => a + b, 0)}  (the person is skipped; the event is still imported)`);
    for (const [n, c] of unmatched) console.log(`      "${n}" x${c}`);
    console.log(`  ambiguous:  ${Array.from(ambiguous.values()).reduce((a, b) => a + b, 0)}  (more than one user has this exact name; skipped, never guessed)`);
    for (const [n, c] of ambiguous) console.log(`      "${n}" x${c}`);
    console.log(`\nNotes: legacy meetings record no mode, so ${modeDefaulted} meeting(s) get "in_person"; held entries take their date/time from when they were recorded.`);

    if (APPLY) {
      await client.query("COMMIT");
      const v = (await client.query(`select (select count(*) from "Meeting" where "firmId"=$1 and "sourceRef" like 'activitylog:%')::int as m, (select count(*) from "SiteVisit" where "firmId"=$1 and "sourceRef" like 'activitylog:%')::int as s`, [firm.id])).rows[0];
      console.log(`\nCOMMITTED. Rows now carrying an activitylog: sourceRef in this firm: ${v.m} meetings, ${v.s} site visits.`);
    } else {
      await client.query("ROLLBACK");
      console.log("\nDRY RUN: nothing was written. Re-run with --apply to import.");
    }
  } catch (e: any) {
    try { await client.query("ROLLBACK"); } catch { /* connection may already be gone */ }
    console.error(`\nFAILED, nothing was written (rolled back): ${String(e?.message ?? e).slice(0, 300)}`);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}
main().catch((e) => { console.error(String(e?.message ?? e).slice(0, 300)); process.exit(1); });
