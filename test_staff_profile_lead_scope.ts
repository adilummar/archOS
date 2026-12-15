/**
 * Team Lead scoping of the Staff profile payload (getStaffProfile): a Team Lead viewing SOMEONE ELSE only gets projects they
 * lead or belong to, and the tasks / activity / counts / attendance pointers derived from them. Admin, Accounts and the person
 * themselves are unchanged. Disposable-DB only (see test_ws_kit.ts). Run: node run_db_test.cjs test_staff_profile_lead_scope.ts
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, mkProject, mkTask, uid } from "./test_ws_kit";
import { getStaffProfile } from "./src/services/staff.service";
import { getTodayInTimezone } from "./src/lib/timezone";

async function main() {
  const F = await mkFirm();
  const admin = await mkUser(F.id, "admin");
  const accounts = await mkUser(F.id, "accounts");
  const tl1 = await mkUser(F.id, "team_lead");
  const tl2 = await mkUser(F.id, "team_lead");
  const tlNone = await mkUser(F.id, "team_lead");
  const s = await mkUser(F.id, "staff");
  const c = await mkUser(F.id, "staff");

  const { project: P1 } = await mkProject(F.id, tl1.id, [s.id]);
  const { project: P2 } = await mkProject(F.id, tl2.id, [s.id, c.id]);
  await prisma.project.update({ where: { id: P1.id }, data: { name: "Visible Alpha Project" } });
  await prisma.project.update({ where: { id: P2.id }, data: { name: "Hidden Beta Project" } });

  const s1done = await mkTask(F.id, P1.id, s.id, "done");
  const s1open = await mkTask(F.id, P1.id, s.id, "in_progress");
  const s2open = await mkTask(F.id, P2.id, s.id, "todo");
  const s2done = await mkTask(F.id, P2.id, s.id, "done");
  const cTask = await prisma.task.create({ data: { id: uid("task"), firmId: F.id, projectId: P2.id, assigneeId: c.id, assignerId: c.id, title: "SECRET colleague task", status: "todo" } });
  await prisma.task.update({ where: { id: s2open.id }, data: { title: "SECRET beta task" } });

  const log = (projectId: string | null, description: string) => prisma.activityLog.create({ data: { firmId: F.id, userId: s.id, projectId, entity: "task", entityId: uid("e"), action: "note", description } });
  await log(P1.id, "alpha activity");
  await log(P2.id, "SECRET beta activity");
  await log(null, "no project activity");

  // The firm's calendar day (attendance sessions are keyed by it), not the UTC day: differs between 00:00 and 05:30 IST.
  const today = getTodayInTimezone((await prisma.firm.findUnique({ where: { id: F.id }, select: { timezone: true } }))!.timezone);
  const att = await prisma.attendanceSession.create({ data: { id: uid("att"), firmId: F.id, userId: s.id, date: today, status: "working", checkInTime: new Date(), currentProjectId: P2.id, currentTaskId: s2open.id } });
  await prisma.taskTimeSegment.create({ data: { sessionId: att.id, projectId: P2.id, taskId: s2open.id, startTime: new Date(), status: "active" } });
  await prisma.taskTimeSegment.create({ data: { sessionId: att.id, projectId: P1.id, taskId: s1open.id, startTime: new Date(), status: "completed", endTime: new Date(), durationMinutes: 1 } });
  void s1done; void s2done; void cTask;

  const names = (r: any) => r.user.projectStaff.map((ps: any) => ps.project.name).sort();
  const json = (r: any) => JSON.stringify(r);

  console.log("\n[1] Admin and Accounts see everything (unchanged)");
  const rAdmin = await getStaffProfile(ctxOf(admin), s.id);
  check(names(rAdmin).join() === "Hidden Beta Project,Visible Alpha Project", "admin: both projects");
  check(rAdmin.tasks.length === 4, `admin: all 4 assigned tasks (got ${rAdmin.tasks.length})`);
  check(rAdmin.recentLogs.length === 3, "admin: all 3 activity entries");
  check(rAdmin.stats.totalDone === 2 && rAdmin.stats.totalPending === 2, `admin: counts over everything (done ${rAdmin.stats.totalDone}, pending ${rAdmin.stats.totalPending})`);
  const rAcc = await getStaffProfile(ctxOf(accounts), s.id);
  check(names(rAcc).length === 2 && rAcc.tasks.length === 4, "accounts: unchanged (both projects, all tasks)");

  console.log("\n[2] Team Lead of P1 only gets P1");
  const r1 = await getStaffProfile(ctxOf(tl1), s.id);
  check(names(r1).join() === "Visible Alpha Project", "projects: only the one they lead");
  check(r1.tasks.length === 2 && r1.tasks.every((t: any) => t.projectId === P1.id), `assigned tasks: only P1's 2 (got ${r1.tasks.length})`);
  check(r1.recentLogs.length === 2 && r1.recentLogs.every((l: any) => l.projectId === null || l.projectId === P1.id), "activity: P1 + project-less entries only");
  check(r1.stats.totalDone === 1 && r1.stats.totalPending === 1, `counts only over P1 (done ${r1.stats.totalDone}, pending ${r1.stats.totalPending})`);
  check(r1.user.projectStaff[0].project.tasks.every((t: any) => t.title !== "SECRET colleague task"), "the project's task list holds no other-project titles");
  const j1 = json(r1);
  check(!j1.includes("Hidden Beta Project") && !j1.includes("SECRET") && !j1.includes(P2.id), "nothing of the other project (name, titles, id) appears anywhere in the payload");
  check(r1.todaySession && r1.todaySession.currentProjectId === null && r1.todaySession.currentTaskId === null, "today's session: the current project/task pointing at P2 is hidden");
  check(r1.todaySession.taskSegments.length === 1 && r1.todaySession.taskSegments[0].projectId === P1.id, "segments: only the P1 one");
  check(r1.attendance.every((a: any) => a.taskSegments.every((sg: any) => sg.projectId === P1.id)), "no other-project segment in the attendance history either");

  console.log("\n[3] The other Team Lead sees the other project, and a lead with no overlap sees nothing");
  const r2 = await getStaffProfile(ctxOf(tl2), s.id);
  check(names(r2).join() === "Hidden Beta Project" && r2.tasks.length === 2 && r2.tasks.every((t: any) => t.projectId === P2.id), "tl2: only P2 and its 2 tasks");
  check(!json(r2).includes("Visible Alpha Project") && r2.todaySession.currentProjectId === P2.id, "tl2: nothing of P1; today's session points at P2 (their project)");
  await expectError(() => getStaffProfile(ctxOf(tlNone), s.id), (e) => e.statusCode === 404, "a team lead sharing no project: 404 (unchanged)");

  console.log("\n[4] A team lead who is a MEMBER (not the lead) of a project sees it");
  await prisma.projectStaff.create({ data: { projectId: P2.id, userId: tl1.id, status: "active" } });
  const r1b = await getStaffProfile(ctxOf(tl1), s.id);
  check(names(r1b).length === 2 && r1b.tasks.length === 4, "tl1 now a member of P2: sees both projects");
  await prisma.projectStaff.delete({ where: { projectId_userId: { projectId: P2.id, userId: tl1.id } } });

  console.log("\n[5] Self and the person themselves are unchanged");
  const rSelf = await getStaffProfile(ctxOf(s), s.id);
  check(names(rSelf).length === 2 && rSelf.tasks.length === 4 && rSelf.recentLogs.length === 3, "the person sees all of their own projects, tasks and activity");
  const tlOwn = await getStaffProfile(ctxOf(tl2), tl2.id);
  check(Array.isArray(tlOwn.user.projectsAsLead) && tlOwn.user.projectsAsLead.some((p: any) => p.id === P2.id), "a team lead's own profile still lists the projects they lead");
  await expectError(() => getStaffProfile(ctxOf(s), c.id), (e) => e.statusCode === 404, "staff cannot open a colleague's profile (unchanged)");

  console.log("\n[6] A team lead viewed by a team lead: the viewed lead's other led projects are hidden");
  const { project: P3 } = await mkProject(F.id, tl2.id, [tl1.id, tl2.id]); // tl2 leads AND belongs (the profile scope check looks at memberships)
  await prisma.project.update({ where: { id: P3.id }, data: { name: "Other lead's project" } });
  const rTl = await getStaffProfile(ctxOf(tl1), tl2.id);
  check(rTl.user.projectsAsLead.length === 1 && rTl.user.projectsAsLead[0].id === P3.id && !JSON.stringify(rTl).includes("Hidden Beta Project"), "projectsAsLead holds only P3 (where tl1 is a member); tl2's other led project P2 is hidden");

  const failed = summary("staff profile team-lead scope");
  await prisma.$disconnect();
  process.exit(failed ? 1 : 0);
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
