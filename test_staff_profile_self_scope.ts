/**
 * Own staff profile (getStaffProfile for yourself): a Staff member or Team Lead only gets projects they currently belong to. A project they
 * were removed from is NOT listed and none of its project-wide task data (titles, assignees) is in the payload, while the tasks still
 * assigned to them stay. Admin keeps the membership history. Disposable-DB only. Run: node run_db_test.cjs test_staff_profile_self_scope.ts
 */
import { prisma, check, summary, ctxOf, mkFirm, mkUser, mkProject, mkTask } from "./test_ws_kit";
import { getStaffProfile } from "./src/services/staff.service";

async function main() {
  const F = await mkFirm();
  const admin = await mkUser(F.id, "admin");
  const lead = await mkUser(F.id, "team_lead");
  const tlOut = await mkUser(F.id, "team_lead");
  const me = await mkUser(F.id, "staff");        // active member of P1 and P2
  const gone = await mkUser(F.id, "staff");      // removed from P1, still has one task there
  const mate = await mkUser(F.id, "staff");
  const { project: P1 } = await mkProject(F.id, lead.id, [me.id, gone.id, mate.id, tlOut.id]);
  const { project: P2 } = await mkProject(F.id, lead.id, [me.id, gone.id]);
  await prisma.project.update({ where: { id: P1.id }, data: { name: "Left Project Alpha" } });
  await prisma.project.update({ where: { id: P2.id }, data: { name: "Kept Project Beta" } });
  const tGone = await mkTask(F.id, P1.id, gone.id, "todo");
  const tMate = await mkTask(F.id, P1.id, mate.id, "todo");
  const tMeP1 = await mkTask(F.id, P1.id, me.id, "todo");
  await prisma.task.update({ where: { id: tGone.id }, data: { title: "MINE still assigned" } });
  await prisma.task.update({ where: { id: tMate.id }, data: { title: "COLLEAGUE SECRET TASK" } });
  for (const [pid, uid] of [[P1.id, gone.id], [P1.id, tlOut.id]] as const) await prisma.projectStaff.update({ where: { projectId_userId: { projectId: pid, userId: uid } }, data: { status: "inactive", deactivatedAt: new Date() } });

  const projectsOf = (p: any) => (p.user.projectStaff as any[]).map((x) => x.project.name);

  console.log("\n[1] removed Staff member, own profile");
  let p: any = await getStaffProfile(ctxOf(gone), gone.id);
  check(JSON.stringify(projectsOf(p)) === JSON.stringify(["Kept Project Beta"]), "only the project they still belong to is listed");
  let raw = JSON.stringify(p);
  check(!raw.includes("COLLEAGUE SECRET TASK") && !raw.includes(mate.id), "no colleague task title and no colleague id from the project they left");
  check(!raw.includes("Left Project Alpha") || (p.tasks as any[]).some((t) => t.project?.name === "Left Project Alpha"), "the left project's name appears only on their own remaining task");
  check((p.tasks as any[]).some((t) => t.id === tGone.id), "the task still assigned to them is still in their task list");
  check(!(p.user.projectStaff as any[]).some((x) => (x.project.tasks ?? []).some((t: any) => t.id === tMate.id)), "no project-wide task list for a project they left");

  console.log("\n[2] active member, own profile (control)");
  p = await getStaffProfile(ctxOf(me), me.id);
  check(projectsOf(p).sort().join() === "Kept Project Beta,Left Project Alpha", "an active member still gets both projects");
  check(JSON.stringify(p).includes("COLLEAGUE SECRET TASK"), "...with the project's task list (the project page shows it to members)");

  console.log("\n[3] removed Team Lead, own profile");
  p = await getStaffProfile(ctxOf(tlOut), tlOut.id);
  check(!projectsOf(p).includes("Left Project Alpha") && !JSON.stringify(p).includes("COLLEAGUE SECRET TASK"), "a Team Lead removed from a project does not get it (or its tasks) in their own profile");

  console.log("\n[4] Admin keeps the membership history");
  p = await getStaffProfile(ctxOf(admin), gone.id);
  check(projectsOf(p).sort().join() === "Kept Project Beta,Left Project Alpha", "admin sees both memberships of the person");
  p = await getStaffProfile(ctxOf(admin), me.id);
  check(projectsOf(p).length === 2, "admin sees an active member's projects");

  console.log("\n[5] No invented numbers in the payload; project cards get the real stage status");
  p = await getStaffProfile(ctxOf(me), me.id);
  check(!("workload" in p.stats), "profile stats carry no invented workload percentage");
  check(["totalDone", "totalPending", "presentDays"].every((k) => typeof p.stats[k] === "number"), "the real counts are still there");
  const stageRows = (p.user.projectStaff as any[]).flatMap((x) => x.project.stages);
  check(stageRows.length === 0 || stageRows.every((st: any) => typeof st.status === "string"), "every stage carries its status, so the card can show the real current stage");

  summary("staff profile self scope");
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
