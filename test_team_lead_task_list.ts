process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Team Lead task list (GET /api/v1/tasks). THE SCOPE RULE, stated once and checked against an independent SQL-style calculation:
 *
 *   a Team Lead's list = tasks where  assigneeId = me  OR  project in leadProjectScope(me)
 *   leadProjectScope(me) = projects I LEAD  ∪  projects where I am an ACTIVE member   (an inactive membership never gives a project)
 *   every status is included (todo, in_progress, future, blocked, review, revision_requested, completed, done, approved, cancelled);
 *   archived tasks and tasks of discontinued assignees are excluded (like the Admin list); unassigned tasks are not listed;
 *   a task in a cancelled / inactive project IS included (matches Admin); the firm is always the caller's own.
 *
 * Also: crotherlead never sees crlead's projects, Admin is unscoped, the slim (?view=list) and full shapes carry the same ids,
 * no per-project limit, removed-member behaviour. Disposable-DB only. Run: node run_db_test.cjs test_team_lead_task_list.ts
 */
import { prisma, check, summary, mkFirm, mkUser, mkProject, mkTask } from "./test_ws_kit";
import { GET as tasksGet } from "./src/app/api/v1/tasks/route";

async function main() {
  const F = await mkFirm();
  const admin = await mkUser(F.id, "admin");
  const lead = await mkUser(F.id, "team_lead");
  const other = await mkUser(F.id, "team_lead");      // leads PO only
  const tlOut = await mkUser(F.id, "team_lead");      // inactive member of P1, leads nothing
  const tlStale = await mkUser(F.id, "team_lead");    // LEADS PS although a stale inactive member row exists for the same project
  const s1 = await mkUser(F.id, "staff");
  const s2 = await mkUser(F.id, "staff");
  const gone = await mkUser(F.id, "staff");           // discontinued
  const { project: P1 } = await mkProject(F.id, lead.id, [s1.id, s2.id, tlOut.id]);   // led, active
  const { project: P2 } = await mkProject(F.id, lead.id, [s1.id]);                      // led, will be cancelled
  const { project: PM } = await mkProject(F.id, other.id, [s1.id, lead.id]);            // lead is only an ACTIVE MEMBER
  const { project: PX } = await mkProject(F.id, other.id, [s2.id, lead.id]);            // lead is an INACTIVE member
  const { project: PO } = await mkProject(F.id, other.id, [s2.id]);                     // another team's project
  const { project: PS } = await mkProject(F.id, tlStale.id, [s1.id, tlStale.id]);       // led by tlStale (stale inactive member row)
  await prisma.project.update({ where: { id: P2.id }, data: { status: "cancelled" } });
  await prisma.projectStaff.update({ where: { projectId_userId: { projectId: PX.id, userId: lead.id } }, data: { status: "inactive", deactivatedAt: new Date() } });
  await prisma.projectStaff.update({ where: { projectId_userId: { projectId: P1.id, userId: tlOut.id } }, data: { status: "inactive", deactivatedAt: new Date() } });
  await prisma.projectStaff.update({ where: { projectId_userId: { projectId: PS.id, userId: tlStale.id } }, data: { status: "inactive", deactivatedAt: new Date() } });

  const statuses = ["todo", "in_progress", "in_progress", "in_progress", "future", "blocked", "review", "submitted_for_review", "revision_requested", "completed", "done", "approved", "cancelled", "assigned", "active"];
  for (const st of statuses) await mkTask(F.id, P1.id, st === "done" ? s2.id : s1.id, st);   // 15 tasks in ONE project (the old list returned one)
  const flagged = await mkTask(F.id, P1.id, s1.id, "in_progress"); await prisma.task.update({ where: { id: flagged.id }, data: { isBlocked: true } });
  await mkTask(F.id, P2.id, s1.id, "in_progress");                                       // cancelled project
  await mkTask(F.id, PM.id, s1.id, "todo");                                              // member-only project
  await mkTask(F.id, PX.id, s2.id, "todo");                                              // lead is an inactive member: NOT visible
  await mkTask(F.id, PO.id, s2.id, "todo");                                              // another team's project: NOT visible
  await mkTask(F.id, PO.id, lead.id, "todo");                                            // assigned TO the lead in another team's project: visible
  await mkTask(F.id, PS.id, s1.id, "todo");                                              // led by tlStale
  await mkTask(F.id, P1.id, null, "todo");                                               // unassigned: not listed
  const arch = await mkTask(F.id, P1.id, s1.id, "todo"); await prisma.task.update({ where: { id: arch.id }, data: { isArchived: true } });
  const disc = await mkTask(F.id, P1.id, gone.id, "todo"); await prisma.user.update({ where: { id: gone.id }, data: { status: "discontinued" } });
  void disc;
  const F2 = await mkFirm(); const lead2 = await mkUser(F2.id, "team_lead"); const { project: Q } = await mkProject(F2.id, lead2.id, []); await mkTask(F2.id, Q.id, lead2.id, "todo");

  // ── independent expectation: the stated rule, computed from the tables
  const expectedIds = async (userId: string, role: string): Promise<string[]> => {
    const rows = await prisma.task.findMany({ where: { firmId: F.id, isArchived: false, assigneeId: { not: null }, assignee: { is: { status: { not: "discontinued" } } } }, select: { id: true, assigneeId: true, projectId: true } });
    if (role === "admin") return rows.map((r) => r.id).sort();
    const led = await prisma.project.findMany({ where: { firmId: F.id, teamLeadId: userId }, select: { id: true } });
    const act = await prisma.projectStaff.findMany({ where: { userId, status: "active", project: { firmId: F.id } }, select: { projectId: true } });
    const scope = new Set([...led.map((p) => p.id), ...act.map((a) => a.projectId)]);
    return rows.filter((r) => r.assigneeId === userId || scope.has(r.projectId)).map((r) => r.id).sort();
  };
  const call = async (userId: string, qs = "?view=list") => {
    const res = await tasksGet(new Request("http://x/api/v1/tasks" + qs, { headers: { "x-test-user-id": userId } }));
    const body: any = await res.json();
    return { status: res.status, ids: (Array.isArray(body) ? body : []).map((t: any) => t.id).sort() as string[], body };
  };
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

  console.log("\n[1] crlead: the stated rule, slim list");
  let r = await call(lead.id); let exp = await expectedIds(lead.id, "team_lead");
  check(r.status === 200 && same(r.ids, exp), `list equals the rule (${r.ids.length} tasks, expected ${exp.length})`);
  check(r.ids.length >= 19, "every task of a project comes back: 19+ tasks from P1 alone, not one per project");
  const byProject = (rows: any[]) => rows.reduce((m: Record<string, number>, t: any) => ((m[t.projectId] = (m[t.projectId] || 0) + 1), m), {});
  check(byProject(r.body)[P1.id] === 16, `P1 returns all 16 of its assigned, non-archived, non-discontinued tasks (${byProject(r.body)[P1.id]})`);
  const statusesSeen = new Set(r.body.filter((t: any) => t.projectId === P1.id).map((t: any) => t.status));
  check(["future", "blocked", "review", "revision_requested", "completed", "done", "approved", "cancelled", "todo", "in_progress", "assigned", "active", "submitted_for_review"].every((s) => statusesSeen.has(s)), "every status is included (future, blocked, review, rework, completed / done / approved, cancelled, ...)");
  check(r.body.some((t: any) => t.projectId === P2.id), "a task of a CANCELLED led project is included (matches Admin)");
  check(r.body.some((t: any) => t.projectId === PM.id), "a project where the lead is an ACTIVE member is included");
  check(!r.body.some((t: any) => t.projectId === PX.id), "a project where the lead is only an INACTIVE member is NOT included");
  check(!r.body.some((t: any) => t.projectId === PO.id && t.assigneeId !== lead.id), "another team's project is not included (only the task assigned to the lead)");
  check(r.body.some((t: any) => t.projectId === PO.id && t.assigneeId === lead.id), "a task assigned TO the lead is included wherever it is");
  check(!r.body.some((t: any) => t.id === arch.id) && !r.body.some((t: any) => t.assigneeId === gone.id) && !r.body.some((t: any) => !t.assigneeId), "archived, discontinued-assignee and unassigned tasks are excluded");
  check(!r.body.some((t: any) => t.projectId === Q.id), "another firm's task is never included");

  console.log("\n[2] the full shape (no ?view=list) carries the same ids");
  const full = await call(lead.id, "");
  check(full.status === 200 && same(full.ids, exp), "full-shape list equals the slim list");
  check(full.body.some((t: any) => t.project && t.project.name), "the full shape still embeds project");

  console.log("\n[3] other Team Leads");
  r = await call(other.id); exp = await expectedIds(other.id, "team_lead");
  check(same(r.ids, exp), `crotherlead equals the rule (${r.ids.length})`);
  check(!r.body.some((t: any) => t.projectId === P1.id || t.projectId === P2.id), "crotherlead never sees crlead's projects");
  check(r.body.some((t: any) => t.projectId === PX.id) && r.body.some((t: any) => t.projectId === PM.id) && r.body.some((t: any) => t.projectId === PO.id), "...but gets the projects they lead (PM, PX, PO)");
  r = await call(tlOut.id); exp = await expectedIds(tlOut.id, "team_lead");
  check(same(r.ids, exp) && r.ids.length === 0, "a Team Lead removed (inactive) from P1 who leads nothing gets nothing from it");
  r = await call(tlStale.id); exp = await expectedIds(tlStale.id, "team_lead");
  check(same(r.ids, exp) && r.body.some((t: any) => t.projectId === PS.id), "a project they LEAD stays visible even with a stale inactive member row");
  r = await call(lead2.id);
  check(r.ids.length === 1 && !r.body.some((t: any) => t.projectId === P1.id), "a Team Lead of another firm only gets their own firm's task");

  console.log("\n[4] Admin is unscoped; client-supplied firmId is ignored for a Team Lead");
  r = await call(admin.id); exp = await expectedIds(admin.id, "admin");
  check(same(r.ids, exp), `admin equals every assigned, non-archived, non-discontinued task (${r.ids.length})`);
  r = await call(lead.id, `?view=list&firmId=${F2.id}`);
  check(same(r.ids, await expectedIds(lead.id, "team_lead")) && !r.body.some((t: any) => t.projectId === Q.id), "?firmId=<another firm> does not change a Team Lead's scope");

  console.log("\n[5] counts agree with SQL");
  r = await call(lead.id);
  const open = r.body.filter((t: any) => !["completed", "done", "approved", "cancelled"].includes(t.status)).length;
  const sqlOpen = (await prisma.$queryRawUnsafe<Array<{ n: number }>>(
    `SELECT count(*)::int AS n FROM "Task" t JOIN "User" a ON a.id = t."assigneeId"
     WHERE t."firmId" = $1 AND NOT t."isArchived" AND a.status <> 'discontinued' AND t.status NOT IN ('completed','done','approved','cancelled')
       AND (t."assigneeId" = $2 OR t."projectId" IN (SELECT p.id FROM "Project" p WHERE p."firmId" = $1 AND (p."teamLeadId" = $2 OR EXISTS (SELECT 1 FROM "ProjectStaff" ps WHERE ps."projectId" = p.id AND ps."userId" = $2 AND ps.status = 'active'))))`,
    F.id, lead.id))[0].n;
  check(open === sqlOpen, `open tasks in the list (${open}) equal a raw SQL count (${sqlOpen})`);

  summary("team lead task list");
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
