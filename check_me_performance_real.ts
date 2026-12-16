/**
 * READ-ONLY accuracy check for the Me page performance numbers (docs/ME_TAB_PLAN.md step 6) against real rows in the local
 * database. For the people with the most finished tasks in the non-test firms, it compares getMyPerformance with an independent
 * calculation written in SQL, task by task. Task times are stored as timestamp without time zone holding UTC, so the SQL reads
 * them as UTC first and then moves them to the firm timezone. Writes nothing. Refuses any database but the local
 * test ones (test_ws_kit guard).
 */
import { prisma, ctxOf } from "./test_ws_kit";
import { getMyPerformance } from "./src/services/me-work.service";
import { getDateInTimezone } from "./src/lib/timezone";

type Row = { id: string; title: string; due_day: string | null; handed_day: string | null; on_time: boolean | null; days_late: number | null; revisionCount: number };

async function main() {
  // People with the most finished tasks that had a due date (then the most sent back), outside the fixture firms the test kit makes (their slugs start with "firm_").
  const people = await prisma.$queryRaw<{ userId: string; firmId: string; role: string; name: string; slug: string; tz: string; n: bigint; last: Date }[]>`
    SELECT u.id AS "userId", u."firmId", u.role, u.name, f.slug, COALESCE(f.timezone, 'Asia/Kolkata') AS tz, COUNT(*) AS n, MAX(t."completedAt") AS last
    FROM "Task" t JOIN "User" u ON u.id = t."assigneeId" JOIN "Firm" f ON f.id = t."firmId"
    WHERE t.status IN ('completed','done','approved') AND t."isArchived" = false AND t."completedAt" IS NOT NULL AND f.slug NOT LIKE 'firm\\_%'
    GROUP BY u.id, u."firmId", u.role, u.name, f.slug, f.timezone
    ORDER BY SUM((t."dueDate" IS NOT NULL)::int) DESC, SUM((t."revisionCount" > 0)::int) DESC, COUNT(*) DESC LIMIT 3`;

  let allOk = true;
  for (const p of people) {
    // The 366-day firm-day window ending on the person's latest completion (the longest period the screen allows).
    const toDay = getDateInTimezone(p.last, p.tz);
    const fromDay = new Date(Date.parse(toDay + "T00:00:00Z") - 365 * 86_400_000).toISOString().slice(0, 10);

    const rows = await prisma.$queryRaw<Row[]>`
      WITH t AS (
        SELECT t.id, t.title, t."revisionCount",
          to_char((t."dueDate" AT TIME ZONE 'UTC') AT TIME ZONE ${p.tz}, 'YYYY-MM-DD') AS due_day,
          to_char((CASE WHEN t."approvedAt" IS NOT NULL AND t."lastSubmittedAt" IS NOT NULL THEN t."lastSubmittedAt" ELSE t."completedAt" END) AT TIME ZONE 'UTC' AT TIME ZONE ${p.tz}, 'YYYY-MM-DD') AS handed_day
        FROM "Task" t
        WHERE t."firmId" = ${p.firmId} AND t."assigneeId" = ${p.userId} AND t."isArchived" = false
          AND t.status IN ('completed','done','approved')
          AND ((t."completedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${p.tz})::date BETWEEN ${fromDay}::date AND ${toDay}::date
      )
      SELECT id, title, "revisionCount", due_day, handed_day,
        CASE WHEN due_day IS NULL THEN NULL ELSE handed_day <= due_day END AS on_time,
        CASE WHEN due_day IS NULL OR handed_day <= due_day THEN NULL ELSE (handed_day::date - due_day::date) END AS days_late
      FROM t ORDER BY handed_day`;

    const sql = {
      finished: rows.length,
      onTime: rows.filter((r) => r.on_time === true).length,
      late: rows.filter((r) => r.on_time === false).length,
      noDueDate: rows.filter((r) => r.on_time === null).length,
      timesSentBack: rows.reduce((s, r) => s + r.revisionCount, 0),
      tasksSentBack: rows.filter((r) => r.revisionCount > 0).length,
      daysLate: rows.reduce((s, r) => s + (r.days_late ?? 0), 0),
    };
    const svc = await getMyPerformance(ctxOf({ id: p.userId, firmId: p.firmId, role: p.role }), { from: fromDay, to: toDay });
    const same = svc.finished === sql.finished && svc.onTime === sql.onTime && svc.late === sql.late && svc.noDueDate === sql.noDueDate
      && svc.timesSentBack === sql.timesSentBack && svc.tasksSentBack === sql.tasksSentBack
      && (sql.late === 0 ? svc.averageDaysLate === null : svc.averageDaysLate === Math.round((sql.daysLate / sql.late) * 10) / 10);
    allOk &&= same;

    console.log(`\n${p.name} (${p.role}, ${p.slug}, ${p.tz}) ${fromDay} to ${toDay}: ${same ? "MATCH" : "MISMATCH"}`);
    console.log(`  service: finished ${svc.finished}, on time ${svc.onTime}, late ${svc.late}, no due ${svc.noDueDate}, on time % ${svc.onTimePct}, sent back ${svc.timesSentBack}x on ${svc.tasksSentBack} tasks (${svc.sentBackPct}%), avg days late ${svc.averageDaysLate}`);
    console.log(`  SQL:     finished ${sql.finished}, on time ${sql.onTime}, late ${sql.late}, no due ${sql.noDueDate}, sent back ${sql.timesSentBack}x on ${sql.tasksSentBack} tasks, days late total ${sql.daysLate}`);
    for (const r of rows) console.log(`    ${(r.handed_day ?? "").padEnd(10)} due ${(r.due_day ?? "none").padEnd(10)} ${r.on_time === null ? "no due  " : r.on_time ? "on time " : `late ${r.days_late}d`} back ${r.revisionCount}  ${r.title.slice(0, 50)}`);
  }
  console.log(`\n${people.length} people checked: ${allOk ? "ALL MATCH" : "MISMATCH FOUND"}`);
  if (!allOk) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
