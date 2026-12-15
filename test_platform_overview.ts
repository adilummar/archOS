/**
 * The Super Admin's dashboard, firm notes, payment reminders and data download (docs/SAAS_PLAN.md step 4) against the real local database.
 * WRITES test rows: test_ws_kit refuses anything but archos_remed* / archos_cr_test. `npx tsx test_platform_overview.ts <file>` also saves a ZIP.
 */
import { writeFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { prisma, check, expectError, summary, mkFirm, mkUser, mkProject, mkTask, daysAgo, uid, deleteFirmNow } from "./test_ws_kit";
import { addFirmNote, deleteFirmNote, getFirmCare, getOverview } from "./src/services/platform-overview.service";
import { exportFirm } from "./src/services/firm-export.service";
import { addDays, dayText, subscriptionStatus, todayInIndia, type SubscriptionFacts } from "./src/lib/subscription";
import { crc32, csvCell, zip } from "./src/lib/csv-zip";
import { mailtoLink, reminderFor } from "./src/lib/reminders";

const actor = { id: "test-admin", email: "tester@platform.local", ip: "10.0.0.1" };
const status = (code: number) => (e: any) => e?.statusCode === code;
const today = todayInIndia();

/** Reads a ZIP through its directory, checking every checksum. */
function unzip(b: Buffer): Map<string, string> {
  const end = b.length - 22, files = new Map<string, string>();
  if (b.readUInt32LE(end) !== 0x06054b50) throw new Error("no end record");
  let p = b.readUInt32LE(end + 16);
  for (let i = 0; i < b.readUInt16LE(end + 10); i++) {
    if (b.readUInt32LE(p) !== 0x02014b50) throw new Error("bad directory");
    const crc = b.readUInt32LE(p + 16), size = b.readUInt32LE(p + 20), full = b.readUInt32LE(p + 24), nameLen = b.readUInt16LE(p + 28), at = b.readUInt32LE(p + 42);
    const name = b.toString("utf8", p + 46, p + 46 + nameLen);
    if (b.readUInt32LE(at) !== 0x04034b50 || b.readUInt32LE(at + 14) !== crc) throw new Error("bad local header");
    const data = inflateRawSync(b.subarray(at + 30 + b.readUInt16LE(at + 26), at + 30 + b.readUInt16LE(at + 26) + size));
    if (data.length !== full || crc32(data) !== crc) throw new Error(`damaged: ${name}`);
    files.set(name, data.toString("utf8"));
    p += 46 + nameLen;
  }
  return files;
}

async function main() {
  console.log("[1] CSV and ZIP");
  check(crc32(Buffer.from("123456789")) === 0xcbf43926, "the checksum matches the published test value");
  check(csvCell('a "b", c') === '"a ""b"", c"' && csvCell("plain") === "plain" && csvCell("two\nlines") === '"two\nlines"', "quotes, commas and line breaks are kept");
  check(csvCell("=HYPERLINK(1)") === "'=HYPERLINK(1)" && csvCell("@SUM(1)") === "'@SUM(1)" && csvCell("+91 98765 43210") === "+91 98765 43210" && csvCell("-12.5") === "-12.5", "formulas cannot run in Excel; phone numbers and amounts stay as they are");
  check(unzip(zip([{ name: "é.csv", content: "ü" }, { name: "b.txt", content: "" }])).get("é.csv") === "ü", "a small ZIP reads back");

  console.log("[2] Dashboard");
  const before = await getOverview();
  const mk = async (sub: Partial<{ kind: string; endsOn: string }>) => {
    const f = await mkFirm();
    const data = { kind: sub.kind ?? "open", endsOn: sub.endsOn ? new Date(`${sub.endsOn}T00:00:00Z`) : null };
    await prisma.subscription.upsert({ where: { firmId: f.id }, create: { firmId: f.id, ...data }, update: data });
    return f;
  };
  const ending = await mk({ kind: "trial", endsOn: addDays(today, 3) }), later = await mk({ kind: "trial", endsOn: addDays(today, 12) });
  const late = await mk({ kind: "paid", endsOn: addDays(today, -2) }), locked = await mk({ kind: "paid", endsOn: addDays(today, -20) });
  const quiet = await mk({}), gone = await mk({ kind: "paid", endsOn: addDays(today, -2) });
  await prisma.firm.update({ where: { id: quiet.id }, data: { createdAt: daysAgo(60) } });
  await prisma.firm.update({ where: { id: gone.id }, data: { status: "SUSPENDED", archivedAt: new Date() } });
  const seq = Math.floor(Math.random() * 1e8) + 1000;
  const invoice = (n: number, over: object) => prisma.billingInvoice.create({ data: {
    number: `QO/${seq + n}`, financialYear: 2199, sequence: seq + n, issuedOn: new Date(`${today}T00:00:00Z`), firmName: "x", planKey: "starter", planName: "Starter", months: 3,
    startsOn: new Date(`${addDays(today, -5)}T00:00:00Z`), endsOn: new Date(`${addDays(today, 80)}T00:00:00Z`), seller: {}, buyer: {}, taxable: 3000, gstRate: 18, cgst: 270, sgst: 270, igst: 0, total: 3540, createdBy: "test", ...over } as any });
  await invoice(1, { firmId: late.id });
  await invoice(2, { firmId: later.id, status: "paid", paidOn: new Date(`${today}T00:00:00Z`), amountReceived: 3540, method: "upi" });
  await invoice(3, { firmId: gone.id });
  const o = await getOverview(), row = (id: string) => o.attention.find((a) => a.firmId === id);
  check(o.firms === before.firms + 5 && o.archived === before.archived + 1, "an archived firm is counted apart");
  check(row(ending.id)?.lines[0] === `Free trial until ${dayText(addDays(today, 3))}`, "a trial ending in 3 days is on the list");
  check(!row(later.id), "one ending in 12 days is not");
  check(row(late.id)?.state === "grace" && row(late.id)!.lines.length === 2 && row(late.id)!.lines[1].includes(`QO/${seq + 1}`), "a late payment is, with its invoice");
  check(row(locked.id)?.state === "read_only" && !row(gone.id), "a read-only firm is; an archived one is not");
  const order = o.attention.filter((a) => a.until).map((a) => a.until!);
  check(order.join() === [...order].sort().join(), "what ends first comes first");
  check(Math.abs(o.money.monthly - before.money.monthly - 1000) < 0.01, "3 months for 3,000 adds 1,000 to the monthly income, without GST");
  check(Math.abs(o.money.received - before.money.received - 3540) < 0.01, "the payment is in this month's total");
  check(Math.abs(o.money.unpaid - before.money.unpaid - 3540) < 0.01 && o.money.unpaidCount === before.money.unpaidCount + 1, "only a present firm's unpaid invoice is waited for");
  check(o.counts.trial === before.counts.trial + 2 && o.counts.grace === before.counts.grace + 1, "the counts per state add up");
  const total = o.quiet.length + o.quietMore, was = before.quiet.length + before.quietMore;
  check(total === was + 1, "an old firm that never used it is quiet; new and read-only ones are not listed");

  console.log("[3] Usage and notes");
  const admin = await mkUser(quiet.id, "admin", "Asha, \"Lead\""), staff = await mkUser(quiet.id, "staff", "=Bala");
  const hash = "$2b$10$secretsecretsecret";
  await prisma.user.update({ where: { id: admin.id }, data: { passwordHash: hash } });
  await prisma.userProfile.create({ data: { userId: admin.id, firmId: quiet.id, photo: "data:image/png;base64,AAAA" } });
  const { project } = await mkProject(quiet.id, null, [staff.id], { stage: true });
  const task = await mkTask(quiet.id, project.id, staff.id);
  check((await getFirmCare(quiet.id)).usage.lastUsedOn === null, "no use yet");
  await prisma.activityLog.create({ data: { id: uid("al"), firmId: quiet.id, userId: admin.id, entity: "task", entityId: task.id, action: "created", description: "x", createdAt: daysAgo(1) } as any });
  const care = await getFirmCare(quiet.id);
  check(care.usage.lastUsedOn === todayInIndia(daysAgo(1)) && care.usage.people === 2 && care.usage.projects === 1 && care.usage.tasks === 1, "last day of use, people, projects and tasks");
  const after = await getOverview();
  check(after.quiet.length + after.quietMore === total - 1, "a firm used yesterday is no longer quiet");
  await expectError(() => addFirmNote(actor, quiet.id, "  "), status(400), "an empty note is refused");
  await expectError(() => addFirmNote(actor, "nope", "x"), status(404), "as is one for an unknown firm");
  const note = await addFirmNote(actor, quiet.id, " Called, wants Growth ");
  check((await getFirmCare(quiet.id)).notes[0].text === "Called, wants Growth" && note.createdBy === actor.email, "a note is kept with who wrote it");
  await expectError(() => deleteFirmNote(late.id, note.id), status(404), "it can only be deleted under its own firm");

  console.log("[4] Data download");
  const { fileName, data } = await exportFirm(actor, quiet.id);
  if (process.argv[2]) writeFileSync(process.argv[2], data);
  const files = unzip(data), everything = [...files.values()].join("\n");
  check(/^[\w-]+-archos-data-\d{4}-\d\d-\d\d\.zip$/.test(fileName), `file name ${fileName}`);
  check(["Company.csv", "Team.csv", "Projects.csv", "Project stages.csv", "Project team.csv", "Tasks.csv", "Activity log.csv"].every((f) => files.has(f)), `the files are there: ${[...files.keys()].join(", ")}`);
  check(!everything.includes("passwordHash") && !everything.includes(hash), "no password, not even scrambled");
  check(!everything.includes("wants Growth") && !everything.includes("enabledFeatures"), "nor your notes or platform settings");
  check(files.get("Team profiles.csv")!.includes("(picture, not included)") && !everything.includes("base64"), "pictures are named, not pasted into a cell");
  check(files.get("Tasks.csv")!.split("\r\n")[0].includes("assigneeId,assignee,") && files.get("Tasks.csv")!.includes("'=Bala"), "people appear by name next to their id, and a name cannot run as a formula");
  check(files.get("Team.csv")!.includes('"Asha, ""Lead"""'), "a name with a comma stays in one cell");
  check((await prisma.platformAuditLog.count({ where: { firmId: quiet.id, action: "firm_exported" } })) === 1, "the download is in the log");
  check(!everything.includes(late.id), "nothing from another firm");
  await expectError(() => exportFirm(actor, "nope"), status(404), "an unknown firm is 'not found'");
  const busiest = await prisma.task.groupBy({ by: ["firmId"], _count: true, orderBy: { _count: { firmId: "desc" } }, take: 1 });
  check(unzip((await exportFirm(actor, busiest[0].firmId)).data).size > 5, "a firm with a lot of data downloads too");

  console.log("[5] Reminders");
  const seller = { legalName: "Archos Labs", email: "pay@x.in", phone: "98", paymentNote: "UPI: a@b" };
  const write = (facts: SubscriptionFacts, unpaid: { number: string; total: number } | null = null, firmStatus = "ACTIVE") =>
    reminderFor({ firmName: "Vastu", to: "acc@v.in", status: subscriptionStatus(facts, firmStatus, today), unpaid, seller, today });
  const paid = (n: number, cancelled = false) => ({ kind: "paid" as const, endsOn: addDays(today, n), cancelled });
  const due = write(paid(-2), { number: "A/1", total: 3540 })!;
  check(due.body.includes("Invoice A/1") && due.body.includes("UPI: a@b") && due.body.includes(dayText(addDays(today, 5))) && due.to === "acc@v.in", "a late payment: invoice, how to pay and the last day of full access");
  check(write({ kind: "trial", endsOn: addDays(today, 2), cancelled: false })!.subject.includes("trial ends") && write(paid(5))!.subject.includes("renewal") && write(paid(-20))!.subject.includes("read-only"), "a trial, a renewal and a read-only firm each get their own text");
  check(!write(paid(60)) && !write(paid(5, true)) && !write({ kind: "open", endsOn: null, cancelled: false }) && !write(paid(5), null, "SUSPENDED"), "no reminder when nothing is due, cancelled or suspended");
  check(write(paid(60), { number: "A/2", total: 10 })!.subject.includes("A/2"), "an unpaid invoice alone is enough");
  const link = new URL(mailtoLink({ to: "a@b.in", subject: "x & y?", body: "one\ntwo & three" }));
  check(link.searchParams.get("subject") === "x & y?" && link.searchParams.get("body") === "one\r\ntwo & three", "the email link keeps the text whole");

  await prisma.billingInvoice.updateMany({ where: { number: { in: [1, 2, 3].map((n) => `QO/${seq + n}`) } }, data: { status: "cancelled", cancelledAt: new Date(), cancelReason: "test" } });
  await prisma.firm.update({ where: { id: gone.id }, data: { archivedAt: null } });
  for (const f of [ending, later, late, locked, quiet, gone]) await deleteFirmNow(actor, f.id);
  check((await prisma.firmNote.count({ where: { firmId: quiet.id } })) === 0, "notes go with the firm");
  process.exitCode = summary("platform overview") ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
