process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Who owes what, client statements, payment reminders and the overdue alert (docs/FIRM_BUSINESS_PLAN.md step 3c, migration 20261228):
 * rules, ageing, statements, reminders, the database guard, who may do what, firm isolation, the Alert Centre and the routes.
 * WRITES test rows: test_ws_kit refuses anything but archos_remed* / archos_cr_test.
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkProject, mkUser, asRole } from "./test_ws_kit";
import { NextRequest } from "next/server";
import { isGstin } from "./src/lib/billing";
import {
  ageTotals, bucketOf, daysBetween, mailtoLink, parseReminder, reminderText, statementLedger, statementRange, whatsappNumber, type LedgerEntry,
} from "./src/lib/collections";
import * as Inv from "./src/services/invoice.service";
import * as Rc from "./src/services/receipt.service";
import * as Col from "./src/services/collections.service";
import * as Payments from "./src/services/payment.service";
import { getAlertCentre, updateAlertRules } from "./src/services/alert.service";
import { FIRM_TABLES } from "./src/services/firm-data";
import { getTodayInTimezone } from "./src/lib/timezone";
import { addDays } from "./src/lib/staff-calendar";
import * as ListRoute from "./src/app/api/v1/collections/route";

type Err = { statusCode?: number; message?: string; meta?: unknown };
const says = (text: string, code = 400) => (e: Err) => e?.statusCode === code && !!e.message?.includes(text);
const dbSays = (marker: string) => (e: Err) => new RegExp(marker).test(`${e?.message ?? ""} ${JSON.stringify(e?.meta ?? {})}`);
const today = getTodayInTimezone("Asia/Kolkata");
const gstin = (() => { for (const c of "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ") { const g = `32ABCDE1234F1Z${c}`; if (isGstin(g)) return g; } throw new Error("no gstin"); })();
const e = (date: string, kind: LedgerEntry["kind"], debit: number, credit: number, number = "X"): LedgerEntry => ({ date, kind, id: number, number, projectName: "P", text: "", debit, credit });

async function main() {
  console.log("[1] Rules");
  check(daysBetween("2026-12-01", "2026-12-16") === 15 && daysBetween("2026-03-01", "2026-02-27") === -2, "days are counted between two dates, either way");
  check(bucketOf("2026-12-16", "2026-12-16") === "current" && bucketOf("2026-12-15", "2026-12-16") === "d30" && bucketOf("2026-11-16", "2026-12-16") === "d30"
    && bucketOf("2026-11-15", "2026-12-16") === "d60" && bucketOf("2026-09-17", "2026-12-16") === "d90" && bucketOf("2026-09-16", "2026-12-16") === "over90",
  "age counts from the due date: not due on the day itself, then 1-30, 31-60, 61-90 and over 90 days late");
  const t = ageTotals([{ dueDate: "2026-12-20", balance: 0.1 }, { dueDate: "2026-12-20", balance: 0.2 }, { dueDate: "2026-12-01", balance: 50 }], "2026-12-16");
  check(t.current === 0.3 && t.d30 === 50 && t.over90 === 0, "age columns are added in paise");
  const L = statementLedger([e("2026-05-01", "receipt", 0, 100, "R1"), e("2026-05-01", "invoice", 1000, 0, "I1"), e("2026-04-10", "invoice", 500, 0, "I0"), e("2026-05-01", "tds", 0, 10, "R1"), e("2026-06-01", "invoice", 99, 0, "I9")], "2026-04-15", "2026-05-31");
  check(L.opening === 500 && L.rows.map((r) => r.kind).join() === "invoice,receipt,tds" && L.rows.map((r) => r.balance).join() === "1500,1400,1390" && L.closing === 1390 && L.debit === 1000 && L.credit === 110,
    "a statement opens with what came before, lists the invoice before its payment on the same day, and leaves out later entries");
  check(statementLedger([e("2026-05-01", "receipt", 0, 300)], "2026-04-01", "2026-12-31").closing === -300, "money received before any invoice shows as a negative balance (an advance)");
  const r = statementRange(null, null, "2026-12-16"), r2 = statementRange(null, null, "2027-02-03");
  check(r.from === "2026-04-01" && r.to === "2026-12-16" && r2.from === "2026-04-01", "a statement covers the current financial year up to today unless told otherwise");
  await expectError(async () => statementRange("2026-12-10", "2026-12-01", today), (x: Err) => x?.statusCode === 400 || x?.statusCode === 422, "From after To is refused");
  for (const [body, name] of [[{ channel: "fax", invoiceIds: ["a"] }, "an unknown channel"], [{ channel: "email", invoiceIds: [] }, "no invoice"], [{ channel: "email", invoiceIds: [1] }, "an id that is not text"], [{ channel: "email", invoiceIds: Array.from({ length: 41 }, (_, i) => `i${i}`) }, "more than 40 invoices"]] as const) {
    await expectError(async () => parseReminder(body), (x: Err) => x?.statusCode === 400 || x?.statusCode === 422, `a reminder refuses ${name}`);
  }
  check(JSON.stringify(parseReminder({ channel: "whatsapp", invoiceIds: ["a", "a", "b"] }).invoiceIds) === '["a","b"]', "the same invoice twice is kept once");
  check(whatsappNumber("98765 43210") === "919876543210" && whatsappNumber("098765-43210") === "919876543210" && whatsappNumber("+1 (415) 555-0100") === "14155550100"
    && whatsappNumber("0091 98765 43210") === "919876543210" && whatsappNumber("12345") === null && whatsappNumber("") === null,
  "a WhatsApp number gets its country code (+91 for 10 digits) and digits only; a short number is refused");
  const txt = reminderText({ clientName: "Mr Client", firmName: "Test Studio LLP", paymentNote: "Bank: HDFC 123", today: "2026-12-16", invoices: [{ number: "TST/26-27/0001", invoiceDate: "2026-11-01", dueDate: "2026-11-11", balance: 59000 }, { number: "TST/26-27/0002", invoiceDate: "2026-12-10", dueDate: "2026-12-20", balance: 1000.5 }] });
  check(txt.body.includes("Dear Mr Client") && txt.body.includes("TST/26-27/0001") && txt.body.includes("35 days ago") && txt.body.includes("due 20 Dec 2026") && txt.body.includes("₹60,000.50")
    && txt.body.includes("Bank: HDFC 123") && txt.body.endsWith("Test Studio LLP") && txt.subject.includes("2 invoices"),
  "the reminder names each invoice, how late it is, the total due, how to pay and the firm");
  check(mailtoLink("a@b.in", "Hi & bye", "x\ny").includes("subject=Hi%20%26%20bye&body=x%0Ay"), "the email link keeps the subject and lines intact");

  console.log("[2] Setting up a firm with invoices of different ages");
  const firm = await mkFirm(), other = await mkFirm();
  for (const x of [firm, other]) await prisma.firm.update({ where: { id: x.id }, data: { enabledFeatures: { push: ["FINANCE", "CRM", "ALERTS"] } } });
  await prisma.firm.update({ where: { id: firm.id }, data: { legalName: "Test Studio LLP", registeredAddress: "2 Street, Kochi", stateCode: "32", gstin, pan: gstin.slice(2, 12) } });
  const [admin, tl, staff, acc] = [await mkUser(firm.id, "admin", "Admin A"), await mkUser(firm.id, "team_lead"), await mkUser(firm.id, "staff"), await mkUser(firm.id, "accounts", "Acc A")].map(ctxOf);
  const stranger = ctxOf(await mkUser(other.id, "admin"));
  await Inv.saveInvoiceSettings(admin, { prefix: "TST", sacCode: "998321", gstRate: 0, dueDays: 10, paymentNote: "Bank: HDFC 123" });
  const client = await prisma.client.create({ data: { firmId: firm.id, name: "Mr Client", company: "Client Co", phone: "98765 43210", email: "c@client.in", address: "1 Road, Kochi", stateCode: "32" } });
  const { project } = await mkProject(firm.id, tl.userId, [staff.userId], { stage: true });
  const { project: p2 } = await mkProject(firm.id, tl.userId, []);
  const id = project.id;
  await prisma.project.update({ where: { id }, data: { clientId: client.id } });
  await prisma.project.update({ where: { id: p2.id }, data: { clientName: "Walk-in Buyer" } });
  const schedule = async (pid: string, amounts: number[]) => {
    const version = (await Payments.getProjectPayments(admin, pid)).money!.version;
    const s = await Payments.saveProjectPayments(admin, pid, { version, fee: amounts.reduce((a, b) => a + b, 0), milestones: amounts.map((amount, i) => ({ name: `Stage ${i + 1}`, amount, expectedDate: today })) });
    return s.payments.map((m) => m.id);
  };
  const [m1, m2, m3, m4] = await schedule(id, [10000, 20000, 30000, 40000]);
  const [w1] = await schedule(p2.id, [5000]);
  // Issued in date order (numbers follow the dates), backdated through the draft.
  const issue = async (pid: string, m: string, dated: number, dueIn: number) => {
    const d = await Inv.createDraft(acc, { projectId: pid, milestoneIds: [m] });
    await prisma.invoice.update({ where: { id: d.id }, data: { invoiceDate: addDays(today, -dated), dueDate: addDays(today, -dated + dueIn) } });
    return Inv.issueInvoice(acc, d.id, { version: (await Inv.getInvoice(acc, d.id)).version });
  };
  const old = await issue(id, m1, 100, 5), mid = await issue(id, m2, 40, 5), walk = await issue(p2.id, w1, 20, 5), recent = await issue(id, m3, 10, 5), fresh = await issue(id, m4, 0, 10);
  check([old, mid, walk, recent, fresh].every((i) => i.status === "issued") && old.totals.total === 10000, "five invoices issued without GST: 95, 35, 15 and 5 days late, and one not due");

  console.log("[3] Who owes what");
  let o = await Col.getOutstanding(acc);
  const c = o.clients.find((x) => x.key === `c:${client.id}`)!, w = o.clients.find((x) => x.key === `p:${p2.id}`)!;
  check(o.clients.length === 2 && !!c && !!w, "a linked client groups its projects; a project without a client stands alone");
  check(c.name === "Mr Client" && c.phone === "98765 43210" && c.email === "c@client.in" && w.name === "Walk-in Buyer", "each group carries the client's name and contact details (or the project's client name)");
  check(c.buckets.over90 === 10000 && c.buckets.d60 === 20000 && c.buckets.d30 === 30000 && c.buckets.current === 40000 && c.total === 100000 && c.overdue === 60000, "the client's invoices sit in the right age columns");
  check(o.total === 105000 && o.overdue === 65000 && o.overdueCount === 4 && o.buckets.d30 === 35000, "the firm's totals add up, with 4 invoices overdue");
  check(o.clients[0].key === c.key && c.invoices[0].id === old.id && c.invoices[0].daysLate === 95, "the client owing most overdue comes first, oldest due date first");
  check(o.paymentNote === "Bank: HDFC 123" && o.firmName === "Test Studio LLP" && o.today === today, "the reminder text gets the firm's name and how to pay");
  await Rc.createReceipt(acc, { projectId: id, receivedOn: today, amount: 12000, tds: 1000, method: "bank", allocations: [{ invoiceId: old.id, amount: 10000 }, { invoiceId: mid.id, amount: 2000 }] });
  o = await Col.getOutstanding(acc);
  const c2 = o.clients.find((x) => x.key === c.key)!;
  check(!c2.invoices.some((i) => i.id === old.id) && c2.invoices.find((i) => i.id === mid.id)?.balance === 18000 && c2.advance === 1000 && c2.total === 88000,
    "a paid invoice leaves the list, a part paid one shows what is left, and money not used shows as the client's advance");

  console.log("[4] Who may see it");
  for (const who of [tl, staff]) {
    await expectError(() => Col.getOutstanding(who), says("Only an Admin or Accounts", 403), `a ${who.role} cannot see who owes what`);
    await expectError(() => Col.getStatement(who, { key: `c:${client.id}`, from: null, to: null, projectId: null }), says("Only an Admin or Accounts", 403), `or a statement`);
    await expectError(() => Col.recordReminder(who, { channel: "email", invoiceIds: [mid.id] }), says("Only an Admin or Accounts", 403), `or note a reminder`);
  }
  check((await Col.getOutstanding(stranger)).clients.length === 0, "another firm sees nobody owing");
  await expectError(() => Col.getStatement(stranger, { key: `c:${client.id}`, from: null, to: null, projectId: null }), says("not found", 404), "another firm cannot open this client's statement");
  await expectError(() => Col.getStatement(stranger, { key: `p:${p2.id}`, from: null, to: null, projectId: null }), says("not found", 404), "or the stand-alone project's");
  await expectError(() => Col.recordReminder(stranger, { channel: "email", invoiceIds: [mid.id] }), says("not found", 404), "or note a reminder on its invoice");

  console.log("[5] Statements");
  const s = await Col.getStatement(admin, { key: `c:${client.id}`, from: null, to: null, projectId: null });
  check(s.rows.length === 6 && s.opening === 0 && s.debit === 100000 && s.credit === 13000 && s.closing === 87000, "the statement lists 4 invoices, the payment and its TDS; closing = invoiced minus received (TDS included)");
  check(s.closing === c2.total - c2.advance && s.client.gstin === "" && s.client.address === "1 Road, Kochi" && s.seller.legalName === "Test Studio LLP" && s.projects.length === 1, "the closing balance is what is due less the advance; both parties are on it");
  const s2 = await Col.getStatement(acc, { key: `c:${client.id}`, from: addDays(today, -50), to: addDays(today, -5), projectId: null });
  check(s2.opening === 10000 && s2.rows.map((x) => x.number).join() === [mid.number, recent.number].join() && s2.closing === 60000, "a date range opens with the balance before it and stops at its end");
  const sw = await Col.getStatement(acc, { key: `p:${p2.id}`, from: null, to: null, projectId: null });
  check(sw.client.name === "Walk-in Buyer" && sw.closing === 5000 && sw.rows.length === 1, "a project without a client has its own statement");
  await expectError(() => Col.getStatement(acc, { key: `p:${id}`, from: null, to: null, projectId: null }), says("not found", 404), "a project with a client is reached through its client, not alone");
  await expectError(() => Col.getStatement(acc, { key: `c:${client.id}`, from: null, to: null, projectId: p2.id }), says("not one of this client", 422), "another project cannot be slipped into a client's statement");
  await expectError(() => Col.getStatement(acc, { key: "x:1", from: null, to: null, projectId: null }), says("Choose a client", 422), "a bad client key is refused");

  console.log("[6] Reminders");
  const done = await Col.recordReminder(acc, { channel: "whatsapp", invoiceIds: [mid.id, recent.id] });
  check(done.sentOn === today && done.count === 2, "a reminder is kept on each invoice with today's date");
  await Col.recordReminder(admin, { channel: "email", invoiceIds: [mid.id] });
  o = await Col.getOutstanding(acc);
  const mi = o.clients.find((x) => x.key === c.key)!.invoices.find((i) => i.id === mid.id)!;
  check(mi.reminded?.count === 2 && mi.reminded.channel === "email" && o.clients.find((x) => x.key === c.key)!.reminded?.sentOn === today, "who owes what shows the last reminder and how many were sent");
  const view = await Inv.getInvoice(acc, mid.id);
  check(view.money.reminders.length === 2 && view.money.reminders.every((x) => x.sentOn === today) && view.money.reminders.some((x) => x.by === "Acc A"), "the invoice page lists its reminders and who sent them");
  await expectError(() => Col.recordReminder(acc, { channel: "email", invoiceIds: [old.id] }), says("already paid", 409), "a paid invoice cannot be reminded");
  const draft = await Inv.createDraft(acc, { projectId: id, milestoneIds: [], lines: [{ description: "Printing", amount: 500 }] }).catch(() => null);
  if (draft) await expectError(() => Col.recordReminder(acc, { channel: "email", invoiceIds: [draft.id] }), says("not found", 404), "a draft cannot be reminded");
  await expectError(() => prisma.invoiceReminder.create({ data: { firmId: other.id, invoiceId: mid.id, sentOn: today, channel: "email", createdById: stranger.userId } }), dbSays("REMINDER_INVOICE"), "the database refuses a reminder on another firm's invoice");
  if (draft) await expectError(() => prisma.invoiceReminder.create({ data: { firmId: firm.id, invoiceId: draft.id, sentOn: today, channel: "email", createdById: admin.userId } }), dbSays("REMINDER_INVOICE"), "or on a draft");
  const roles = (await prisma.$queryRawUnsafe<Array<{ r: string }>>(`SELECT rolname AS r FROM pg_roles WHERE rolname IN ('archos_app_role','archos_runtime')`)).map((x) => x.r);
  for (const role of roles) {
    await expectError(() => asRole(role, firm.id, (tx) => tx.$executeRawUnsafe(`UPDATE "InvoiceReminder" SET "channel" = 'other'`)), (x: Err) => /permission denied/i.test(`${x?.message ?? ""} ${JSON.stringify(x?.meta ?? {})}`), `${role} cannot change a reminder`);
    await expectError(() => asRole(role, firm.id, (tx) => tx.$executeRawUnsafe(`DELETE FROM "InvoiceReminder"`)), (x: Err) => /permission denied/i.test(`${x?.message ?? ""} ${JSON.stringify(x?.meta ?? {})}`), `${role} cannot delete one`);
    check((await asRole(role, other.id, (tx) => tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "InvoiceReminder"`)) as Array<{ n: number }>)[0].n === 0, `${role} sees no reminder of another firm`);
  }
  check(FIRM_TABLES.findIndex((x) => x.table === "InvoiceReminder") >= 0 && FIRM_TABLES.findIndex((x) => x.table === "InvoiceReminder") < FIRM_TABLES.findIndex((x) => x.table === "Invoice"), "reminders are in the firm's data download and are deleted before invoices");

  console.log("[7] The overdue alert");
  const overdue = (a: Awaited<ReturnType<typeof getAlertCentre>>) => a.alerts.filter((x) => x.rule === "invoice_overdue");
  const ad = overdue(await getAlertCentre(admin)), ac = overdue(await getAlertCentre(acc));
  check(ad.length === 3 && ad.map((x) => x.link?.id).sort().join() === [mid.id, walk.id, recent.id].sort().join() && ac.length === 3, "Admin and Accounts get one alert per unpaid invoice past its due date (not the paid one, not the one not due)");
  check(ad.every((x) => x.toMe && x.severity !== "update" && !/₹|\d{4,}/.test(`${x.title} ${x.detail}`.replace(/TST\/\d\d-\d\d\/\d{4}/g, ""))), "the alert is addressed to them and carries no amount");
  check(ad.find((x) => x.link?.id === mid.id)?.severity === "critical" && ad.find((x) => x.link?.id === recent.id)?.severity === "warning", "a warning becomes critical once it has been open longer than the escalation days");
  check(overdue(await getAlertCentre(tl)).length === 0 && overdue(await getAlertCentre(staff)).length === 0 && overdue(await getAlertCentre(stranger)).length === 0, "Team Leads, Staff and other firms never get it");
  await updateAlertRules(admin, { rules: [{ key: "invoice_overdue", days: 10 }] });
  check(overdue(await getAlertCentre(admin)).length === 2, "with 10 days set, the invoice 5 days late no longer fires");
  await updateAlertRules(admin, { rules: [{ key: "invoice_overdue", enabled: false }] });
  check(overdue(await getAlertCentre(admin)).length === 0, "and the rule can be switched off");

  console.log("[8] Routes");
  const call = (userId: string) => ListRoute.GET(new NextRequest("http://x/api/v1/collections", { headers: { "x-test-user-id": userId } }), { params: Promise.resolve({}) });
  const ok = await call(acc.userId);
  check(ok.status === 200 && (await ok.json()).clients.length === 2 && (await call(staff.userId)).status === 403 && (await call(tl.userId)).status === 403, "the route passes the same rules");
}

main().then(async () => { const f = summary("collections"); await prisma.$disconnect(); process.exit(f ? 1 : 0); }).catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
