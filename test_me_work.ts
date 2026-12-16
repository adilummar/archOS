/**
 * GET /api/v1/me/work service (Me page, My Work tab, docs/ME_TAB_PLAN.md step 4) and the pure rules in src/lib/my-done.ts.
 * WRITES test rows: test_ws_kit refuses anything but archos_remed* / archos_cr_test.
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkProject, mkUser, mkTask } from "./test_ws_kit";
import { getMyDoneWork } from "./src/services/me-work.service";
import { presetRange, rangeProblem, timelinessOf, isDateStr, type DoneTaskInput } from "./src/lib/my-done";

const says = (text: string, code?: number) => (e: { statusCode?: number; status?: number; message?: string }) =>
  (code === undefined || (e?.statusCode ?? e?.status) === code) && String(e?.message).includes(text);

async function main() {
  console.log("[1] Pure rules");
  check(JSON.stringify(presetRange("week", "2026-12-16")) === JSON.stringify({ from: "2026-12-14", to: "2026-12-20" }), "this week = Monday to Sunday");
  check(JSON.stringify(presetRange("week", "2026-12-14")) === JSON.stringify({ from: "2026-12-14", to: "2026-12-20" }), "on a Monday the week starts that day");
  check(JSON.stringify(presetRange("week", "2026-12-20")) === JSON.stringify({ from: "2026-12-14", to: "2026-12-20" }), "on a Sunday the week ends that day");
  check(JSON.stringify(presetRange("month", "2028-02-10")) === JSON.stringify({ from: "2028-02-01", to: "2028-02-29" }), "this month, leap February");
  check(isDateStr("2026-02-28") && !isDateStr("2026-02-30") && !isDateStr("2026-2-1") && !isDateStr(null), "date strings checked as real days");
  check(rangeProblem("2026-03-02", "2026-03-01") !== null, "start after end refused");
  check(rangeProblem("2026-01-01", "2026-12-31") === null && rangeProblem("2026-01-01", "2027-01-01") === null, "366 days allowed");
  check(rangeProblem("2026-01-01", "2027-01-02") !== null, "367 days refused");
  const tz = "Asia/Kolkata";
  const t = (o: Partial<DoneTaskInput>) => timelinessOf({ dueDate: null, completedAt: null, ...o }, tz);
  check(t({ dueDate: "2026-03-10T18:29:00Z", completedAt: "2026-03-10T18:00:00Z" }).timeliness === "on_time", "done on the due day (firm time) = on time");
  const late = t({ dueDate: "2026-03-10T00:00:00Z", completedAt: "2026-03-12T19:00:00Z" });
  check(late.timeliness === "late" && late.daysLate === 3, "done 13 Mar (IST) for a 10 Mar due date = 3 days late");
  check(t({ completedAt: "2026-03-12T10:00:00Z" }).timeliness === "no_due_date", "no due date");
  check(t({ dueDate: "2026-03-10T00:00:00Z", lastSubmittedAt: "2026-03-09T10:00:00Z", approvedAt: "2026-03-15T10:00:00Z", completedAt: "2026-03-15T10:00:00Z" }).timeliness === "on_time",
    "reviewed task: handed in before the due date, approved after = on time (reviewer delay is not lateness)");
  check(t({ dueDate: "2026-03-10T00:00:00Z", lastSubmittedAt: "2026-03-09T10:00:00Z", completedAt: "2026-03-15T10:00:00Z" }).timeliness === "late",
    "no review (no approvedAt): the completion time counts");

  console.log("[2] Service: own done tasks in a period");
  const firm = await mkFirm(), other = await mkFirm();
  const tl = ctxOf(await mkUser(firm.id, "team_lead")), staff = ctxOf(await mkUser(firm.id, "staff")), staff2 = ctxOf(await mkUser(firm.id, "staff"));
  const stranger = ctxOf(await mkUser(other.id, "staff"));
  const { project } = await mkProject(firm.id, tl.userId, [staff.userId, staff2.userId]);
  const mk = async (who: string, status: string, data: object) => {
    const task = await mkTask(firm.id, project.id, who, status);
    return prisma.task.update({ where: { id: task.id }, data });
  };
  // Asia/Kolkata (firm default): 2026-02-28T19:00Z = 1 Mar 00:30 IST (inside March); 2026-03-31T18:31Z = 1 Apr 00:01 IST (outside).
  const a = await mk(staff.userId, "completed", { completedAt: new Date("2026-02-28T19:00:00Z"), dueDate: new Date("2026-03-05T00:00:00Z"), revisionCount: 2,
    approvedAt: new Date("2026-02-28T19:00:00Z"), lastSubmittedAt: new Date("2026-02-27T10:00:00Z") });
  const b = await mk(staff.userId, "done", { completedAt: new Date("2026-03-20T10:00:00Z"), dueDate: new Date("2026-03-15T00:00:00Z") });
  await mk(staff.userId, "completed", { completedAt: new Date("2026-03-31T18:31:00Z") }); // 1 Apr in the firm
  await mk(staff.userId, "completed", { completedAt: new Date("2026-02-28T18:00:00Z") }); // 28 Feb in the firm
  await mk(staff.userId, "completed", { completedAt: new Date("2026-03-10T10:00:00Z"), isArchived: true });
  await mk(staff.userId, "cancelled", { completedAt: new Date("2026-03-10T10:00:00Z") });
  await mk(staff.userId, "in_progress", { completedAt: new Date("2026-03-10T10:00:00Z") }); // reopened: not done
  await mk(staff2.userId, "completed", { completedAt: new Date("2026-03-10T10:00:00Z") });
  await mk(tl.userId, "completed", { completedAt: new Date("2026-03-11T10:00:00Z") });

  const r = await getMyDoneWork(staff, { from: "2026-03-01", to: "2026-03-31" });
  check(r.from === "2026-03-01" && r.to === "2026-03-31", "range echoed");
  check(r.tasks.map((x) => x.id).join() === [b.id, a.id].join(), "only my 2 done tasks in March, newest first (firm-day bounds, archived / cancelled / reopened left out)");
  const ra = r.tasks.find((x) => x.id === a.id)!, rb = r.tasks.find((x) => x.id === b.id)!;
  check(ra.completedOn === "2026-03-01" && ra.dueOn === "2026-03-05" && ra.timeliness === "on_time" && ra.sentBack === 2, "row: completed date in firm time, due, on time, sent back twice");
  check(rb.timeliness === "late" && rb.daysLate === 5 && rb.projectName === project.name, "row: 5 days late, project name");
  check(!r.tasks.some((x) => x.id.includes("team_lead")), "a colleague's or the Team Lead's tasks never appear");

  const rtl = await getMyDoneWork(tl, { from: "2026-03-01", to: "2026-03-31" });
  check(rtl.tasks.length === 1, "Team Lead sees only their own done task, not their team's");
  const rs = await getMyDoneWork(stranger, { from: "2026-03-01", to: "2026-03-31" });
  check(rs.tasks.length === 0, "another firm's user sees nothing");

  const wk = await getMyDoneWork(staff, {});
  check(wk.from === presetRange("week", wk.today).from && wk.to === presetRange("week", wk.today).to, "no dates = this week");
  const mo = await getMyDoneWork(staff, { preset: "month" });
  check(mo.from.endsWith("-01") && mo.from === presetRange("month", mo.today).from, "preset=month = this month");
  await expectError(() => getMyDoneWork(staff, { from: "2026-03-01" }), says("YYYY-MM-DD", 422), "only one end refused");
  await expectError(() => getMyDoneWork(staff, { from: "2026-03-31", to: "2026-03-01" }), says("after the end", 422), "reversed range refused");
  await expectError(() => getMyDoneWork(staff, { from: "2025-01-01", to: "2026-03-01" }), says("at most 366", 422), "range over 366 days refused");
  await expectError(() => getMyDoneWork(staff, { from: "2026-13-01", to: "2026-13-02" }), says("YYYY-MM-DD", 422), "month 13 refused");

  summary("me work");
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
