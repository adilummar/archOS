// Database test of the Alert Centre service (src/services/alert.service.ts) on the local archos_cr_test database only
// (test_ws_kit refuses any other). Creates its own throwaway firms; nothing else is touched.
// Covers: role scoping (Admin / Team Lead / Staff / Accounts), firm isolation, per-person read and snooze state (RLS own_rows),
// the rules API (Admin only, validation, activity log) and the report-missing query.
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, mkProject, mkTask, uid } from "./test_ws_kit";
import { getAlertCentre, getUnreadAlertCount, setAlertState, getAlertRules, updateAlertRules, setProjectInactiveDays } from "./src/services/alert.service";
import { withAuthTx } from "./src/lib/db-tx";
import { getTodayInTimezone } from "./src/lib/timezone";
import { addDays } from "./src/lib/staff-calendar";
import { ALERT_RULE_KEYS } from "./src/lib/alerts";

const DAY = 86_400_000;
const status = (code: number) => (e: any) => e?.statusCode === code;

async function backdate(table: "Task" | "Project", id: string, days: number) {
  await prisma.$executeRawUnsafe(`UPDATE "${table}" SET "updatedAt" = now() - interval '${days} days', "createdAt" = now() - interval '${days} days' WHERE id = $1`, id);
}

async function main() {
  const F = await mkFirm();
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: [...F.enabledFeatures, "SITE_REPORTS", "ALERTS"] } });
  const admin = await mkUser(F.id, "admin", "Rashid");
  const lead = await mkUser(F.id, "team_lead", "Lena");
  const s1 = await mkUser(F.id, "staff", "Afsal");
  const s2 = await mkUser(F.id, "staff", "Navas");
  const acct = await mkUser(F.id, "accounts", "Accounts");
  const { project: P1 } = await mkProject(F.id, lead.id, [s1.id]);
  const { project: P2 } = await mkProject(F.id, null, [s2.id]);

  const untouched = await mkTask(F.id, P1.id, s1.id, "in_progress");
  await backdate("Task", untouched.id, 10);
  const unassigned = await mkTask(F.id, P1.id, null, "todo");
  await backdate("Task", unassigned.id, 10);
  const overdue = await mkTask(F.id, P2.id, s2.id, "todo");
  await prisma.task.update({ where: { id: overdue.id }, data: { dueDate: new Date(Date.now() - 10 * DAY) } });

  const today = getTodayInTimezone("Asia/Kolkata");
  const visitDay = addDays(today, -3);
  const visit = await prisma.siteVisit.create({ data: { id: uid("sv"), firmId: F.id, projectId: P1.id, purpose: "QA alert visit", date: visitDay, time: "10:00",
    startsAt: new Date(`${visitDay}T10:00:00+05:30`), createdById: lead.id, assigneeId: s1.id } });
  const visit2 = await prisma.siteVisit.create({ data: { id: uid("sv"), firmId: F.id, projectId: P1.id, purpose: "QA reported visit", date: visitDay, time: "11:00",
    startsAt: new Date(`${visitDay}T11:00:00+05:30`), createdById: lead.id, assigneeId: s1.id } });
  await prisma.siteReport.create({ data: { id: uid("sr"), firmId: F.id, projectId: P1.id, siteVisitId: visit2.id, date: visitDay, reportedById: s1.id, workCompleted: "done" } });

  // A second firm with its own data: must never leak.
  const G = await mkFirm();
  const gAdmin = await mkUser(G.id, "admin", "Other admin");
  const gStaff = await mkUser(G.id, "staff", "Other staff");
  const { project: GP } = await mkProject(G.id, null, [gStaff.id]);
  const gTask = await mkTask(G.id, GP.id, gStaff.id, "in_progress");
  await backdate("Task", gTask.id, 10);

  const has = (c: { alerts: Array<{ rule: string; link: { id: string } | null }> }, rule: string, id: string) => c.alerts.some((a) => a.rule === rule && a.link?.id === id);

  console.log("[role scoping]");
  const a = await getAlertCentre(ctxOf(admin));
  check(has(a, "task_untouched", untouched.id) && has(a, "task_overdue", overdue.id) && a.alerts.some((x) => x.rule === "task_unassigned" && x.projectId === P1.id), "Admin sees untouched, overdue and unassigned across the firm");
  check(has(a, "visit_report_missing", visit.id) && !has(a, "visit_report_missing", visit2.id), "report missing for the visit without a report only");
  check(!a.alerts.some((x) => x.link?.id === gTask.id) && !a.alerts.some((x) => x.projectId === GP.id), "nothing from another firm");
  check(a.alerts.find((x) => x.rule === "task_overdue")?.toMe === true, "P2 has no lead: its overdue alert is addressed to Admin");
  check(a.alerts.find((x) => x.rule === "task_untouched")?.toMe === false, "P1's untouched task is not addressed to Admin (it is to Afsal and Lena)");
  check(a.canSeeEveryone && a.counts.byArea.tasks.total >= 3, "Admin can switch to Everyone; area counts filled");

  const l = await getAlertCentre(ctxOf(lead));
  check(has(l, "task_untouched", untouched.id) && l.alerts.some((x) => x.rule === "task_unassigned" && x.projectId === P1.id), "Team Lead sees their project's alerts");
  check(!has(l, "task_overdue", overdue.id), "Team Lead does not see a project they neither lead nor belong to");
  check(l.alerts.find((x) => x.rule === "task_untouched")?.toMe === true, "untouched is addressed to the lead");
  check(l.load.some((x) => x.userId === s1.id) && !l.load.some((x) => x.userId === s2.id), "lead's load cards: their team only");

  const st1 = await getAlertCentre(ctxOf(s1));
  check(has(st1, "task_untouched", untouched.id) && has(st1, "visit_report_missing", visit.id), "Afsal sees his untouched task and his missing report");
  check(st1.alerts.every((x) => x.toMe) && !st1.alerts.some((x) => x.rule === "task_unassigned"), "Staff see only what is addressed to them (not the lead's unassigned alert)");
  check(!st1.canSeeEveryone && st1.load.every((x) => x.userId === s1.id), "Staff cannot switch to Everyone; only their own load");
  const st2 = await getAlertCentre(ctxOf(s2));
  check(has(st2, "task_overdue", overdue.id) && !has(st2, "task_untouched", untouched.id), "Navas sees his overdue task, not Afsal's");

  const ac = await getAlertCentre(ctxOf(acct));
  check(ac.alerts.every((x) => ["late_checkins", "leave_clash"].includes(x.rule)) && ac.load.length === 0 && ac.activity.length === 0, "Accounts: staff alerts only, no tasks, load or activity");

  console.log("\n[read / snooze state is per person]");
  const key = st1.alerts.find((x) => x.rule === "task_untouched")!.key;
  const before = (await getUnreadAlertCount(ctxOf(s1))).unread;
  await setAlertState(ctxOf(s1), { action: "read", keys: [key] });
  const after1 = await getAlertCentre(ctxOf(s1));
  check(after1.alerts.find((x) => x.key === key)?.read === true && (await getUnreadAlertCount(ctxOf(s1))).unread === before - 1, "Afsal marks it read: read, bell count down by 1");
  check((await getAlertCentre(ctxOf(lead))).alerts.find((x) => x.key === key)?.read === false, "still unread for Lena (state is per person)");
  await setAlertState(ctxOf(s1), { action: "unread", keys: [key] });
  check((await getAlertCentre(ctxOf(s1))).alerts.find((x) => x.key === key)?.read === false, "unread again");
  await setAlertState(ctxOf(s1), { action: "snooze", keys: [key] });
  const sn = await getAlertCentre(ctxOf(s1));
  const snRow = await prisma.alertState.findFirst({ where: { userId: s1.id, alertKey: key } });
  check(sn.alerts.find((x) => x.key === key)?.snoozed === true && sn.counts.snoozed === 1 && snRow?.snoozedUntil === addDays(today, 1), "snoozed until tomorrow (firm day), counted as snoozed");
  check((await getUnreadAlertCount(ctxOf(s1))).unread === before - 1, "a snoozed alert is not in the bell count");
  await setAlertState(ctxOf(s1), { action: "unsnooze", keys: [key] });
  check((await getAlertCentre(ctxOf(s1))).alerts.find((x) => x.key === key)?.snoozed === false, "unsnoozed");
  const r = await setAlertState(ctxOf(lead), { action: "read_all" });
  check(r.updated >= 2 && (await getAlertCentre(ctxOf(lead))).counts.unread === 0, "Lena: mark all read");
  check((await getAlertCentre(ctxOf(s1))).counts.unread > 0, "Afsal's unread untouched by Lena's mark all read");

  console.log("\n[RLS own_rows]");
  const seenByS1 = await withAuthTx(ctxOf(s1), (tx) => tx.alertState.findMany({ where: { userId: lead.id } }));
  check(seenByS1.length === 0, "Afsal cannot read Lena's state rows (RLS)");
  await expectError(() => withAuthTx(ctxOf(s1), (tx) => tx.alertState.create({ data: { firmId: F.id, userId: lead.id, alertKey: "task_untouched:x:2026-01-01" } })),
    (e) => /row-level security|42501/i.test(String(e?.message) + (e?.code ?? "")), "Afsal cannot write a row for Lena (RLS)");
  const gSees = await withAuthTx(ctxOf(gAdmin), (tx) => tx.alertState.findMany({ where: { firmId: F.id } }));
  check(gSees.length === 0, "another firm sees none of these rows");

  console.log("\n[bad input]");
  await expectError(() => setAlertState(ctxOf(s1), { action: "delete", keys: [key] }), status(422), "unknown action refused");
  await expectError(() => setAlertState(ctxOf(s1), { action: "read", keys: ["DROP TABLE"] }), status(422), "malformed key refused");
  await expectError(() => setAlertState(ctxOf(s1), { action: "read", keys: [] }), status(422), "empty key list refused");
  await expectError(() => setAlertState(ctxOf(s1), { action: "read_all", area: "finance" }), status(422), "unknown area refused");

  console.log("\n[rules]");
  const r0 = await getAlertRules(ctxOf(s1));
  check(!r0.canEdit && r0.rules.every((x) => x.isDefault) && r0.rules.length === ALERT_RULE_KEYS.length, `everyone can read the ${ALERT_RULE_KEYS.length} rules (defaults); Staff cannot edit`);
  await expectError(() => updateAlertRules(ctxOf(s1), { rules: [{ key: "task_untouched", days: 20 }] }), status(403), "Staff cannot change rules");
  await expectError(() => updateAlertRules(ctxOf(lead), { rules: [{ key: "task_untouched", days: 20 }] }), status(403), "Team Lead cannot change rules");
  await expectError(() => updateAlertRules(ctxOf(admin), { rules: [{ key: "task_untouched", days: 0 }] }), status(422), "days out of range refused");
  await expectError(() => updateAlertRules(ctxOf(admin), { rules: [{ key: "nope" }] }), status(422), "unknown rule refused");
  await expectError(() => updateAlertRules(ctxOf(admin), { rules: [{ key: "task_submitted", days: 2 }] }), status(422), "a rule without a day setting refuses days");
  await expectError(() => updateAlertRules(ctxOf(admin), { rules: [{ key: "task_overdue", sentTo: [] }] }), status(422), "must be sent to someone");
  await expectError(() => updateAlertRules(ctxOf(admin), { rules: [{ key: "escalation", severity: "done" }] }), status(422), "escalation has no severity");
  const upd = await updateAlertRules(ctxOf(admin), { rules: [{ key: "task_untouched", days: 20 }, { key: "task_overdue", sentTo: ["admin"] }] });
  check(upd.canEdit && upd.rules.find((x) => x.key === "task_untouched")?.days === 20 && !upd.rules.find((x) => x.key === "task_untouched")?.isDefault, "Admin changes a rule: stored");
  const a2 = await getAlertCentre(ctxOf(admin));
  check(!has(a2, "task_untouched", untouched.id), "untouched after 20 working days: the 10-day-old task no longer fires");
  check((await getAlertCentre(ctxOf(s2))).alerts.every((x) => x.rule !== "task_overdue"), "overdue now sent to Admin only: Navas no longer gets it");
  const log = await prisma.activityLog.findFirst({ where: { firmId: F.id, action: "alert_rules_updated" } });
  check(log?.userId === admin.id && /Task untouched/.test(log.description), "the change is in the activity log");
  check((await getAlertRules(ctxOf(gAdmin))).rules.every((x) => x.isDefault), "another firm's rules are untouched");
  await updateAlertRules(ctxOf(admin), { rules: [{ key: "task_untouched", enabled: false }] });
  check((await getAlertRules(ctxOf(admin))).rules.find((x) => x.key === "task_untouched")?.days === 20, "a later change keeps the earlier days value");

  console.log("\n[project inactivity limit]");
  const { project: P3 } = await mkProject(F.id, lead.id, [s1.id]);
  await prisma.activityLog.deleteMany({ where: { projectId: P3.id } });
  await backdate("Project", P3.id, 12);
  const inactive = async () => (await getAlertCentre(ctxOf(admin))).alerts.some((x) => x.rule === "project_inactive" && x.projectId === P3.id);
  check(await inactive(), "a project untouched for 12 days fires (firm default 7)");
  const lim = await getAlertRules(ctxOf(admin));
  check(lim.projects.some((p) => p.id === P3.id && p.alertInactiveDays === null) && !lim.projects.some((p) => p.id === GP.id), "Admin gets the firm's active projects (not another firm's)");
  check((await getAlertRules(ctxOf(lead))).projects.length === 0, "Team Lead gets no project limit list");
  await expectError(() => setProjectInactiveDays(ctxOf(lead), { projectId: P3.id, days: 30 }), status(403), "Team Lead cannot set a project limit");
  await expectError(() => setProjectInactiveDays(ctxOf(admin), { projectId: P3.id, days: 0 }), status(422), "0 days refused");
  await expectError(() => setProjectInactiveDays(ctxOf(admin), { projectId: P3.id, days: 400 }), status(422), "over 365 days refused");
  await expectError(() => setProjectInactiveDays(ctxOf(admin), { projectId: P3.id, days: "9" }), status(422), "a text value refused");
  await expectError(() => setProjectInactiveDays(ctxOf(admin), { projectId: GP.id, days: 30 }), status(404), "another firm's project: not found");
  const touchedAt = (await prisma.project.findUnique({ where: { id: P3.id }, select: { updatedAt: true } }))!.updatedAt.getTime();
  const set30 = await setProjectInactiveDays(ctxOf(admin), { projectId: P3.id, days: 30 });
  check(set30.alertInactiveDays === 30 && !(await inactive()), "limit 30: the 12-day-old project no longer fires");
  check((await prisma.project.findUnique({ where: { id: P3.id }, select: { updatedAt: true } }))!.updatedAt.getTime() === touchedAt, "setting the limit does not mark the project as touched");
  const limLog = await prisma.activityLog.findFirst({ where: { firmId: F.id, entityId: P3.id, action: "alert_rules_updated" } });
  check(limLog?.userId === admin.id && limLog.projectId === null && /30 days/.test(limLog.description), "logged, without counting as project activity");
  await setProjectInactiveDays(ctxOf(admin), { projectId: P3.id, days: 10 });
  check(await inactive(), "limit 10: fires again (12 days)");
  const back = await setProjectInactiveDays(ctxOf(admin), { projectId: P3.id, days: null });
  check(back.alertInactiveDays === null && (await inactive()), "back to the firm default");

  return summary("alerts service");
}

main().then((failed) => prisma.$disconnect().then(() => process.exit(failed ? 1 : 0))).catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
