process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * GET /api/v1/tasks?userId= (REAL route): who may read whose tasks.
 * Staff: only their own (another person's id, or that person's email, is refused with 403). Team Lead: another person's tasks only inside the
 * lead's own scope (projects they lead or are an ACTIVE member of). Admin / Accounts: any person in the firm. Firm is always the caller's own for
 * Staff and Team Lead (a forged firmId returns nothing). The Staff "own tasks" list (no userId) is unchanged. Disposable-DB only.
 * Run: scratchpad run_ts.cjs test_tasks_by_user_scope.ts
 */
import { prisma, check, summary, mkFirm, mkUser, mkProject, mkTask } from "./test_ws_kit";
import { GET as tasksGet } from "./src/app/api/v1/tasks/route";

async function main() {
  const F = await mkFirm();
  const admin = await mkUser(F.id, "admin");
  const acc = await mkUser(F.id, "accounts");
  const tl = await mkUser(F.id, "team_lead");
  const tl2 = await mkUser(F.id, "team_lead");
  const s1 = await mkUser(F.id, "staff");
  const s2 = await mkUser(F.id, "staff");
  const { project: P1 } = await mkProject(F.id, tl.id, [s1.id, s2.id]); // tl leads; both staff on it
  const { project: P2 } = await mkProject(F.id, tl2.id, [s2.id]);        // tl2 leads; only s2 on it
  const t1 = await mkTask(F.id, P1.id, s1.id), t2 = await mkTask(F.id, P1.id, s2.id), t3 = await mkTask(F.id, P2.id, s2.id);

  const F2 = await mkFirm();
  const other = await mkUser(F2.id, "staff");
  const { project: PO } = await mkProject(F2.id, null, [other.id]);
  const tOther = await mkTask(F2.id, PO.id, other.id);

  const call = async (userId: string, qs: string) => {
    const res = await tasksGet(new Request(`http://x/api/v1/tasks${qs}`, { headers: { "x-test-user-id": userId } }));
    const body = (await res.json()) as any;
    return { status: res.status, ids: Array.isArray(body) ? body.map((t: any) => t.id).sort() : [], body };
  };
  const ids = (...t: Array<{ id: string }>) => t.map((x) => x.id).sort();
  const same = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b);

  console.log("\n[1] Staff");
  let r = await call(s1.id, `?userId=${s1.id}`);
  check(r.status === 200 && same(r.ids, ids(t1)), "own tasks by own id: allowed");
  r = await call(s1.id, `?userId=${s2.id}`);
  check(r.status === 403 && r.ids.length === 0, `another person's id (same project): 403, no rows (got ${r.status})`);
  const s2row = await prisma.user.findUnique({ where: { id: s2.id } });
  r = await call(s1.id, `?userId=${s1.id}&userEmail=${encodeURIComponent(s2row!.email)}`);
  check(r.status === 403 && r.ids.length === 0, `another person's EMAIL with own id: 403, no rows (got ${r.status})`);
  r = await call(s1.id, `?userId=${s1.id}&firmId=${F2.id}`);
  check(r.status === 200 && r.ids.length === 1 && r.ids[0] === t1.id, "forged firmId is ignored: still only the caller's own tasks");
  r = await call(s1.id, "");
  check(r.status === 200 && same(r.ids, ids(t1)), "the Staff own-tasks list (no userId) is unchanged");

  console.log("\n[2] Team Lead (scope rule)");
  r = await call(tl.id, `?userId=${s2.id}`);
  check(r.status === 200 && same(r.ids, ids(t2)), "tl sees s2's task on the project they lead, NOT s2's task on someone else's project");
  r = await call(tl2.id, `?userId=${s2.id}`);
  check(r.status === 200 && same(r.ids, ids(t3)), "tl2 sees only s2's task on P2");
  r = await call(tl.id, `?userId=${other.id}&firmId=${F2.id}`);
  check(r.status === 200 && r.ids.length === 0, "another firm's person: nothing (the firm is the caller's own)");

  console.log("\n[3] Admin / Accounts");
  r = await call(admin.id, `?userId=${s2.id}`);
  check(r.status === 200 && same(r.ids, ids(t2, t3)), "admin sees all of s2's tasks");
  r = await call(acc.id, `?userId=${s2.id}`);
  check(r.status === 200 && same(r.ids, ids(t2, t3)), "accounts sees all of s2's tasks");
  r = await call(admin.id, `?userId=${other.id}&firmId=${F2.id}`);
  check(r.ids.length === 0, "admin of one firm cannot read another firm's tasks (RLS)");
  void tOther;
}

main().then(async () => { const f = summary("tasks by user scope"); await prisma.$disconnect(); process.exit(f ? 1 : 0); }).catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
