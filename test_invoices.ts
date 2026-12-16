process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * The firm's invoices (docs/FIRM_BUSINESS_PLAN.md step 3a, migration 20261223): rules, settings, drafts, numbers, the lock, cancelling, the
 * payment schedule, who may do what, firm isolation and the routes. WRITES test rows: test_ws_kit refuses anything but archos_remed* / archos_cr_test.
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkProject, mkUser } from "./test_ws_kit";
import { NextRequest } from "next/server";
import { financialYear, invoiceNumber, isGstin } from "./src/lib/billing";
import { dateProblem, invoiceTotals, parseDraft, parseInvoiceSettings, sellerProblems, suggestPrefix } from "./src/lib/invoices";
import * as Inv from "./src/services/invoice.service";
import * as Payments from "./src/services/payment.service";
import { deleteProject } from "./src/services/project.service";
import { deleteClient } from "./src/services/client.service";
import { getAlertCentre } from "./src/services/alert.service";
import { withAuthTx } from "./src/lib/db-tx";
import { getTodayInTimezone } from "./src/lib/timezone";
import { addDays } from "./src/lib/staff-calendar";
import { invalidateFirmCaches } from "./src/lib/tenant-cache";
import * as ListRoute from "./src/app/api/v1/invoices/route";
import * as OneRoute from "./src/app/api/v1/invoices/[invoiceId]/route";

type Err = { statusCode?: number; message?: string; meta?: unknown };
const says = (text: string, code = 400) => (e: Err) => e?.statusCode === code && !!e.message?.includes(text);
const dbSays = (marker: string) => (e: Err) => new RegExp(marker).test(`${e?.message ?? ""} ${JSON.stringify(e?.meta ?? {})}`);
const today = getTodayInTimezone("Asia/Kolkata");
const fy = (() => { const [y, m] = today.split("-").map(Number); const s = m >= 4 ? y : y - 1; return `${String(s % 100).padStart(2, "0")}-${String((s + 1) % 100).padStart(2, "0")}`; })();
/** A GSTIN with a correct check character, for state 32 (Kerala). */
const gstin = (() => { for (const c of "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ") { const g = `32ABCDE1234F1Z${c}`; if (isGstin(g)) return g; } throw new Error("no gstin"); })();
const otherStateGstin = (() => { for (const c of "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ") { const g = `29PQRST6789K1Z${c}`; if (isGstin(g)) return g; } throw new Error("no gstin"); })();

async function main() {
  console.log("[1] Rules");
  check(suggestPrefix("Chandra Design Associates") === "CDA" && suggestPrefix("The Studio Pvt Ltd") === "STUD" && suggestPrefix("Zplus") === "ZPLU" && suggestPrefix("") === "INV", "a prefix is suggested from the firm's name");
  check(invoiceNumber("CDA", 2026, 1) === "CDA/26-27/0001" && invoiceNumber("ABCDE", 2026, 12).length <= 16, "numbers look like CDA/26-27/0001 and stay within 16 characters");
  const seller = { gstin, stateCode: "32", gstRate: 18 };
  const local = invoiceTotals([10000, 5000.5], seller, "32"), away = invoiceTotals([10000], seller, "29"), none = invoiceTotals([10000], { ...seller, gstin: "" }, "29");
  check(local.taxable === 15000.5 && local.cgst === 1350.05 && local.sgst === 1350.05 && local.igst === 0 && local.total === 17700.6, "same state: CGST + SGST on the sum");
  check(away.igst === 1800 && away.cgst === 0 && away.total === 11800, "another state: IGST");
  check(none.total === 10000 && none.gstRate === 0, "without a GSTIN: no tax");
  check(invoiceTotals([100], seller, "").cgst === 9, "an unknown client state counts as the firm's own");
  check(dateProblem(addDays(today, 1), today, null).includes("future") && dateProblem("2026-04-02", today, "2026-04-03").includes("before your last invoice") && !dateProblem(today, today, today), "the date may not be in the future or before the last invoice");
  check(sellerProblems({ legalName: "", address: "", stateCode: "", gstin: "", prefix: "", sacCode: "" }).length === 2 && sellerProblems({ legalName: "A", address: "B", stateCode: "32", gstin, prefix: "A", sacCode: "" })[0].includes("SAC"), "what is missing before the first invoice is listed");
  for (const [body, text, name] of [
    [{ prefix: "TOOLONG", gstRate: 18, dueDays: 15 }, "too long", "a long prefix"],
    [{ prefix: "A/B", gstRate: 18, dueDays: 15 }, "up to 5 letters", "a prefix with signs"],
    [{ prefix: "A", sacCode: "12", gstRate: 18, dueDays: 15 }, "4 to 8 digits", "a short SAC code"],
    [{ prefix: "A", gstRate: 60, dueDays: 15 }, "0 to 50", "a GST rate above 50"],
    [{ prefix: "A", gstRate: 18, dueDays: 1.5 }, "0 to 365", "days that are not whole"],
  ] as const) await expectError(async () => parseInvoiceSettings(body), says(text), `settings refuse ${name}`);
  const draft = (x: object = {}) => ({ invoiceDate: today, dueDate: today, buyer: { name: "Client" }, lines: [{ description: "Fee", amount: 100 }], ...x });
  for (const [body, text, name] of [
    [draft({ dueDate: addDays(today, -1) }), "due date cannot be before", "a due date before the invoice date"],
    [draft({ lines: [] }), "at least one line", "no lines"],
    [draft({ lines: [{ description: "x", amount: 0 }] }), "Enter an amount", "an empty free line"],
    [draft({ lines: [{ milestoneId: "m", description: "a" }, { milestoneId: "m", description: "b" }] }), "only once", "the same payment twice"],
    [draft({ buyer: { name: "C", gstin: "32ABCDE1234F1ZZ" } }), "not valid", "a mistyped GSTIN"],
    [draft({ buyer: { name: "C", gstin, stateCode: "29" } }), "does not match the GSTIN", "a state that does not match the GSTIN"],
  ] as const) await expectError(async () => parseDraft(body), says(text), `a draft refuses ${name}`);
  check(parseDraft(draft({ buyer: { name: "C", gstin: otherStateGstin.toLowerCase() } })).buyer.stateCode === "29", "the client's state follows the GSTIN");

  console.log("[2] Settings");
  const firm = await mkFirm(), other = await mkFirm();
  for (const x of [firm, other]) await prisma.firm.update({ where: { id: x.id }, data: { enabledFeatures: { push: ["FINANCE", "ALERTS", "CRM"] } } });
  const users = { admin: await mkUser(firm.id, "admin", "Admin A"), lead: await mkUser(firm.id, "team_lead"), staff: await mkUser(firm.id, "staff"), acc: await mkUser(firm.id, "accounts", "Acc A") };
  const [admin, tl, staff, acc] = [users.admin, users.lead, users.staff, users.acc].map(ctxOf);
  const stranger = ctxOf(await mkUser(other.id, "admin"));
  const client = await prisma.client.create({ data: { firmId: firm.id, name: "Mr Client", company: "Client Co", email: "", address: "1 Road, Bengaluru", gstin: otherStateGstin, stateCode: "29" } });
  const { project } = await mkProject(firm.id, tl.userId, [staff.userId], { stage: true });
  const id = project.id;
  await prisma.project.update({ where: { id }, data: { clientId: client.id } });
  const ver = async () => (await Payments.getProjectPayments(admin, id)).money!.version;
  let p = await Payments.saveProjectPayments(admin, id, { version: await ver(), fee: 100000, milestones: [{ name: "Advance", amount: 20000, expectedDate: today }, { name: "Concept", amount: 30000, expectedDate: today }, { name: "Final", amount: 50000, expectedDate: addDays(today, 30) }] });
  const [adv, con, fin] = p.payments.map((m) => m.id);

  const s0 = await Inv.getInvoiceSettings(acc);
  check(!s0.saved && !s0.canEdit && s0.problems.length === 2, "never saved: Accounts can read, nothing is ready yet");
  await expectError(() => Inv.saveInvoiceSettings(acc, { prefix: "TST", gstRate: 18, dueDays: 15 }), says("Only an Admin", 403), "Accounts cannot change the settings");
  for (const who of [tl, staff]) await expectError(() => Inv.getInvoiceSettings(who), says("Only an Admin or Accounts", 403), `${who.role} cannot see them`);
  await prisma.firm.update({ where: { id: firm.id }, data: { legalName: "Test Studio LLP", registeredAddress: "2 Street, Kochi", stateCode: "32", gstin, pan: gstin.slice(2, 12), billingEmail: "accounts@test.local" } });
  await expectError(() => Inv.saveInvoiceSettings(admin, { prefix: "TST", gstRate: 18, dueDays: 15 }), says("needs a SAC code", 422), "with a GSTIN the SAC code is required");

  console.log("[3] Drafts");
  for (const who of [tl, staff]) await expectError(() => Inv.createDraft(who, { projectId: id, milestoneIds: [adv] }), says("Only an Admin or Accounts", 403), `${who.role} cannot make an invoice`);
  await expectError(() => Inv.createDraft(stranger, { projectId: id, milestoneIds: [adv] }), says("Project not found", 404), "another firm cannot");
  let d = await Inv.createDraft(acc, { projectId: id, milestoneIds: [adv, con] });
  check(d.status === "draft" && d.number === null && d.buyer.name === "Client Co" && d.buyer.stateCode === "29" && d.lines.map((l) => l.amount).join() === "20000,30000" && d.totals.igst === 9000 && d.totals.total === 59000, "a draft takes the client's details and the payments, with 18% GST until the settings say otherwise");
  check(d.problems.length === 2 && d.problems[0].includes("prefix") && d.available.map((m) => m.id).join() === [adv, con, fin].join(), "it lists what is missing and the payments it may hold");
  await expectError(() => Inv.createDraft(admin, { projectId: id, milestoneIds: [con] }), says("already on another invoice", 409), "a payment cannot be on two drafts");
  await expectError(() => Inv.issueInvoice(admin, d.id, { version: d.version }), says("number prefix", 422), "issuing waits for the settings");
  await Inv.saveInvoiceSettings(admin, { prefix: "tst", sacCode: "998321", gstRate: 18, dueDays: 10, paymentNote: "Bank: X", terms: "Thank you" });
  const body = (x: object = {}) => ({ version: d.version, invoiceDate: today, dueDate: addDays(today, 10), notes: "", buyer: d.buyer, lines: d.lines.map((l) => ({ milestoneId: l.milestoneId, description: l.description, amount: l.amount })), ...x });
  d = await Inv.saveDraft(acc, d.id, body({ lines: [{ milestoneId: adv, description: "Advance payment", amount: 1 }, { description: "Site visit charge", amount: 2500 }] }));
  check(d.lines.map((l) => `${l.description}:${l.amount}`).join() === "Advance payment:20000,Site visit charge:2500", "a scheduled payment keeps its amount whatever the request says; free lines are added");
  check(d.totals.taxable === 22500 && d.totals.igst === 4050 && d.totals.total === 26550 && d.available.some((m) => m.id === con), "IGST to another state; the payment taken off is free again");
  await expectError(() => Inv.saveDraft(acc, d.id, body({ version: "old" })), says("Somebody else changed", 409), "an old page cannot overwrite the draft");
  await expectError(() => Inv.saveDraft(acc, d.id, body({ lines: [{ milestoneId: fin, description: "x" }, { milestoneId: "nope", description: "y" }] })), says("not a payment of this project", 409), "an unknown payment is refused");
  const drop = await Inv.createDraft(admin, { projectId: id, milestoneIds: [con] });
  await Inv.deleteDraft(admin, drop.id);
  check(!(await prisma.invoice.findUnique({ where: { id: drop.id } })) && !(await prisma.invoiceLine.count({ where: { invoiceId: drop.id } })), "a draft can be deleted with its lines");

  console.log("[4] Issuing");
  await expectError(() => Inv.saveDraft(acc, d.id, body({ invoiceDate: addDays(today, 1), dueDate: addDays(today, 5) })).then((x) => Inv.issueInvoice(acc, d.id, { version: x.version })), says("future", 422), "an invoice cannot be dated in the future");
  d = await Inv.saveDraft(acc, d.id, body({ version: (await Inv.getInvoice(acc, d.id)).version }));
  const issued = await Inv.issueInvoice(acc, d.id, { version: d.version });
  check(issued.status === "issued" && issued.number === `TST/${fy}/0001` && issued.issuedBy === "Acc A" && issued.seller.legalName === "Test Studio LLP" && issued.seller.sacCode === "998321", "issuing gives the first number of the year and freezes the seller");
  await prisma.firm.update({ where: { id: firm.id }, data: { legalName: "Renamed LLP" } });
  check((await Inv.getInvoice(admin, issued.id)).seller.legalName === "Test Studio LLP", "a later change of the Company Details leaves the issued invoice as it was");
  await expectError(() => Inv.saveDraft(acc, issued.id, body({ version: issued.version })), says("cannot be changed any more", 409), "an issued invoice cannot be edited");
  await expectError(() => Inv.deleteDraft(admin, issued.id), says("cannot be changed any more", 409), "or deleted");
  await expectError(() => prisma.invoice.update({ where: { id: issued.id }, data: { total: 1, taxable: 1, igst: 0 } }), dbSays("INVOICE_LOCKED"), "the database refuses a change of an issued invoice");
  await expectError(() => prisma.invoice.delete({ where: { id: issued.id } }), dbSays("INVOICE_LOCKED"), "and its deletion");
  await expectError(() => prisma.invoiceLine.updateMany({ where: { invoiceId: issued.id }, data: { amount: 1 } }), dbSays("INVOICE_LOCKED"), "and a change of its lines");
  await expectError(() => prisma.invoice.create({ data: { firmId: firm.id, projectId: id, status: "issued", invoiceDate: today, dueDate: today, buyerName: "x", createdById: admin.userId } }), dbSays("INVOICE_LOCKED"), "an invoice cannot be created already issued");
  const second = await Inv.createDraft(admin, { projectId: id, milestoneIds: [con] });
  if (financialYear(addDays(today, -1)) === financialYear(today)) {
    const old = await Inv.saveDraft(admin, second.id, { ...body({ version: second.version, lines: [{ milestoneId: con, description: "Concept" }] }), invoiceDate: addDays(today, -1), dueDate: today });
    await expectError(() => Inv.issueInvoice(admin, second.id, { version: old.version }), says("before your last invoice", 422), "a date before the last invoice of the year is refused");
  }
  const sv = await Inv.saveDraft(admin, second.id, { ...body({ version: (await Inv.getInvoice(admin, second.id)).version, lines: [{ milestoneId: con, description: "Concept" }] }), buyer: { ...d.buyer, gstin: "", stateCode: "32" } });
  const two = await Inv.issueInvoice(admin, second.id, { version: sv.version });
  check(two.number === `TST/${fy}/0002` && two.totals.cgst === 2700 && two.totals.sgst === 2700 && two.totals.total === 35400, "the next one gets 0002; same state: CGST + SGST");

  console.log("[5] The payment schedule");
  p = await Payments.getProjectPayments(admin, id);
  check(p.payments.map((m) => m.billing ?? "-").join() === "billed,billed,-" && p.payments[0].invoice?.number === `TST/${fy}/0001`, "billed payments show their invoice");
  const tlView = await Payments.getProjectPayments(tl, id);
  check(tlView.payments[0].billing === "billed" && !("invoice" in tlView.payments[0]) && !("amount" in tlView.payments[0]), "a Team Lead sees “billed” without the invoice or amounts");
  const same = (x: Partial<Record<string, unknown>>[] = []) => p.payments.map((m, i) => ({ id: m.id, name: m.name, amount: m.amount, expectedDate: m.expectedDate, stageId: m.stageId, ...(x[i] ?? {}) }));
  await expectError(async () => Payments.saveProjectPayments(admin, id, { version: p.money!.version, fee: 100000, milestones: same([{ amount: 10000 }, {}, { amount: 60000 }]) }), says("its amount cannot change", 409), "a billed payment keeps its amount");
  await expectError(async () => Payments.saveProjectPayments(admin, id, { version: p.money!.version, fee: 100000, milestones: same().slice(1).map((m, i) => (i === 1 ? { ...m, amount: 70000 } : m)) }), says("cannot be removed", 409), "and cannot be removed");
  const ov = await Payments.getPaymentsOverview(acc);
  const mine = ov.projects.find((x) => x.id === id)!;
  check(!ov.ready.some((r) => r.id === adv || r.id === con) && mine.ready === 0, "billed payments leave “Ready to bill”");
  const alerts = async () => (await getAlertCentre(admin)).alerts.filter((a: { rule: string; projectId?: string | null }) => a.rule === "payment_ready" && a.projectId === id);
  await prisma.paymentMilestone.update({ where: { id: fin }, data: { expectedDate: today } });
  check((await alerts()).length === 1, "and leave the ready-to-bill alert (only the unbilled one stays)");

  console.log("[6] Cancelling");
  await expectError(() => Inv.cancelInvoice(acc, issued.id, { reason: " " }), says("reason", 400), "cancelling needs a reason");
  const cancelled = await Inv.cancelInvoice(acc, issued.id, { reason: "Wrong client address" });
  check(cancelled.status === "cancelled" && cancelled.number === `TST/${fy}/0001` && cancelled.cancelReason === "Wrong client address", "a cancelled invoice keeps its number");
  await expectError(() => Inv.cancelInvoice(acc, issued.id, { reason: "again" }), says("already cancelled", 409), "it cannot be cancelled twice");
  await expectError(() => prisma.invoice.update({ where: { id: issued.id }, data: { status: "issued" } }), dbSays("INVOICE_LOCKED"), "the database keeps it cancelled");
  p = await Payments.getProjectPayments(admin, id);
  check(p.payments[0].billing === null && p.payments[0].status === "ready", "its payment can be billed again");
  const third = await Inv.createDraft(admin, { projectId: id, milestoneIds: [adv] });
  const t3 = await Inv.issueInvoice(admin, third.id, { version: third.version });
  check(t3.number === `TST/${fy}/0003`, "the new invoice takes the next number: no gap, no repeat");
  p = await Payments.getProjectPayments(admin, id);
  await Payments.saveProjectPayments(admin, id, { version: p.money!.version, fee: 100000, milestones: same().map((m, i) => (i === 2 ? { ...m, name: "Final payment" } : m)) });
  check((await prisma.invoiceLine.count({ where: { invoiceId: issued.id, milestoneId: adv } })) === 1, "the cancelled invoice still shows what it was for");

  console.log("[7] Numbers under pressure");
  await Payments.saveProjectPayments(admin, id, { version: (await Payments.getProjectPayments(admin, id)).money!.version, fee: 100000, milestones: [...same().slice(0, 2), { name: "Final A", amount: 25000, expectedDate: today }, { name: "Final B", amount: 25000, expectedDate: today }] }).catch(() => null);
  const free = (await Payments.getProjectPayments(admin, id)).payments.filter((m) => !m.billing).map((m) => m.id);
  if (free.length >= 2) {
    const [a, b] = await Promise.all(free.slice(0, 2).map((m) => Inv.createDraft(admin, { projectId: id, milestoneIds: [m] })));
    const both = await Promise.all([Inv.issueInvoice(admin, a.id, { version: a.version }), Inv.issueInvoice(acc, b.id, { version: b.version })]);
    check(both.map((x) => x.number).sort().join() === `TST/${fy}/0004,TST/${fy}/0005`, "two invoices issued at the same moment get two numbers in a row");
  } else check(false, "two free payments for the parallel test");

  console.log("[8] Deleting and other firms");
  await expectError(() => deleteProject(admin, id), (e) => /has invoices/.test(e.message), "a project with invoices cannot be deleted");
  const { project: empty } = await mkProject(firm.id, tl.userId, []);
  await prisma.invoice.create({ data: { firmId: firm.id, projectId: empty.id, invoiceDate: today, dueDate: today, buyerName: "x", createdById: admin.userId, lines: { create: [{ firmId: firm.id, order: 0, description: "x", amount: 1 }] } } });
  await deleteProject(admin, empty.id);
  check(!(await prisma.project.findUnique({ where: { id: empty.id } })), "one with only a draft can: the draft goes with it");
  await prisma.project.update({ where: { id }, data: { clientId: null } });
  await expectError(() => deleteClient(admin, client.id), says("has invoices", 409), "a client with invoices cannot be deleted");
  check((await withAuthTx(stranger, (tx) => Promise.all([tx.invoice.count(), tx.invoiceLine.count(), tx.invoiceSettings.count()]))).join() === "0,0,0", "the database hides all three tables from another firm");
  await expectError(() => Inv.getInvoice(stranger, issued.id), says("Invoice not found", 404), "another firm cannot open an invoice");
  const foreign = await mkProject(other.id, null, []);
  await expectError(() => prisma.invoice.create({ data: { firmId: firm.id, projectId: foreign.project.id, invoiceDate: today, dueDate: today, buyerName: "x", createdById: admin.userId } }), dbSays("INVOICE_FIRM"), "the database refuses an invoice for another firm's project");
  const logs = await prisma.activityLog.findMany({ where: { projectId: id, description: { contains: "Invoice" } } });
  check(logs.length >= 5 && logs.every((l) => !/₹|\d{4,}(?!\/)/.test(l.description.replace(/TST\/\d\d-\d\d\/\d{4}/, ""))), "the activity log names the invoice but no amounts");

  console.log("[9] Routes");
  const call = (fn: (req: NextRequest, ctx: { params: Promise<object> }) => Promise<Response>, userId: string, params?: object) => fn(new NextRequest(`http://x/api/v1/invoices${params ? "" : `?projectId=${id}`}`, { headers: { "x-test-user-id": userId } }), { params: Promise.resolve(params ?? {}) });
  const list = await call(ListRoute.GET, acc.userId);
  check(list.status === 200 && (await list.json()).length === 5 && (await call(ListRoute.GET, staff.userId)).status === 403 && (await call(OneRoute.GET, tl.userId, { invoiceId: issued.id })).status === 403, "the routes pass the same rules");
  await prisma.firm.update({ where: { id: firm.id }, data: { enabledFeatures: { set: ["PROJECTS"] } } });
  invalidateFirmCaches(firm.id);
  check((await call(ListRoute.GET, admin.userId)).status === 403, "without the Finance module there are no invoices");
}

main().then(async () => { const f = summary("invoices"); await prisma.$disconnect(); process.exit(f ? 1 : 0); }).catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
