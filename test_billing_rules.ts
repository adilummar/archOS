/** Subscription dates, GST and invoice numbers (src/lib/subscription.ts, src/lib/billing.ts). Pure: no database. */
import { addDays, dayText, daysBetween, firmNotice, isDay, nextPeriodStart, periodEnd, statusText, subscriptionStatus, todayInIndia, type SubscriptionKind } from "./src/lib/subscription";
import { financialYear, invoiceNumber, isGstin, parseAmount, parseInvoice, parsePayment, parseSellerSettings, parseSubscriptionChange, taxOn } from "./src/lib/billing";

let passed = 0, failed = 0;
const eq = (got: unknown, want: unknown, name: string) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) passed++; else failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${name}${ok ? "" : `\n        got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};
const refuses = (fn: () => unknown, text: RegExp, name: string) => {
  try { fn(); eq("no error", String(text), name); } catch (e) { eq(text.test((e as Error).message), true, `${name}: ${(e as Error).message}`); }
};
const at = (kind: SubscriptionKind, endsOn: string | null, today: string, cancelled = false, firm = "ACTIVE") => subscriptionStatus({ kind, endsOn, cancelled }, firm, today);

console.log("\n[1] Days");
eq(todayInIndia(new Date("2026-12-11T18:29:59Z")), "2026-12-11", "23:59 in India is still the same day");
eq(todayInIndia(new Date("2026-12-11T18:30:00Z")), "2026-12-12", "midnight in India starts the next day, not midnight UTC");
eq([addDays("2026-12-31", 1), daysBetween("2026-12-11", "2027-01-01")], ["2027-01-01", 21], "adding and counting days crosses the year");
eq([isDay("2026-02-29"), isDay("2028-02-29"), isDay("2026-2-9")], [false, true, false], "only real days are accepted");
eq(["2027-01-01", "2027-01-31", "2028-01-31", "2026-12-12"].map((d) => periodEnd(d, 1)), ["2027-01-31", "2027-02-27", "2028-02-28", "2027-01-11"], "one month");
eq([periodEnd("2027-04-01", 12), periodEnd("2028-02-29", 12)], ["2028-03-31", "2029-02-27"], "a year");
eq(dayText("2026-12-05"), "5 Dec 2026", "dates are written out");

console.log("\n[2] States on their first and last days");
eq(subscriptionStatus(null, "ACTIVE", "2026-12-11").state, "open", "a firm without a subscription row has full access");
eq(["2026-12-25", "2026-12-26", "2027-01-24", "2027-01-25"].map((d) => at("trial", "2026-12-25", d).state), ["trial", "read_only", "read_only", "suspended"], "trial: no grace, 30 days read-only, then suspended");
eq(["2026-12-25", "2026-12-26", "2027-01-01", "2027-01-02", "2027-01-31", "2027-02-01"].map((d) => at("paid", "2026-12-25", d).state), ["active", "grace", "grace", "read_only", "read_only", "suspended"], "paid: 7 days grace, 30 days read-only, then suspended");
eq(["2026-12-25", "2026-12-26"].map((d) => at("paid", "2026-12-25", d, true).state), ["active", "read_only"], "cancelled: full access to the end, no grace");
eq([at("paid", "2027-12-25", "2026-12-11", false, "SUSPENDED").state, at("open", null, "2026-12-11", false, "SUSPENDED").byHand], ["suspended", true], "suspending by hand always wins");
eq([statusText(at("paid", "2026-12-25", "2026-12-27")), statusText(at("trial", "2026-01-01", "2026-12-27"))], ["Payment due. Full access until 1 Jan 2027", "Suspended. The trial ended on 1 Jan 2026"], "the Super Admin's line");

console.log("\n[3] The next period");
const T = "2026-12-28";
eq(nextPeriodStart(at("trial", "2026-12-30", T), null, T), "2026-12-31", "during a trial: after it");
eq(nextPeriodStart(at("paid", "2026-12-25", T), null, T), "2026-12-26", "late payment: the grace days are part of the new period");
eq([at("paid", "2026-12-01", T), at("paid", "2026-01-01", T), at("open", null, T), at("trial", "2026-12-20", T)].map((s) => nextPeriodStart(s, null, T)), [T, T, T, T], "read-only, suspended or no end date: today");
eq(nextPeriodStart(at("paid", "2026-12-31", T), "2027-01-31", T), "2027-02-01", "never inside a period that already has an invoice");

console.log("\n[4] What the firm is told");
const say = (s: ReturnType<typeof at>, admin: boolean, d: string) => firmNotice(s, admin, d)?.text ?? null;
eq(say(at("trial", "2026-12-25", "2026-12-17"), true, "2026-12-17"), null, "nothing 8 days before the end");
eq(say(at("trial", "2026-12-25", "2026-12-18"), true, "2026-12-18"), "Your free trial ends in 7 days (25 Dec 2026). After that your workspace becomes read-only until you choose a plan.", "the Admin hears 7 days before");
eq(say(at("paid", "2026-12-25", "2026-12-25"), true, "2026-12-25"), "Your subscription is due for renewal today (25 Dec 2026).", "on the last day");
eq([say(at("paid", "2026-12-25", "2026-12-28"), false, "2026-12-28"), say(at("trial", "2026-12-25", "2026-12-25"), false, "2026-12-25")], [null, null], "staff are not told about payments");
eq(!!say(at("paid", "2026-12-25", "2027-01-05"), false, "2027-01-05"), true, "staff are told when it is read-only");

console.log("\n[5] GST");
const me = { gstin: "32AAAAA0000A1ZX", stateCode: "32", gstRate: 18 };
eq(taxOn(1000, me, "32"), { gstRate: 18, cgst: 90, sgst: 90, igst: 0, total: 1180 }, "same state: CGST and SGST");
eq(taxOn(1000, me, "29"), { gstRate: 18, cgst: 0, sgst: 0, igst: 180, total: 1180 }, "another state: IGST");
eq(taxOn(1000, { ...me, gstin: "" }, "29"), { gstRate: 0, cgst: 0, sgst: 0, igst: 0, total: 1000 }, "not registered: no GST");
eq(taxOn(1999.99, me, ""), { gstRate: 18, cgst: 180, sgst: 180, igst: 0, total: 2359.99 }, "paise are rounded per tax and add up");
eq(taxOn(0.1, me, "29").total, 0.12, "no floating-point dust");
// 27AAPFU0939F1ZV is the sample number used in public GSTIN documentation.
eq([isGstin("27AAPFU0939F1ZV"), isGstin("27AAPFU0939F1ZW"), isGstin("27AAPFU0993F1ZV"), isGstin("99AAPFU0939F1ZV")], [true, false, false, false], "the check character and state code are verified");

console.log("\n[6] Invoice numbers");
eq([financialYear("2027-03-31"), financialYear("2027-04-01")], [2026, 2027], "the financial year starts in April");
eq([invoiceNumber("ARC", 2026, 1), invoiceNumber("ARCH", 2099, 99999)], ["ARC/26-27/0001", "ARCH/99-00/99999"], "number format");
eq(invoiceNumber("ARCH", 2026, 99999).length <= 16, true, "never longer than 16 characters");

console.log("\n[7] Input");
const details = { legalName: "Arch OS", address: "Kochi", stateCode: "27", gstin: " 27aapfu0939f1zv ", sacCode: "998314", gstRate: "18", invoicePrefix: "arc", email: "Bills@x.in", phone: "", paymentNote: "" };
eq([parseSellerSettings(details).gstin, parseSellerSettings(details).invoicePrefix, parseSellerSettings({ ...details, stateCode: "" }).stateCode], ["27AAPFU0939F1ZV", "ARC", "27"], "details are tidied; the state follows the GSTIN");
refuses(() => parseSellerSettings({ ...details, stateCode: "32" }), /does not match the GSTIN/, "state and GSTIN must agree");
refuses(() => parseSellerSettings({ ...details, sacCode: "" }), /SAC code/, "a GST invoice needs a SAC code");
refuses(() => parseSellerSettings({ ...details, gstin: "", stateCode: "" }), /Choose your state/, "the state is needed without GSTIN too");
eq(parseSellerSettings({ ...details, gstin: "", sacCode: "" }).gstin, "", "a business without GSTIN is fine");
const inv = { planKey: "starter", months: "3", startsOn: "2026-12-12", taxable: "5997", buyer: { name: "Studio", address: "Kochi", gstin: "", stateCode: "32" } };
eq([parseInvoice(inv, T).months, parseInvoice(inv, T).taxable, parseInvoice(inv, T).payment], [3, 5997, null], "an invoice without payment");
refuses(() => parseInvoice({ ...inv, planKey: "trial" }, T), /paid plan/, "the free trial cannot be invoiced");
refuses(() => parseInvoice({ ...inv, months: 1.5 }, T), /1 to 36/, "whole months only");
refuses(() => parseAmount("10.999", "Amount"), /two decimals/, "three decimals");
refuses(() => parseAmount("", "Amount"), /amount/, "an empty amount is not zero");
refuses(() => parsePayment({ paidOn: "2026-12-29", method: "upi" }, T), /future/, "a payment in the future");
refuses(() => parsePayment({ paidOn: T, method: "constructor" }, T), /how the payment/, "an unknown method");
refuses(() => parseSubscriptionChange({ kind: "trial", endsOn: "2026-02-30", reason: "x" }), /valid date/, "a day that does not exist");
refuses(() => parseSubscriptionChange({ kind: "open", reason: "" }), /Reason is required/, "a reason is needed");
eq(parseSubscriptionChange({ kind: "open", endsOn: "2027-01-01", cancelled: true, reason: "ok" }), { kind: "open", endsOn: null, cancelled: false, reason: "ok" }, "no end date clears the rest");

console.log(`\n=== billing rules: ${passed} passed, ${failed} failed ===`);
if (failed) process.exit(1);
