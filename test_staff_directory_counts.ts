/**
 * Staff directory rows carry REAL open / overdue task counts per person (ALL their open tasks, not the few carried on the row), shared
 * task definitions, firm timezone; Team Lead counts only inside their own scope; Accounts and Staff get no colleague task data.
 * Disposable-DB only. Run: node run_db_test.cjs test_staff_directory_counts.ts
 */
import { prisma, check, summary, ctxOf, mkFirm, mkUser, mkProject, mkTask } from "./test_ws_kit";
import { getStaffWithAttendance, getTeamLeadStaffWithAttendance } from "./src/services/staff.service";
import { getTodayInTimezone } from "./src/lib/timezone";

const TZ = "Asia/Kolkata";
const addDays = (s: string, n: number) => { const [y, m, d] = s.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1, d)); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

async function main() {
  const TODAY = getTodayInTimezone(TZ);
  const F = await mkFirm();
  const admin = await mkUser(F.id, "admin");
  const acc = await mkUser(F.id, "accounts");
  const lead = await mkUser(F.id, "team_lead");
  const other = await mkUser(F.id, "team_lead");
  const s1 = await mkUser(F.id, "staff", "Busy Person");
  const s2 = await mkUser(F.id, "staff", "Quiet Person");
  const { project: PA } = await mkProject(F.id, lead.id, [s1.id, s2.id]);
  const { project: PB } = await mkProject(F.id, other.id, [s1.id]);
  const mk = async (proj: string, who: string, status: string, due: string | null, extra: object = {}) => {
    const t = await mkTask(F.id, proj, who, status);
    await prisma.task.update({ where: { id: t.id }, data: { dueDate: due ? new Date(`${due}T06:30:00Z`) : null, ...extra } });
  };
  // s1: 8 open in PA (3 overdue), 3 open in PB (1 overdue), plus completed / cancelled / archived noise
  for (let i = 0; i < 5; i++) await mk(PA.id, s1.id, "todo", addDays(TODAY, 3));
  for (let i = 0; i < 3; i++) await mk(PA.id, s1.id, "in_progress", addDays(TODAY, -2));
  for (let i = 0; i < 2; i++) await mk(PB.id, s1.id, "todo", null);
  await mk(PB.id, s1.id, "blocked", addDays(TODAY, -1));
  await mk(PA.id, s1.id, "completed", addDays(TODAY, -5)); await mk(PA.id, s1.id, "cancelled", addDays(TODAY, -5));
  await mk(PA.id, s1.id, "todo", addDays(TODAY, -5), { isArchived: true });
  await mk(PA.id, s2.id, "todo", null);

  const by = (rows: any[], id: string) => rows.find((r) => r.id === id);

  console.log("\n[1] Admin: all open tasks, not just the first few on the row");
  let rows: any[] = await getStaffWithAttendance(ctxOf(admin), F.id);
  const a1 = by(rows, s1.id);
  check(a1.assignedTasks.length <= 5, `the row itself still carries at most 5 tasks (${a1.assignedTasks.length})`);
  check(a1.taskCounts.open === 11 && a1.taskCounts.overdue === 4, `Busy Person: 11 open, 4 overdue across both projects (${JSON.stringify(a1.taskCounts)})`);
  check(by(rows, s2.id).taskCounts.open === 1 && by(rows, s2.id).taskCounts.overdue === 0, "Quiet Person: 1 open, 0 overdue");
  check(by(rows, admin.id).taskCounts.open === 0, "a person with no tasks: 0 open (not a dash)");

  console.log("\n[2] Team Lead: counts only inside their own scope");
  rows = await getTeamLeadStaffWithAttendance(ctxOf(lead), lead.id);
  const l1 = by(rows, s1.id);
  check(l1 && l1.taskCounts.open === 8 && l1.taskCounts.overdue === 3, `lead of PA sees Busy Person's 8 open / 3 overdue in PA only, not the 3 in the other team's PB (${JSON.stringify(l1?.taskCounts)})`);
  rows = await getTeamLeadStaffWithAttendance(ctxOf(other), other.id);
  const o1 = by(rows, s1.id);
  check(o1 && o1.taskCounts.open === 3 && o1.taskCounts.overdue === 1, `the other lead sees only their own project's 3 open / 1 overdue (${JSON.stringify(o1?.taskCounts)})`);

  console.log("\n[3] Accounts and Staff: no colleague task data");
  rows = await getStaffWithAttendance(ctxOf(acc), F.id);
  check(by(rows, s1.id).taskCounts === null && by(rows, s1.id).assignedTasks.length === 0, "accounts: counts are null (a dash), no task list");
  rows = await getStaffWithAttendance(ctxOf(s2), F.id);
  const colleague = by(rows, s1.id);
  check(colleague && !("taskCounts" in colleague) && colleague.assignedTasks.length === 0, "staff: a colleague's row has no task data at all");
  check(by(rows, s2.id) && "taskCounts" in by(rows, s2.id) && by(rows, s2.id).taskCounts.open === 1, "staff: their OWN row is complete");

  console.log("\n[4] Another firm never leaks in");
  const F2 = await mkFirm(); const a2 = await mkUser(F2.id, "admin");
  rows = await getStaffWithAttendance(ctxOf(a2), F2.id);
  check(rows.every((r) => r.firmId === F2.id) && !rows.some((r) => r.id === s1.id), "another firm's admin only gets their own people");

  summary("staff directory counts");
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
