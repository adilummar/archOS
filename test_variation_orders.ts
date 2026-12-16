process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Extra work (variation orders, docs/FIRM_BUSINESS_PLAN.md step 6, migration 20261231): rules, drafts, numbering, the lock in the
 * database, the client's answer (fee + fee history + one payment + end date), withdrawing, who may see what, firm isolation, deleting a
 * project or a firm, and the routes.
 * WRITES test rows: test_ws_kit refuses anything but archos_remed* / archos_cr_test.
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, mkProject, asRole, deleteFirmNow } from "./test_ws_kit";
import { NextRequest } from "next/server";
import { isGstin } from "./src/lib/billing";
import { parseDecision, parseVo, paymentName, sendProblems, voNumber } from "./src/lib/variation-orders";
import * as V from "./src/services/variation-order.service";
import { deleteProject } from "./src/services/project.service";
import { FIRM_TABLES } from "./src/services/firm-data";
import { getTodayInTimezone } from "./src/lib/timezone";
import { addDays } from "./src/lib/staff-calendar";
import * as ListRoute from "./src/app/api/v1/variation-orders/route";
import * as ActionRoute from "./src/app/api/v1/variation-orders/[voId]/[action]/route";
import * as ProjectRoute from "./src/app/api/v1/projects/[projectId]/variation-orders/route";

type Err = { statusCode?: number; message?: string; meta?: unknown };
const says = (text: string, code = 400) => (e: Err) => e?.statusCode === code && !!e.message?.includes(text);
const dbSays = (marker: string) => (e: Err) => new RegExp(marker).test(`${e?.message ?? ""} ${JSON.stringify(e?.meta ?? {})}`);
const today = getTodayInTimezone("Asia/Kolkata");
const gstin = (() => { for (const c of "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ") { const g = `32ABCDE1234F1Z${c}`; if (isGstin(g)) return g; } throw new Error("no gstin"); })();
const actor = { id: "test-admin", email: "tester@platform.local", ip: "10.0.0.1" };
const draft = (title: string, fee: number, extraDays: number, voDate = today) => ({ title, voDate, clientName: "Mr Menon", scope: `Scope of ${title}`, fee, extraDays });

async function main() {
  console.log("[1] Rules");
  const p1 = parseVo({ title: " Extra floor ", voDate: today, fee: "1,50,000.555", extraDays: "20", scope: " x " });
  check(p1.title === "Extra floor" && p1.fee === 150000.56 && p1.extraDays === 20 && p1.scope === "x", "a fee is read with commas and rounded to paise; days are whole");
  for (const [body, name] of [
    [{ title: "", voDate: today }, "no title"], [{ title: "a", voDate: "2026-02-30" }, "a day that does not exist"], [{ title: "a", voDate: today, fee: -1 }, "a fee below 0"],
    [{ title: "a", voDate: today, extraDays: 1.5 }, "part of a day"], [{ title: "a", voDate: today, extraDays: 4000 }, "more than 3650 days"], [{ title: "a", voDate: today, scope: "x".repeat(8001) }, "a scope over 8000 characters"],
  ] as const) await expectError(async () => parseVo(body), (x: Err) => x?.statusCode === 422, `extra work refuses ${name}`);
  check(sendProblems({ title: "a", scope: "", fee: 0, extraDays: 0, clientName: "" }, "").length === 4 && sendProblems({ title: "a", scope: "s", fee: 0, extraDays: 3, clientName: "c" }, "LLP").length === 0,
    "sending needs the firm's name, the client, the work and a fee or days (days alone are enough)");
  check(voNumber(1) === "VO-01" && voNumber(12) === "VO-12" && voNumber(123) === "VO-123" && paymentName("VO-01", "x".repeat(200)).length === 120, "numbers VO-01; a payment name stays within 120 characters");
  await expectError(async () => parseDecision({ outcome: "approved", decidedOn: addDays(today, 1), how: "email" }, today, today), (x: Err) => x?.statusCode === 422, "the client's answer cannot be in the future");
  await expectError(async () => parseDecision({ outcome: "approved", decidedOn: addDays(today, -5), how: "email" }, addDays(today, -1), today), (x: Err) => x?.statusCode === 422, "nor before the extra work's date");
  await expectError(async () => parseDecision({ outcome: "maybe", decidedOn: today, how: "email" }, today, today), (x: Err) => x?.statusCode === 422, "approved or rejected only");
  await expectError(async () => parseDecision({ outcome: "approved", decidedOn: today, how: "fax" }, today, today), (x: Err) => x?.statusCode === 422, "a known way of answering only");

  console.log("[2] Setting up a firm");
  const firm = await mkFirm(), other = await mkFirm();
  for (const x of [firm, other]) await prisma.firm.update({ where: { id: x.id }, data: { enabledFeatures: { push: ["FINANCE"] } } });
  const [admin, tl, staff, acc] = [await mkUser(firm.id, "admin", "Admin A"), await mkUser(firm.id, "team_lead", "Lead L"), await mkUser(firm.id, "staff", "Staff S"), await mkUser(firm.id, "accounts", "Acc A")].map(ctxOf);
  const outsider = ctxOf(await mkUser(firm.id, "staff", "Not On It"));
  const stranger = ctxOf(await mkUser(other.id, "admin"));
  const { project } = await mkProject(firm.id, tl.userId, [staff.userId]);
  const end = new Date("2027-06-30T00:00:00.000Z");
  await prisma.project.update({ where: { id: project.id }, data: { feeAgreed: 200000, expectedEndDate: end, clientName: "Mr Menon" } });
  await prisma.paymentMilestone.createMany({ data: [
    { firmId: firm.id, projectId: project.id, name: "Advance", order: 0, amount: 50000, createdById: admin.userId },
    { firmId: firm.id, projectId: project.id, name: "Final", order: 1, amount: 150000, createdById: admin.userId },
  ] });
  const { project: noEnd } = await mkProject(firm.id, null, []);

  console.log("[3] Drafts");
  await expectError(() => V.createVariationOrder(tl, { projectId: project.id }), says("Only an Admin or Accounts", 403), "a Team Lead cannot write extra work");
  await expectError(() => V.createVariationOrder(stranger, { projectId: project.id }), says("not found", 404), "another firm cannot start one on this project");
  const d1 = await V.createVariationOrder(acc, { projectId: project.id });
  check(d1.status === "draft" && d1.number === null && d1.label === "Draft" && d1.client.name === "Mr Menon" && d1.voDate === today && d1.problems.length > 0,
    "Accounts start a draft: the client comes from the project, no number yet, and it lists what stops sending");
  const s1 = await V.updateVariationOrder(acc, d1.id, { ...draft("Extra floor", 100000, 30), version: d1.version });
  await expectError(() => V.updateVariationOrder(acc, d1.id, { ...draft("Old", 1, 1), version: d1.version }), says("Somebody else changed", 409), "an old copy of the draft cannot overwrite a newer one");
  await expectError(() => V.sendVariationOrder(acc, d1.id), says("registered name", 422), "it cannot be sent before the firm's registered name is entered");
  await prisma.firm.update({ where: { id: firm.id }, data: { legalName: "Test Studio LLP", registeredAddress: "2 Street, Kochi", stateCode: "32", gstin, pan: gstin.slice(2, 12) } });

  console.log("[4] Sending and the lock");
  const vo1 = await V.sendVariationOrder(acc, s1.id);
  check(vo1.status === "sent" && vo1.number === "VO-01" && vo1.seller.legalName === "Test Studio LLP" && vo1.gstRate > 0 && vo1.sent?.by === "Acc A" && vo1.gst === Math.round(100000 * vo1.gstRate) / 100,
    "sending numbers it VO-01 and freezes the firm's details and GST rate");
  await prisma.firm.update({ where: { id: firm.id }, data: { legalName: "Renamed LLP" } });
  check((await V.getVariationOrder(admin, vo1.id)).seller.legalName === "Test Studio LLP", "a sent one keeps the firm's details as they were");
  await prisma.firm.update({ where: { id: firm.id }, data: { legalName: "Test Studio LLP" } });
  await expectError(() => V.updateVariationOrder(acc, vo1.id, { ...draft("x", 1, 1), version: vo1.version }), says("cannot change", 409), "a sent one cannot be edited");
  await expectError(() => V.deleteVariationOrder(admin, vo1.id), says("cannot change", 409), "nor deleted");
  const d2 = await V.createVariationOrder(admin, { projectId: project.id });
  const vo2 = await V.sendVariationOrder(admin, (await V.updateVariationOrder(admin, d2.id, { ...draft("Revised elevation", 0, 10), version: d2.version })).id);
  const d3 = await V.createVariationOrder(admin, { projectId: project.id });
  const vo3 = await V.sendVariationOrder(admin, (await V.updateVariationOrder(admin, d3.id, { ...draft("Landscape", 25000, 0), version: d3.version })).id);
  const n1 = await V.createVariationOrder(admin, { projectId: noEnd.id });
  const other1 = await V.sendVariationOrder(admin, (await V.updateVariationOrder(admin, n1.id, { ...draft("Pergola", 0, 15), version: n1.version })).id);
  check(vo2.number === "VO-02" && vo3.number === "VO-03" && other1.number === "VO-01", "numbers run per project");
  const roles = (await prisma.$queryRawUnsafe<Array<{ r: string }>>(`SELECT rolname AS r FROM pg_roles WHERE rolname IN ('archos_app_role','archos_runtime')`)).map((x) => x.r);
  for (const role of roles) {
    await expectError(() => asRole(role, firm.id, (tx) => tx.$executeRawUnsafe(`UPDATE "VariationOrder" SET "fee" = 1 WHERE "id" = '${vo1.id}'`)), dbSays("VO_IMMUTABLE_FIELD|VO_LOCKED"), `${role} cannot change a sent fee in the database`);
    await expectError(() => asRole(role, firm.id, (tx) => tx.$executeRawUnsafe(`DELETE FROM "VariationOrder" WHERE "id" = '${vo1.id}'`)), dbSays("VO_LOCKED"), `${role} cannot delete a sent one`);
    await expectError(() => asRole(role, firm.id, (tx) => tx.$executeRawUnsafe(`INSERT INTO "VariationOrder" ("id","firmId","projectId","status","number","sequence","title","voDate","createdById") VALUES ('x-${role}','${firm.id}','${project.id}','approved','VO-09',9,'t','${today}','${admin.userId}')`)), dbSays("VO_LOCKED"), `${role} cannot insert one already approved`);
    check((await asRole(role, other.id, (tx) => tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "VariationOrder" WHERE "firmId" = '${firm.id}'`)) as Array<{ n: number }>)[0].n === 0, `${role} sees no extra work of another firm`);
  }

  console.log("[5] Who sees what");
  const accList = await V.listVariationOrders(acc);
  check(accList.rows.length === 4 && accList.rows.every((r) => typeof r.fee === "number") && accList.projects.some((p) => p.id === project.id), "Accounts see the firm's extra work with fees");
  await expectError(() => V.listVariationOrders(tl), says("Only an Admin or Accounts", 403), "a Team Lead has no firm list");
  await expectError(() => V.getVariationOrder(staff, vo1.id), says("Only an Admin or Accounts", 403), "Staff cannot open one");
  await expectError(() => V.getVariationOrder(stranger, vo1.id), says("not found", 404), "another firm cannot open one");
  const tlView0 = await V.getProjectVariationOrders(tl, project.id);
  check(!tlView0.canWrite && tlView0.rows.length === 0 && tlView0.team.length === 0, "before approval the team sees nothing");
  await expectError(() => V.getProjectVariationOrders(outsider, project.id), says("not found", 404), "somebody not on the project sees nothing");

  console.log("[6] The client approves");
  const dd = await V.createVariationOrder(acc, { projectId: project.id });
  await expectError(() => V.decideVariationOrder(acc, dd.id, { outcome: "approved", decidedOn: today, how: "email" }), says("Mark it as sent first", 409), "a draft cannot be approved");
  await V.deleteVariationOrder(acc, dd.id);
  await expectError(() => V.decideVariationOrder(tl, vo1.id, { outcome: "approved", decidedOn: today, how: "email" }), says("Only an Admin or Accounts", 403), "a Team Lead cannot record the answer");
  const a1 = await V.decideVariationOrder(acc, vo1.id, { outcome: "approved", decidedOn: today, how: "signed", note: "signed copy in file" });
  const p = await prisma.project.findUniqueOrThrow({ where: { id: project.id }, select: { feeAgreed: true, expectedEndDate: true } });
  const ms = await prisma.paymentMilestone.findMany({ where: { projectId: project.id }, orderBy: { order: "asc" } });
  const fc = await prisma.projectFeeChange.findMany({ where: { projectId: project.id } });
  check(a1.status === "approved" && a1.decided?.by === "Acc A" && a1.decided.how === "signed" && a1.payment?.name === "Extra work VO-01: Extra floor", "approval is recorded with who, when and how");
  check(p.feeAgreed === 300000 && fc.length === 1 && Number(fc[0].oldFee) === 200000 && Number(fc[0].newFee) === 300000 && fc[0].reason === "Extra work VO-01 approved", "the fee goes from 2,00,000 to 3,00,000 and the fee history says why");
  check(ms.length === 3 && ms[2].name === "Extra work VO-01: Extra floor" && Number(ms[2].amount) === 100000 && ms[2].order === 2 && ms[2].expectedDate === today && ms.reduce((s, m) => s + Number(m.amount), 0) === 300000,
    "one payment for the full amount joins the end of the schedule, ready to bill, and the schedule still adds up to the fee");
  check(p.expectedEndDate?.toISOString() === addDays("2027-06-30", 30) + "T00:00:00.000Z", "the expected end date moves 30 days later");
  const log = await prisma.activityLog.findFirst({ where: { projectId: project.id, description: { contains: "VO-01" }, action: "updated" }, orderBy: { createdAt: "desc" } });
  check(!!log && log.description.includes("30 extra days") && !/\d{4,}/.test(log.description.replace(/\d{4}-\d{2}-\d{2}/g, "")), "the project log notes it without amounts");
  await expectError(() => V.decideVariationOrder(admin, vo1.id, { outcome: "rejected", decidedOn: today, how: "email" }), says("already recorded", 409), "the answer is recorded once");
  for (const role of roles) {
    await expectError(() => asRole(role, firm.id, (tx) => tx.$executeRawUnsafe(`UPDATE "VariationOrder" SET "status" = 'rejected' WHERE "id" = '${vo1.id}'`)), dbSays("VO_LOCKED|VO_IMMUTABLE_FIELD"), `${role} cannot change an approved one`);
  }
  const a2 = await V.decideVariationOrder(admin, vo2.id, { outcome: "approved", decidedOn: today, how: "whatsapp" });
  const p2 = await prisma.project.findUniqueOrThrow({ where: { id: project.id }, select: { feeAgreed: true, expectedEndDate: true } });
  check(a2.payment === null && p2.feeAgreed === 300000 && (await prisma.paymentMilestone.count({ where: { projectId: project.id } })) === 3 && p2.expectedEndDate?.toISOString() === addDays("2027-06-30", 40) + "T00:00:00.000Z",
    "days alone change only the end date: no fee change and no payment");
  const a3 = await V.decideVariationOrder(admin, other1.id, { outcome: "approved", decidedOn: today, how: "email" });
  check(a3.status === "approved" && (await prisma.project.findUniqueOrThrow({ where: { id: noEnd.id } })).expectedEndDate === null, "a project without an end date keeps none");

  console.log("[7] Rejected, withdrawn, the team's view");
  const r3 = await V.decideVariationOrder(acc, vo3.id, { outcome: "rejected", decidedOn: today, how: "email", note: "too costly" });
  check(r3.status === "rejected" && (await prisma.project.findUniqueOrThrow({ where: { id: project.id } })).feeAgreed === 300000, "a rejection changes nothing on the project");
  const d4 = await V.createVariationOrder(acc, { projectId: project.id });
  const vo4 = await V.sendVariationOrder(acc, (await V.updateVariationOrder(acc, d4.id, { ...draft("Interiors", 5000, 0), version: d4.version })).id);
  await expectError(() => V.withdrawVariationOrder(acc, vo4.id, { reason: "" }), (e: Err) => e?.statusCode === 422, "withdrawing needs a reason");
  const w4 = await V.withdrawVariationOrder(acc, vo4.id, { reason: "Replaced by a new one" });
  check(w4.status === "withdrawn" && w4.number === "VO-04" && w4.decided?.note === "Replaced by a new one", "a sent one can be withdrawn; its number stays used");
  const tlView = await V.getProjectVariationOrders(tl, project.id);
  const stView = await V.getProjectVariationOrders(staff, project.id);
  check(tlView.rows.length === 0 && tlView.team.map((t) => t.label).join() === "VO-02,VO-01" && !JSON.stringify(tlView).includes("100000") && !JSON.stringify(tlView).includes("fee"),
    "the Team Lead sees approved extra work only, with days, never the fee");
  check(stView.team.length === 2 && stView.team.find((t) => t.label === "VO-01")?.extraDays === 30, "Staff on the project see it too");
  check((await V.getProjectVariationOrders(acc, project.id)).rows.length === 4, "Accounts see all four on the project");

  console.log("[8] Removing the payment later, deleting a project, the firm's data");
  const msId = a1.payment!.id;
  await prisma.paymentMilestone.delete({ where: { id: msId } });
  check((await V.getVariationOrder(admin, vo1.id)).payment === null, "if Admin removes the payment from the schedule, the approved extra work stays and says so");
  await expectError(() => deleteProject(admin, project.id), (e: Err) => /extra work that was sent/.test(e?.message ?? ""), "a project with sent extra work cannot be deleted");
  const { project: small } = await mkProject(firm.id, tl.userId, []);
  const sd = await V.createVariationOrder(admin, { projectId: small.id });
  await deleteProject(admin, small.id);
  check(!(await prisma.variationOrder.findUnique({ where: { id: sd.id } })), "a project with only drafts is deleted with them");
  const fi = (t: string) => FIRM_TABLES.findIndex((x) => x.table === t);
  check(fi("VariationOrder") >= 0 && fi("VariationOrder") < fi("PaymentMilestone") && fi("VariationOrder") < fi("Project") && fi("VariationOrder") < fi("User"),
    "the new table is in the firm's data download, in a delete order the keys allow");

  console.log("[9] Routes");
  const get = (userId: string) => ListRoute.GET(new NextRequest("http://x/api/v1/variation-orders", { headers: { "x-test-user-id": userId } }), { params: Promise.resolve({}) });
  check((await get(tl.userId)).status === 403 && (await get(acc.userId)).status === 200, "the list route is for Admin and Accounts");
  const post = (userId: string, id: string, action: string, body: unknown) => ActionRoute.POST(new NextRequest(`http://x/api/v1/variation-orders/${id}/${action}`, { method: "POST", body: JSON.stringify(body), headers: { "x-test-user-id": userId } }), { params: Promise.resolve({ voId: id, action }) });
  const d5 = await V.createVariationOrder(acc, { projectId: project.id });
  await V.updateVariationOrder(acc, d5.id, { ...draft("Route check", 0, 2), version: d5.version });
  check((await post(staff.userId, d5.id, "send", {})).status === 403 && (await post(acc.userId, d5.id, "nonsense", {})).status === 404 && (await post(acc.userId, d5.id, "send", {})).status === 200, "the action route passes the same rules");
  const proj = (userId: string) => ProjectRoute.GET(new NextRequest(`http://x/api/v1/projects/${project.id}/variation-orders`, { headers: { "x-test-user-id": userId } }), { params: Promise.resolve({ projectId: project.id }) });
  const pj = await (await proj(tl.userId)).json();
  check(pj.team.length === 2 && pj.rows.length === 0, "the project route gives the Team Lead the team view");
  const noFin = await mkFirm();
  check((await get((await mkUser(noFin.id, "admin")).id)).status === 403, "a firm without the Finance module has no extra work");

  console.log("[10] Deleting a firm for good");
  const sAdmin = ctxOf(await mkUser(other.id, "admin", "Other Admin"));
  await prisma.firm.update({ where: { id: other.id }, data: { legalName: "Other LLP" } });
  const { project: op } = await mkProject(other.id, null, []);
  await prisma.project.update({ where: { id: op.id }, data: { clientName: "C" } });
  const od = await V.createVariationOrder(sAdmin, { projectId: op.id });
  const os = await V.sendVariationOrder(sAdmin, (await V.updateVariationOrder(sAdmin, od.id, { ...draft("O", 1000, 1), version: od.version })).id);
  await V.decideVariationOrder(sAdmin, os.id, { outcome: "approved", decidedOn: today, how: "email" });
  await deleteFirmNow(actor, other.id);
  check((await prisma.variationOrder.count({ where: { firmId: other.id } })) === 0, "a firm's permanent delete removes its approved extra work");
}

main().then(async () => { const f = summary("variation_orders"); await prisma.$disconnect(); process.exit(f ? 1 : 0); }).catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
