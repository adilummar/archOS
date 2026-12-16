process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Expenses, consultant payments, fixed costs and project profit (docs/FIRM_BUSINESS_PLAN.md step 5, migration 20261230): rules, entering and
 * approving, the lock in the database, charging the client on an invoice (once), project costs and profit (Admin only), the firm's month,
 * who may see what, firm isolation, deleting a project or a firm, and the routes.
 * WRITES test rows: test_ws_kit refuses anything but archos_remed* / archos_cr_test.
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, mkProject, mkTask, asRole, uid, deleteFirmNow } from "./test_ws_kit";
import { NextRequest } from "next/server";
import { isGstin } from "./src/lib/billing";
import { parseExpense, parseFirmCost, profitOf, staffCosts, sumMoney } from "./src/lib/expenses";
import * as X from "./src/services/expense.service";
import * as Inv from "./src/services/invoice.service";
import { deleteProject } from "./src/services/project.service";
import { FIRM_TABLES } from "./src/services/firm-data";
import { getTodayInTimezone } from "./src/lib/timezone";
import { addDays } from "./src/lib/staff-calendar";
import * as ListRoute from "./src/app/api/v1/expenses/route";
import * as ActionRoute from "./src/app/api/v1/expenses/[expenseId]/[action]/route";
import * as CostsRoute from "./src/app/api/v1/projects/[projectId]/costs/route";

type Err = { statusCode?: number; message?: string; meta?: unknown };
const says = (text: string, code = 400) => (e: Err) => e?.statusCode === code && !!e.message?.includes(text);
const dbSays = (marker: string) => (e: Err) => new RegExp(marker).test(`${e?.message ?? ""} ${JSON.stringify(e?.meta ?? {})}`);
const today = getTodayInTimezone("Asia/Kolkata");
const month = today.slice(0, 7);
const gstin = (() => { for (const c of "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ") { const g = `32ABCDE1234F1Z${c}`; if (isGstin(g)) return g; } throw new Error("no gstin"); })();
const actor = { id: "test-admin", email: "tester@platform.local", ip: "10.0.0.1" };

async function main() {
  console.log("[1] Rules");
  const e1 = parseExpense({ projectId: "p", category: "travel", spentOn: today, amount: "1,250.505", note: " cab ", chargeToClient: true, reimburse: false }, today, "staff");
  check(e1.amount === 1250.51 && e1.note === "cab" && e1.chargeToClient && e1.reimburse, "an amount is read with commas and rounded to paise; Staff always get paid back");
  check(parseExpense({ category: "food", spentOn: today, amount: 10, reimburse: false }, today, "accounts").reimburse === false, "Admin and Accounts may record what the firm paid directly");
  for (const [body, name] of [
    [{ category: "travel", spentOn: addDays(today, 1), amount: 1 }, "a day in the future"], [{ category: "taxi", spentOn: today, amount: 1 }, "an unknown type"],
    [{ category: "travel", spentOn: today, amount: 0 }, "an amount of 0"], [{ category: "travel", spentOn: today, amount: 1, chargeToClient: true }, "charging the client without a project"],
    [{ category: "travel", spentOn: "2026-02-30", amount: 1 }, "a day that does not exist"], [{ category: "travel", spentOn: today, amount: 1, note: "x".repeat(301) }, "a note over 300 characters"],
  ] as const) await expectError(async () => parseExpense(body, today, "staff"), (x: Err) => x?.statusCode === 422, `an expense refuses ${name}`);
  await expectError(async () => parseFirmCost({ month: "2026-13", category: "rent", amount: 1 }), (x: Err) => x?.statusCode === 422, "a fixed cost needs a real month");
  check(sumMoney([0.1, 0.2]) === 0.3 && profitOf(1000, [250, 150]).profit === 600 && profitOf(1000, [250, 150]).margin === 60 && profitOf(0, [5]).margin === null, "money adds in paise; profit and its share of the income");
  const sc = staffCosts([{ userId: "a", name: "A", seconds: 5400, rate: 400 }, { userId: "b", name: "B", seconds: 0, rate: 900 }, { userId: "c", name: "C", seconds: 3600, rate: 0 }]);
  check(sc.length === 2 && sc[0].hours === 1.5 && sc[0].cost === 600 && sc[1].cost === 0, "staff cost is hours x rate; nobody without hours is listed");

  console.log("[2] Setting up a firm");
  const firm = await mkFirm(), other = await mkFirm();
  for (const x of [firm, other]) await prisma.firm.update({ where: { id: x.id }, data: { enabledFeatures: { push: ["FINANCE"] } } });
  const [admin, tl, staff, acc] = [await mkUser(firm.id, "admin", "Admin A"), await mkUser(firm.id, "team_lead", "Lead L"), await mkUser(firm.id, "staff", "Staff S"), await mkUser(firm.id, "accounts", "Acc A")].map(ctxOf);
  const stranger = ctxOf(await mkUser(other.id, "admin"));
  const { project } = await mkProject(firm.id, tl.userId, [staff.userId]);
  const { project: elsewhere } = await mkProject(firm.id, null, []);
  const foreign = (await mkProject(other.id, null, [])).project;

  console.log("[3] Entering expenses");
  const sx = await X.createExpense(staff, { projectId: project.id, category: "site_visit", spentOn: today, amount: 1200, note: "Cab to site", chargeToClient: true });
  check(sx.status === "submitted" && sx.userName === "Staff S" && sx.canEdit && !sx.canReview && sx.reimburse, "Staff enter their own expense: it waits for approval");
  await expectError(() => X.createExpense(staff, { projectId: elsewhere.id, category: "travel", spentOn: today, amount: 10 }), says("one of your projects", 422), "only on a project they are on");
  await expectError(() => X.createExpense(staff, { projectId: foreign.id, category: "travel", spentOn: today, amount: 10 }), says("one of your projects", 422), "never on another firm's project");
  const office = await X.createExpense(staff, { category: "printing", spentOn: today, amount: 300 });
  const tlx = await X.createExpense(tl, { projectId: project.id, category: "travel", spentOn: today, amount: 800, chargeToClient: true });
  const ax = await X.createExpense(admin, { projectId: elsewhere.id, category: "materials", spentOn: today, amount: 5000, reimburse: false });
  check(ax.status === "approved" && !ax.reimburse && ax.reviewedBy === "Admin A", "an Admin's own expense is approved when entered");
  const accx = await X.createExpense(acc, { category: "food", spentOn: today, amount: 450 });
  check(accx.status === "submitted", "Accounts' own expense waits for somebody else");
  let sl = await X.listExpenses(staff);
  check(sl.mine.length === 2 && sl.all === undefined && sl.toApprove === undefined && !sl.canManage && sl.projects.map((p) => p.id).join() === project.id,
    "Staff see only their own expenses and their own projects");
  const al = await X.listExpenses(acc);
  check(al.canManage && al.all!.length === 5 && al.toApprove!.map((e) => e.id).sort().join() === [sx.id, office.id, tlx.id].sort().join() && al.projects.length >= 2,
    "Accounts see all, and what waits for them (never their own)");
  check((await X.listExpenses(stranger)).all!.length === 0, "another firm sees none");
  const changed = await X.updateExpense(staff, office.id, { category: "printing", spentOn: today, amount: 350, note: "A1 prints" });
  check(changed.amount === 350 && changed.status === "submitted", "the owner can change a waiting expense");
  await expectError(() => X.updateExpense(staff, tlx.id, { category: "travel", spentOn: today, amount: 1 }), says("not found", 404), "but not somebody else's");
  await expectError(() => X.updateExpense(acc, tlx.id, { category: "travel", spentOn: today, amount: 1 }), says("Only the person who spent it", 403), "Accounts cannot change somebody's expense either");
  const gone = await X.createExpense(staff, { category: "food", spentOn: today, amount: 99 });
  await X.deleteExpense(staff, gone.id);
  check(!(await prisma.expense.findUnique({ where: { id: gone.id } })), "a waiting expense can be deleted by its owner");

  console.log("[4] Approving, rejecting, paying back and the lock");
  await expectError(() => X.reviewExpense(staff, tlx.id, { approve: true }), says("Only an Admin or Accounts", 403), "Staff cannot approve");
  await expectError(() => X.reviewExpense(tl, sx.id, { approve: true }), says("Only an Admin or Accounts", 403), "nor can a Team Lead");
  await expectError(() => X.reviewExpense(acc, accx.id, { approve: true }), says("Somebody else approves", 403), "nobody approves their own");
  await expectError(() => X.reviewExpense(admin, office.id, { approve: false }), (e: Err) => e?.statusCode === 422, "a rejection needs a reason");
  const ok1 = await X.reviewExpense(acc, sx.id, { approve: true });
  check(ok1.status === "approved" && ok1.reviewedBy === "Acc A" && ok1.canPayBack, "Accounts approve it; it is now to pay back");
  await X.reviewExpense(admin, tlx.id, { approve: true });
  await X.reviewExpense(admin, accx.id, { approve: true });
  const rej = await X.reviewExpense(admin, office.id, { approve: false, reason: "No bill" });
  check(rej.status === "rejected" && rej.rejectReason === "No bill", "a rejected expense keeps the reason");
  await expectError(() => X.reviewExpense(admin, office.id, { approve: true }), says("was rejected", 409), "a rejected one is not approved until it is sent again");
  const again = await X.updateExpense(staff, office.id, { category: "printing", spentOn: today, amount: 350, note: "Bill found" });
  check(again.status === "submitted" && again.rejectReason === "", "changing it sends it for approval again");
  await expectError(() => X.updateExpense(staff, sx.id, { category: "travel", spentOn: today, amount: 1 }), says("approved expense cannot change", 409), "an approved expense cannot change");
  await expectError(() => X.deleteExpense(staff, sx.id), says("stays in the records", 409), "or be deleted");
  await expectError(() => prisma.expense.update({ where: { id: sx.id }, data: { amount: 1 } }), dbSays("EXPENSE_LOCKED"), "the database refuses a change to an approved expense");
  await expectError(() => prisma.expense.delete({ where: { id: sx.id } }), dbSays("EXPENSE_LOCKED"), "and its deletion");
  await expectError(() => prisma.expense.update({ where: { id: sx.id }, data: { status: "submitted" } }), dbSays("EXPENSE_LOCKED"), "and taking the approval back");
  await expectError(() => prisma.expense.update({ where: { id: office.id }, data: { userId: tl.userId } }), dbSays("EXPENSE_IMMUTABLE_FIELD"), "an expense stays with its person");
  await expectError(() => prisma.expense.create({ data: { firmId: firm.id, userId: staff.userId, projectId: foreign.id, category: "travel", spentOn: today, amount: 1 } }), dbSays("EXPENSE_FIRM"), "the database refuses another firm's project");
  await expectError(() => prisma.expense.create({ data: { firmId: firm.id, userId: staff.userId, category: "travel", spentOn: today, amount: 1, chargeToClient: true } }), dbSays("Expense_check"), "and charging the client without a project");
  await expectError(() => X.payBackExpense(staff, sx.id, { paidBackOn: today }), says("Only an Admin or Accounts", 403), "Staff cannot mark it paid back");
  await expectError(() => X.payBackExpense(acc, office.id, { paidBackOn: today }), says("Approve the expense first", 409), "only an approved expense is paid back");
  await expectError(() => X.payBackExpense(acc, ax.id, { paidBackOn: today }), says("nothing to pay back", 409), "nor one the firm paid directly");
  await expectError(() => X.payBackExpense(acc, sx.id, { paidBackOn: addDays(today, 1) }), (e: Err) => e?.statusCode === 422, "not paid back in the future");
  const pb = await X.payBackExpense(acc, sx.id, { paidBackOn: today, note: "UPI" });
  check(pb.paidBack?.on === today && pb.paidBack.by === "Acc A" && pb.paidBack.note === "UPI" && !pb.canPayBack, "Accounts mark it paid back");
  await expectError(() => X.payBackExpense(admin, sx.id, { paidBackOn: today }), says("already paid back", 409), "once");
  await expectError(() => prisma.expense.update({ where: { id: sx.id }, data: { paidBackOn: "2026-01-01" } }), dbSays("EXPENSE_LOCKED"), "the database keeps the paid-back day too");
  sl = await X.listExpenses(staff);
  check(!JSON.stringify(sl).includes("Lead L") && sl.mine.find((e) => e.id === sx.id)?.paidBack?.on === today, "Staff see their own was paid back, nothing of others");

  console.log("[5] Charging the client on an invoice");
  await prisma.firm.update({ where: { id: firm.id }, data: { legalName: "Test Studio LLP", registeredAddress: "2 Street, Kochi", stateCode: "32", gstin, pan: gstin.slice(2, 12) } });
  await Inv.saveInvoiceSettings(admin, { prefix: "EXP", sacCode: "998321", gstRate: 18, dueDays: 10, paymentNote: "" });
  let d = await Inv.createDraft(acc, { projectId: project.id, milestoneIds: [] });
  check(d.availableExpenses.map((e) => e.id).sort().join() === [sx.id, tlx.id].sort().join() && d.availableExpenses.find((e) => e.id === sx.id)?.label.startsWith("Site visit, ") && d.availableExpenses.find((e) => e.id === sx.id)?.label.endsWith(": Cab to site"),
    "a draft offers the project's approved expenses to charge, with a readable line");
  const body = (lines: unknown[]) => ({ version: d.version, invoiceDate: today, dueDate: addDays(today, 10), notes: "", buyer: d.buyer, lines });
  d = await Inv.saveDraft(acc, d.id, body([{ expenseId: sx.id, description: "Site visit expenses", amount: 1 }, { description: "Design fee", amount: 50000 }]));
  check(d.lines[0].expenseId === sx.id && d.lines[0].amount === 1200 && d.totals.taxable === 51200 && d.availableExpenses.some((e) => e.id === sx.id), "an expense line carries the expense's amount whatever the request says");
  await expectError(() => Inv.saveDraft(acc, d.id, body([{ expenseId: office.id, description: "x" }])), says("not an approved expense of this project", 409), "an expense that is not approved is refused");
  await expectError(() => Inv.saveDraft(acc, d.id, body([{ expenseId: sx.id, description: "a" }, { expenseId: sx.id, description: "b" }])), (e: Err) => !!e?.message?.includes("An expense can be on the invoice only once"), "an expense goes on the invoice once");
  let d2 = await Inv.createDraft(admin, { projectId: project.id, milestoneIds: [] });
  check(!d2.availableExpenses.some((e) => e.id === sx.id), "a second draft does not offer an expense already on a draft");
  await expectError(() => Inv.saveDraft(admin, d2.id, { version: d2.version, invoiceDate: today, dueDate: addDays(today, 10), notes: "", buyer: d2.buyer, lines: [{ expenseId: sx.id, description: "x" }] }), says("already on another invoice", 409), "and refuses it");
  await expectError(() => prisma.invoiceLine.create({ data: { firmId: firm.id, invoiceId: d2.id, expenseId: sx.id, description: "x", amount: 1, order: 0 } }), dbSays("INVOICE_EXPENSE_TAKEN"), "the database refuses it too");
  await expectError(() => prisma.invoiceLine.create({ data: { firmId: firm.id, invoiceId: d2.id, expenseId: ax.id, description: "x", amount: 1, order: 0 } }), dbSays("INVOICE_EXPENSE"), "and an expense of another project or not to be charged");
  const issued = await Inv.issueInvoice(acc, d.id, { version: d.version });
  check(issued.status === "issued" && issued.lines[0].expenseId === sx.id, "the invoice is issued with the expense on it");
  const billedRow = (await X.listExpenses(acc)).all!.find((e) => e.id === sx.id)!;
  check(billedRow.invoice?.status === "issued" && billedRow.invoice.number === issued.number, "the expense shows the invoice it was charged on");
  d2 = await Inv.saveDraft(admin, d2.id, { version: d2.version, invoiceDate: today, dueDate: addDays(today, 10), notes: "", buyer: d2.buyer, lines: [{ expenseId: tlx.id, description: "Travel" }] });
  const second = await Inv.issueInvoice(admin, d2.id, { version: d2.version });
  check((await Inv.createDraft(acc, { projectId: project.id, milestoneIds: [] }).then(async (x) => { await Inv.deleteDraft(acc, x.id); return x.availableExpenses.length; })) === 0, "charged expenses are offered no more");
  await Inv.cancelInvoice(admin, second.id, { reason: "Wrong client" });
  const d3 = await Inv.createDraft(acc, { projectId: project.id, milestoneIds: [] });
  check(d3.availableExpenses.map((e) => e.id).join() === tlx.id, "cancelling the invoice frees its expense to charge again");
  await Inv.deleteDraft(acc, d3.id);

  console.log("[6] A project's costs and profit");
  await expectError(() => X.getProjectCosts(tl, project.id), says("Only an Admin or Accounts", 403), "a Team Lead cannot see a project's costs");
  await expectError(() => X.getProjectCosts(stranger, project.id), says("Project not found", 404), "nor another firm");
  const contractor = await prisma.projectContractor.create({ data: { firmId: firm.id, projectId: project.id, name: "Struct Co", discipline: "structural" } });
  const otherContractor = await prisma.projectContractor.create({ data: { firmId: firm.id, projectId: elsewhere.id, name: "MEP Co", discipline: "mep" } });
  await expectError(() => X.addConsultantPayment(tl, project.id, { payee: "x", paidOn: today, amount: 1 }), says("Only an Admin or Accounts", 403), "a Team Lead cannot record consultant payments");
  await expectError(() => X.addConsultantPayment(acc, project.id, { contractorId: otherContractor.id, payee: "MEP Co", paidOn: today, amount: 1 }), says("this project's consultants", 422), "the consultant must be of this project");
  await expectError(() => X.addConsultantPayment(acc, project.id, { payee: " ", paidOn: today, amount: 1 }), (e: Err) => e?.statusCode === 422, "it needs who was paid");
  await X.addConsultantPayment(acc, project.id, { contractorId: contractor.id, payee: "Struct Co", paidOn: today, amount: 20000, note: "First part" });
  const tmp = await X.addConsultantPayment(acc, project.id, { payee: "Someone", paidOn: today, amount: 5 }).then(() => prisma.consultantPayment.findFirstOrThrow({ where: { payee: "Someone" } }));
  await expectError(() => X.deleteConsultantPayment(stranger, project.id, tmp.id), says("not found", 404), "another firm cannot remove one");
  await X.deleteConsultantPayment(acc, project.id, tmp.id);
  const task = await mkTask(firm.id, project.id, staff.userId);
  const start = new Date(Date.now() - 5 * 3600_000);
  for (const [userId, secs] of [[staff.userId, 7200], [tl.userId, 3600]] as const) {
    await prisma.taskWorkSession.create({ data: { id: uid("ws"), firmId: firm.id, taskId: task.id, userId, startedById: userId, startEvent: "start", startedAt: start, endedAt: new Date(start.getTime() + secs * 1000), durationSeconds: secs, fromStatus: "todo" } });
  }
  await prisma.user.update({ where: { id: staff.userId }, data: { costRatePerHour: 500 } });
  await prisma.project.update({ where: { id: project.id }, data: { feeAgreed: 200000 } });
  const ca = await X.getProjectCosts(acc, project.id);
  check(ca.profit === undefined && !JSON.stringify(ca).includes("costRate") && ca.expensesApproved === 2000 && ca.consultantTotal === 20000 && ca.consultants[0].by === "Acc A" && ca.contractors.length === 1,
    "Accounts see the expenses (1,200 + 800) and consultant payments, never staff cost or profit");
  const cp = (await X.getProjectCosts(admin, project.id)).profit!;
  check(cp.billed === 51200 && cp.fee === 200000 && cp.staff.length === 2 && cp.staffCost === 1000 && cp.noRate.join() === "Lead L",
    "the Admin sees billed without GST (the cancelled invoice left out), and staff time at today's rates; somebody without a rate is flagged");
  check(cp.onBilled.costs === 23000 && cp.onBilled.profit === 28200 && cp.onFee?.profit === 177000, "profit on what was billed and on the fee");
  await prisma.user.update({ where: { id: staff.userId }, data: { costRatePerHour: 800 } });
  check((await X.getProjectCosts(admin, project.id)).profit!.staffCost === 1600, "a new rate counts for all hours (today's rate, as decided)");

  console.log("[7] The firm's month");
  await expectError(() => X.addFirmCost(tl, { month, category: "rent", amount: 1 }), says("Only an Admin or Accounts", 403), "a Team Lead cannot record fixed costs");
  await X.addFirmCost(acc, { month, category: "rent", amount: 40000, note: "Office" });
  await X.addFirmCost(admin, { month, category: "software", amount: 6000 });
  const fm = await X.getFirmMonth(acc, month);
  check(fm.fixed === 46000 && fm.costs.length === 2 && fm.billed === 51200 && fm.consultants === 20000 && fm.expenses === sumMoney([1200, 800, 5000, 450]) && fm.net === 51200 - sumMoney([7450, 20000, 46000]),
    "the month shows billed, approved expenses, consultants and fixed costs");
  check((await X.getFirmMonth(acc, "2001-01")).fixed === 0 && (await X.getFirmMonth(stranger, month)).fixed === 0, "another month, or another firm, has none of it");
  await expectError(() => X.getFirmMonth(acc, "2026-1"), (e: Err) => e?.statusCode === 422, "a bad month is refused");
  await expectError(() => X.deleteFirmCost(stranger, fm.costs[0].id), says("not found", 404), "another firm cannot remove a cost");

  console.log("[8] Isolation, deleting a project, the firm's data");
  const roles = (await prisma.$queryRawUnsafe<Array<{ r: string }>>(`SELECT rolname AS r FROM pg_roles WHERE rolname IN ('archos_app_role','archos_runtime')`)).map((x) => x.r);
  for (const role of roles) {
    for (const t of ["Expense", "ConsultantPayment", "FirmCost"]) {
      check((await asRole(role, other.id, (tx) => tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "${t}" WHERE "firmId" = '${firm.id}'`)) as Array<{ n: number }>)[0].n === 0, `${role} sees no ${t} of another firm`);
    }
    await expectError(() => asRole(role, firm.id, (tx) => tx.$executeRawUnsafe(`UPDATE "Expense" SET "amount" = 1 WHERE "status" = 'approved'`)), dbSays("EXPENSE_LOCKED"), `${role} cannot change an approved expense either`);
  }
  await expectError(() => deleteProject(admin, elsewhere.id), (e: Err) => /approved expenses/.test(e?.message ?? ""), "a project with approved expenses cannot be deleted");
  const { project: small } = await mkProject(firm.id, tl.userId, [staff.userId]);
  const waiting = await X.createExpense(staff, { projectId: small.id, category: "travel", spentOn: today, amount: 10 });
  await deleteProject(admin, small.id);
  check(!(await prisma.expense.findUnique({ where: { id: waiting.id } })), "a project with only waiting expenses is deleted with them");
  const fi = (t: string) => FIRM_TABLES.findIndex((x) => x.table === t);
  check(fi("InvoiceLine") < fi("Expense") && fi("Expense") < fi("Project") && fi("Expense") < fi("User") && fi("ConsultantPayment") < fi("ProjectContractor") && fi("FirmCost") < fi("User"),
    "the new tables are in the firm's data download, in a delete order the keys allow");

  console.log("[9] Routes");
  const get = (userId: string) => ListRoute.GET(new NextRequest("http://x/api/v1/expenses", { headers: { "x-test-user-id": userId } }), { params: Promise.resolve({}) });
  const sr = await get(staff.userId);
  const sj = await sr.json();
  check(sr.status === 200 && sj.all === undefined && sj.mine.length >= 1, "Staff open the expenses route and get only their own");
  const post = (userId: string, action: string) => ActionRoute.POST(new NextRequest(`http://x/api/v1/expenses/${office.id}/${action}`, { method: "POST", body: JSON.stringify({ approve: true }), headers: { "x-test-user-id": userId } }), { params: Promise.resolve({ expenseId: office.id, action }) });
  check((await post(staff.userId, "review")).status === 403 && (await post(acc.userId, "nonsense")).status === 404 && (await post(acc.userId, "review")).status === 200, "the action route passes the same rules");
  const costs = (userId: string) => CostsRoute.GET(new NextRequest(`http://x/api/v1/projects/${project.id}/costs`, { headers: { "x-test-user-id": userId } }), { params: Promise.resolve({ projectId: project.id }) });
  check((await costs(tl.userId)).status === 403 && (await costs(acc.userId)).status === 200, "the costs route is for Admin and Accounts");
  const noFin = await mkFirm();
  const noFinStaff = await mkUser(noFin.id, "staff");
  check((await get(noFinStaff.id)).status === 403, "a firm without the Finance module has no expenses");

  console.log("[10] Deleting a firm for good");
  const sAdmin = ctxOf(await mkUser(other.id, "admin", "Other Admin"));
  const oStaff = ctxOf(await mkUser(other.id, "staff"));
  await prisma.projectStaff.create({ data: { projectId: foreign.id, userId: oStaff.userId, status: "active" } });
  const oc = await prisma.projectContractor.create({ data: { firmId: other.id, projectId: foreign.id, name: "C", discipline: "civil" } });
  const ox = await X.createExpense(oStaff, { projectId: foreign.id, category: "travel", spentOn: today, amount: 100, chargeToClient: true });
  await X.reviewExpense(sAdmin, ox.id, { approve: true });
  await X.payBackExpense(sAdmin, ox.id, { paidBackOn: today });
  await X.addConsultantPayment(sAdmin, foreign.id, { contractorId: oc.id, payee: "C", paidOn: today, amount: 100 });
  await X.addFirmCost(sAdmin, { month, category: "rent", amount: 100 });
  await deleteFirmNow(actor, other.id);
  const left = await Promise.all([prisma.expense.count({ where: { firmId: other.id } }), prisma.consultantPayment.count({ where: { firmId: other.id } }), prisma.firmCost.count({ where: { firmId: other.id } })]);
  check(left.join() === "0,0,0", "a firm's permanent delete removes its approved expenses, consultant payments and fixed costs");
}

main().then(async () => { const f = summary("expenses"); await prisma.$disconnect(); process.exit(f ? 1 : 0); }).catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
