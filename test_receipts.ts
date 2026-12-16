process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Payments received, TDS, advances and credit notes (docs/FIRM_BUSINESS_PLAN.md step 3b, migration 20261225): rules, numbers, balances,
 * advances, credit notes, the database locks, who may do what, firm isolation and the routes.
 * WRITES test rows: test_ws_kit refuses anything but archos_remed* / archos_cr_test.
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkProject, mkUser } from "./test_ws_kit";
import { NextRequest } from "next/server";
import { isGstin } from "./src/lib/billing";
import { addMoney, creditNoteTax, docNumber, invoiceBalance, parseReceipt, suggestAllocations } from "./src/lib/receipts";
import * as Inv from "./src/services/invoice.service";
import * as Rc from "./src/services/receipt.service";
import * as Payments from "./src/services/payment.service";
import { deleteProject } from "./src/services/project.service";
import { withAuthTx } from "./src/lib/db-tx";
import { getTodayInTimezone } from "./src/lib/timezone";
import { addDays } from "./src/lib/staff-calendar";
import * as ListRoute from "./src/app/api/v1/receipts/route";

type Err = { statusCode?: number; message?: string; meta?: unknown };
const says = (text: string, code = 400) => (e: Err) => e?.statusCode === code && !!e.message?.includes(text);
const dbSays = (marker: string) => (e: Err) => new RegExp(marker).test(`${e?.message ?? ""} ${JSON.stringify(e?.meta ?? {})}`);
const today = getTodayInTimezone("Asia/Kolkata");
const fy = (() => { const [y, m] = today.split("-").map(Number); const s = m >= 4 ? y : y - 1; return `${String(s % 100).padStart(2, "0")}-${String((s + 1) % 100).padStart(2, "0")}`; })();
const gstin = (() => { for (const c of "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ") { const g = `32ABCDE1234F1Z${c}`; if (isGstin(g)) return g; } throw new Error("no gstin"); })();

async function main() {
  console.log("[1] Rules");
  check(docNumber("RC", 2026, 1) === "RC/26-27/0001" && docNumber("CN", 2026, 12) === "CN/26-27/0012", "numbers look like RC/26-27/0001 and CN/26-27/0012");
  check(addMoney(0.1, 0.2) === 0.3 && addMoney(100, -99.99) === 0.01, "money is added in paise, without floating-point dust");
  const b = invoiceBalance(1000, 400, 100);
  check(b.balance === 500 && b.state === "part" && invoiceBalance(1000, 0, 0).state === "unpaid" && invoiceBalance(1000, 900, 100).state === "paid", "an invoice is unpaid, part paid or paid");
  check(JSON.stringify(suggestAllocations(1500, [{ id: "a", balance: 1000 }, { id: "b", balance: 1000 }])) === JSON.stringify([{ invoiceId: "a", amount: 1000 }, { invoiceId: "b", amount: 500 }]), "money fills the oldest invoice first");
  const tax = { taxable: 10000, gstRate: 18, cgst: 900, sgst: 900, igst: 0 };
  const half = creditNoteTax(5000, tax, { taxable: 0, cgst: 0, sgst: 0, igst: 0 });
  const rest = creditNoteTax(5000, tax, { taxable: 5000, cgst: half.cgst, sgst: half.sgst, igst: 0 });
  check(half.cgst === 450 && half.total === 5900 && rest.cgst === 450 && addMoney(half.total, rest.total) === 11800, "a credit note takes the invoice's GST off in proportion, and the last one takes exactly what is left");
  await expectError(async () => creditNoteTax(6000, tax, { taxable: 5000, cgst: 450, sgst: 450, igst: 0 }), () => true, "a credit note cannot take off more than is left");
  for (const [body, name] of [
    [{ projectId: "p", receivedOn: today, amount: 0, tds: 0, method: "bank" }, "no money"],
    [{ projectId: "p", receivedOn: today, amount: 100, tds: -1, method: "bank" }, "negative TDS"],
    [{ projectId: "p", receivedOn: today, amount: 100, tds: 0, method: "gold" }, "an unknown method"],
    [{ projectId: "p", receivedOn: today, amount: 100, tds: 0, method: "bank", allocations: [{ invoiceId: "i", amount: 200 }] }, "more on invoices than received"],
    [{ projectId: "p", receivedOn: today, amount: 100, tds: 0, method: "bank", allocations: [{ invoiceId: "i", amount: 50 }, { invoiceId: "i", amount: 50 }] }, "the same invoice twice"],
  ] as const) await expectError(async () => parseReceipt(body), (e: Err) => e?.statusCode === 400 || e?.statusCode === 422, `a receipt refuses ${name}`);

  console.log("[2] Setting up a firm with two issued invoices");
  const firm = await mkFirm(), other = await mkFirm();
  for (const x of [firm, other]) await prisma.firm.update({ where: { id: x.id }, data: { enabledFeatures: { push: ["FINANCE", "CRM"] } } });
  await prisma.firm.update({ where: { id: firm.id }, data: { legalName: "Test Studio LLP", registeredAddress: "2 Street, Kochi", stateCode: "32", gstin, pan: gstin.slice(2, 12) } });
  const [admin, tl, staff, acc] = [await mkUser(firm.id, "admin", "Admin A"), await mkUser(firm.id, "team_lead"), await mkUser(firm.id, "staff"), await mkUser(firm.id, "accounts", "Acc A")].map(ctxOf);
  const stranger = ctxOf(await mkUser(other.id, "admin"));
  await Inv.saveInvoiceSettings(admin, { prefix: "TST", sacCode: "998321", gstRate: 18, dueDays: 10 });
  const client = await prisma.client.create({ data: { firmId: firm.id, name: "Mr Client", company: "Client Co", email: "", address: "1 Road, Kochi", stateCode: "32" } });
  const { project } = await mkProject(firm.id, tl.userId, [staff.userId], { stage: true });
  const id = project.id;
  await prisma.project.update({ where: { id }, data: { clientId: client.id } });
  const ver = async () => (await Payments.getProjectPayments(admin, id)).money!.version;
  const sched = await Payments.saveProjectPayments(admin, id, { version: await ver(), fee: 100000, milestones: [{ name: "Advance", amount: 50000, expectedDate: today }, { name: "Final", amount: 50000, expectedDate: today }] });
  const [m1, m2] = sched.payments.map((m) => m.id);
  const issue = async (m: string) => { const d = await Inv.createDraft(acc, { projectId: id, milestoneIds: [m] }); return Inv.issueInvoice(acc, d.id, { version: d.version }); };
  const inv1 = await issue(m1), inv2 = await issue(m2);
  check(inv1.totals.total === 59000 && inv2.totals.total === 59000 && inv1.pay?.state === "unpaid" && inv1.money.canCancel, "two invoices of ₹59,000 (CGST + SGST), unpaid and still cancellable");
  const pay = async (iid: string) => (await Inv.getInvoice(acc, iid)).pay!;

  console.log("[3] Who may record money");
  const body = (x: object = {}) => ({ projectId: id, receivedOn: today, amount: 53100, tds: 5000, method: "bank", reference: "UTR123", note: "", payerName: "", allocations: [{ invoiceId: inv1.id, amount: 58100 }], ...x });
  for (const who of [tl, staff]) {
    await expectError(() => Rc.createReceipt(who, body()), says("Only an Admin or Accounts", 403), `a ${who.role} cannot record a payment`);
    await expectError(() => Rc.listReceipts(who), says("Only an Admin or Accounts", 403), `or see them`);
  }
  await expectError(() => Rc.createReceipt(stranger, body()), says("Project not found", 404), "another firm cannot record money on this project");
  await expectError(() => Rc.createReceipt(acc, body({ receivedOn: addDays(today, 1) })), says("future", 422), "a payment cannot be dated in the future");
  await expectError(() => Rc.createReceipt(acc, body({ allocations: [{ invoiceId: inv1.id, amount: 60000 }], amount: 55000 })), says("asks for", 422), "more than the invoice asks for is refused");

  console.log("[4] Receipts and balances");
  const r1 = await Rc.createReceipt(acc, body());
  check(r1.number === `RC/${fy}/0001` && r1.payerName === "Client Co" && r1.left === 0 && r1.seller.legalName === "Test Studio LLP" && r1.allocations[0]?.number === inv1.number, "the first receipt gets RC/…/0001, the client's name and a frozen copy of the firm's details");
  let p1 = await pay(inv1.id);
  check(p1.received === 58100 && p1.balance === 900 && p1.state === "part", "with the TDS counted, the invoice is part paid with ₹900 still due");
  const r2 = await Rc.createReceipt(admin, body({ amount: 30000, tds: 0, method: "upi", reference: "", allocations: [] }));
  check(r2.number === `RC/${fy}/0002` && r2.left === 30000, "money not put on an invoice is kept as an advance");
  const prep = await Rc.prepareReceipt(acc, id);
  check(prep.advance === 30000 && prep.open.map((o) => o.balance).join() === "900,59000", "the form shows the open invoices, oldest first, and the advance held");
  const used = await Rc.useAdvance(acc, inv1.id);
  p1 = await pay(inv1.id);
  check(used.used === 900 && p1.state === "paid" && p1.balance === 0, "“Use advance” pays the rest of the invoice from the advance");
  await expectError(() => Rc.useAdvance(acc, inv1.id), says("already paid", 409), "a paid invoice takes no more");
  const accSched = await Payments.getProjectPayments(acc, id);
  check(accSched.payments[0].paid === true && accSched.payments[0].paidBy === "receipts" && accSched.payments[1].paid === false, "the schedule shows “Paid” (by receipts) to Accounts");
  await expectError(() => Payments.getProjectPayments(tl, id), says("cannot see payments", 403), "a Team Lead does not see the schedule (owner, 2026-12-15)");

  console.log("[5] Cancelling an invoice with money on it");
  check(!(await Inv.getInvoice(acc, inv1.id)).money.canCancel, "the invoice page no longer offers Cancel");
  await expectError(() => Inv.cancelInvoice(admin, inv1.id, { reason: "x" }), says("credit note", 409), "cancelling is refused with a friendly message");
  await expectError(() => prisma.invoice.update({ where: { id: inv1.id }, data: { status: "cancelled", cancelledAt: new Date(), cancelledById: admin.userId, cancelReason: "x" } }), dbSays("INVOICE_SETTLED"), "and by the database");

  console.log("[6] Credit notes");
  for (const who of [tl, staff]) await expectError(() => Rc.createCreditNote(who, inv2.id, { noteDate: today, taxable: 1000, reason: "x" }), says("Only an Admin or Accounts", 403), `a ${who.role} cannot make a credit note`);
  await expectError(() => Rc.createCreditNote(acc, inv2.id, { noteDate: today, taxable: 60000, reason: "x" }), says("", 422), "a credit note larger than the invoice is refused");
  const cn1 = await Rc.createCreditNote(acc, inv2.id, { noteDate: today, taxable: 10000, reason: "Fee reduced as agreed" });
  check(cn1.number === `CN/${fy}/0001` && cn1.totals.cgst === 900 && cn1.totals.total === 11800 && cn1.invoice.number === inv2.number, "a credit note gets CN/…/0001 and the invoice's GST");
  check((await pay(inv2.id)).balance === 47200, "it lowers what the client owes");
  const used2 = await Rc.useAdvance(admin, inv2.id);
  check(used2.used === 29100 && (await pay(inv2.id)).balance === 18100, "the rest of the advance goes on the next invoice");
  const cn2 = await Rc.createCreditNote(admin, inv1.id, { noteDate: today, taxable: 5000, reason: "Discount" });
  const after = await Rc.listReceipts(acc, { projectId: id });
  check(cn2.number === `CN/${fy}/0002` && (await pay(inv1.id)).state === "paid" && after.advances.total === 5900, "a credit note on a paid invoice turns the money it no longer needs into an advance");

  console.log("[7] TDS");
  let tds = await Rc.tdsYear(acc, null);
  check(tds.clients.length === 1 && tds.clients[0].payerName === "Client Co" && tds.clients[0].total === 5000 && tds.clients[0].missing === 1, "the TDS list shows the client, the TDS and the missing certificate");
  await Rc.setTdsCertificate(acc, r1.id, { received: true });
  tds = await Rc.tdsYear(acc, null);
  check(tds.clients[0].missing === 0, "ticking the certificate clears it");
  await expectError(() => Rc.setTdsCertificate(acc, r2.id, { received: true }), says("no TDS", 409), "a receipt without TDS has no certificate");

  console.log("[8] Cancelling a receipt");
  await expectError(() => Rc.cancelReceipt(acc, r2.id, { reason: " " }), (e: Err) => e?.statusCode === 400, "cancelling needs a reason");
  const c2 = await Rc.cancelReceipt(acc, r2.id, { reason: "Cheque bounced" });
  check(c2.status === "cancelled" && c2.cancelReason === "Cheque bounced" && c2.left === 0, "a cancelled receipt keeps its number and its reason");
  check((await pay(inv2.id)).balance === 47200, "the invoices it paid ask for the money again");
  const r3 = await Rc.createReceipt(acc, body({ amount: 1000, tds: 0, allocations: [] }));
  check(r3.number === `RC/${fy}/0003`, "the next receipt takes the next number: no gap, no repeat");

  console.log("[9] The database locks");
  await expectError(() => prisma.receipt.update({ where: { id: r1.id }, data: { amount: 1 } }), dbSays("RECEIPT_LOCKED"), "a receipt's amount cannot be changed");
  await expectError(() => prisma.receipt.delete({ where: { id: r1.id } }), dbSays("RECEIPT_LOCKED"), "a receipt cannot be deleted");
  await expectError(() => prisma.receiptAllocation.create({ data: { firmId: firm.id, receiptId: r3.id, invoiceId: inv2.id, amount: 5000, createdById: admin.userId } }), dbSays("RECEIPT_OVER"), "a receipt cannot be spent beyond what it holds");
  await expectError(() => prisma.receiptAllocation.create({ data: { firmId: firm.id, receiptId: r2.id, invoiceId: inv2.id, amount: 1, createdById: admin.userId } }), dbSays("RECEIPT_LOCKED"), "a cancelled receipt cannot be spent");
  await expectError(() => prisma.creditNote.update({ where: { id: cn1.id }, data: { reason: "changed" } }), dbSays("CREDIT_NOTE_LOCKED"), "a credit note cannot be changed");
  await expectError(() => prisma.creditNote.delete({ where: { id: cn1.id } }), dbSays("CREDIT_NOTE_LOCKED"), "or deleted");
  const foreign = await mkProject(other.id, null, []);
  await expectError(() => prisma.receipt.create({ data: { firmId: firm.id, projectId: foreign.project.id, number: "RC/x/9", financialYear: 2026, sequence: 999, receivedOn: today, payerName: "x", amount: 1, tds: 0, method: "bank", seller: {}, createdById: admin.userId } }), dbSays("RECEIPT_FIRM"), "a receipt for another firm's project is refused");

  console.log("[10] Other firms, deleting, logs and routes");
  check((await withAuthTx(stranger, (tx) => Promise.all([tx.receipt.count(), tx.receiptAllocation.count(), tx.creditNote.count()]))).join() === "0,0,0", "the database hides all three tables from another firm");
  await expectError(() => Rc.getReceipt(stranger, r1.id), says("not found", 404), "another firm cannot open a receipt");
  await expectError(() => Rc.getCreditNote(stranger, cn1.id), says("not found", 404), "or a credit note");
  await expectError(() => deleteProject(admin, id), (e: Err) => /invoices|received/.test(e?.message ?? ""), "a project with money received cannot be deleted");
  const logs = await prisma.activityLog.findMany({ where: { projectId: id, OR: [{ description: { contains: "Payment" } }, { description: { contains: "Credit note" } }, { description: { contains: "receipt" } }] } });
  check(logs.length >= 4 && logs.every((l) => !/₹|\b\d{3,}\b/.test(l.description.replace(/(RC|CN|TST)\/\d\d-\d\d\/\d{4}/g, ""))), "the activity log names receipts and credit notes but no amounts");
  const call = (userId: string) => ListRoute.GET(new NextRequest("http://x/api/v1/receipts", { headers: { "x-test-user-id": userId } }), { params: Promise.resolve({}) });
  const ok = await call(acc.userId);
  check(ok.status === 200 && (await ok.json()).rows.length === 3 && (await call(staff.userId)).status === 403 && (await call(tl.userId)).status === 403, "the routes pass the same rules");
}

main().then(async () => { const f = summary("receipts"); await prisma.$disconnect(); process.exit(f ? 1 : 0); }).catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
