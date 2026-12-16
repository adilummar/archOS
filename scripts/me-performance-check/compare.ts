/**
 * Compares the Me page performance formulas (src/lib/my-performance.ts, my-done.ts) with the SQL answer exported read-only from
 * staging (JSON from export_readonly.sh). Also re-derives which tasks fall in the period the way me-work.service does.
 */
import * as fs from "fs";
import { performanceSummary } from "../../src/lib/my-performance";
import { timelinessOf, handedInAt, addDays } from "../../src/lib/my-done";
import { getDateInTimezone, localTimeToUtc } from "../../src/lib/timezone";
import { OVERVIEW_COMPLETED_STATUSES } from "../../src/lib/task-overview";

type Task = { id: string; status: string; isArchived: boolean; revisionCount: number; dueDate: string | null; completedAt: string; approvedAt: string | null; lastSubmittedAt: string | null; inSet: boolean; dueDay: string | null; handedDay: string };
type Person = { who: string; role: string; firm: string; tz: string; from: string; to: string; sql: Record<string, number>; tasks: Task[] };

const data = JSON.parse(fs.readFileSync(process.argv[2], "utf8")) as { database: string; readOnly: string; people: Person[] | null };
console.log(`database ${data.database}, read-only session: ${data.readOnly}`);
let allOk = true;
for (const p of data.people ?? []) {
  const start = localTimeToUtc(p.from, "00:00", p.tz), end = localTimeToUtc(addDays(p.to, 1), "00:00", p.tz);
  const problems: string[] = [];
  const mine = p.tasks.filter((t) => {
    const c = new Date(t.completedAt);
    const inSet = (OVERVIEW_COMPLETED_STATUSES as readonly string[]).includes(t.status) && !t.isArchived && c >= start && c < end;
    if (inSet !== t.inSet) problems.push(`task ${t.id}: in period JS ${inSet}, SQL ${t.inSet}`);
    return inSet;
  });
  for (const t of mine) {
    const due = t.dueDate ? getDateInTimezone(t.dueDate, p.tz) : null;
    const handed = getDateInTimezone(handedInAt(t)!, p.tz);
    if (due !== t.dueDay) problems.push(`task ${t.id}: due day JS ${due}, SQL ${t.dueDay}`);
    if (handed !== t.handedDay) problems.push(`task ${t.id}: handed-in day JS ${handed}, SQL ${t.handedDay}`);
  }
  const s = performanceSummary(mine, p.tz);
  const lateDays = mine.reduce((sum, t) => sum + timelinessOf(t, p.tz).daysLate, 0);
  const pairs: [string, number | null, number][] = [
    ["finished", s.finished, p.sql.finished], ["onTime", s.onTime, p.sql.onTime], ["late", s.late, p.sql.late], ["noDueDate", s.noDueDate, p.sql.noDueDate],
    ["timesSentBack", s.timesSentBack, p.sql.timesSentBack], ["tasksSentBack", s.tasksSentBack, p.sql.tasksSentBack], ["daysLateTotal", lateDays, p.sql.daysLateTotal],
  ];
  for (const [k, a, b] of pairs) if (a !== b) problems.push(`${k}: JS ${a}, SQL ${b}`);
  const ok = problems.length === 0;
  allOk &&= ok;
  console.log(`\n${p.who} (${p.role}, ${p.firm}, ${p.tz}) ${p.from} to ${p.to}: ${ok ? "MATCH" : "MISMATCH"}  [${p.tasks.length} tasks with a completion time, ${mine.length} in the period]`);
  console.log(`  formulas: finished ${s.finished}, on time ${s.onTime}, late ${s.late}, no due ${s.noDueDate} -> on time ${s.onTimePct ?? "-"}%; sent back ${s.timesSentBack}x on ${s.tasksSentBack} tasks -> ${s.sentBackPct ?? "-"}%; avg days late ${s.averageDaysLate ?? "-"}`);
  console.log(`  SQL:      ${JSON.stringify(p.sql)}`);
  for (const x of problems) console.log(`  ! ${x}`);
}
console.log(`\n${data.people?.length ?? 0} people: ${allOk ? "ALL MATCH" : "MISMATCH FOUND"}`);
