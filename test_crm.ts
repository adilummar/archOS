process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Clients and leads (docs/FIRM_BUSINESS_PLAN.md step 1, migration 20261221): rules, who sees what, converting to a project, the follow-up
 * alert, firm isolation and the routes. WRITES test rows: test_ws_kit refuses anything but archos_remed* / archos_cr_test.
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser } from "./test_ws_kit";
import { NextRequest } from "next/server";
import { leadFigures, parseClient, parseFollowUp, parseLead, phoneKey, sameContact } from "./src/lib/crm";
import * as Leads from "./src/services/lead.service";
import * as Clients from "./src/services/client.service";
import { instantiateProjectFromTemplate } from "./src/services/project.service";
import { getAlertCentre, setAlertState } from "./src/services/alert.service";
import { withAuthTx } from "./src/lib/db-tx";
import { getTodayInTimezone } from "./src/lib/timezone";
import { addDays } from "./src/lib/staff-calendar";
import * as LeadsRoute from "./src/app/api/v1/leads/route";
import * as DirectoryRoute from "./src/app/api/v1/clients/directory/route";
import * as ClientsRoute from "./src/app/api/v1/clients/route";
import * as InstantiateRoute from "./src/app/api/v1/projects/instantiate/route";

const GSTIN = "27AAPFU0939F1ZV";
const says = (text: string, code = 400) => (e: any) => e?.statusCode === code && e.message.includes(text);
const base = { name: "Ravi Menon", phone: "+91 98470 11111", source: "referral", projectType: "Villa", location: "Kochi" };
const today = getTodayInTimezone("Asia/Kolkata");

async function main() {
  console.log("[1] Rules");
  check(phoneKey("+91 98470-11111") === phoneKey("098470 11111") && phoneKey("123") === "", "the same phone number written in two ways matches; a short one never does");
  check(sameContact({ phone: "", email: "" }, { phone: null, email: "" }) === null, "two empty contacts are not the same client");
  check(parseClient({ name: "A", gstin: GSTIN.toLowerCase() }).stateCode === "27", "the state is taken from the GSTIN");
  await expectError(async () => parseClient({ name: "A", gstin: GSTIN, stateCode: "32" }), says("does not match the GSTIN"), "a wrong state is refused");
  await expectError(async () => parseClient({ name: "A", gstin: "27AAPFU0939F1ZX" }), says("GSTIN is not valid"), "a mistyped GSTIN is refused");
  await expectError(async () => parseLead({ ...base, phone: "" }, "admin"), says("phone number or an email"), "a lead needs a way to reach the person");
  await expectError(async () => parseLead({ ...base, source: "toString" }, "admin"), says("where the lead came from"), "an unknown source is refused");
  await expectError(async () => parseFollowUp({ followUpDate: "2026-01-01" }, today), says("in the past"), "a follow-up cannot be planned in the past");
  check(parseFollowUp({ followUpDate: "2026-01-01" }, today, "2026-01-01").followUpDate === "2026-01-01", "an old date that is not changed may stay");
  check(!("expectedFee" in parseLead({ ...base, expectedFee: 5 }, "team_lead")), "a fee sent by a Team Lead is dropped");
  const f = leadFigures([
    { stage: "new", source: "referral", expectedFee: 100000, followUpDate: "2026-12-10", closedDay: null },
    { stage: "negotiation", source: "website", expectedFee: null, followUpDate: "2026-12-12", closedDay: null },
    { stage: "won", source: "referral", expectedFee: 9, followUpDate: null, closedDay: "2026-12-01" },
    { stage: "lost", source: "referral", expectedFee: 9, followUpDate: null, closedDay: "2026-11-30" },
  ], "2026-12-11");
  check(f.open === 2 && f.expected === 100000 && f.withoutFee === 1 && f.due === 1 && f.wonThisMonth === 1 && f.lostThisMonth === 0 && f.sources[0].won === 1 && f.sources[0].closed === 2, "the figures count open, due, won this month and won per source");

  const firm = await mkFirm(), other = await mkFirm();
  for (const x of [firm, other]) await prisma.firm.update({ where: { id: x.id }, data: { enabledFeatures: { push: ["CRM", "ALERTS"] } } });
  const u = { admin: await mkUser(firm.id, "admin", "Admin A"), lead: await mkUser(firm.id, "team_lead", "Lead L"), staff: await mkUser(firm.id, "staff", "Staff S"), acc: await mkUser(firm.id, "accounts", "Acc C") };
  // ROLE-05: Leads are for Admins and the people an Admin gave access to. Without the grant every lead call is refused.
  await expectError(() => Leads.listLeads(ctxOf(u.lead)), says("ask an Admin for access to Leads", 403), "a Team Lead without access cannot open Leads");
  await expectError(() => Leads.createLead(ctxOf(u.staff), { ...base }), says("ask an Admin for access to Leads", 403), "nor can Staff add one");
  const granted = (x: { id: string; firmId: string; role: string }) => ({ ...ctxOf(x), crmAccess: true as const });
  const [admin, tl, staff, acc] = [ctxOf(u.admin), granted(u.lead), granted(u.staff), granted(u.acc)];
  const stranger = ctxOf(await mkUser(other.id, "admin"));

  console.log("[2] Who sees which lead");
  const l1 = await Leads.createLead(admin, { ...base, expectedFee: "450000.50", ownerId: tl.userId, followUpDate: today, followUpNote: "Call about the plot" });
  const l2 = await Leads.createLead(admin, { ...base, name: "Second", phone: "9000000002" });
  const l3 = await Leads.createLead(staff, { ...base, name: "Third", phone: "9000000003", ownerId: tl.userId, expectedFee: 7 });
  check(l1.ownerName === "Lead L" && l1.expectedFee === 450000.5 && l1.notes[0].text === "Lead added and given to Lead L", "an Admin gives a new lead to a Team Lead");
  check(l2.ownerId === admin.userId && l3.ownerId === staff.userId, "otherwise the lead stays with the person who added it (Staff cannot give it away)");
  check((await prisma.lead.findUniqueOrThrow({ where: { id: l3.id } })).expectedFee === null, "and Staff cannot set a fee");
  const list = { admin: await Leads.listLeads(admin), tl: await Leads.listLeads(tl), acc: await Leads.listLeads(acc) };
  check(list.admin.leads.length === 3 && list.admin.people.length === 4, "Admin sees all leads and the people to give them to");
  check(list.tl.leads.length === 1 && list.tl.leads[0].id === l1.id && list.tl.people.length === 0, "a Team Lead sees only their own");
  check(!JSON.stringify(list.tl).includes("450000") && !("expectedFee" in list.tl.leads[0]) && !("expectedFee" in (await Leads.getLead(tl, l1.id))), "without the fee, also not hidden in the data");
  check(list.acc.leads.length === 0, "Accounts sees none until one is given to them");
  for (const [who, ctx] of [["Team Lead", tl], ["Accounts", acc], ["another firm", stranger]] as const) {
    await expectError(() => Leads.getLead(ctx, l2.id), says("Lead not found", 404), `${who} cannot open somebody else's lead`);
    await expectError(() => Leads.setLeadStage(ctx, l2.id, { stage: "won" }), says("Lead not found", 404), `${who} cannot move it`);
    await expectError(() => Leads.addLeadNote(ctx, l2.id, { kind: "note", text: "x" }), says("Lead not found", 404), `${who} cannot write on it`);
  }
  await Leads.updateLead(tl, l1.id, { ...base, location: "Thrissur", ownerId: staff.userId, expectedFee: 1 });
  const row = await prisma.lead.findUniqueOrThrow({ where: { id: l1.id } });
  check(row.location === "Thrissur" && row.ownerId === tl.userId && Number(row.expectedFee) === 450000.5, "a Team Lead edits details, but neither the owner nor the fee");
  const outsider = await mkUser(other.id, "staff");
  await expectError(() => Leads.updateLead(admin, l1.id, { ...base, ownerId: outsider.id }), says("active person of your team", 422), "a lead cannot be given to another firm's person");

  console.log("[3] Follow-ups and stages");
  const noted = await Leads.addLeadNote(tl, l1.id, { kind: "call", text: "Wants a courtyard", followUpDate: addDays(today, 3), followUpNote: "Send samples" });
  check(noted.followUpDate === addDays(today, 3) && noted.notes.some((n) => n.kind === "call" && n.by === "Lead L") && noted.notes.some((n) => n.text.startsWith("Next follow-up")), "a call is written down together with the next date");
  const cleared = await Leads.addLeadNote(tl, l1.id, { followUpDate: null });
  check(cleared.followUpDate === null, "the date alone can be changed");
  await expectError(() => Leads.addLeadNote(tl, l1.id, { kind: "call", text: " " }), says("The note is required"), "an empty note is refused");
  await expectError(() => Leads.setLeadStage(tl, l1.id, { stage: "lost" }), says("reason"), "losing a lead needs a reason");
  await Leads.addLeadNote(tl, l1.id, { followUpDate: today });
  const lost = await Leads.setLeadStage(tl, l1.id, { stage: "lost", lostReason: "Fee too high" });
  check(lost.stage === "lost" && lost.closedDay === today && lost.followUpDate === null, "a lost lead is closed and asks for no follow-up");
  const again = await Leads.setLeadStage(tl, l1.id, { stage: "negotiation" });
  check(again.lostReason === "" && again.closedDay === null && again.notes[0].text.length > 0 && again.notes.some((n) => n.text === "Opened again: Negotiation"), "and can be opened again");
  await expectError(() => Leads.setLeadClient(admin, l1.id, { newClient: true }), says("as won first", 409), "only a won lead gets a client");

  console.log("[4] Clients");
  const c1 = await Clients.createClient(acc, { name: "Anil", company: "Anil Exports", phone: "098470 11111", gstin: GSTIN, address: "Kochi" });
  check(c1.stateCode === "27" && c1.email === "", "Accounts adds a client; no made-up email");
  await expectError(() => Clients.createClient(admin, { name: "Anil again", phone: "+91 9847011111" }), (e) => says("Anil (Anil Exports) has the same phone number", 409)(e) && e.code === "DUPLICATE_CLIENT", "a likely duplicate is pointed out");
  const twin = await Clients.createClient(admin, { name: "Anil's brother", phone: "+91 9847011111", allowDuplicate: true });
  check(!!twin.id, "and can be saved anyway");
  check((await Clients.updateClient(acc, twin.id, { name: "Arun", phone: "+91 9847011111", address: "Aluva" })).address === "Aluva", "correcting another detail does not ask again");
  for (const [who, ctx] of [["Team Lead", tl], ["Staff", staff]] as const) {
    await expectError(() => Clients.listClients(ctx), says("Forbidden", 403), `${who} cannot open the client list`);
    await expectError(() => Clients.updateClient(ctx, c1.id, { name: "x" }), says("Forbidden", 403), `${who} cannot change a client`);
  }
  await expectError(() => Clients.getClient(stranger, c1.id), says("not found", 404), "another firm cannot open the client");
  check((await Clients.listClients(stranger)).length === 0, "or see it in the list");
  await expectError(() => Clients.deleteClient(acc, twin.id), says("only an Admin", 403), "only an Admin deletes");

  console.log("[5] Won lead to client and project");
  const cat = await prisma.projectCategory.create({ data: { firmId: firm.id, name: "Residential", slug: "residential" } as any });
  const tpl = await prisma.projectTemplate.create({ data: { firmId: firm.id, name: "T", feeStructure: "lump_sum", stages: { create: [{ name: "Concept", order: 1 }] } } as any });
  const make = (ctx: any, leadId: string, clientId: string, name = "Menon Villa") => instantiateProjectFromTemplate(ctx, { templateId: tpl.id, categoryId: cat.id, name, clientId, clientName: "x", teamLeadId: tl.userId, leadId });
  const won = await Leads.setLeadStage(tl, l1.id, { stage: "won" });
  check(won.matches.length === 2 && won.matches.some((m) => m.label === "Anil (Anil Exports)" && m.same === "phone number"), "a won lead shows clients that look the same");
  await expectError(() => make(admin, l1.id, c1.id), says("choose its client first", 409), "no project before the client is chosen");
  await expectError(() => Leads.setLeadClient(tl, l1.id, { newClient: true }), (e) => e.code === "DUPLICATE_CLIENT", "making a new client warns about the same phone number");
  const linked = await Leads.setLeadClient(tl, l1.id, { newClient: true, allowDuplicate: true });
  check(linked.client?.label === "Ravi Menon" && linked.clientId !== c1.id, "a Team Lead makes the client from the lead's details");
  await expectError(() => make(admin, l1.id, c1.id), says("lead's own client", 409), "the project must be for that client");
  const before = await prisma.project.count({ where: { firmId: firm.id } });
  const race = await Promise.allSettled([make(tl, l1.id, linked.clientId!), make(tl, l1.id, linked.clientId!)]);
  // Since the double-submit guard, the second click may also succeed: it then answers with the SAME project.
  const madeIds = new Set(race.filter((r) => r.status === "fulfilled").map((r) => (r as PromiseFulfilledResult<{ id: string }>).value.id));
  check(madeIds.size === 1 && (await prisma.project.count({ where: { firmId: firm.id } })) === before + 1, "two clicks at the same moment make one project");
  const done = await Leads.getLead(tl, l1.id);
  check(done.project?.name === "Menon Villa" && done.notes.some((n) => n.text === "Became the project Menon Villa"), "the lead shows its project");
  check(!JSON.stringify(await prisma.activityLog.findMany({ where: { firmId: firm.id } })).includes("450000"), "no amount in the activity log");
  await expectError(() => Leads.setLeadStage(admin, l1.id, { stage: "new" }), says("already became a project", 409), "its stage is fixed now");
  await expectError(() => Leads.deleteLead(admin, l1.id), says("stays in the records", 409), "and it cannot be deleted");
  await expectError(() => Clients.deleteClient(admin, linked.clientId!), says("has projects", 409), "nor can its client");
  const detail = await Clients.getClient(acc, linked.clientId!);
  check(detail.projects.length === 1 && detail.leads === 1, "the client shows the project");
  await Leads.setLeadStage(staff, l3.id, { stage: "won" });
  await expectError(() => Leads.setLeadClient(staff, l3.id, { newClient: true }), says("Admin or Team Lead", 403), "Staff cannot convert");
  await prisma.firm.update({ where: { id: firm.id }, data: { projectLimitOverride: 1 } });
  const ready = await Leads.setLeadClient(admin, l3.id, { newClient: true });
  await expectError(() => make(admin, l3.id, ready.clientId!, "Over"), (e) => e.code === "PROJECT_LIMIT", "the plan's project limit still holds");
  check((await Leads.getLead(admin, l3.id)).project === null, "and the lead waits, won, without a project");

  console.log("[6] Follow-up alert");
  const due = await Leads.createLead(admin, { ...base, name: "Due Person", phone: "9000000009", ownerId: acc.userId, followUpDate: today, followUpNote: "Ring before noon" });
  const rows = async (ctx: any) => (await getAlertCentre(ctx)).alerts.filter((a) => a.rule === "lead_follow_up");
  const [forAcc] = await rows(acc);
  check(forAcc?.toMe && forAcc.title === "Follow up with Due Person" && forAcc.detail === "Ring before noon" && forAcc.link?.kind === "lead", "the person who has the lead gets the alert, also in Accounts");
  check((await rows(admin)).length === 1 && !(await rows(admin))[0].toMe, "the Admin sees it under Everyone");
  check((await rows(tl)).length === 0 && (await rows(staff)).length === 0 && (await rows(stranger)).length === 0, "nobody else does");
  await prisma.alertRule.create({ data: { firmId: firm.id, ruleKey: "lead_follow_up", enabled: true, days: 0, severity: "warning", sentTo: ["assignee", "team_lead", "creator"] } });
  check((await rows(tl)).length === 0, "whatever the rule is set to");
  check((await setAlertState(acc, { action: "read_all", area: "leads" })).updated === 1, "it can be marked read");
  await prisma.user.update({ where: { id: acc.userId }, data: { status: "inactive" } });
  check((await rows(admin))[0]?.toMe === true, "when that person leaves, the Admins get it");
  await Leads.addLeadNote(admin, due.id, { followUpDate: addDays(today, 5) });
  check((await rows(admin)).length === 0, "a later date ends it");
  await prisma.user.update({ where: { id: acc.userId }, data: { status: "active" } });

  console.log("[7] The database itself");
  const sql = (ctx: any, q: string) => withAuthTx(ctx, (tx) => tx.$executeRawUnsafe(q));
  check((await sql(stranger, `UPDATE "Lead" SET "name" = 'hacked' WHERE "id" = '${l2.id}'`)) === 0, "row-level security hides leads of another firm");
  check((await withAuthTx(stranger, (tx) => tx.leadNote.count({ where: { firmId: firm.id } }))) === 0, "and their notes");
  await expectError(() => sql(admin, `UPDATE "LeadNote" SET "text" = 'x' WHERE "leadId" = '${l2.id}'`), (e) => /permission denied/.test(e.message), "a note cannot be rewritten");
  await expectError(() => sql(admin, `UPDATE "Lead" SET "stage" = 'lost' WHERE "id" = '${l2.id}'`), (e) => /Lead_stage_check/.test(e.message), "a lost lead always has a reason");
  await expectError(() => sql(admin, `UPDATE "Lead" SET "ownerId" = '${outsider.id}' WHERE "id" = '${l2.id}'`), (e) => /LEAD_FIRM/.test(e.message), "the owner is always of the same firm");
  const theirs = await Clients.createClient(stranger, { name: "Theirs" });
  await expectError(() => sql(admin, `UPDATE "Lead" SET "clientId" = '${theirs.id}' WHERE "id" = '${l2.id}'`), (e) => /Lead_client_firm_fkey/.test(e.message), "and so is the client");
  await Leads.deleteLead(admin, l2.id);
  check((await prisma.leadNote.count({ where: { leadId: l2.id } })) === 0, "a deleted lead takes its notes along");
  await prisma.task.deleteMany({ where: { projectId: done.projectId! } });
  await prisma.project.delete({ where: { id: done.projectId! } });
  check((await Leads.getLead(admin, l1.id)).projectId === null, "when the project is deleted the lead stays, and can be converted again");

  console.log("[8] The routes");
  const call = async (h: any, who: { userId: string }, method: string, body?: object) => {
    const res = await h(new NextRequest("http://x/api", { method, headers: { "x-test-user-id": who.userId }, body: body && JSON.stringify(body) }), { params: Promise.resolve({}) });
    return { status: res.status, body: await res.json() };
  };
  check((await call(LeadsRoute.GET, tl, "GET")).body.leads.length === 1, "GET leads");
  const dup = await call(DirectoryRoute.POST, admin, "POST", { name: "Z", phone: "9847011111" });
  check(dup.status === 409 && dup.body.code === "DUPLICATE_CLIENT", "the duplicate answer reaches the screen");
  check((await call(ClientsRoute.POST, acc, "POST", { name: "Z" })).status === 403, "the project form's New client stays for Admins");
  check((await call(ClientsRoute.POST, admin, "POST", { name: "Plain", email: "" })).status === 201, "and needs no email");
  check((await call(InstantiateRoute.POST, staff, "POST", {})).status === 403, "Staff cannot make a project");
  const { invalidateFirmCaches } = await import("./src/lib/tenant-cache");
  await prisma.firm.update({ where: { id: firm.id }, data: { enabledFeatures: { set: ["DASHBOARD", "PROJECTS"] } } });
  invalidateFirmCaches(firm.id);
  check((await call(LeadsRoute.GET, admin, "GET")).status === 403 && (await call(DirectoryRoute.GET, admin, "GET")).status === 403, "a firm without the CRM module gets neither");

  process.exitCode = summary("crm") ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
