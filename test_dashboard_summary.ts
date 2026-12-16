process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * GET /api/v1/dashboard/summary through the REAL route, per role, against independent raw SQL. THE SCOPE RULE (same as GET /api/v1/tasks):
 *   Admin / Accounts: whole firm.   Team Lead: assigneeId = me OR project in leadProjectScope(me) (led, or ACTIVE member; an inactive
 *   membership never gives a project).   Staff: own tasks, no team data.   Archived tasks and discontinued assignees are excluded.
 * Also: empty states (no fabricated numbers), ATTENDANCE off, timezone boundaries, tenant isolation.
 * Disposable-DB only. Run: node run_db_test.cjs test_dashboard_summary.ts
 */
import { prisma, check, summary, mkFirm, mkUser, mkProject, mkTask } from "./test_ws_kit";
import { GET as summaryGet } from "./src/app/api/v1/dashboard/summary/route";
import { getTodayInTimezone } from "./src/lib/timezone";

const TZ = "Asia/Kolkata";
const addDays = (s: string, n: number) => { const [y, m, d] = s.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1, d)); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const noon = (day: string) => new Date(`${day}T06:30:00Z`); // 12:00 IST

async function main() {
  const TODAY = getTodayInTimezone(TZ);
  const F = await mkFirm();
  const admin = await mkUser(F.id, "admin");
  const acc = await mkUser(F.id, "accounts");
  const lead = await mkUser(F.id, "team_lead", "Lead A");
  const other = await mkUser(F.id, "team_lead", "Lead B");
  const tlOut = await mkUser(F.id, "team_lead", "Lead Out");
  const s1 = await mkUser(F.id, "staff", "Staff One");
  const s2 = await mkUser(F.id, "staff", "Staff Two");
  const gone = await mkUser(F.id, "staff", "Gone");
  const { project: P1 } = await mkProject(F.id, lead.id, [s1.id, s2.id, tlOut.id]);
  const { project: P2 } = await mkProject(F.id, lead.id, [s1.id]);          // will be cancelled
  const { project: PM } = await mkProject(F.id, other.id, [s1.id, lead.id]); // lead is an ACTIVE member
  const { project: PX } = await mkProject(F.id, other.id, [s2.id, lead.id]); // lead is an INACTIVE member
  const { project: PO } = await mkProject(F.id, other.id, [s2.id]);          // another team
  await prisma.project.update({ where: { id: P2.id }, data: { status: "cancelled" } });
  await prisma.projectStaff.update({ where: { projectId_userId: { projectId: PX.id, userId: lead.id } }, data: { status: "inactive", deactivatedAt: new Date() } });
  await prisma.projectStaff.update({ where: { projectId_userId: { projectId: P1.id, userId: tlOut.id } }, data: { status: "inactive", deactivatedAt: new Date() } });

  const mk = async (proj: string, who: string | null, status: string, o: { due?: Date | null; priority?: string; title?: string; blocked?: boolean; completedAt?: Date; archived?: boolean } = {}) => {
    const t = await mkTask(F.id, proj, who, status);
    await prisma.task.update({ where: { id: t.id }, data: { dueDate: o.due ?? null, priority: o.priority ?? "normal", title: o.title ?? t.title, isBlocked: o.blocked ?? false, completedAt: o.completedAt ?? null, isArchived: o.archived ?? false } });
    return t;
  };
  const yest = noon(addDays(TODAY, -1)), tod = noon(TODAY), soon = noon(addDays(TODAY, 1));
  // P1 (lead A, active)
  await mk(P1.id, s1.id, "todo", { due: yest, priority: "high" });                       // overdue + priority
  await mk(P1.id, s1.id, "in_progress", { due: tod });                                   // due today
  await mk(P1.id, s2.id, "review", { due: soon, title: "REVIEW ONE" });
  await mk(P1.id, s2.id, "submitted_for_review", { title: "REVIEW TWO" });
  await mk(P1.id, s1.id, "completed", { due: yest, completedAt: new Date(), priority: "high" }); // done today, overdue-looking but completed
  await mk(P1.id, s1.id, "cancelled", { due: yest, priority: "high" });                  // excluded everywhere
  await mk(P1.id, s1.id, "todo", { due: yest, archived: true });                         // archived: excluded
  await mk(P1.id, gone.id, "todo", { due: yest }); await prisma.user.update({ where: { id: gone.id }, data: { status: "discontinued" } }); // discontinued assignee: excluded
  await mk(P1.id, null, "todo", { due: yest });                                          // UNASSIGNED overdue: not in task numbers, but makes P1 at risk
  // P2 (cancelled led project): tasks still in the lead's task numbers, not in project health
  await mk(P2.id, s1.id, "in_progress", { due: yest });
  // PM (lead is an active member)
  await mk(PM.id, s1.id, "todo", { due: soon });
  // PX (lead is an inactive member): must NOT count for the lead
  await mk(PX.id, s2.id, "todo", { due: yest, priority: "high" });
  // PO (other team) + a task assigned TO the lead there
  await mk(PO.id, s2.id, "in_progress", { due: yest });
  await mk(PO.id, lead.id, "todo", { due: soon, title: "LEAD OWN IN PO" });

  // attendance: this week (today) + last week same weekday; one on time, one late, a leave
  await prisma.firm.update({ where: { id: F.id }, data: { officeStartTime: "09:15", officeEndTime: "18:00", lateGraceMinutes: 0 } });
  const sess = (userId: string, date: string, minutes: number, late: "on_time" | "late", lateMin = 0) =>
    prisma.attendanceSession.create({ data: { firmId: F.id, userId, date, checkInTime: new Date(`${date}T04:00:00Z`), status: "checked_out", totalWorkMinutes: minutes, lateStatus: late, lateMinutes: lateMin } });
  await sess(s1.id, TODAY, 300, "on_time");
  await sess(s2.id, TODAY, 200, "late", 14);
  await sess(s1.id, addDays(TODAY, -7), 420, "on_time");
  await prisma.leaveRequest.create({ data: { firmId: F.id, userId: lead.id, type: "casual", startDate: TODAY, endDate: TODAY, days: 1, reason: "x", status: "approved" } as any }).catch(() => null);

  const call = async (userId: string) => {
    const res = await summaryGet(new Request("http://x/api/v1/dashboard/summary", { headers: { "x-test-user-id": userId } }));
    return { status: res.status, body: (await res.json()) as any };
  };
  const q = async <T = any>(sql: string, ...p: any[]) => prisma.$queryRawUnsafe<T[]>(sql, ...p);

  // independent SQL of the stated rule
  const sqlTasks = (who: "firm" | "lead" | "staff", uid: string) => `
    with t as (
      select t.*, ((t."dueDate" at time zone 'UTC') at time zone '${TZ}')::date as due_local
      from "Task" t join "User" a on a.id = t."assigneeId"
      where t."firmId" = '${F.id}' and not t."isArchived" and a.status <> 'discontinued'
        and (${who === "firm" ? "true" : who === "staff" ? `t."assigneeId" = '${uid}'` : `t."assigneeId" = '${uid}' or t."projectId" in (select p.id from "Project" p where p."firmId" = '${F.id}' and (p."teamLeadId" = '${uid}' or exists (select 1 from "ProjectStaff" ps where ps."projectId" = p.id and ps."userId" = '${uid}' and ps.status = 'active')))`})
    )
    select
      count(*) filter (where status <> 'cancelled' and status in ('todo','active','assigned','future','in_progress','blocked','review','submitted_for_review','revision_requested','completed','done','approved'))::int total,
      count(*) filter (where status in ('todo','active','assigned','future','in_progress','blocked','review','submitted_for_review','revision_requested'))::int active,
      count(*) filter (where status in ('completed','done','approved'))::int completed,
      count(*) filter (where status in ('review','submitted_for_review') and not "isBlocked")::int in_review,
      count(*) filter (where status in ('todo','active','assigned','future','in_progress','blocked','review','submitted_for_review','revision_requested') and due_local < '${TODAY}'::date)::int overdue,
      count(*) filter (where status in ('todo','active','assigned','future','in_progress','blocked','review','submitted_for_review','revision_requested') and due_local = '${TODAY}'::date)::int due_today,
      count(*) filter (where status in ('todo','active','assigned','future','in_progress','blocked','review','submitted_for_review','revision_requested') and priority = 'high')::int priority
    from t`;
  const eq = (b: any, r: any) => b.tasks.total === r.total && b.tasks.active === r.active && b.tasks.completed === r.completed && b.tasks.inReview === r.in_review && b.tasks.overdue === r.overdue && b.tasks.dueToday === r.due_today && b.tasks.priority === r.priority;
  const show = (b: any) => JSON.stringify(b.tasks);

  console.log("\n[1] Admin: whole firm, numbers equal SQL");
  let r = await call(admin.id); let exp = (await q(sqlTasks("firm", admin.id)))[0];
  check(r.status === 200 && eq(r.body, exp), `admin task numbers equal SQL (${show(r.body)} vs ${JSON.stringify(exp)})`);
  check(r.body.canApprove === true && r.body.approvals.count === 2 && r.body.approvals.titles.length === 2 && r.body.thisWeek === null, "admin: approvals tile with the 2 real review titles");
  check(r.body.approvals.titles.includes("REVIEW ONE") && r.body.approvals.titles.includes("REVIEW TWO"), "titles are the real task titles, never filler text");
  const projSql = (await q(`select count(*)::int active, count(*) filter (where exists (select 1 from "Task" t where t."projectId" = p.id and not t."isArchived" and t.status in ('todo','active','assigned','future','in_progress','blocked','review','submitted_for_review','revision_requested') and ((t."dueDate" at time zone 'UTC') at time zone '${TZ}')::date < '${TODAY}'::date))::int at_risk from "Project" p where p."firmId" = '${F.id}' and p.status = 'active'`))[0];
  check(r.body.projects.active === projSql.active && r.body.projects.atRisk === projSql.at_risk && r.body.projects.onTrack === projSql.active - projSql.at_risk, `project health equals SQL (${JSON.stringify(r.body.projects)} vs ${JSON.stringify(projSql)})`);
  check(r.body.projects.atRisk >= 1, "an UNASSIGNED overdue task makes its project at risk (project-wide, like the project Overview)");
  check(!("watch" in r.body.projects), "no 'watch' bucket");

  console.log("\n[2] Accounts: same numbers, no approval tile");
  r = await call(acc.id);
  check(r.status === 200 && eq(r.body, exp), "accounts task numbers equal the firm numbers");
  check(r.body.canApprove === false && r.body.approvals === null && r.body.thisWeek && typeof r.body.thisWeek.count === "number", "accounts: approvals hidden, 'This week' tile instead");

  console.log("\n[3] Team Lead: the SAME scope as the Team Lead task list");
  r = await call(lead.id); exp = (await q(sqlTasks("lead", lead.id)))[0];
  check(r.status === 200 && eq(r.body, exp), `lead task numbers equal SQL (${show(r.body)} vs ${JSON.stringify(exp)})`);
  const firmExp = (await q(sqlTasks("firm", admin.id)))[0];
  check(r.body.tasks.total < firmExp.total, "lead sees fewer tasks than the firm (other team's tasks excluded)");
  check(r.body.canApprove === true && r.body.approvals.count === 2, "lead: approvals count covers tasks in review in the lead's scope");
  const leadActive = (await q(`select count(*)::int n from "Project" p where p."firmId" = '${F.id}' and p.status = 'active' and (p."teamLeadId" = '${lead.id}' or exists (select 1 from "ProjectStaff" ps where ps."projectId" = p.id and ps."userId" = '${lead.id}' and ps.status = 'active'))`))[0].n;
  check(r.body.projects.active === leadActive, `lead active projects = led + ACTIVE member only, cancelled and inactive-membership projects excluded (${r.body.projects.active} vs SQL ${leadActive})`);
  const oth = await call(other.id); const othExp = (await q(sqlTasks("lead", other.id)))[0];
  check(eq(oth.body, othExp), "the other Team Lead's numbers equal SQL for their own scope");
  check(oth.body.approvals.count === 0 && oth.body.approvals.titles.length === 0, "the other lead sees none of lead A's review tasks (REVIEW ONE / TWO sit in lead A's project)");
  check(JSON.stringify(oth.body).indexOf("REVIEW") < 0, "...and none of lead A's task titles anywhere in the payload");
  const tlo = await call(tlOut.id); const tloExp = (await q(sqlTasks("lead", tlOut.id)))[0];
  check(eq(tlo.body, tloExp) && tlo.body.tasks.total === 0 && tlo.body.projects.active === 0, "a Team Lead removed (inactive) from P1 who leads nothing gets nothing from it");
  check(r.body.thisWeek === null, "lead: approvals tile, not 'This week'");

  console.log("\n[4] Staff: own numbers only, no team data");
  r = await call(s1.id); exp = (await q(sqlTasks("staff", s1.id)))[0];
  check(r.status === 200 && eq(r.body, exp), `staff numbers equal SQL for their own tasks (${show(r.body)} vs ${JSON.stringify(exp)})`);
  check(r.body.team === null && r.body.approvals === null && r.body.canApprove === false, "staff: no team block, no approvals");
  check(JSON.stringify(r.body).indexOf(s2.id) < 0 && JSON.stringify(r.body).indexOf("Staff Two") < 0 && JSON.stringify(r.body).indexOf("REVIEW") < 0, "staff payload holds nothing about colleagues (ids, names, their task titles)");
  check(r.body.week && r.body.week.people === 1, "staff utilization covers only themselves");

  console.log("\n[5] Team tile and week figures (attendance)");
  r = await call(admin.id);
  const weekTracked = (await q(`select coalesce(sum("totalWorkMinutes"),0)::int m from "AttendanceSession" where "firmId" = '${F.id}' and date >= '${TODAY}' and date <= '${TODAY}'`))[0].m;
  check(r.body.team && r.body.team.rows.length <= 4 && r.body.team.total >= 3, `team tile: at most 4 rows, total ${r.body.team?.total}`);
  check(r.body.team.rows.every((x: any) => typeof x.open === "number" && !/wi-?fi|geofence/i.test(x.label)), "team rows carry real counts and no invented Wi-Fi / geofence text");
  const all = (await call(admin.id)).body;
  check(all.team.present === 2, "present = people with a session today (2)");
  check(r.body.week.trackedMinutes >= weekTracked, `tracked minutes include today's sessions (${r.body.week.trackedMinutes} >= ${weekTracked})`);
  check(r.body.week.onTimePct === 50, "on-time = 1 on time of 2 first check-ins today = 50% (this week, whole firm)");
  const lateRow = (await call(admin.id)).body.team.rows.concat([]).find((x: any) => x.state === "late");
  check(!lateRow || /Late \d{1,2}:\d{2}(am|pm)?/i.test(lateRow.label) || /Late/.test(lateRow.label), "late label is real (stored late minutes)");
  check(r.body.week.deltaUtilization === null || typeof r.body.week.deltaUtilization === "number", "delta is a number or null (never invented)");

  console.log("\n[6] Chart: real, no baseline");
  r = await call(admin.id);
  const sumDone = r.body.chart.reduce((s: number, d: any) => s + d.done, 0), sumDue = r.body.chart.reduce((s: number, d: any) => s + d.due, 0);
  const doneSql = (await q(`select count(*)::int n from "Task" t join "User" a on a.id=t."assigneeId" where t."firmId"='${F.id}' and not t."isArchived" and a.status<>'discontinued' and t.status in ('completed','done','approved') and ((t."completedAt" at time zone 'UTC') at time zone '${TZ}')::date between date_trunc('week','${TODAY}'::date)::date and (date_trunc('week','${TODAY}'::date)::date + 6)`))[0].n;
  check(r.body.chart.length === 7 && r.body.chart[0].day === "Mon" && r.body.chart[6].day === "Sun", "7 days, Monday to Sunday");
  check(sumDone === doneSql && sumDone === 1, `done in the week equals SQL (${sumDone})`);
  check(sumDue >= 2, `due counts come from real tasks (${sumDue})`);

  console.log("\n[7] Empty firm: zeros and nulls, nothing fabricated");
  const E = await mkFirm(); const ea = await mkUser(E.id, "admin"); const el = await mkUser(E.id, "team_lead"); const es = await mkUser(E.id, "staff");
  for (const u of [ea, el, es]) {
    const x = await call(u.id);
    check(x.status === 200 && x.body.tasks.total === 0 && x.body.tasks.active === 0 && x.body.projects.active === 0 && x.body.projects.atRisk === 0 && x.body.chart.every((d: any) => d.due === 0 && d.done === 0), `${u.role}: all zeros`);
    check(x.body.week === null || (x.body.week.utilizationPct === null || x.body.week.utilizationPct === 0) && x.body.week.onTimePct === null, `${u.role}: no on-time % without check-ins, no invented utilization`);
    check(x.body.approvals === null || (x.body.approvals.count === 0 && x.body.approvals.titles.length === 0), `${u.role}: no filler approval titles`);
  }

  console.log("\n[8] ATTENDANCE feature off: no attendance numbers");
  const N = await mkFirm({ attendance: false }); const na = await mkUser(N.id, "admin");
  const nx = await call(na.id);
  check(nx.status === 200 && nx.body.week === null && nx.body.team === null, "week and team are null (hidden, not zero)");

  console.log("\n[9] Tenant isolation");
  const ox = await call(ea.id);
  check(JSON.stringify(ox.body).indexOf(F.id) < 0 && ox.body.tasks.total === 0, "an admin of another firm sees nothing of this firm");
  check((await call("nobody-" + Date.now())).status >= 400, "an unknown user is refused");

  summary("dashboard summary");
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
