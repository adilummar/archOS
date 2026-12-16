process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Adding a subtask uses the same authorization as toggling / deleting one (Admin, the project's lead or active-member lead, the assignee,
 * an ACTIVE member); everyone else, including a member who left the project, is refused, and another firm's task is "not found".
 * Through the real route. Disposable-DB only. Run: node run_db_test.cjs test_subtask_authorization.ts
 */
import { prisma, check, summary, ctxOf, mkFirm, mkUser, mkProject, mkTask } from "./test_ws_kit";
import * as T from "./src/services/task.service";
import { POST as subtaskPost } from "./src/app/api/v1/tasks/[taskId]/subtasks/route";

async function main() {
  const F = await mkFirm();
  const admin = await mkUser(F.id, "admin");
  const accounts = await mkUser(F.id, "accounts");
  const lead = await mkUser(F.id, "team_lead");
  const tlOther = await mkUser(F.id, "team_lead");
  const tlOut = await mkUser(F.id, "team_lead");
  const member = await mkUser(F.id, "staff");
  const assignee = await mkUser(F.id, "staff");
  const gone = await mkUser(F.id, "staff");
  const goneAssignee = await mkUser(F.id, "staff");
  const outsider = await mkUser(F.id, "staff");
  const { project: P } = await mkProject(F.id, lead.id, [member.id, assignee.id, gone.id, goneAssignee.id, tlOut.id]);
  const { project: Q } = await mkProject(F.id, tlOther.id, [outsider.id]);
  const task = await mkTask(F.id, P.id, assignee.id, "todo");
  const taskGoneOwner = await mkTask(F.id, P.id, goneAssignee.id, "todo");
  for (const u of [gone.id, goneAssignee.id, tlOut.id]) await prisma.projectStaff.update({ where: { projectId_userId: { projectId: P.id, userId: u } }, data: { status: "inactive", deactivatedAt: new Date() } });
  const F2 = await mkFirm();
  const admin2 = await mkUser(F2.id, "admin");

  const add = async (userId: string, taskId: string, title = "New subtask") => {
    const res = await subtaskPost(new Request("http://x/api", { method: "POST", headers: { "content-type": "application/json", "x-test-user-id": userId }, body: JSON.stringify({ title }) }), { params: Promise.resolve({ taskId }) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const count = () => prisma.subtask.count({ where: { taskId: { in: [task.id, taskGoneOwner.id] } } });

  console.log("\n[1] allowed");
  for (const [who, label] of [[admin, "admin"], [lead, "the project's team lead"], [assignee, "the assignee"], [member, "an active member"]] as const) {
    const r = await add(who.id, task.id, "by " + label);
    check(r.status === 201 && r.body?.createdById === who.id, `${label}: 201`);
  }
  check((await add(goneAssignee.id, taskGoneOwner.id, "mine")).status === 201, "a member who LEFT the project can still add to a task still assigned to them");

  console.log("\n[2] refused");
  const before = await count();
  for (const [who, label] of [[gone, "a member who left the project (not the assignee)"], [outsider, "staff of another project"], [tlOther, "another team's lead"], [tlOut, "a team lead removed from the project"], [accounts, "accounts"]] as const) {
    const r = await add(who.id, task.id);
    check(r.status === 403, `${label}: 403`, ) ;
  }
  check((await count()) === before, "nothing was written by the refused requests");

  console.log("\n[3] unknown and cross-firm tasks");
  check((await add(admin.id, "does-not-exist")).status === 404, "unknown task id: 404");
  check((await add(admin2.id, task.id)).status === 404, "an admin of another firm: 404 (not found, no existence leak)");
  check((await count()) === before + 0 && (await prisma.subtask.count({ where: { title: "New subtask" } })) === 0, "no stray subtask exists");

  console.log("\n[4] the toggle path agrees (same people allowed / refused)");
  const sub = await prisma.subtask.findFirst({ where: { taskId: task.id } });
  check((await T.toggleSubtask(ctxOf(member), sub!.id, true)).completed === true, "an active member may toggle");
  let refused = 0;
  for (const who of [gone, outsider, tlOther, tlOut]) { try { await T.toggleSubtask(ctxOf(who), sub!.id, false); } catch (e: any) { if (e.statusCode === 403) refused++; } }
  check(refused === 4, "the same four are refused when toggling");

  summary("subtask authorization");
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
