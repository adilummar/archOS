process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * GET /api/v1/lead/overview ("My Desk") through the REAL route. Rules under test:
 *   - Team Lead only: Admin, Accounts and Staff get 403.
 *   - Scope = projects the TL LEADS or is an ACTIVE member of (an inactive membership never counts); another team's data never shows.
 *   - "mine" = assigneeId = me only; archived tasks and discontinued assignees are excluded.
 *   - "Waiting on me" comes from the same authority as the screens it links to: task reviews only for projects the TL LEADS, leave only
 *     for staff of the TL's active led projects (never the TL's own request), corrections only for staff of led projects.
 *   - Feature flags off -> that part is null (never a fake zero). Tenant isolation.
 * Disposable-DB only. Run: see scratchpad run_ts.cjs   (DATABASE_URL must be archos_cr_test / archos_remed*)
 */
import { prisma, check, summary, mkFirm, mkUser, mkProject, mkTask } from "./test_ws_kit";
import { GET as overviewGet } from "./src/app/api/v1/lead/overview/route";
import { getTodayInTimezone } from "./src/lib/timezone";

const TZ = "Asia/Kolkata";
const addDays = (s: string, n: number) => { const [y, m, d] = s.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1, d)); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const noon = (day: string) => new Date(`${day}T06:30:00Z`);

async function main() {
  const TODAY = getTodayInTimezone(TZ);
  const F = await mkFirm();
  const admin = await mkUser(F.id, "admin");
  const acc = await mkUser(F.id, "accounts");
  const lead = await mkUser(F.id, "team_lead", "Lead A");
  const other = await mkUser(F.id, "team_lead", "Lead B");
  const s1 = await mkUser(F.id, "staff", "Staff One");
  const s2 = await mkUser(F.id, "staff", "Staff Two");
  const s3 = await mkUser(F.id, "staff", "Staff Three (other team)");
  const gone = await mkUser(F.id, "staff", "Gone");

  const { project: P1 } = await mkProject(F.id, lead.id, [s1.id, s2.id]);        // led by lead
  const { project: PM } = await mkProject(F.id, other.id, [s1.id, lead.id]);     // lead is an ACTIVE member
  const { project: PX } = await mkProject(F.id, other.id, [s2.id, lead.id]);     // lead is an INACTIVE member
  const { project: PO } = await mkProject(F.id, other.id, [s3.id]);              // other team
  const { project: PC } = await mkProject(F.id, lead.id, [s1.id]);               // cancelled
  await prisma.projectStaff.update({ where: { projectId_userId: { projectId: PX.id, userId: lead.id } }, data: { status: "inactive", deactivatedAt: new Date() } });
  await prisma.project.update({ where: { id: PC.id }, data: { status: "cancelled" } });

  const mk = async (proj: string, who: string | null, status: string, o: { due?: Date | null; blocked?: boolean; archived?: boolean } = {}) => {
    const t = await mkTask(F.id, proj, who, status);
    await prisma.task.update({ where: { id: t.id }, data: { dueDate: o.due ?? null, isBlocked: o.blocked ?? false, isArchived: o.archived ?? false } });
    return t;
  };
  const yest = noon(addDays(TODAY, -1)), tod = noon(TODAY), soon = noon(addDays(TODAY, 1));

  // mine (assigned to the lead): P1 overdue, P1 due today, PM in progress, PO (other team) todo, completed, cancelled, archived
  await mk(P1.id, lead.id, "todo", { due: yest });
  await mk(P1.id, lead.id, "in_progress", { due: tod });
  await mk(PM.id, lead.id, "in_progress", { due: soon });
  await mk(PO.id, lead.id, "todo", { due: soon });
  await mk(P1.id, lead.id, "completed");
  await mk(P1.id, lead.id, "cancelled", { due: yest });
  await mk(P1.id, lead.id, "todo", { due: yest, archived: true });
  // team (others) in scope
  await mk(P1.id, s1.id, "todo", { due: yest });                 // team overdue
  await mk(P1.id, s2.id, "blocked");                              // team blocked
  await mk(PM.id, s1.id, "todo", { due: yest });                 // team overdue (member project counts for tasks)
  await mk(PX.id, s2.id, "todo", { due: yest });                 // inactive membership: NOT in scope
  await mk(PO.id, s3.id, "todo", { due: yest });                 // other team: NOT in scope
  await mk(P1.id, gone.id, "todo", { due: yest }); await prisma.user.update({ where: { id: gone.id }, data: { status: "discontinued" } });
  await mk(P1.id, s1.id, "todo", { due: yest, archived: true });  // archived
  // reviews: 2 in the led project (assigned to staff), 1 in the member-only project, 1 the lead's own task in review (cannot decide)
  await mk(P1.id, s1.id, "review");
  await mk(P1.id, s2.id, "submitted_for_review");
  await mk(PM.id, s1.id, "review");
  await mk(P1.id, lead.id, "review");
  // unassigned open tasks: 1 in P1 (active), 1 in PM (active), 1 in the cancelled project (excluded), 1 completed unassigned (excluded)
  await mk(P1.id, null, "todo");
  await mk(PM.id, null, "todo");
  await mk(PC.id, null, "todo");
  await mk(P1.id, null, "completed");

  // leave: s1 pending (member of led P1) counts; s3 pending (other team) does not; the lead's own pending does not; s1 approved does not
  const leave = (userId: string, status: string, start = addDays(TODAY, 3)) =>
    prisma.leaveRequest.create({ data: { firmId: F.id, userId, type: "casual", startDate: start, endDate: start, days: 1, reason: "x", status } as any });
  await leave(s1.id, "pending"); await leave(s3.id, "pending"); await leave(lead.id, "pending"); await leave(s1.id, "approved", addDays(TODAY, 8));

  // attendance correction: s1 (led P1) pending counts; s3 (other team) does not; the lead's own does not
  const corr = async (userId: string, date: string) => {
    const sess = await prisma.attendanceSession.create({ data: { firmId: F.id, userId, date, checkInTime: new Date(`${date}T04:00:00Z`), status: "active", totalWorkMinutes: 0 } as any });
    return prisma.attendanceCorrectionRequest.create({
      data: {
        firmId: F.id, sessionId: sess.id, userId, type: "missed_checkout", declaredEndTime: new Date(`${date}T12:00:00Z`), reason: "forgot to check out for real",
        originalStatus: "active", originalCheckInTime: sess.checkInTime, originalTotalWorkMinutes: 0, originalTotalElapsedMinutes: 0,
      } as any,
    });
  };
  await corr(s1.id, addDays(TODAY, -3)); await corr(s3.id, addDays(TODAY, -3)); await corr(lead.id, addDays(TODAY, -3));

  // today's attendance for the people rows: s1 checked in on time, s2 on approved leave today, s3 nothing
  await prisma.attendanceSession.create({ data: { firmId: F.id, userId: s1.id, date: TODAY, checkInTime: new Date(`${TODAY}T04:00:00Z`), status: "checked_out", totalWorkMinutes: 60, lateStatus: "on_time", lateMinutes: 0 } as any });
  await leave(s2.id, "approved", TODAY);

  const call = async (userId: string) => {
    const res = await overviewGet(new Request("http://x/api/v1/lead/overview", { headers: { "x-test-user-id": userId } }));
    return { status: res.status, body: (await res.json()) as any };
  };
  const q = async <T = any>(sql: string) => prisma.$queryRawUnsafe<T[]>(sql);
  const OPEN = `('todo','active','assigned','future','in_progress','blocked','review','submitted_for_review','revision_requested')`;
  const dueLocal = `((t."dueDate" at time zone 'UTC') at time zone '${TZ}')::date`;

  console.log("\n[1] Team Lead: shape, scope and own numbers vs independent SQL");
  const r = await call(lead.id);
  check(r.status === 200, "lead gets 200");
  const mineSql = (await q(`select count(*) filter (where status in ${OPEN})::int active,
      count(*) filter (where status in ${OPEN} and ${dueLocal} < '${TODAY}'::date)::int overdue,
      count(*) filter (where status in ${OPEN} and ${dueLocal} = '${TODAY}'::date)::int due_today,
      count(*) filter (where status in ('completed','done','approved'))::int completed
    from "Task" t where t."firmId" = '${F.id}' and t."assigneeId" = '${lead.id}' and not t."isArchived"`))[0];
  check(r.body.mine.active === mineSql.active && r.body.mine.overdue === mineSql.overdue && r.body.mine.dueToday === mineSql.due_today && r.body.mine.completed === mineSql.completed,
    `mine equals SQL (${JSON.stringify(r.body.mine)} vs ${JSON.stringify(mineSql)})`);
  check(r.body.mine.active === 5 && r.body.mine.overdue === 1 && r.body.mine.dueToday === 1 && r.body.mine.completed === 1 && r.body.mine.inReview === 1, "mine: 5 active (incl. the one in another team's project and my own task in review), 1 overdue, 1 due today, 1 done; cancelled + archived excluded");

  const teamSql = (await q(`select count(*) filter (where t.status in ${OPEN} and ${dueLocal} < '${TODAY}'::date)::int overdue,
      count(*) filter (where t.status = 'blocked' or t."isBlocked")::int blocked
    from "Task" t join "User" a on a.id = t."assigneeId"
    where t."firmId" = '${F.id}' and not t."isArchived" and a.status <> 'discontinued' and t."assigneeId" <> '${lead.id}'
      and t."projectId" in (select p.id from "Project" p where p."firmId" = '${F.id}' and (p."teamLeadId" = '${lead.id}' or exists (select 1 from "ProjectStaff" ps where ps."projectId" = p.id and ps."userId" = '${lead.id}' and ps.status = 'active')))`))[0];
  check(r.body.attention.teamOverdue === teamSql.overdue && r.body.attention.teamBlocked === teamSql.blocked, `team overdue / blocked equal SQL (${r.body.attention.teamOverdue}/${r.body.attention.teamBlocked} vs ${teamSql.overdue}/${teamSql.blocked})`);
  check(r.body.attention.teamOverdue === 2 && r.body.attention.teamBlocked === 1, "team overdue 2 (P1 + PM), blocked 1; inactive-membership, other-team, discontinued and archived tasks excluded");
  check(r.body.attention.unassigned === 2, "unassigned = open unassigned tasks in ACTIVE projects only (P1 + PM; not the cancelled project, not completed)");

  const ids = r.body.projects.map((p: any) => p.id);
  check(ids.includes(P1.id) && ids.includes(PM.id), "projects: the one I lead and the one I am an active member of");
  check(!ids.includes(PX.id) && !ids.includes(PO.id) && !ids.includes(PC.id), "projects: not the inactive-membership one, not another team's, not the cancelled one");
  const p1 = r.body.projects.find((p: any) => p.id === P1.id), pm = r.body.projects.find((p: any) => p.id === PM.id);
  check(p1.role === "lead" && pm.role === "member", "role tags: lead / member");
  check(r.body.projects[0].id === P1.id, "led projects sort first");
  const p1Sql = (await q(`select count(*) filter (where t.status in ${OPEN} and (a.id is null or a.status <> 'discontinued'))::int open from "Task" t left join "User" a on a.id = t."assigneeId" where t."firmId" = '${F.id}' and t."projectId" = '${P1.id}' and not t."isArchived"`))[0];
  check(p1.open === p1Sql.open, `project open count equals SQL (${p1.open} vs ${p1Sql.open})`);
  check(p1.atRisk === true, "a project with an overdue open task is at risk");

  console.log("\n[2] Waiting on me: same authority as the linked screens");
  const a = r.body.attention;
  check(a.taskReviews.count === 2, `task reviews = 2 (led project only; not the member-only project, not my own task) got ${a.taskReviews.count}`);
  check(a.taskReviews.items.length === 2 && a.taskReviews.items.every((i: any) => i.assigneeName && i.projectName), "review items carry real assignee + project names");
  check(a.leave.count === 1 && a.leave.items[0].userName === "Staff One", "leave = 1 pending request of my led project's staff (not other team, not my own, not approved)");
  check(a.corrections.count === 1, `corrections = 1 (staff of my led project; not other team, not my own) got ${a.corrections?.count}`);
  check(a.clientRevisions && a.clientRevisions.needsAssignment === 0 && a.clientRevisions.awaitingReview === 0 && a.clientRevisions.returned === 0, "client revisions: real zeros when the feature is on");

  console.log("\n[3] Other roles are refused; another team sees only its own scope");
  for (const [who, u] of [["admin", admin], ["accounts", acc], ["staff", s1]] as const) {
    const x = await call(u.id);
    check(x.status === 403, `${who} gets 403 (My Desk is for Team Leads)`);
  }
  const o = await call(other.id);
  check(o.status === 200 && !o.body.projects.some((p: any) => p.id === P1.id), "the other lead does not see the first lead's project");
  check(o.body.attention.taskReviews.count === 1, `other lead: reviews only in the project it leads (got ${o.body.attention.taskReviews.count})`);
  // Lead B leads PM (members: s1, Lead A) and PO (member: s3), so s1 + Lead A + s3 are all legitimately its to decide; never its own request.
  const oLeaveNames = o.body.attention.leave.items.map((i: any) => i.userName).sort();
  check(o.body.attention.leave.count === 3 && oLeaveNames.join("|") === ["Lead A", "Staff One", "Staff Three (other team)"].sort().join("|"), `other lead: leave of the staff of ITS projects (got ${o.body.attention.leave.count}: ${oLeaveNames.join(", ")})`);
  check(o.body.attention.corrections.count === 3, `other lead: corrections of the staff of ITS projects (got ${o.body.attention.corrections.count})`);
  // and the first lead must NOT see Staff Three (other team) anywhere in its leave list
  check(!r.body.attention.leave.items.some((i: any) => i.userName.startsWith("Staff Three")), "first lead: no leave item from the other team");

  console.log("\n[3b] My Team: people on my live projects");
  const pe = r.body.people;
  const peopleIds = pe.rows.map((x: any) => x.userId).sort();
  check(peopleIds.join() === [s1.id, s2.id].sort().join(), "people = active Staff on the live projects I lead / belong to; not me, not another team's staff, not the cancelled project's");
  check(pe.total === 2 && pe.present === 1 && pe.attendanceOn === true, `people totals: 2 people, 1 present (got ${pe.total}/${pe.present})`);
  const row1 = pe.rows.find((x: any) => x.userId === s1.id), row2 = pe.rows.find((x: any) => x.userId === s2.id);
  check(row1.state === "present" && /^Present /.test(row1.label), `staff who checked in today is Present (${row1.label})`);
  check(row2.state === "leave" && row2.label === "On leave", "staff on approved leave today is On leave");
  const scopeIdsSql = `('${P1.id}','${PM.id}','${PC.id}')`;
  for (const [who, row] of [[s1, row1], [s2, row2]] as const) {
    const sqlP = (await q(`select count(*) filter (where t.status in ${OPEN})::int open,
        count(*) filter (where t.status in ${OPEN} and ${dueLocal} < '${TODAY}'::date)::int overdue
      from "Task" t where t."firmId" = '${F.id}' and t."assigneeId" = '${who.id}' and not t."isArchived" and t."projectId" in ${scopeIdsSql}`))[0];
    check(row.open === sqlP.open && row.overdue === sqlP.overdue, `${who.name}: open / overdue equal SQL limited to my projects (${row.open}/${row.overdue} vs ${sqlP.open}/${sqlP.overdue})`);
  }
  const s2InPX = pe.rows.find((x: any) => x.userId === s2.id);
  check(s2InPX.open === (await q(`select count(*)::int c from "Task" t where t."assigneeId" = '${s2.id}' and not t."isArchived" and t.status in ${OPEN} and t."projectId" in ${scopeIdsSql}`))[0].c, "tasks of a person in a project outside my scope are never counted");
  check(row1.projects.length >= 1 && row1.projects.length <= 3 && row1.projectCount === 2, `shared projects listed (s1 shares ${row1.projectCount}: ${row1.projects.join(", ")})`);
  check(pe.rows[0].overdue >= pe.rows[pe.rows.length - 1].overdue, "most loaded first (overdue, then open)");
  const oPeople = o.body.people.rows.map((x: any) => x.name).sort();
  check(!oPeople.includes("Lead B") && oPeople.includes("Lead A") && oPeople.includes("Staff One") && oPeople.includes("Staff Three (other team)"), `other lead's people: its own projects' members, never itself (${oPeople.join(", ")})`);

  console.log("\n[4] Feature flags off -> null, never a fake zero");
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ["DASHBOARD", "PROJECTS"] } });
  await new Promise((res) => setTimeout(res, 100));
  const off = await call(lead.id);
  check(off.status === 200, "still 200 with features off");
  check(off.body.people.attendanceOn === false && off.body.people.rows.every((x: any) => x.state === null && x.label === null) && off.body.people.rows.length === 2, "ATTENDANCE off: people still listed with their task numbers, attendance state null");
  check(off.body.attention.corrections === null && off.body.attention.leave === null && off.body.attention.clientRevisions === null, "corrections / leave / client revisions are null when ATTENDANCE / STAFF / TASKS are off");

  console.log("\n[5] Tenant isolation");
  const F2 = await mkFirm();
  const lead2 = await mkUser(F2.id, "team_lead", "Lead Z");
  const z = await call(lead2.id);
  check(z.status === 200 && z.body.projects.length === 0 && z.body.attention.taskReviews.count === 0 && z.body.attention.leave.count === 0 && z.body.mine.active === 0 && z.body.people.total === 0 && z.body.people.rows.length === 0, "a lead in another firm sees nothing of this firm (empty, no fabricated numbers)");
}

main().then(async () => { const f = summary("lead overview"); await prisma.$disconnect(); process.exit(f ? 1 : 0); }).catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
