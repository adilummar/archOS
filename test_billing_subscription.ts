process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Subscriptions, read-only enforcement, payments and invoices (docs/SAAS_PLAN.md step 3, migration 20261218_subscriptions_billing) against
 * the real local database. WRITES test rows: test_ws_kit refuses anything but archos_remed* / archos_cr_test.
 * Invoices cannot be deleted, so every run numbers its own in a random financial year far in the future.
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, mkProject, uid, asRole, deleteFirmNow } from "./test_ws_kit";
import { NextRequest } from "next/server";
import { BillingService } from "./src/services/billing.service";
import { PlatformService } from "./src/services/platform.service";
import { PlanService } from "./src/services/plan.service";
import { getAuthContext } from "./src/services/auth.service";
import { clearTenantCaches } from "./src/lib/tenant-cache";
import { withAuthTx } from "./src/lib/db-tx";
import { withAuth } from "./src/lib/api-utils";
import { addDays, periodEnd, todayInIndia } from "./src/lib/subscription";
import { parseNewFirm } from "./src/lib/platform-firm-input";
import * as Projects from "./src/services/project.service";
import { getCategories } from "./src/services/category.service";
import { listMeetingTypes } from "./src/services/meeting-type.service";

const actor = { id: "test-admin", email: "tester@platform.local", ip: "10.0.0.1" };
const status = (code: number) => (e: any) => e?.statusCode === code;
const readOnly = (e: any) => e?.statusCode === 403 && e.code === "FIRM_READ_ONLY";
const today = todayInIndia();
const YEAR = 2030 + Math.floor(Math.random() * 60); // parseDay allows up to 2100
const buyer = { name: "Studio Asha", address: "Kochi", gstin: "", stateCode: "32" };

async function main() {
  const settingsBefore = await prisma.billingSettings.findUniqueOrThrow({ where: { id: 1 } });
  await BillingService.saveSettings(actor, { legalName: "QA Seller", address: "Kochi", stateCode: "27", gstin: "27AAPFU0939F1ZV", sacCode: "998314", gstRate: 18, invoicePrefix: "QA" });
  const plan = await PlanService.createPlan(actor, { name: uid("Bill plan"), projectLimit: 20, monthlyPrice: 1000 });

  console.log("\n[1] New firms");
  const mk = async (planType: string) => {
    const adminEmail = `${uid("adm")}@t.local`;
    const f = await PlatformService.createFirmWithAdmin(actor, parseNewFirm({ name: uid("Billing Test"), adminName: "Asha", adminEmail, planType }));
    const admin = await prisma.user.update({ where: { email: adminEmail }, data: { mustChangePassword: false } });
    return { id: f.id, admin };
  };
  const t = await mk("trial");
  const b = await BillingService.getFirmBilling(t.id);
  check(b.status.state === "trial" && b.status.endsOn === addDays(today, 14), "a trial firm gets 14 days");
  check(b.nextStart === addDays(today, 15), "its first paid period starts after the trial");
  const p = await mk("starter");
  check((await BillingService.getFirmBilling(p.id)).status.state === "grace", "a firm on a paid plan starts with its first payment due and full access");
  const old = await mkFirm();
  check((await BillingService.getFirmBilling(old.id)).status.state === "open", "a firm without a subscription row keeps full access");

  console.log("\n[2] Read-only is enforced on the server");
  const ctxFull = await getAuthContext(t.admin.id);
  check(ctxFull.readOnly === undefined, "during the trial there is no restriction");
  const { project } = await mkProject(t.id, null, []);
  const set = (endsOn: string, kind = "trial") => BillingService.changeSubscription(actor, t.id, { kind, endsOn, reason: "test" });
  await set(addDays(today, -1));
  const ro = await getAuthContext(t.admin.id);
  check(ro.readOnly === true, "the day after the trial ends it is read-only, without waiting for a cache");
  check((await Projects.getProject(ro, project.id))?.id === project.id, "everything can still be read");
  check((await getCategories(ro)).length === 0 && (await listMeetingTypes(ro)).length === 0, "lists that fill themselves on first use open too, and save nothing");
  await expectError(() => Projects.updateProject(ro, project.id, { name: "X" }), readOnly, "a service called directly cannot save (database transaction)");
  await expectError(() => withAuthTx(ro, (tx) => tx.$executeRaw`UPDATE "Firm" SET "phone" = 'x' WHERE "id" = ${t.id}`), readOnly, "nor can raw SQL");
  await expectError(() => withAuthTx(ro, async (tx) => { await tx.$executeRawUnsafe("SET TRANSACTION READ WRITE"); }), () => true, "and the transaction cannot be switched back");
  const call = async (method: string) => {
    const handler = withAuth(async () => { const { NextResponse } = await import("next/server"); return NextResponse.json({ reached: true }); });
    const res = await handler(new NextRequest("http://x/api", { method, headers: { "x-test-user-id": t.admin.id } }));
    return [res.status, (await res.json()).code ?? "ok"].join(" ");
  };
  check((await call("GET")) === "200 ok", "routes: reading works");
  for (const m of ["POST", "PUT", "PATCH", "DELETE"]) check((await call(m)) === "403 FIRM_READ_ONLY", `routes: ${m} is refused before the handler runs`);
  await set(addDays(today, -31));
  await expectError(() => getAuthContext(t.admin.id), (e: any) => e.message === "FIRM_SUSPENDED", "31 days after the end it is suspended");
  check((await call("GET")) === "403 FIRM_SUSPENDED", "routes: then nothing works");
  await set(addDays(today, 5));
  check((await getAuthContext(t.admin.id)).readOnly === undefined, "extending the trial opens it at once");
  clearTenantCaches();

  console.log("\n[3] Invoices and payments");
  const D = `${YEAR}-06-10`;
  const body = (o: object = {}) => ({ planKey: plan.key, months: 1, startsOn: addDays(today, 6), taxable: 1000, buyer, ...o });
  const a = await BillingService.createInvoice(actor, t.id, body(), D);
  const yy = String(YEAR % 100).padStart(2, "0"), next = String((YEAR + 1) % 100).padStart(2, "0");
  check(a.number === `QA/${yy}-${next}/${String(a.sequence).padStart(4, "0")}` && a.status === "unpaid", `an unpaid invoice: ${a.number}`);
  check(a.igst === 180 && a.cgst === 0 && a.total === 1180, "another state: IGST 18%");
  check((await BillingService.getFirmBilling(t.id)).status.state === "trial", "an unpaid invoice changes nothing yet");
  check((await BillingService.getFirmBilling(t.id)).buyer?.name === "Studio Asha", "the customer's details are remembered");
  await expectError(() => BillingService.createInvoice(actor, t.id, body({ startsOn: addDays(a.endsOn, 0) }), D), status(409), "a second invoice for the same days is refused");
  const paid = await BillingService.payInvoice(actor, a.id, { paidOn: today, method: "upi", reference: "UTR1", amountReceived: 1080 }, D);
  const after = await BillingService.getFirmBilling(t.id);
  check(paid.status === "paid" && paid.amountReceived === 1080, "the payment is recorded, also when tax was deducted");
  check(after.status.state === "active" && after.status.endsOn === periodEnd(addDays(today, 6), 1), "the firm is paid until the end of the period");
  check((await prisma.firm.findUniqueOrThrow({ where: { id: t.id } })).planType === plan.key, "and is on the plan it paid for");
  await expectError(() => BillingService.payInvoice(actor, a.id, { paidOn: today, method: "upi" }, D), status(409), "it cannot be paid twice");
  const c = await BillingService.createInvoice(actor, t.id, body({ startsOn: after.nextStart, months: 12, payment: { paidOn: today, method: "bank" } }), D);
  check(c.status === "paid" && c.sequence === a.sequence + 1, "invoice and payment in one step, next number");
  check((await BillingService.getFirmBilling(t.id)).status.endsOn === periodEnd(after.nextStart, 12), "a year more");

  console.log("\n[4] Cancelling");
  await expectError(() => BillingService.cancelInvoice(actor, a.id, "wrong"), status(409), "an earlier paid invoice waits for the later one");
  await expectError(() => BillingService.cancelInvoice(actor, c.id, " "), status(400), "a reason is needed");
  check((await BillingService.cancelInvoice(actor, c.id, "Wrong period")).datesRestored, "cancelling the last one");
  check((await BillingService.getFirmBilling(t.id)).status.endsOn === after.status.endsOn, "puts the date back");
  await BillingService.cancelInvoice(actor, a.id, "Payment bounced");
  const back = await BillingService.getFirmBilling(t.id);
  check(back.status.state === "trial" && back.status.endsOn === addDays(today, 5), "cancelling the first puts the trial back");
  check((await prisma.firm.findUniqueOrThrow({ where: { id: t.id } })).planType === "trial", "and the plan");
  const e = await BillingService.createInvoice(actor, t.id, body({ payment: { paidOn: today, method: "cash" } }), D);
  check(e.sequence === c.sequence + 1, "a cancelled number is never used again");
  await BillingService.changeSubscription(actor, t.id, { kind: "paid", endsOn: addDays(today, 400), reason: "agreed" });
  check(!(await BillingService.cancelInvoice(actor, e.id, "Wrong")).datesRestored && (await BillingService.getFirmBilling(t.id)).status.endsOn === addDays(today, 400), "dates changed by hand since then are left alone");

  console.log("\n[5] The database protects invoices");
  const locked = (er: any) => /INVOICE_LOCKED/.test(er?.message);
  await expectError(() => prisma.billingInvoice.update({ where: { id: e.id }, data: { total: 1 } }), () => true, "a cancelled invoice cannot change");
  const f = await BillingService.createInvoice(actor, t.id, body(), D);
  await expectError(() => prisma.billingInvoice.update({ where: { id: f.id }, data: { firmName: "Other" } }), locked, "nor the name on an open one");
  await expectError(() => prisma.billingInvoice.delete({ where: { id: f.id } }), locked, "nothing can be deleted");
  for (const table of ["subscription", "billingInvoice", "billingSettings"] as const) {
    await expectError(() => asRole("archos_app_role", t.id, (tx: any) => tx[table].findMany()), () => true, `firms cannot read ${table}`);
  }
  const both = await Promise.all([0, 1, 2, 3].map(async () => { const x = await mk("starter"); return BillingService.createInvoice(actor, x.id, { ...body(), startsOn: today }, D); }));
  const seq = both.map((i) => i.sequence).sort((x, y) => x - y);
  check(new Set(seq).size === 4 && seq[3] - seq[0] === 3, `four at the same moment get four numbers in a row (${seq.join(", ")})`);

  console.log("\n[6] Deleting a firm");
  await deleteFirmNow(actor, t.id);
  check((await BillingService.getInvoice(a.id)).firmName.startsWith("Billing Test"), "its invoices stay");
  check((await prisma.subscription.findUnique({ where: { firmId: t.id } })) === null, "its subscription goes");
  await expectError(() => BillingService.payInvoice(actor, f.id, { paidOn: today, method: "upi" }, D), status(404), "an open invoice of a deleted firm cannot be paid");
  const log = await prisma.platformAuditLog.findMany({ where: { firmId: t.id }, select: { action: true } });
  check(["subscription_changed", "invoice_created", "invoice_paid", "invoice_cancelled"].every((x) => log.some((l) => l.action === x)), "everything is in the Activity log");

  const { updatedAt: _u, ...restore } = settingsBefore;
  await prisma.billingSettings.update({ where: { id: 1 }, data: restore });
  return summary("subscriptions and billing");
}
main().then((n) => process.exit(n ? 1 : 0)).catch((e) => { console.error(e); process.exit(1); });
