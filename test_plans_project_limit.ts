/**
 * Plans, the live-project limit and read-only completed projects (docs/SAAS_PLAN.md step 2, migration 20261217_plans_project_limit)
 * against the real local database. WRITES test rows: test_ws_kit refuses anything but archos_remed* / archos_cr_test.
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, mkProject, mkTask, mkOpenSession, minutesAgo, uid, asRole, deleteFirmNow } from "./test_ws_kit";
import { PlanService } from "./src/services/plan.service";
import { PlatformService } from "./src/services/platform.service";
import * as Projects from "./src/services/project.service";
import * as Tasks from "./src/services/task.service";
import { createClientRevision } from "./src/services/client-revision.service";
import { raiseSiteIssue, resolveSiteIssue } from "./src/services/siteissue.service";
import { addActionItem, updateActionItem } from "./src/services/meeting-action-item.service";
import { saveMinutes } from "./src/services/meeting-minutes.service";
import { createSiteReport } from "./src/services/sitereport.service";
import { previewDeadlineReconciliation } from "./src/services/holiday.service";
import { getFirmSettings } from "./src/services/settings.service";
import { parseNewFirm } from "./src/lib/platform-firm-input";

const actor = { id: "test-admin", email: "tester@platform.local", ip: "10.0.0.1" };
const status = (code: number) => (e: any) => e?.statusCode === code;
const atLimit = (e: any) => e?.statusCode === 409 && e.code === "PROJECT_LIMIT";
const readOnly = (e: any) => e?.statusCode === 409 && e.code === "PROJECT_COMPLETED";

async function mkTemplate(firmId: string) {
  return prisma.projectTemplate.create({ data: { firmId, name: uid("tpl"), feeStructure: "per_stage", stages: { create: [{ name: "Concept", order: 1, tasks: { create: [{ title: "Sketch", order: 1 }, { title: "Model", order: 2 }] } }] } } as any });
}

async function main() {
  console.log("\n[1] Plans");
  const name = uid("Studio plan");
  const plan = await PlanService.createPlan(actor, { name, projectLimit: 2, monthlyPrice: 1999.5 });
  check(plan.projectLimit === 2 && plan.monthlyPrice === 1999.5 && plan.isActive, "a plan is created with its limit and price");
  await expectError(() => PlanService.createPlan(actor, { name: name.toUpperCase() }), status(409), "the same name twice is refused");
  await expectError(() => PlanService.updatePlan(actor, "no-such-plan", { projectLimit: 3 }), status(404), "an unknown plan is refused");
  const adminEmail = `${uid("adm")}@t.local`;
  const firm = await PlatformService.createFirmWithAdmin(actor, parseNewFirm({ name: uid("Limit Test"), adminName: "Asha", adminEmail, planType: plan.key }));
  await expectError(() => PlatformService.createFirmWithAdmin(actor, parseNewFirm({ name: "x", adminName: "A", adminEmail: `${uid("a")}@t.local`, planType: "gold" })), status(400), "a firm cannot be put on a plan that does not exist");
  await PlanService.updatePlan(actor, plan.key, { isActive: false });
  await expectError(() => PlatformService.createFirmWithAdmin(actor, parseNewFirm({ name: "x", adminName: "A", adminEmail: `${uid("a")}@t.local`, planType: plan.key })), status(400), "nor on one that is no longer offered");
  await PlatformService.updateFirm(actor, firm.id, { planType: plan.key, phone: "+91 98765 00077" });
  check(true, "a firm already on it can still be edited");

  const admin = await prisma.user.update({ where: { email: adminEmail }, data: { mustChangePassword: false } });
  const ctx = ctxOf(admin);
  const tpl = await mkTemplate(firm.id);
  const create = (extra: object = {}) => Projects.instantiateProjectFromTemplate(ctx, { templateId: tpl.id, name: uid("P"), ...extra } as any);
  const setStatus = (id: string, s: string, more: object = {}) => Projects.updateProject(ctx, id, { status: s, ...more });

  console.log("\n[2] Creating projects");
  const p1 = await create();
  const race = await Promise.allSettled([create(), create(), create(), create()]);
  const won = race.filter((r) => r.status === "fulfilled") as PromiseFulfilledResult<any>[];
  check(won.length === 1 && race.filter((r) => r.status === "rejected").every((r) => atLimit((r as PromiseRejectedResult).reason)), `four people race for the last slot: one gets it (${won.length})`);
  const p2 = won[0].value;
  await expectError(() => create({ status: "on_hold", statusReason: "Client" }), atLimit, "an on-hold project needs a slot too");
  const usage = (await getFirmSettings(ctx)).usage;
  check(usage.live === 2 && usage.limit === 2 && usage.planName === name, "the firm's Settings show 2 of 2");
  check((await Projects.getProjectSetupContext(ctx)).usage.live === 2, "so does the New project form");
  const listed = (await PlatformService.listFirms()).find((f) => f.id === firm.id)!;
  check(listed.liveProjects === 2 && listed.projectLimit === 2 && listed.planName === name, "and the Super Admin's firms list");
  await setStatus(p1.id, "on_hold");
  await expectError(() => create(), atLimit, "putting a project on hold does not free its slot");
  await setStatus(p1.id, "active", { location: "Kochi" });
  check(true, "projects already running can still be edited at the limit");

  console.log("\n[3] Completing and reopening");
  await setStatus(p1.id, "completed");
  const p3 = await create();
  check(!!p3.id, "completing a project frees a slot");
  await expectError(() => setStatus(p1.id, "active"), atLimit, "reopening needs a free slot");
  await expectError(() => setStatus(p1.id, "on_hold"), atLimit, "also when it comes back on hold");
  await Projects.cancelProject(ctx, p3.id, "Created only for this test");
  const back = await Promise.allSettled([setStatus(p1.id, "active"), create()]);
  check(back.filter((r) => r.status === "fulfilled").length === 1, "reopening and creating at the same moment cannot both take the last slot");
  await expectError(() => setStatus(p3.id, "active"), status(409), "a cancelled project cannot be reopened");
  await expectError(() => setStatus(p2.id, "archived"), status(400), "an unknown status is refused");
  await expectError(() => setStatus(p2.id, "cancelled"), status(400), "cancelling goes through Cancel project (which asks why)");

  console.log("\n[4] The firm's own limit, and a lower one");
  await PlatformService.updateFirm(actor, firm.id, { projectLimitOverride: 4 });
  check(!!(await create()).id, "a limit agreed with the firm replaces the plan's");
  await PlatformService.updateFirm(actor, firm.id, { projectLimitOverride: 1 });
  await expectError(() => create(), atLimit, "a limit below the current use blocks new projects");
  await setStatus(p2.id, "active", { location: "Thrissur" });
  check((await prisma.project.count({ where: { firmId: firm.id, status: "active" } })) === 3, "and closes none of the running ones");
  await PlatformService.updateFirm(actor, firm.id, { projectLimitOverride: null });
  await PlanService.updatePlan(actor, plan.key, { projectLimit: null });
  check(!!(await create()).id, "a plan without a limit allows more");
  const log = (await prisma.platformAuditLog.findMany({ where: { firmId: firm.id }, orderBy: { createdAt: "asc" } })).filter((r) => r.action === "project_limit_changed").map((r) => r.detail);
  check(log.join("|") === "plan limit to 4 live projects|4 live projects to 1 live project|1 live project to plan limit", `limit changes are in the activity log (${log.join("|")})`);
  check((await prisma.platformAuditLog.count({ where: { action: "plan_updated", detail: { startsWith: name } } })) === 2, "plan changes too");

  console.log("\n[5] What the tenant role may do");
  await expectError(() => asRole("archos_app_role", firm.id, (tx) => tx.$executeRawUnsafe(`UPDATE "Plan" SET "projectLimit" = 999`)), (e) => /permission denied/i.test(e.message), "a firm cannot change plans in the database");
  check((await asRole("archos_app_role", firm.id, (tx) => tx.plan.count() as Promise<number>)) > 0, "it can read them");

  console.log("\n[6] A completed project is read-only");
  const f = await mkFirm(); const a = await mkUser(f.id, "admin"); const tl = await mkUser(f.id, "team_lead"); const st = await mkUser(f.id, "staff"); const st2 = await mkUser(f.id, "staff");
  const [A, S] = [ctxOf(a), ctxOf(st)];
  const { project, stage } = await mkProject(f.id, tl.id, [st.id], { stage: true });
  const todo = await mkTask(f.id, project.id, st.id, "todo", stage!.id);
  const done = await mkTask(f.id, project.id, st.id, "completed", stage!.id);
  const free = await mkTask(f.id, project.id, null, "active", stage!.id);
  await prisma.task.update({ where: { id: todo.id }, data: { dueDate: new Date("2026-12-13T00:00:00Z") } }); // a Sunday
  const sub = await Tasks.addSubtask(A, { taskId: todo.id, title: "Sub", createdById: a.id } as any);
  const day = new Date().toISOString().slice(0, 10);
  const ev = (id: string) => ({ id, firmId: f.id, projectId: project.id, date: day, time: "10:00", startsAt: new Date(), createdById: a.id });
  const meeting = await prisma.meeting.create({ data: { ...ev(uid("m")), title: "Kick-off", organiserId: a.id, mode: "in_person" } as any });
  const session = await mkOpenSession(f.id, todo.id, st.id, minutesAgo(5));
  const complete = () => Projects.updateProject(A, project.id, { status: "completed" });
  await expectError(complete, (e) => e.statusCode === 409 && /1 running task timer, 1 scheduled meeting/.test(e.message), "completing is refused while a timer runs and a meeting is scheduled");
  await Tasks.pauseTask(S, todo.id);
  await prisma.meeting.update({ where: { id: meeting.id }, data: { status: "held", heldAt: new Date(), heldById: a.id } as any });
  const item = await addActionItem(A, project.id, { title: "Send drawings", meetingId: meeting.id, ownerKind: "client" } as any) as any;
  const issue = await raiseSiteIssue(A, project.id, { title: "Crack", priority: "medium" } as any) as any;
  check((await previewDeadlineReconciliation(A)).items.some((i) => i.taskId === todo.id), "(its Sunday deadline would be moved while it is live)");
  await complete();
  check((await prisma.project.findUniqueOrThrow({ where: { id: project.id } })).status === "completed", "then it completes");

  await expectError(() => Projects.updateProject(A, project.id, { name: "New name" }), readOnly, "project details");
  await expectError(() => Projects.updateProject(A, project.id, { status: "completed", location: "X" }), readOnly, "also when the form sends the same status");
  await expectError(() => Projects.createProjectStage(A, { projectId: project.id, firmId: f.id, name: "S2", order: 2 } as any), readOnly, "a new stage");
  await expectError(() => Projects.updateProjectStage(A, stage!.id, { name: "Renamed" } as any), readOnly, "a stage edit");
  await expectError(() => Tasks.createTask(A, { firmId: f.id, projectId: project.id, stageId: stage!.id, title: "More work" } as any), readOnly, "a new task");
  await expectError(() => Tasks.updateTask(A, todo.id, { title: "Changed" }), readOnly, "a task edit");
  await expectError(() => Tasks.startTask(S, todo.id), readOnly, "starting a task timer");
  await expectError(() => Tasks.submitTaskForReview(S, todo.id), (e) => readOnly(e) || e.statusCode === 422 || e.statusCode === 409, "submitting a task");
  await expectError(() => Tasks.assignTask(A, free.id, st.id), readOnly, "assigning a task");
  await expectError(() => Tasks.cancelTask(A, todo.id, "No longer needed at all"), readOnly, "cancelling a task");
  await expectError(() => Tasks.addSubtask(A, { taskId: todo.id, title: "Another", createdById: a.id } as any), readOnly, "a new subtask");
  await expectError(() => Tasks.toggleSubtask(S, sub.id, true), readOnly, "ticking a subtask");
  await expectError(() => Tasks.deleteSubtask(A, sub.id), readOnly, "deleting a subtask");
  await expectError(() => createClientRevision(A, done.id, { requestDescription: "Please move the wall" } as any), (e) => [409, 422].includes(e.statusCode) && /completed/i.test(e.message), "a client revision");
  await expectError(() => addActionItem(A, project.id, { title: "Another item", meetingId: meeting.id, ownerKind: "client" } as any), readOnly, "a meeting action item");
  await expectError(() => updateActionItem(A, item.id, { status: "done" } as any), readOnly, "an action item edit");
  await expectError(() => saveMinutes(A, meeting.id, { notes: "Late note" } as any), readOnly, "meeting minutes");
  await expectError(() => raiseSiteIssue(A, project.id, { title: "Leak", priority: "medium" } as any), readOnly, "a new site issue");
  await expectError(() => resolveSiteIssue(A, issue.id, { note: "Fixed" } as any), readOnly, "solving a site issue");
  await expectError(() => createSiteReport(A, project.id, { date: day, title: "Report", workCompleted: "All fine" } as any), readOnly, "a site report");
  await expectError(() => prisma.meeting.create({ data: { ...ev(uid("m")), title: "Direct", organiserId: a.id, mode: "in_person" } as any }), (e) => /PROJECT_COMPLETED/.test(e.message), "a meeting written straight into the database");
  await expectError(() => Projects.cancelProject(A, project.id, "Cancelling a finished one"), status(409), "cancelling a completed project");
  check(!(await previewDeadlineReconciliation(A)).items.some((i) => i.taskId === todo.id), "moving deadlines skips it");
  await Projects.addStaffToProject(A, project.id, st2.id);
  await Projects.removeStaffFromProject(A, project.id, st.id);
  check((await prisma.task.findUniqueOrThrow({ where: { id: free.id } })).assigneeId === null, "the team can still change (to give access), without touching its tasks");
  check((await Projects.getProject(A, project.id))?.id === project.id && (await Tasks.getTasksByProject(A, project.id)).length === 3, "everything can still be read");
  check((await prisma.taskWorkSession.findUniqueOrThrow({ where: { id: session.id } })).endedAt !== null, "work time already recorded is kept");
  await Projects.updateProject(A, project.id, { status: "active" });
  await Tasks.updateTask(A, todo.id, { title: "Changed after reopening" });
  check(true, "after reopening it can be edited again");

  console.log("\n[7] Deleting a firm with completed projects");
  await Projects.updateProject(A, project.id, { status: "completed" });
  await deleteFirmNow(actor, f.id);
  check(!(await prisma.firm.findUnique({ where: { id: f.id } })), "the read-only rule does not block it");
  await deleteFirmNow(actor, firm.id);
  await prisma.plan.delete({ where: { key: plan.key } });
  return summary("plans and project limit");
}

main().then((n) => process.exit(n ? 1 : 0)).catch((e) => { console.error(e); process.exit(1); });
