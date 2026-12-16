process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Per-project stats of one person for the Staff profile (getStaffProjectStats): tasks "theirs / project", their time on the
 * project (closed sessions + live open ones up to now, stale open sessions ignored), working now, and role scoping.
 * Disposable-DB only (see test_ws_kit.ts). Run: node run_db_test.cjs test_staff_project_stats.ts (scratchpad runner)
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, mkProject, mkTask, mkOpenSession, daysAgo, minutesAgo, uid } from "./test_ws_kit";
import { getStaffProjectStats, getStaffWorkTime } from "./src/services/work-time.service";
import { GET as statsGet } from "./src/app/api/v1/staff/[id]/project-stats/route";

const closed = (firmId: string, taskId: string, userId: string, seconds: number, endedAgoMin = 60) =>
  prisma.taskWorkSession.create({
    data: {
      id: uid("ws"), firmId, taskId, userId, startedById: userId, startEvent: "start", fromStatus: "todo", endReason: "closed",
      startedAt: new Date(Date.now() - endedAgoMin * 60_000 - seconds * 1000), endedAt: new Date(Date.now() - endedAgoMin * 60_000), durationSeconds: seconds,
    },
  });
const statOf = (r: { projects: any[] }, projectId: string) => r.projects.find((p) => p.projectId === projectId);
const viaApi = async (userId: string, targetId: string) => {
  const res = await statsGet(new Request("http://localhost/api", { headers: { "x-test-user-id": userId } }), { params: Promise.resolve({ id: targetId }) } as any);
  return { status: res.status, body: await res.json().catch(() => ({})) };
};

async function main() {
  const F = await mkFirm();
  const admin = await mkUser(F.id, "admin");
  const accounts = await mkUser(F.id, "accounts");
  const tl = await mkUser(F.id, "team_lead");
  const tlOther = await mkUser(F.id, "team_lead");
  const s = await mkUser(F.id, "staff"); // the person under test
  const c = await mkUser(F.id, "staff"); // colleague
  const s2 = await mkUser(F.id, "staff"); // has a live open timer
  const s3 = await mkUser(F.id, "staff"); // member only, no tasks, no time

  const { project: P1 } = await mkProject(F.id, tl.id, [s.id, c.id, s2.id]);
  const { project: P2 } = await mkProject(F.id, tlOther.id, [s.id]);
  const { project: PE } = await mkProject(F.id, tl.id, [s3.id, s.id]); // a project with NO tasks at all
  const { project: PX } = await mkProject(F.id, tlOther.id, []); // unrelated project

  console.log("\n[1] Task counts: theirs / project, cancelled and archived excluded, done = completed/done/approved");
  const t1 = await mkTask(F.id, P1.id, s.id, "todo");
  await mkTask(F.id, P1.id, s.id, "in_progress");
  const t3 = await mkTask(F.id, P1.id, s.id, "completed");
  const cancelled = await mkTask(F.id, P1.id, s.id, "cancelled");
  const archived = await mkTask(F.id, P1.id, s.id, "todo");
  await prisma.task.update({ where: { id: archived.id }, data: { isArchived: true } });
  await mkTask(F.id, P1.id, c.id, "todo");
  await mkTask(F.id, P1.id, c.id, "approved");
  await mkTask(F.id, P1.id, c.id, "in_progress");
  await mkTask(F.id, P1.id, null, "todo"); // unassigned
  const p2task = await mkTask(F.id, P2.id, s.id, "done");
  void cancelled;
  const r = await getStaffProjectStats(ctxOf(admin), s.id);
  const a1 = statOf(r, P1.id);
  check(a1.myTasks === 3 && a1.myDoneTasks === 1, `P1 theirs: 3 tasks, 1 done (got ${a1.myTasks}/${a1.myDoneTasks}); cancelled + archived not counted`);
  check(a1.projectTasks === 7 && a1.projectDoneTasks === 2, `P1 project: 7 tasks, 2 done (got ${a1.projectTasks}/${a1.projectDoneTasks}); includes colleagues and the unassigned task`);
  const a2 = statOf(r, P2.id);
  check(a2.myTasks === 1 && a2.myDoneTasks === 1 && a2.projectTasks === 1, "P2: 1 task, done ('done' status counts as finished)");

  console.log("\n[2] A project with no tasks, and a person with no time");
  const ae = statOf(r, PE.id);
  check(!!ae && ae.myTasks === 0 && ae.projectTasks === 0 && ae.mySeconds === 0 && ae.working === false, "project with no tasks: 0 / 0, no time, not working (listed because the person is a member)");
  const r3 = await getStaffProjectStats(ctxOf(admin), s3.id);
  check(r3.projects.length === 1 && r3.projects[0].projectId === PE.id && r3.projects[0].mySeconds === 0 && r3.projects[0].myTasks === 0, "a member with no tasks and no sessions: one project row with zeros");
  check(!statOf(r, PX.id), "a project the person has nothing to do with is not listed");
  const lone = await mkUser(F.id, "staff");
  check((await getStaffProjectStats(ctxOf(admin), lone.id)).projects.length === 0, "a person on no project: empty list (not an error)");

  console.log("\n[3] Time: closed + live open count, stale open ignored");
  await closed(F.id, t1.id, s.id, 600);
  await closed(F.id, t3.id, s.id, 400, 120);
  await closed(F.id, p2task.id, s.id, 300);
  const staleOpen = await mkOpenSession(F.id, p2task.id, s.id, daysAgo(3)); // a timer left running 3 days ago
  const r2 = await getStaffProjectStats(ctxOf(admin), s.id);
  check(statOf(r2, P1.id).mySeconds === 1000, `P1: 600 + 400 closed = 1000 s (got ${statOf(r2, P1.id).mySeconds})`);
  check(statOf(r2, P2.id).mySeconds === 300, `P2: only the 300 s closed session; the 3-day-old open one is ignored (got ${statOf(r2, P2.id).mySeconds})`);
  check(statOf(r2, P2.id).working === false, "a stale open session is NOT 'working now'");
  const staleRow = await prisma.taskWorkSession.findUnique({ where: { id: staleOpen.id } });
  check(staleRow!.endedAt === null && staleRow!.durationSeconds === null, "reading the stats did not close or modify the stale session");

  const t4 = await mkTask(F.id, P1.id, s2.id, "todo");
  await closed(F.id, t4.id, s2.id, 100, 180);
  await mkOpenSession(F.id, t4.id, s2.id, minutesAgo(2)); // live timer, 120 s
  const rs2 = await getStaffProjectStats(ctxOf(admin), s2.id);
  const live = statOf(rs2, P1.id);
  check(live.working === true && live.mySeconds >= 219 && live.mySeconds <= 225, `live timer counts up to now: 100 + ~120 s (got ${live.mySeconds}), working now`);

  console.log("\n[4] Agrees with the work-time source used by the project / staff views");
  const wt = (await getStaffWorkTime(ctxOf(admin))).users[s.id];
  check(wt.projects.find((p) => p.projectId === P1.id)?.seconds === statOf(r2, P1.id).mySeconds && wt.projects.find((p) => p.projectId === P2.id)?.seconds === statOf(r2, P2.id).mySeconds, "per-project seconds equal getStaffWorkTime for the same person");

  console.log("\n[5] Role scoping");
  const rTl = await getStaffProjectStats(ctxOf(tl), s.id);
  check(!!statOf(rTl, P1.id) && !!statOf(rTl, PE.id), "team lead of P1 and PE sees those projects");
  check(!statOf(rTl, P2.id), "team lead does NOT see P2 (led by another team lead): no tasks, no time, no row");
  check(statOf(rTl, P1.id).mySeconds === 1000 && statOf(rTl, P1.id).myTasks === 3, "...and the numbers on their own project are complete");
  const rTlO = await getStaffProjectStats(ctxOf(tlOther), s.id);
  check(rTlO.projects.length === 1 && rTlO.projects[0].projectId === P2.id && rTlO.projects[0].mySeconds === 300, "the other team lead sees only P2 (their own project) for the same person");
  await expectError(() => getStaffProjectStats(ctxOf(tlOther), s2.id), (e) => e.statusCode === 404, "a team lead with no shared project: 404 (same as the profile)");
  await expectError(() => getStaffProjectStats(ctxOf(tlOther), c.id), (e) => e.statusCode === 404, "...also for a colleague on a project they do not lead");
  const rAcc = await getStaffProjectStats(ctxOf(accounts), s.id);
  check(rAcc.projects.length === 3 && statOf(rAcc, P1.id).mySeconds === 1000, "accounts: summary numbers for every project");
  const rSelf = await getStaffProjectStats(ctxOf(s), s.id);
  check(rSelf.projects.length === 3 && statOf(rSelf, P1.id).mySeconds === 1000 && statOf(rSelf, P2.id).mySeconds === 300, "staff: their OWN time and tasks on every one of their projects");
  await expectError(() => getStaffProjectStats(ctxOf(s), c.id), (e) => e.statusCode === 404, "staff cannot read a colleague's stats (404)");
  await expectError(() => getStaffProjectStats(ctxOf(s), admin.id), (e) => e.statusCode === 404, "staff cannot read the admin's stats (404)");
  const tlSelf = await getStaffProjectStats(ctxOf(tl), tl.id);
  check(Array.isArray(tlSelf.projects), "a team lead can read their own stats");

  console.log("\n[6] Tenant isolation");
  const F2 = await mkFirm();
  const admin2 = await mkUser(F2.id, "admin");
  await expectError(() => getStaffProjectStats(ctxOf(admin2), s.id), (e) => e.statusCode === 404, "an admin of another firm cannot read this firm's person (404)");
  const staff2 = await mkUser(F2.id, "staff");
  const { project: Q } = await mkProject(F2.id, null, [staff2.id]);
  const qt = await mkTask(F2.id, Q.id, staff2.id, "todo");
  await closed(F2.id, qt.id, staff2.id, 999);
  const r1 = await getStaffProjectStats(ctxOf(admin), s.id);
  check(!r1.projects.some((p: any) => p.projectId === Q.id) && r1.projects.every((p: any) => [P1.id, P2.id, PE.id].includes(p.projectId)), "no project or time of another firm leaks into the list");
  const r2b = await getStaffProjectStats(ctxOf(admin2), staff2.id);
  check(r2b.projects.length === 1 && r2b.projects[0].mySeconds === 999 && r2b.projects[0].myTasks === 1, "the other firm's own numbers are intact");

  console.log("\n[7] HTTP route");
  const ok = await viaApi(admin.id, s.id);
  check(ok.status === 200 && Array.isArray(ok.body.projects) && ok.body.projects.length === 3, "admin: 200 with the project list");
  check((await viaApi(s.id, c.id)).status === 404, "staff asking for a colleague: 404");
  check((await viaApi(tlOther.id, s2.id)).status === 404, "unrelated team lead: 404");
  check((await viaApi(s.id, s.id)).status === 200, "staff asking for themselves: 200");

  const failed = summary("staff project stats");
  await prisma.$disconnect();
  process.exit(failed ? 1 : 0);
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
