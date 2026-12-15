/**
 * Staff with an INACTIVE project membership (taken off the project): they lose the project itself (list, detail, stages, project task
 * list, logs, categories, bootstrap) but keep seeing and working on the tasks that are still ASSIGNED to them (task list, task detail,
 * subtasks, start / switch task). An active member is unaffected; a task assigned to someone else stays invisible.
 * Disposable-DB only. Run: node run_db_test.cjs test_staff_inactive_membership.ts
 */
import { prisma, check, summary, ctxOf, mkFirm, mkUser, mkProject, mkTask } from "./test_ws_kit";
import * as T from "./src/services/task.service";
import * as P from "./src/services/project.service";
import * as L from "./src/services/log.service";
import * as C from "./src/services/category.service";
import * as B from "./src/services/bootstrap.service";
import * as A from "./src/services/attendance.service";

type R = { ok: boolean; v?: any; status?: number; msg?: string; code?: string };
const run = async (fn: () => Promise<any>): Promise<R> => { try { return { ok: true, v: await fn() }; } catch (e: any) { return { ok: false, status: e?.statusCode, msg: String(e?.message ?? e), code: e?.code }; } };
const denied = (r: R) => !r.ok && (r.status === 403 || r.status === 404 || r.code === "FORBIDDEN" || r.code === "NOT_FOUND" || /not found|forbidden|unauthorized|not a member|not assigned/i.test(r.msg ?? ""));
const arr = (r: R): any[] => (r.ok && Array.isArray(r.v) ? r.v : []);
const why = (r: R) => (r.ok ? "empty / filtered" : `${r.status ?? r.code ?? ""} ${String(r.msg).slice(0, 40)}`);

async function main() {
  const F = await mkFirm();
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ["DASHBOARD", "PROJECTS", "TASKS", "STAFF", "ATTENDANCE"] } });
  const admin = await mkUser(F.id, "admin");
  const lead = await mkUser(F.id, "team_lead");
  const sIn = await mkUser(F.id, "staff");     // active member
  const sOut = await mkUser(F.id, "staff");    // removed (inactive) but still has a task assigned
  const sOut2 = await mkUser(F.id, "staff");   // removed, nothing assigned
  const { project: P1 } = await mkProject(F.id, lead.id, [sIn.id, sOut.id, sOut2.id], { stage: true });
  await prisma.project.update({ where: { id: P1.id }, data: { name: "Alpha Secret Project" } });
  const tOut = await mkTask(F.id, P1.id, sOut.id, "todo");   // still assigned to the removed member
  const tIn = await mkTask(F.id, P1.id, sIn.id, "todo");     // assigned to the active member
  const tNone = await mkTask(F.id, P1.id, null, "todo");      // unassigned
  const subOut = await prisma.subtask.create({ data: { taskId: tOut.id, title: "mine", createdById: admin.id } });
  const subIn = await prisma.subtask.create({ data: { taskId: tIn.id, title: "theirs", createdById: admin.id } });
  await P.getProjects(ctxOf(admin), F.id);
  await C.getCategories(ctxOf(admin)); // seeds the default categories
  const cat = await prisma.projectCategory.findFirst({ where: { firmId: F.id } });
  await prisma.project.update({ where: { id: P1.id }, data: { categoryId: cat!.id } });
  await prisma.activityLog.create({ data: { firmId: F.id, userId: admin.id, projectId: P1.id, entity: "project", entityId: P1.id, action: "note", description: "alpha log" } });
  for (const u of [sOut, sOut2]) await prisma.projectStaff.update({ where: { projectId_userId: { projectId: P1.id, userId: u.id } }, data: { status: "inactive", deactivatedAt: new Date() } });

  const projectCalls: Array<[string, (c: any) => Promise<any>, (r: R) => boolean]> = [
    ["project.getProjects", (c) => P.getProjects(c, F.id), (r) => arr(r).some((p: any) => p.id === P1.id)],
    ["project.getProject", (c) => P.getProject(c, P1.id), (r) => r.ok && r.v?.id === P1.id],
    ["project.getProjectStages", (c) => P.getProjectStages(c, P1.id), (r) => arr(r).length > 0],
    ["task.getTasksByProject", (c) => T.getTasksByProject(c, P1.id), (r) => arr(r).length > 0],
    ["log.getProjectLogs", (c) => L.getProjectLogs(c, P1.id), (r) => arr(r).length > 0],
    ["category.getCategories(hasProjects)", (c) => C.getCategories(c, { hasProjects: true }), (r) => arr(r).some((x: any) => x.id === cat!.id)],
    ["bootstrap.getProjectsByFirm", (c) => B.getProjectsByFirm(c, F.id), (r) => arr(r).some((p: any) => p.id === P1.id)],
    ["bootstrap.getProjectWithTasks", (c) => B.getProjectWithTasks(c, P1.id), (r) => r.ok && r.v?.id === P1.id],
  ];

  console.log("\n[1] the PROJECT: active member has it; removed members (with or without an assigned task) do not");
  for (const [name, fn, sees] of projectCalls) {
    const rIn = await run(() => fn(ctxOf(sIn))), rOut = await run(() => fn(ctxOf(sOut))), rOut2 = await run(() => fn(ctxOf(sOut2)));
    check(sees(rIn), `${name}: the ACTIVE member has it`);
    check(!sees(rOut), `${name}: the removed member WITH an assigned task does not (${why(rOut)})`);
    check(!sees(rOut2), `${name}: the removed member with nothing assigned does not (${why(rOut2)})`);
  }

  console.log("\n[2] the TASKS still assigned to the removed member stay visible and workable");
  const listOut = await run(() => T.getAllTasksByFirm(ctxOf(sOut), F.id, { assignedOnly: false }));
  const ids = arr(listOut).map((t: any) => t.id);
  check(ids.includes(tOut.id), "task list: the task assigned to them is there");
  check(!ids.includes(tIn.id) && !ids.includes(tNone.id), "task list: the colleague's task and the unassigned task are NOT");
  check((await run(() => T.getAllTasksByFirm(ctxOf(sOut2), F.id, { assignedOnly: false }))).v?.length === 0, "a removed member with nothing assigned gets an empty task list");
  const listIn = arr(await run(() => T.getAllTasksByFirm(ctxOf(sIn), F.id, { assignedOnly: false }))).map((t: any) => t.id);
  check(listIn.includes(tIn.id) && listIn.includes(tOut.id) && listIn.includes(tNone.id), "control: the active member sees all the project's tasks (unchanged behaviour)");
  const dOut = await run(() => T.getTaskById(ctxOf(sOut), tOut.id));
  check(dOut.ok && dOut.v?.id === tOut.id, "task detail of their own task works");
  check(denied(await run(() => T.getTaskById(ctxOf(sOut), tIn.id))), "task detail of a colleague's task: refused");
  check(denied(await run(() => T.getTaskById(ctxOf(sOut), tNone.id))), "task detail of an unassigned task: refused");
  check(denied(await run(() => T.getTaskById(ctxOf(sOut2), tOut.id))), "task detail: the other removed member cannot read it either");
  const tg = await run(() => T.toggleSubtask(ctxOf(sOut), subOut.id, true));
  check(tg.ok, `subtask of their own task can be toggled (${why(tg)})`);
  const tg2 = await run(() => T.toggleSubtask(ctxOf(sOut), subIn.id, true));
  check(denied(tg2), `subtask of a colleague's task is refused (${why(tg2)})`);
  check((await prisma.subtask.findUnique({ where: { id: subIn.id } }))?.completed === false, "the colleague's subtask is untouched");
  check((await run(() => T.toggleSubtask(ctxOf(sOut2), subOut.id, true))).ok === false, "the other removed member cannot toggle it (not assigned, not active)");

  console.log("\n[3] working: check in with the assigned task, and switch tasks");
  const ci = await run(() => A.checkIn(ctxOf(sOut), { taskId: tOut.id }));
  check(ci.ok, `check-in with their still-assigned task works (${why(ci)})`);
  const ci2 = await run(() => A.checkIn(ctxOf(sOut2), {}));
  check(ci2.ok, "the other removed member can check in without a task");
  const sw1 = await run(() => A.switchTask(ctxOf(sOut2), { projectId: P1.id, taskId: tOut.id }));
  check(denied(sw1), `switching to a task that is not theirs on a project they left: refused (${why(sw1)})`);
  const sw2 = await run(() => A.switchTask(ctxOf(sOut), { projectId: P1.id, taskId: tIn.id }));
  check(denied(sw2), `switching to a colleague's task: refused (${why(sw2)})`);
  const ciIn = await run(() => A.checkIn(ctxOf(sIn), {}));
  const swIn = await run(() => A.switchTask(ctxOf(sIn), { projectId: P1.id, taskId: tIn.id }));
  check(ciIn.ok && swIn.ok, `control: the active member checks in and starts their task (${why(swIn)})`);
  // sOut2 gets a task assigned, then (still inactive) can start it
  await prisma.task.update({ where: { id: tNone.id }, data: { assigneeId: sOut2.id } });
  const sw3 = await run(() => A.switchTask(ctxOf(sOut2), { projectId: P1.id, taskId: tNone.id }));
  check(sw3.ok, `a removed member can start a task that is (still) assigned to them (${why(sw3)})`);

  console.log("\n[4] reactivating restores the project");
  await prisma.projectStaff.update({ where: { projectId_userId: { projectId: P1.id, userId: sOut.id } }, data: { status: "active", deactivatedAt: null } });
  check((await run(() => P.getProject(ctxOf(sOut), P1.id))).v?.id === P1.id && arr(await run(() => T.getTasksByProject(ctxOf(sOut), P1.id))).length > 0, "project detail and project task list are back");

  summary("staff inactive membership");
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
