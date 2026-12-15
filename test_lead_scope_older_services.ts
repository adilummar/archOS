/**
 * Team Lead scope in the older services (task, project, log, category, bootstrap, attendance, client-revision, work-session-resolution):
 * a Team Lead whose membership is INACTIVE gets nothing from the project; an ACTIVE member and the project's lead keep working; the
 * helpers behave. Disposable-DB only. Run: node run_db_test.cjs test_lead_scope_older_services.ts
 */
import { prisma, check, summary, ctxOf, mkFirm, mkUser, mkProject, mkTask, mkOpenSession, daysAgo } from "./test_ws_kit";
import * as T from "./src/services/task.service";
import * as P from "./src/services/project.service";
import * as L from "./src/services/log.service";
import * as C from "./src/services/category.service";
import * as B from "./src/services/bootstrap.service";
import * as A from "./src/services/attendance.service";
import * as CR from "./src/services/client-revision.service";
import * as WS from "./src/services/work-session-resolution.service";
import { isActiveMember, isLeadOfProject } from "./src/lib/lead-scope";
import { getTodayInTimezone } from "./src/lib/timezone";

type R = { ok: boolean; v?: any; status?: number; msg?: string };
const run = async (fn: () => Promise<any>): Promise<R> => { try { return { ok: true, v: await fn() }; } catch (e: any) { return { ok: false, status: e?.statusCode, msg: String(e?.message ?? e) }; } };
const denied = (r: R) => !r.ok && (r.status === 403 || r.status === 404 || /not found|forbidden|unauthorized|not accessible|not permitted|do not have|cannot/i.test(r.msg ?? ""));
const arr = (r: R): any[] => (r.ok && Array.isArray(r.v) ? r.v : r.ok && Array.isArray(r.v?.sessions) ? r.v.sessions : r.ok && Array.isArray(r.v?.items) ? r.v.items : []);
const why = (r: R) => (r.ok ? "empty / filtered" : `${r.status ?? ""} ${String(r.msg).slice(0, 40)}`);

async function main() {
  const F = await mkFirm();
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ["DASHBOARD", "PROJECTS", "TASKS", "STAFF", "ATTENDANCE", "MEETINGS", "SITE_REPORTS"] } });
  const admin = await mkUser(F.id, "admin");
  const lead = await mkUser(F.id, "team_lead");    // leads P1
  const tlOut = await mkUser(F.id, "team_lead");   // member of P1, removed (inactive) before the checks
  const tlIn = await mkUser(F.id, "team_lead");    // member of P1, stays active
  const s1 = await mkUser(F.id, "staff");
  const { project: P1 } = await mkProject(F.id, lead.id, [s1.id, tlOut.id, tlIn.id], { stage: true });
  const { project: PX } = await mkProject(F.id, admin.id, [s1.id]); // a project none of the three leads or belongs to
  await prisma.project.update({ where: { id: P1.id }, data: { name: "Alpha Secret Project" } });
  const t1 = await mkTask(F.id, P1.id, s1.id, "todo");
  const tDone = await mkTask(F.id, P1.id, s1.id, "completed");
  const sub = await prisma.subtask.create({ data: { taskId: t1.id, title: "Sub", createdById: admin.id } });
  const sub2 = await prisma.subtask.create({ data: { taskId: t1.id, title: "Sub2", createdById: admin.id } });
  await mkOpenSession(F.id, t1.id, s1.id, daysAgo(3));
  const att = await prisma.attendanceSession.create({ data: { id: `att_${Date.now().toString(36)}`, firmId: F.id, userId: s1.id, date: getTodayInTimezone("Asia/Kolkata"), status: "working", checkInTime: new Date() } });
  await C.getCategories(ctxOf(admin)); // seeds the default categories
  const cat = await prisma.projectCategory.findFirst({ where: { firmId: F.id } });
  await prisma.project.update({ where: { id: P1.id }, data: { categoryId: cat!.id } });
  await CR.createClientRevision(ctxOf(admin), tDone.id, { requestDescription: "Client wants changes" });
  await prisma.activityLog.create({ data: { firmId: F.id, userId: admin.id, projectId: P1.id, entity: "project", entityId: P1.id, action: "note", description: "alpha log" } });

  const ctxs = { lead: ctxOf(lead), tlIn: ctxOf(tlIn), tlOut: ctxOf(tlOut) };
  const calls: Array<[string, (c: any) => Promise<any>, (r: R) => boolean]> = [
    ["task.getTasksByProject", (c) => T.getTasksByProject(c, P1.id), (r) => arr(r).length > 0],
    ["task.getAllTasksByFirm", (c) => T.getAllTasksByFirm(c, F.id), (r) => arr(r).some((t: any) => t.id === t1.id)],
    ["task.getTaskById", (c) => T.getTaskById(c, t1.id), (r) => r.ok && r.v?.id === t1.id],
    ["task.getTaskHistory", (c) => T.getTaskHistory(c, t1.id), (r) => r.ok],
    ["task.getProjectWorkTime", (c) => T.getProjectWorkTime(c, P1.id), (r) => r.ok && r.v != null],
    ["project.getProjects", (c) => P.getProjects(c, F.id), (r) => arr(r).some((p: any) => p.id === P1.id)],
    ["project.getProject", (c) => P.getProject(c, P1.id), (r) => r.ok && r.v?.id === P1.id],
    ["project.getProjectStages", (c) => P.getProjectStages(c, P1.id), (r) => arr(r).length > 0],
    ["log.getProjectLogs", (c) => L.getProjectLogs(c, P1.id), (r) => arr(r).length > 0],
    ["category.getCategories(hasProjects)", (c) => C.getCategories(c, { hasProjects: true }), (r) => arr(r).some((x: any) => x.id === cat!.id)],
    ["bootstrap.getProjectsByFirm", (c) => B.getProjectsByFirm(c, F.id), (r) => arr(r).some((p: any) => p.id === P1.id)],
    ["bootstrap.getProjectWithTasks", (c) => B.getProjectWithTasks(c, P1.id), (r) => r.ok && r.v?.id === P1.id],
    ["attendance.getAttendanceHistory(colleague)", (c) => A.getAttendanceHistory(c, s1.id), (r) => r.ok && arr(r).length > 0],
    ["attendance.getTaskTimeBreakdown(colleague)", (c) => A.getTaskTimeBreakdown(c, att.id), (r) => r.ok],
    ["clientRevision.getTaskClientRevisions", (c) => CR.getTaskClientRevisions(c, tDone.id), (r) => r.ok && JSON.stringify(r.v).includes("Client wants changes")],
    ["clientRevision.getClientRevisionOverlay", (c) => CR.getClientRevisionOverlay(c), (r) => r.ok && JSON.stringify(r.v).includes(tDone.id)],
    ["workSession.listStaleSessions", (c) => WS.listStaleSessions(c), (r) => r.ok && JSON.stringify(r.v).includes(t1.id)],
  ];

  console.log("\n[1] control: while all three are ACTIVE members / lead, every function returns the data");
  for (const [name, fn, sees] of calls) {
    check(sees(await run(() => fn(ctxs.lead))) && sees(await run(() => fn(ctxs.tlIn))) && sees(await run(() => fn(ctxs.tlOut))), `${name}: lead, active member and (still active) future-removed member all see it`);
  }

  console.log("\n[2] remove tlOut (membership inactive) and run the same calls");
  await prisma.projectStaff.update({ where: { projectId_userId: { projectId: P1.id, userId: tlOut.id } }, data: { status: "inactive", deactivatedAt: new Date() } });
  for (const [name, fn, sees] of calls) {
    const rLead = await run(() => fn(ctxs.lead)), rIn = await run(() => fn(ctxs.tlIn)), rOut = await run(() => fn(ctxs.tlOut));
    check(sees(rLead), `${name}: the project's lead still has access`);
    check(sees(rIn), `${name}: the ACTIVE member still has access`);
    check(!sees(rOut), `${name}: the REMOVED member has none (${why(rOut)})`);
  }

  console.log("\n[3] writes: a removed Team Lead cannot touch subtasks of the project");
  const tg = await run(() => T.toggleSubtask(ctxs.tlOut, sub.id, true));
  check(denied(tg), `toggleSubtask refused (${why(tg)})`);
  const dl = await run(() => T.deleteSubtask(ctxs.tlOut, sub2.id));
  check(denied(dl), `deleteSubtask refused (${why(dl)})`);
  check((await prisma.subtask.count({ where: { id: { in: [sub.id, sub2.id] } } })) === 2 && (await prisma.subtask.findUnique({ where: { id: sub.id } }))?.completed === false, "both subtasks are untouched");
  check((await run(() => T.toggleSubtask(ctxs.tlIn, sub.id, true))).ok, "control: the active member can toggle a subtask");
  check((await run(() => T.deleteSubtask(ctxs.lead, sub2.id))).ok, "control: the lead can delete a subtask");

  console.log("\n[4] no list payload leaks the project or its tasks to the removed member");
  const leaks = [
    await run(() => P.getProjects(ctxs.tlOut, F.id)), await run(() => B.getProjectsByFirm(ctxs.tlOut, F.id)), await run(() => T.getAllTasksByFirm(ctxs.tlOut, F.id)),
    await run(() => C.getCategories(ctxs.tlOut, { hasProjects: true })), await run(() => CR.getClientRevisionOverlay(ctxs.tlOut)), await run(() => WS.listStaleSessions(ctxs.tlOut)),
  ];
  check(leaks.every((r) => !JSON.stringify(r.v ?? "").includes("Alpha Secret Project") && !JSON.stringify(r.v ?? "").includes(t1.id)), "no payload contains the project name or its task id");

  console.log("\n[5] reactivating restores access");
  await prisma.projectStaff.update({ where: { projectId_userId: { projectId: P1.id, userId: tlOut.id } }, data: { status: "active", deactivatedAt: null } });
  check((await run(() => P.getProject(ctxs.tlOut, P1.id))).v?.id === P1.id && (await run(() => T.getTaskById(ctxs.tlOut, t1.id))).ok, "project and task readable again");

  console.log("\n[6] a project none of the three belongs to stays invisible to all of them");
  for (const who of ["lead", "tlIn", "tlOut"] as const) {
    const r = await run(() => P.getProject(ctxs[who], PX.id));
    check(denied(r) || r.v == null, `${who}: project PX is not visible`);
  }

  console.log("\n[7] helpers");
  check(isActiveMember([{ userId: "u", status: "active" }], "u") && !isActiveMember([{ userId: "u", status: "inactive" }], "u") && !isActiveMember([], "u") && !isActiveMember([{ userId: "x", status: "active" }], "u"), "isActiveMember");
  check(isLeadOfProject({ teamLeadId: "u", staffMembers: [] }, "u") && isLeadOfProject({ teamLeadId: "z", staffMembers: [{ userId: "u", status: "active" }] }, "u") && !isLeadOfProject({ teamLeadId: "z", staffMembers: [{ userId: "u", status: "inactive" }] }, "u") && !isLeadOfProject({ teamLeadId: null, staffMembers: [] }, "u"), "isLeadOfProject: lead and active member yes; inactive and unrelated no");

  summary("team lead scope, older services");
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
