process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Payment schedules (docs/FIRM_BUSINESS_PLAN.md step 2, migration 20261222): rules, who sees amounts, the fee history, ready to bill, the alert,
 * firm isolation and the routes. WRITES test rows: test_ws_kit refuses anything but archos_remed* / archos_cr_test.
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkProject, mkTask, mkUser } from "./test_ws_kit";
import { NextRequest } from "next/server";
import { isStageDone, milestoneState, parseSchedule, splitFee, sumAmounts } from "./src/lib/payments";
import * as Payments from "./src/services/payment.service";
import { deleteProjectStage, updateProject } from "./src/services/project.service";
import { getAlertCentre } from "./src/services/alert.service";
import { withAuthTx } from "./src/lib/db-tx";
import { getTodayInTimezone } from "./src/lib/timezone";
import { addDays } from "./src/lib/staff-calendar";
import { invalidateFirmCaches } from "./src/lib/tenant-cache";
import * as ProjectRoute from "./src/app/api/v1/projects/[projectId]/payments/route";
import * as OverviewRoute from "./src/app/api/v1/payments/route";

const says = (text: string, code = 400) => (e: any) => e?.statusCode === code && e.message.includes(text);
const today = getTodayInTimezone("Asia/Kolkata");
const ms = (name: string, amount: number, x: object = {}) => ({ name, amount, expectedDate: today, ...x });

async function main() {
  console.log("[1] Rules");
  check(splitFee(100000, [33.33, 33.33, 33.34]).join() === "33330,33330,33340" && sumAmounts(splitFee(99999.99, [10, 20, 40, 30])) === 99999.99, "percentages that make 100 add up to the fee exactly");
  check(splitFee(1000, [10, 20]).join() === "100,200", "an unfinished division is not stretched");
  const st = (id: string, order: number, status: string, tasks = 1, isArchived = false) => ({ id, order, status, tasks, isArchived });
  check(isStageDone(st("a", 1, "completed"), []) && !isStageDone(st("a", 1, "in_progress"), []), "a completed stage is done");
  check(!isStageDone(st("c", 3, "completed", 0), [st("a", 1, "completed"), st("b", 2, "in_progress"), st("c", 3, "completed", 0)]), "a stage without tasks, marked completed early by the app, is not done before the stages in front of it");
  check(isStageDone(st("c", 3, "completed", 0), [st("a", 1, "completed"), st("b", 2, "pending", 1, true), st("c", 3, "completed", 0)]), "and done after them (archived ones do not count)");
  const state = (m: object, status = "active", stages = [st("s", 1, "in_progress")]) => { const r = milestoneState({ stageId: null, expectedDate: null, ...m }, { status, stages }, "2026-12-11"); return `${r.status}${r.late ? " late" : ""}${r.needsPlan ? " plan" : ""}`; };
  check(state({ expectedDate: "2026-12-11" }) === "ready" && state({ expectedDate: "2026-12-12" }) === "upcoming", "without a stage it is ready on its date");
  check(state({ stageId: "s", expectedDate: "2026-12-01" }) === "upcoming late", "with a stage the date alone does not make it ready: it is late");
  check(state({ stageId: "gone" }) === "upcoming plan" && state({ stageId: "s" }, "active", [st("s", 1, "pending", 1, true)]) === "upcoming plan", "a deleted or archived stage leaves a payment that needs a new plan");
  check(state({ stageId: "s" }, "completed") === "ready" && state({ expectedDate: "2026-12-01" }, "cancelled") === "upcoming", "a completed project makes everything ready; a cancelled one nothing by date");
  for (const [body, text, label] of [
    [{ fee: 100, milestones: [ms("A", 60), ms("B", 30)] }, "₹10 short", "a schedule below the fee is refused"],
    [{ fee: 100, milestones: [ms("A", 60), ms("B", 60)] }, "₹20 too much", "and above the fee"],
    [{ fee: 100, milestones: [ms("A", 100, { expectedDate: "" })] }, "Choose a stage or a date", "a payment needs a stage or a date"],
    [{ fee: 100, milestones: [ms("A", 100), ms("B", 0)] }, "Enter an amount", "an empty payment is refused"],
    [{ fee: 0, milestones: [ms("A", 1)] }, "agreed fee first", "the fee comes first"],
    [{ fee: 1.005, milestones: [] }, "two decimals", "amounts have two decimals at most"],
  ] as const) await expectError(async () => parseSchedule(body), says(text), label);

  const firm = await mkFirm(), other = await mkFirm();
  for (const x of [firm, other]) await prisma.firm.update({ where: { id: x.id }, data: { enabledFeatures: { push: ["FINANCE", "ALERTS"] } } });
  const u = { admin: await mkUser(firm.id, "admin", "Admin A"), lead: await mkUser(firm.id, "team_lead"), lead2: await mkUser(firm.id, "team_lead"), staff: await mkUser(firm.id, "staff"), acc: await mkUser(firm.id, "accounts") };
  const [admin, tl, tl2, staff, acc] = [u.admin, u.lead, u.lead2, u.staff, u.acc].map(ctxOf);
  const strangerUser = await mkUser(other.id, "admin"), stranger = ctxOf(strangerUser);
  const { project, stage } = await mkProject(firm.id, tl.userId, [staff.userId, tl2.userId], { stage: true });
  const id = project.id;
  const stage2 = await prisma.projectStage.create({ data: { projectId: id, name: "S2", order: 2 } });
  const foreign = await mkProject(other.id, null, [], { stage: true });
  await mkTask(firm.id, id, staff.userId, "todo", stage!.id);
  const get = () => Payments.getProjectPayments(admin, id);
  const save = async (body: object, who = admin) => Payments.saveProjectPayments(who, id, { version: (await get()).money!.version, ...body });

  console.log("[2] Saving");
  await expectError(() => save({ fee: 100000, milestones: [] }, acc), says("Only an Admin can change the agreed fee", 403), "Accounts cannot agree the fee");
  const plan = [ms("Advance", 10000), ms("Concept", 20000.5, { stageId: stage!.id, expectedDate: "" }), ms("Completion", 69999.5, { stageId: stage2.id, expectedDate: addDays(today, -2) })];
  let p = await save({ fee: 100000, milestones: plan });
  check(p.payments.map((m) => m.status).join() === "ready,upcoming,upcoming" && p.payments[2].late && p.payments[1].amount === 20000.5, "Admin sets the fee and the schedule; the advance is ready today");
  check(p.money!.fee === 100000 && p.money!.history.length === 1 && p.money!.history[0].from === null, "the first fee is in the history without a reason");
  const stale = p.money!.version;
  const ids = p.payments.map((m) => m.id);
  const same = (fee = 100000) => p.payments.map((m) => ({ ...m, amount: fee === 100000 ? m.amount : (m.amount! * fee) / 100000 }));
  p = await save({ fee: 100000, milestones: same().reverse() }, acc);
  check(p.payments.map((m) => m.id).join() === [...ids].reverse().join(), "Accounts can change the division; the order is kept and so are the ids");
  await expectError(() => Payments.saveProjectPayments(admin, id, { fee: 100000, milestones: same(), version: stale }), says("Somebody else changed", 409), "an old page cannot overwrite it");
  await expectError(() => save({ fee: 120000, milestones: same(120000) }), says("Write why", 422), "changing the fee needs a reason");
  p = await save({ fee: 120000, reason: "One more floor", milestones: same(120000) });
  check(p.money!.history.length === 2 && p.money!.history[0].from === 100000 && p.money!.history[0].to === 120000 && p.money!.history[0].reason === "One more floor" && p.money!.history[0].by === "Admin A", "the change is kept with its reason");
  check((await prisma.project.findUniqueOrThrow({ where: { id } })).feeAgreed === 120000, "and the project has the new fee");
  await expectError(() => save({ fee: 120000, milestones: [ms("X", 120000, { stageId: foreign.stage!.id })] }), says("not part of this project", 422), "a stage of another project is refused");
  await expectError(() => save({ fee: 120000, milestones: [ms("X", 120000, { id: "nope" })] }), says("Payment not found", 404), "an unknown payment is refused");
  const logs = await prisma.activityLog.findMany({ where: { projectId: id } });
  check(logs.length === 3 && logs.every((l) => !/\d/.test(l.description)), "the activity log carries no amounts");

  console.log("[3] The fee in the project form");
  await expectError(() => updateProject(admin, id, { feeAgreed: 5 }), (e) => e.statusCode === 409 && e.message.includes("Payments tab"), "with a schedule the fee changes only there");
  await updateProject(admin, id, { feeAgreed: 120000, location: "Kochi" });
  check((await prisma.project.findUniqueOrThrow({ where: { id } })).location === "Kochi", "the form still saves when the fee is the same");
  await updateProject(tl, id, { feeAgreed: 5, location: "Aluva", paymentMilestones: { deleteMany: {} }, feeChanges: { create: [] } } as any);
  check((await get()).payments.length === 3 && (await get()).money!.fee === 120000, "a Team Lead can change neither the fee nor the payments through the project form");
  const free = (await mkProject(firm.id, tl.userId, [])).project.id;
  await updateProject(admin, free, { feeAgreed: 0 }); await updateProject(admin, free, { feeAgreed: 500 }); await updateProject(admin, free, { feeAgreed: 600.5 });
  const h = (await Payments.getProjectPayments(admin, free)).money!.history;
  check(h.length === 2 && h[0].from === 500 && h[0].to === 600.5, "without a schedule the form can change it, and the history has it too");

  console.log("[4] Who sees what");
  // Owner, 2026-12-15: payments are Admin + Accounts only; a Team Lead no longer sees the schedule (only "Waiting for payment" on a held stage).
  await expectError(() => Payments.getProjectPayments(tl, id), says("cannot see payments", 403), "the Team Lead of the project does not see its payments");
  await expectError(() => Payments.getProjectPayments(tl2, id), says("cannot see payments", 403), "nor does another Team Lead");
  await expectError(() => Payments.getProjectPayments(staff, id), says("cannot see payments", 403), "Staff do not");
  await expectError(() => Payments.getProjectPayments(stranger, id), says("Project not found", 404), "another firm does not");
  await expectError(() => save({ fee: 120000, milestones: same(120000) }, tl), says("Only an Admin or Accounts", 403), "a Team Lead cannot save");
  for (const who of [tl, staff]) await expectError(() => Payments.getPaymentsOverview(who), says("Only an Admin or Accounts", 403), `the Finance page is closed for ${who.role}`);
  check((await withAuthTx(stranger, (tx) => Promise.all([tx.paymentMilestone.count({ where: { projectId: id } }), tx.projectFeeChange.count({ where: { projectId: id } })]))).join() === "0,0", "the database hides both tables from another firm");
  await expectError(() => withAuthTx(admin, (tx) => tx.projectFeeChange.updateMany({ where: { projectId: id }, data: { reason: "x" } })), (e) => /permission denied/i.test(e.message), "the fee history cannot be rewritten");
  await expectError(() => prisma.paymentMilestone.create({ data: { firmId: firm.id, projectId: id, name: "x", order: 9, amount: 1, stageId: foreign.stage!.id, createdById: admin.userId } }), (e) => /PAYMENT_STAGE/.test(e.message), "the database refuses a stage of another project");
  await expectError(() => prisma.paymentMilestone.create({ data: { firmId: other.id, projectId: id, name: "x", order: 9, amount: 1, createdById: strangerUser.id } }), (e) => /PAYMENT_FIRM/.test(e.message), "and a payment of another firm's project");

  console.log("[5] Ready to bill");
  const alerts = async (who: typeof admin) => (await getAlertCentre(who)).alerts.filter((a) => a.rule === "payment_ready");
  check((await alerts(admin)).length === 1 && (await alerts(acc))[0]?.toMe && (await alerts(tl)).length === 0 && (await alerts(tl2)).length === 0 && (await alerts(staff)).length === 0, "the advance alerts Admin and Accounts, nobody else (Team Leads no longer, 2026-12-15)");
  await prisma.projectStage.update({ where: { id: stage!.id }, data: { status: "completed", actualEndDate: new Date() } });
  const two = await alerts(acc);
  check(two.length === 2 && two.some((a) => a.title === "Ready to bill: Concept" && a.detail.includes('"S1" is finished') && a.link?.projectId === id) && !JSON.stringify(two).includes("24000"), "a finished stage alerts too, without the amount");
  const o = await Payments.getPaymentsOverview(acc);
  check(o.ready.length === 2 && sumAmounts(o.ready.map((r) => r.amount)) === 36000.6 && o.soon.length === 1 && o.soon[0].late && o.projects.find((x) => x.id === free)?.payments === 0, "the Finance page lists what is ready, what is late and the project without a schedule");
  await deleteProjectStage(admin, stage2.id);
  check((await get()).payments[0].stageId === null && !(await get()).payments[0].needsPlan, "deleting a stage keeps its payment, which then goes by its date");
  await prisma.project.update({ where: { id }, data: { status: "completed" } });
  check((await get()).payments.every((m) => m.status === "ready") && (await save({ fee: 120000, milestones: (await get()).payments })).payments.length === 3, "a completed project: all ready, and the schedule can still be changed");
  await prisma.alertRule.create({ data: { firmId: firm.id, ruleKey: "payment_ready", enabled: false, severity: "update", sentTo: ["admin"] } as any }).catch(() => null);
  check((await alerts(admin)).length === 0, "the rule can be switched off");

  console.log("[6] Routes");
  const call = (fn: any, userId: string, body?: unknown) => fn(new NextRequest("http://x/api", { method: body ? "PUT" : "GET", headers: { "x-test-user-id": userId }, ...(body ? { body: JSON.stringify(body) } : {}) }), { params: Promise.resolve({ projectId: id }) });
  const ok = await call(ProjectRoute.GET, acc.userId);
  check(ok.status === 200 && "money" in (await ok.json()) && (await call(ProjectRoute.GET, tl.userId)).status === 403 && (await call(OverviewRoute.GET, staff.userId)).status === 403, "the routes pass the same rules");
  const bad = await call(ProjectRoute.PUT, admin.userId, { fee: 120000, milestones: [ms("A", 1)], version: "" });
  check(bad.status === 400 && (await bad.json()).error.includes("short"), "a wrong sum is explained to the person");
  await prisma.firm.update({ where: { id: firm.id }, data: { enabledFeatures: { set: ["PROJECTS", "ALERTS"] } } });
  invalidateFirmCaches(firm.id);
  check((await call(ProjectRoute.GET, admin.userId)).status === 403 && (await alerts(admin)).length === 0, "without the Finance module there are no payments and no alerts");
}

main().then(async () => { const f = summary("payments"); await prisma.$disconnect(); process.exit(f ? 1 : 0); }).catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
