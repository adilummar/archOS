process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Project work time with the per-person breakdown (getProjectWorkTime): byUser adds up to the total, includes members with no
 * time, ignores stale open sessions, and is role scoped (Admin/Accounts all, Team Lead only own projects, Staff 403).
 * Disposable-DB only (see test_ws_kit.ts). Run: node run_db_test.cjs test_project_work_time_by_user.ts (scratchpad runner)
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, mkProject, mkTask, mkOpenSession, daysAgo, minutesAgo, uid } from "./test_ws_kit";
import { getProjectWorkTime as ProjectWorkTime } from "./src/services/task.service";
import { getStaffWorkTime } from "./src/services/work-time.service";
import { GET as wtGet } from "./src/app/api/v1/projects/[projectId]/work-time/route";

const closed = (firmId: string, taskId: string, userId: string, seconds: number, endedAgoMin = 60) =>
  prisma.taskWorkSession.create({
    data: {
      id: uid("ws"), firmId, taskId, userId, startedById: userId, startEvent: "start", fromStatus: "todo", endReason: "closed",
      startedAt: new Date(Date.now() - endedAgoMin * 60_000 - seconds * 1000), endedAt: new Date(Date.now() - endedAgoMin * 60_000), durationSeconds: seconds,
    },
  });
const viaApi = async (userId: string, projectId: string) => {
  const res = await wtGet(new Request("http://localhost/api", { headers: { "x-test-user-id": userId } }), { params: Promise.resolve({ projectId }) } as any);
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
const sum = (r: { byUser: { seconds: number }[] }) => r.byUser.reduce((n, u) => n + u.seconds, 0);

async function main() {
  const F = await mkFirm();
  const admin = await mkUser(F.id, "admin");
  const accounts = await mkUser(F.id, "accounts");
  const tl = await mkUser(F.id, "team_lead");
  const tlOther = await mkUser(F.id, "team_lead");
  const a = await mkUser(F.id, "staff", "Alice");
  const b = await mkUser(F.id, "staff", "Bob");
  const idle = await mkUser(F.id, "staff", "Idle Member"); // member, never logged time
  const stale = await mkUser(F.id, "staff", "Stale Sam"); // only a forgotten timer
  const gone = await mkUser(F.id, "staff", "Former Fran"); // no longer a member but logged time
  const { project: P } = await mkProject(F.id, tl.id, [a.id, b.id, idle.id, stale.id]);
  await prisma.projectStaff.create({ data: { projectId: P.id, userId: gone.id, status: "inactive" } });
  const ta = await mkTask(F.id, P.id, a.id, "in_progress");
  const tb = await mkTask(F.id, P.id, b.id, "in_progress");
  const ts = await mkTask(F.id, P.id, stale.id, "in_progress");
  const tg = await mkTask(F.id, P.id, gone.id, "completed");

  console.log("\n[1] Per-person breakdown adds up to the total");
  await closed(F.id, ta.id, a.id, 3000);
  await closed(F.id, ta.id, a.id, 600, 200);
  await closed(F.id, tb.id, b.id, 1000);
  await closed(F.id, tg.id, gone.id, 500);
  const staleSession = await mkOpenSession(F.id, ts.id, stale.id, daysAgo(3)); // forgotten timer, 3 days old
  await mkOpenSession(F.id, tb.id, b.id, minutesAgo(1)); // Bob has a live timer, ~60 s
  const r = await ProjectWorkTime(ctxOf(admin), P.id);
  const who = (name: string) => r.byUser.find((u: any) => u.name === name);
  check(who("Alice")!.seconds === 3600, `Alice 3000 + 600 = 3600 s (got ${who("Alice")!.seconds})`);
  check(who("Bob")!.seconds >= 1058 && who("Bob")!.seconds <= 1066, `Bob 1000 closed + ~60 live = ~1060 s (got ${who("Bob")!.seconds})`);
  check(who("Former Fran")!.seconds === 500 && who("Former Fran")!.isMember === false, "a former member who logged time is listed (500 s), flagged not a member");
  check(sum(r) === r.totalSeconds, `byUser seconds add up to totalSeconds exactly (${sum(r)} = ${r.totalSeconds})`);
  check(r.totalSeconds === r.taskSeconds + r.revisionSeconds, "total = task + revision seconds");
  check(r.byUser.every((u: any, i: number, arr: any[]) => i === 0 || arr[i - 1].seconds >= u.seconds), "sorted by time, biggest first");

  console.log("\n[2] People with no time, and stale sessions");
  check(who("Idle Member")!.seconds === 0 && who("Idle Member")!.isMember === true, "an active member with no time is listed with 0 s");
  check(who("Stale Sam")!.seconds === 0, "a person whose only session is a stale open timer credits 0 s (not 3 days)");
  check(r.ignoredStaleSessions === 1, "one stale session reported as ignored");
  check(r.hasOpenSession === true, "a live timer is reported (Bob)");
  check(!!r.byUser.find((u: any) => u.userId === tl.id), "the team lead is listed too");
  const stillOpen = await prisma.taskWorkSession.findUnique({ where: { id: staleSession.id } });
  check(stillOpen!.endedAt === null && stillOpen!.durationSeconds === null, "reading did not close or modify the stale session");

  console.log("\n[3] Agrees with the staff work-time source");
  const wt = await getStaffWorkTime(ctxOf(admin));
  const staffSecs = (id: string) => wt.users[id]?.projects.find((p) => p.projectId === P.id)?.seconds ?? 0;
  check(staffSecs(a.id) === who("Alice")!.seconds && staffSecs(gone.id) === 500 && staffSecs(stale.id) === 0, "each person's seconds equal getStaffWorkTime for the same project");
  check(Math.abs(staffSecs(b.id) - who("Bob")!.seconds) <= 2, "...including the live one (within clock tick)");

  console.log("\n[4] A project with no tasks and no time");
  const tlE = await mkUser(F.id, "team_lead");
  const m1 = await mkUser(F.id, "staff", "Empty Member");
  const { project: PE } = await mkProject(F.id, tlE.id, [m1.id]);
  const re = await ProjectWorkTime(ctxOf(admin), PE.id);
  check(re.totalSeconds === 0 && re.taskCount === 0 && re.sessionCount === 0 && re.hasOpenSession === false && re.ignoredStaleSessions === 0, "no tasks: total 0, no sessions, nothing running");
  check(re.byUser.length === 2 && re.byUser.every((u: any) => u.seconds === 0) && sum(re) === 0, "members and the team lead listed with 0 s; sum is 0");

  console.log("\n[5] Role scoping");
  const rTl = await ProjectWorkTime(ctxOf(tl), P.id);
  check(rTl.totalSeconds === r.totalSeconds && rTl.byUser.length === r.byUser.length, "team lead of the project: the full breakdown");
  await expectError(() => ProjectWorkTime(ctxOf(tlOther), P.id), (e) => e.statusCode === 404, "another team lead (not lead, not member): 404");
  const rAcc = await ProjectWorkTime(ctxOf(accounts), P.id);
  check(rAcc.totalSeconds === r.totalSeconds, "accounts: summary access to the same numbers");
  await expectError(() => ProjectWorkTime(ctxOf(a), P.id), (e) => e.statusCode === 403, "staff (even a member who logged time): 403");
  await expectError(() => ProjectWorkTime(ctxOf(idle), P.id), (e) => e.statusCode === 403, "staff member with no time: 403");
  const memberTl = await mkUser(F.id, "team_lead");
  await prisma.projectStaff.create({ data: { projectId: P.id, userId: memberTl.id, status: "active" } });
  check((await ProjectWorkTime(ctxOf(memberTl), P.id)).totalSeconds === r.totalSeconds, "a team lead who is a MEMBER (not the lead) can read it");

  console.log("\n[6] Tenant isolation");
  const F2 = await mkFirm();
  const admin2 = await mkUser(F2.id, "admin");
  await expectError(() => ProjectWorkTime(ctxOf(admin2), P.id), (e) => e.statusCode === 404, "an admin of another firm cannot read this project (404)");
  const s2 = await mkUser(F2.id, "staff");
  const { project: Q } = await mkProject(F2.id, null, [s2.id]);
  const qt = await mkTask(F2.id, Q.id, s2.id, "todo");
  await closed(F2.id, qt.id, s2.id, 777);
  const rq = await ProjectWorkTime(ctxOf(admin2), Q.id);
  check(rq.totalSeconds === 777 && rq.byUser.every((u: any) => u.userId === s2.id) && !rq.byUser.some((u: any) => u.userId === a.id), "the other firm sees only its own people and time");
  check(!r.byUser.some((u: any) => u.userId === s2.id), "no person of another firm in this breakdown");

  console.log("\n[7] HTTP route");
  const ok = await viaApi(admin.id, P.id);
  check(ok.status === 200 && ok.body.totalSeconds === r.totalSeconds && Array.isArray(ok.body.byUser) && typeof ok.body.byUser[0].isMember === "boolean" && typeof ok.body.ignoredStaleSessions === "number", "admin: 200 with byUser (isMember) and ignoredStaleSessions");
  check((await viaApi(a.id, P.id)).status === 403, "staff: 403");
  check((await viaApi(tlOther.id, P.id)).status === 404, "unrelated team lead: 404");

  const failed = summary("project work time by user");
  await prisma.$disconnect();
  process.exit(failed ? 1 : 0);
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
