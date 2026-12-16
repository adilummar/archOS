process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Settings > Company Details (migration 20261219_company_details) and the invoices that use them, against the real local database.
 * WRITES test rows: test_ws_kit refuses anything but archos_remed* / archos_cr_test.
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser } from "./test_ws_kit";
import { NextRequest } from "next/server";
import { parseCompanyDetails } from "./src/lib/company-details";
import { getCompanyDetails, saveCompanyDetails } from "./src/services/company-details.service";
import { updateFirmSettings } from "./src/services/settings.service";
import { BillingService } from "./src/services/billing.service";
import { GET, PUT } from "./src/app/api/v1/settings/company/route";

const GSTIN = "27AAPFU0939F1ZV";
const good = { legalName: "Asha Architects LLP", address: "MG Road\nMumbai 400001", stateCode: "27", gstin: GSTIN, pan: "", billingEmail: "Pay@Asha.in" };
const says = (text: string, code = 400) => (e: any) => e?.statusCode === code && e.message.includes(text);

async function main() {
  console.log("[1] Rules");
  const p = parseCompanyDetails(good);
  check(p.pan === "AAPFU0939F" && p.billingEmail === "pay@asha.in", "the PAN is taken from the GSTIN, the email is tidied");
  check(parseCompanyDetails({ ...good, stateCode: "", gstin: ` ${GSTIN.toLowerCase()} ` }).stateCode === "27", "so is the state, and small letters are fine");
  check(parseCompanyDetails({ ...good, gstin: "", pan: "" }).gstin === "", "a firm without GST or PAN can save");
  const bad = async (patch: object, text: string) => expectError(async () => parseCompanyDetails({ ...good, ...patch }), says(text), `refused: ${text}`);
  await bad({ gstin: "27AAPFU0939F1ZX" }, "GSTIN is not valid");
  await bad({ stateCode: "32" }, "does not match the GSTIN");
  await bad({ pan: "AAAAA1111A" }, "PAN does not match");
  await bad({ gstin: "", pan: "123" }, "PAN is not valid");
  await bad({ gstin: "", stateCode: "" }, "Choose the state");
  await bad({ legalName: " " }, "Registered name is required");
  await bad({ address: "" }, "Registered address is required");

  console.log("[2] Who may use it");
  const a = await mkFirm(), b = await mkFirm();
  const admin = ctxOf(await mkUser(a.id, "admin")), other = ctxOf(await mkUser(b.id, "admin"));
  const first = await getCompanyDetails(admin);
  check(!first.saved && first.details.legalName === a.name && first.details.billingEmail === a.email, "before saving it offers what the profile says");
  check((await BillingService.getFirmBilling(a.id)).company === null, "and the Super Admin sees that nothing was entered");
  for (const role of ["staff", "team_lead", "accounts"] as const) {
    const ctx = ctxOf(await mkUser(a.id, role));
    await expectError(() => getCompanyDetails(ctx), says("Only an Admin", 403), `${role} cannot read it`);
    await expectError(() => saveCompanyDetails(ctx, good), says("Only an Admin", 403), `${role} cannot change it`);
  }
  check((await saveCompanyDetails(admin, good)).saved && (await getCompanyDetails(admin)).details.address === good.address, "an Admin saves and reads it back");
  check((await getCompanyDetails(other)).details.legalName === b.name && (await prisma.firm.findUniqueOrThrow({ where: { id: b.id } })).legalName === "", "the other firm is untouched");
  check((await prisma.activityLog.count({ where: { firmId: a.id, description: "Company details updated" } })) === 1, "it is in the firm's activity log");
  await updateFirmSettings(admin, { phone: "2", gstin: "nonsense" } as any);
  check((await prisma.firm.findUniqueOrThrow({ where: { id: a.id } })).gstin === GSTIN, "the general settings cannot put an unchecked GSTIN in");

  console.log("[3] The route");
  const call = async (h: any, method: string, body?: object) => {
    const res = await h(new NextRequest("http://x/api", { method, headers: { "x-test-user-id": admin.userId }, body: body && JSON.stringify(body) }));
    return { status: res.status, body: await res.json() };
  };
  check((await call(GET, "GET")).body.details.legalName === good.legalName, "GET answers the details");
  const wrong = await call(PUT, "PUT", { ...good, gstin: "X" });
  check(wrong.status === 400 && wrong.body.error.includes("GSTIN"), "PUT explains what is wrong");
  await BillingService.changeSubscription({ id: "t", email: "t@platform.local", ip: "" } as any, a.id, { kind: "trial", endsOn: "2026-12-01", reason: "test" });
  const ro = await call(PUT, "PUT", good);
  check(ro.status === 403 && ro.body.code === "FIRM_READ_ONLY", "a read-only firm cannot save");

  console.log("[4] Invoices");
  const bill = { billName: "Old name", billAddress: "Old", billGstin: "", billState: "32" };
  for (const firmId of [a.id, b.id]) await prisma.subscription.upsert({ where: { firmId }, create: { firmId, ...bill }, update: bill });
  const forA = await BillingService.getFirmBilling(a.id);
  check(forA.buyer.name === good.legalName && forA.buyer.gstin === GSTIN && forA.buyer.stateCode === "27", "the next invoice starts from the firm's own details");
  check(forA.company?.pan === "AAPFU0939F" && forA.company.billingEmail === "pay@asha.in", "the Super Admin sees the PAN and where to send it");
  check((await BillingService.getFirmBilling(b.id)).buyer.name === "Old name", "a firm that entered nothing keeps the last invoice's details");

  process.exitCode = summary("company details") ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
