/**
 * Payment hold (owner, 2026-12-15; migration 20261226_payment_release): a payment can hold back a stage until it is paid. Paid = marked by
 * Admin / Accounts, or receipts that settle its invoice. Payments are Admin + Accounts only; others only see "Waiting for payment".
 * WRITES test rows: test_ws_kit refuses anything but archos_remed* / archos_cr_test.
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkProject, mkTask, mkUser } from "./test_ws_kit";
import { parsePaymentAction, parseSchedule } from "./src/lib/payments";
import * as Payments from "./src/services/payment.service";
import { getProject } from "./src/services/project.service";
import { startTask } from "./src/services/task.service";
import { getTodayInTimezone } from "./src/lib/timezone";
import { addDays } from "./src/lib/staff-calendar";

const says = (text: string, code = 400) => (e: any) => (e?.statusCode ?? e?.status) === code && String(e.message).includes(text);
const today = getTodayInTimezone("Asia/Kolkata");

async function main() {
  console.log("[1] Rules");
  await expectError(async () => parseSchedule({ fee: 100, milestones: [{ name: "A", amount: 100, stageId: "s1", releasesStageId: "s1" }] }), says("cannot also hold that stage back"), "a payment cannot hold back the stage it is billed on");
  check(parseSchedule({ fee: 100, milestones: [{ name: "A", amount: 100, expectedDate: today, releasesStageId: "s2" }] }).milestones[0].releasesStageId === "s2", "a payment can name the stage it releases");
  await expectError(async () => parsePaymentAction({ action: "release_hold" }), says("The reason is required"), "releasing needs a reason");
  await expectError(async () => parsePaymentAction({ action: "mark_paid", on: "15-12-2026" }), says("", 400), "a bad paid date is refused");
  await expectError(async () => parsePaymentAction({ action: "delete" }), says("Unknown action"), "unknown actions are refused");

  const firm = await mkFirm({ attendance: false }), other = await mkFirm({ attendance: false });
  for (const x of [firm, other]) await prisma.firm.update({ where: { id: x.id }, data: { enabledFeatures: { push: ["FINANCE"] } } });
  const admin = ctxOf(await mkUser(firm.id, "admin")), acc = ctxOf(await mkUser(firm.id, "accounts")), tl = ctxOf(await mkUser(firm.id, "team_lead"));
  const staff = ctxOf(await mkUser(firm.id, "staff")), stranger = ctxOf(await mkUser(other.id, "admin"));
  const { project, stage } = await mkProject(firm.id, tl.userId, [staff.userId], { stage: true });
  const stage2 = await prisma.projectStage.create({ data: { projectId: project.id, name: "Working drawings", order: 2 } });
  const task2 = await mkTask(firm.id, project.id, staff.userId, "todo", stage2.id);
  const task1 = await mkTask(firm.id, project.id, staff.userId, "todo", stage!.id);
  const get = () => Payments.getProjectPayments(admin, project.id);
  const save = async (milestones: object[]) => Payments.saveProjectPayments(admin, project.id, { version: (await get()).money!.version, fee: 100000, milestones });

  console.log("[2] Who sees payments");
  await expectError(() => Payments.getProjectPayments(tl, project.id), says("You cannot see payments", 403), "the Team Lead of the project no longer sees its payments");
  await expectError(() => Payments.getProjectPayments(staff, project.id), says("You cannot see payments", 403), "Staff do not either");
  check((await Payments.getProjectPayments(acc, project.id)).payments !== undefined, "Accounts do");

  console.log("[3] Holding a stage");
  await expectError(async () => save([{ name: "Advance", amount: 100000, expectedDate: today, releasesStageId: (await prisma.projectStage.create({ data: { projectId: (await mkProject(firm.id, null, [], {})).project.id, name: "X", order: 1 } })).id }]), says("not part of this project", 422), "a stage of another project cannot be held");
  let p = await save([{ name: "Advance", amount: 30000, expectedDate: today, releasesStageId: stage2.id }, { name: "Rest", amount: 70000, stageId: stage2.id, expectedDate: "" }]);
  const adv = p.payments.find((x) => x.name === "Advance")!;
  check(adv.releasesStageName === "Working drawings" && adv.holding && !adv.paid, "the unpaid Advance holds back Working drawings");
  const tlView: any = await getProject(tl, project.id);
  check(tlView.stages.find((s: any) => s.id === stage2.id)?.waitingForPayment === true && tlView.stages.find((s: any) => s.id === stage!.id)?.waitingForPayment === false, "the Team Lead sees only 'Waiting for payment' on that stage");
  check(!JSON.stringify(tlView).includes("30000") && !JSON.stringify(tlView).includes("Advance"), "and no payment name or amount");
  await expectError(() => startTask(staff, task2.id), (e) => e?.code === "PAYMENT_HOLD" && /waiting for a client payment/.test(e.message), "Staff cannot start a task of the held stage");
  check(!(await prisma.taskWorkSession.findFirst({ where: { taskId: task2.id } })), "and no timer was opened");
  await startTask(staff, task1.id);
  check(!!(await prisma.taskWorkSession.findFirst({ where: { taskId: task1.id, endedAt: null } })), "a task of a stage that is not held starts as usual");
  await prisma.taskWorkSession.updateMany({ where: { taskId: task1.id, endedAt: null }, data: { endedAt: new Date(), durationSeconds: 1, endReason: "closed" } });

  console.log("[4] Marking paid");
  for (const who of [tl, staff]) await expectError(() => Payments.setPaymentState(who, project.id, adv.id, { action: "mark_paid", on: today }), says("Only an Admin or Accounts", 403), `${who.role} cannot mark a payment paid`);
  await expectError(() => Payments.setPaymentState(stranger, project.id, adv.id, { action: "mark_paid", on: today }), says("Payment not found", 404), "another firm cannot mark it paid");
  await expectError(() => Payments.setPaymentState(acc, project.id, adv.id, { action: "mark_paid", on: addDays(today, 1) }), says("cannot be in the future", 422), "a future paid day is refused");
  p = await Payments.setPaymentState(acc, project.id, adv.id, { action: "mark_paid", on: today, note: "NEFT 123" });
  const paidAdv = p.payments.find((x) => x.id === adv.id)!;
  check(paidAdv.paid && paidAdv.paidBy === "marked" && !paidAdv.holding && paidAdv.paidMark?.note === "NEFT 123", "Accounts mark it paid: paid, with the note, holding nothing");
  check(((await getProject(staff, project.id)) as any).stages.find((s: any) => s.id === stage2.id)?.waitingForPayment === false, "the stage is open for the team");
  await startTask(staff, task2.id);
  check(!!(await prisma.taskWorkSession.findFirst({ where: { taskId: task2.id, endedAt: null } })), "and its task can be started now");
  await prisma.taskWorkSession.updateMany({ where: { taskId: task2.id, endedAt: null }, data: { endedAt: new Date(), durationSeconds: 1, endReason: "closed" } });
  await expectError(() => save([{ name: "Advance", amount: 20000, expectedDate: today, releasesStageId: stage2.id }, { name: "Rest", amount: 80000, stageId: stage2.id, expectedDate: "" }].map((m, i) => ({ ...m, id: p.payments[i].id }))), says("is marked paid", 409), "a paid payment cannot change its amount");
  await expectError(() => Payments.setPaymentState(admin, project.id, adv.id, { action: "mark_paid", on: today }), says("already marked paid", 409), "it cannot be marked twice");
  const log = await prisma.activityLog.findFirst({ where: { projectId: project.id, description: { contains: "marked paid" } } });
  check(!!log && !/\d{4,}/.test(log.description.replace(/NEFT 123/, "")), "the activity log records it without an amount");

  console.log("[5] Undo and release");
  await expectError(() => Payments.setPaymentState(acc, project.id, adv.id, { action: "unmark_paid" }), says("The reason is required"), "undo needs a reason");
  p = await Payments.setPaymentState(acc, project.id, adv.id, { action: "unmark_paid", reason: "cheque bounced" });
  check(p.payments.find((x) => x.id === adv.id)!.holding, "after undo the stage is held again");
  await expectError(() => Payments.setPaymentState(acc, project.id, adv.id, { action: "release_hold", reason: "x" }), says("Only an Admin can release", 403), "Accounts cannot release a stage before payment");
  p = await Payments.setPaymentState(admin, project.id, adv.id, { action: "release_hold", reason: "client promised to pay on Friday" });
  const rel = p.payments.find((x) => x.id === adv.id)!;
  check(!rel.paid && !rel.holding && rel.holdRelease?.reason === "client promised to pay on Friday", "an Admin releases it: still unpaid, no longer holding");
  await startTask(staff, task2.id);
  check(!!(await prisma.taskWorkSession.findFirst({ where: { taskId: task2.id, endedAt: null } })), "work can start after the release");
  await prisma.taskWorkSession.updateMany({ where: { taskId: task2.id, endedAt: null }, data: { endedAt: new Date(), durationSeconds: 1, endReason: "closed" } });

  console.log("[6] Database guard");
  const foreignStage = await prisma.projectStage.create({ data: { projectId: (await mkProject(firm.id, null, [], {})).project.id, name: "Y", order: 1 } });
  let refused = false; try { await prisma.paymentMilestone.update({ where: { id: adv.id }, data: { releasesStageId: foreignStage.id } }); } catch (e: any) { refused = /released stage must belong to the same project/.test(String(e.message)); }
  check(refused, "the database refuses a released stage from another project");

  summary("payment hold");
}
main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
