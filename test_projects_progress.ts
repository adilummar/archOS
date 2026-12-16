process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * GET /api/v1/projects -> taskStats per project (ONE progress definition: completed / counted tasks, unassigned counted, cancelled and
 * archived not, null when there are none). Through the REAL route, per role, against independent SQL; role scope unchanged.
 * Disposable-DB only. Run: node run_db_test.cjs test_projects_progress.ts
 */
import { prisma, check, summary, mkFirm, mkUser, mkProject, mkTask } from "./test_ws_kit";
import { GET as projectsGet } from "./src/app/api/v1/projects/route";

async function main() {
  const F = await mkFirm();
  const admin = await mkUser(F.id, "admin");
  const lead = await mkUser(F.id, "team_lead");
  const other = await mkUser(F.id, "team_lead");
  const s1 = await mkUser(F.id, "staff");
  const s2 = await mkUser(F.id, "staff");
  const { project: P1 } = await mkProject(F.id, lead.id, [s1.id]);
  const { project: P2 } = await mkProject(F.id, lead.id, [s1.id, s2.id]);   // no tasks at all
  const { project: PO } = await mkProject(F.id, other.id, [s2.id]);
  const mk = async (proj: string, who: string | null, status: string, archived = false) => {
    const t = await mkTask(F.id, proj, who, status);
    if (archived) await prisma.task.update({ where: { id: t.id }, data: { isArchived: true } });
  };
  // P1: 2 completed + 1 done(assigned), 3 open (one UNASSIGNED), 2 cancelled, 1 archived-open, 1 archived-completed
  await mk(P1.id, s1.id, "completed"); await mk(P1.id, s1.id, "approved"); await mk(P1.id, null, "done");
  await mk(P1.id, s1.id, "todo"); await mk(P1.id, null, "in_progress"); await mk(P1.id, s2.id, "blocked");
  await mk(P1.id, s1.id, "cancelled"); await mk(P1.id, null, "cancelled");
  await mk(P1.id, s1.id, "todo", true); await mk(P1.id, s1.id, "completed", true);
  // PO: only cancelled tasks
  await mk(PO.id, s2.id, "cancelled");
  void P2;

  const call = async (userId: string) => {
    const res = await projectsGet(new Request("http://x/api/v1/projects", { headers: { "x-test-user-id": userId } }));
    return { status: res.status, body: (await res.json()) as any[] };
  };
  const sql = async (projectId: string) => (await prisma.$queryRawUnsafe<any[]>(
    `select count(*) filter (where status in ('todo','active','assigned','future','in_progress','blocked','review','submitted_for_review','revision_requested','completed','done','approved'))::int total,
            count(*) filter (where status in ('completed','done','approved'))::int done
     from "Task" where "projectId" = $1 and not "isArchived"`, projectId))[0];

  console.log("\n[1] Admin: every project, numbers equal SQL");
  let r = await call(admin.id);
  check(r.status === 200 && r.body.length === 3, "admin gets all 3 projects");
  for (const [P, name] of [[P1, "P1 (mixed)"], [P2, "P2 (no tasks)"], [PO, "PO (only cancelled)"]] as const) {
    const p = r.body.find((x) => x.id === P.id); const e = await sql(P.id);
    const pct = e.total > 0 ? Math.round((e.done / e.total) * 100) : null;
    check(p && p.taskStats.done === e.done && p.taskStats.total === e.total && p.taskStats.pct === pct, `${name}: ${p?.taskStats.done}/${p?.taskStats.total} (${p?.taskStats.pct}) equals SQL ${e.done}/${e.total} (${pct})`);
  }
  const p1 = r.body.find((x) => x.id === P1.id).taskStats;
  check(p1.total === 6 && p1.done === 3 && p1.pct === 50, "P1: unassigned counted (3 of 6), cancelled (2) and archived (2) not");
  check(r.body.find((x) => x.id === P2.id).taskStats.pct === null && r.body.find((x) => x.id === PO.id).taskStats.pct === null, "no counted tasks: pct is null (shown as a dash), not 0%");

  console.log("\n[2] Role scope unchanged, stats only for visible projects");
  r = await call(lead.id);
  check(r.body.map((x) => x.id).sort().join() === [P1.id, P2.id].sort().join() && !r.body.some((x) => x.id === PO.id), "team lead: own two projects, not the other team's");
  check(r.body.find((x) => x.id === P1.id).taskStats.total === 6, "team lead gets project-wide counts for a project they lead");
  r = await call(other.id);
  check(r.body.length === 1 && r.body[0].id === PO.id && r.body[0].taskStats.total === 0, "the other lead: only their project, counts of their project only");
  r = await call(s2.id);
  check(r.body.map((x) => x.id).sort().join() === [P2.id, PO.id].sort().join() && !r.body.some((x) => x.id === P1.id), "staff: only projects they are an active member of (P1 hidden, so is its task data)");
  const F2 = await mkFirm(); const a2 = await mkUser(F2.id, "admin");
  r = await call(a2.id);
  check(r.body.length === 0, "another firm's admin gets nothing of this firm");

  summary("projects progress");
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
