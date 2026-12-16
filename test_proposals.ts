process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Proposals (docs/FIRM_BUSINESS_PLAN.md step 4, migration 20261229): rules, drafts, numbering and revisions, the lock in the database, accepting,
 * the project made from the lead (fee and schedule), who may see what, firm isolation and the routes.
 * WRITES test rows: test_ws_kit refuses anything but archos_remed* / archos_cr_test.
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, asRole } from "./test_ws_kit";
import { NextRequest } from "next/server";
import { isGstin } from "./src/lib/billing";
import { parseAccept, parseProposal, parseProposalSettings, proposalLabel, proposalNumber, scheduleAmounts, sendProblems, shownStatus, titleFromLead } from "./src/lib/proposals";
import * as Pr from "./src/services/proposal.service";
import * as Leads from "./src/services/lead.service";
import * as Inv from "./src/services/invoice.service";
import * as Payments from "./src/services/payment.service";
import { instantiateProjectFromTemplate } from "./src/services/project.service";
import { FIRM_TABLES } from "./src/services/firm-data";
import { getTodayInTimezone } from "./src/lib/timezone";
import { addDays } from "./src/lib/staff-calendar";
import * as ListRoute from "./src/app/api/v1/proposals/route";
import * as ActionRoute from "./src/app/api/v1/proposals/[proposalId]/[action]/route";

type Err = { statusCode?: number; message?: string; meta?: unknown };
const says = (text: string, code = 400) => (e: Err) => e?.statusCode === code && !!e.message?.includes(text);
const dbSays = (marker: string) => (e: Err) => new RegExp(marker).test(`${e?.message ?? ""} ${JSON.stringify(e?.meta ?? {})}`);
const today = getTodayInTimezone("Asia/Kolkata");
const gstin = (() => { for (const c of "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ") { const g = `32ABCDE1234F1Z${c}`; if (isGstin(g)) return g; } throw new Error("no gstin"); })();
const draftBody = (p: Pr.ProposalView, extra: Record<string, unknown> = {}) => ({
  version: p.version, title: p.title, proposalDate: p.proposalDate, validUntil: p.validUntil, clientName: p.client.name, clientCompany: p.client.company,
  clientAddress: p.client.address, scope: p.scope, included: p.included, excluded: p.excluded, terms: p.terms, feeType: p.feeType,
  fee: p.fee, constructionCost: p.constructionCost, feePercent: p.feePercent, schedule: p.schedule.map(({ name, percent }) => ({ name, percent })), ...extra,
});

async function main() {
  console.log("[1] Rules");
  const base = { title: "Villa", proposalDate: "2026-12-16", validUntil: "2027-01-15", clientName: "Ravi" };
  const fixed = parseProposal({ ...base, feeType: "fixed", fee: "4,50,000", schedule: [{ name: "Advance", percent: "10" }, { name: "Concept", percent: 90 }] });
  check(fixed.fee === 450000 && fixed.constructionCost === null && fixed.schedule[1].percent === 90, "a fixed fee is read with Indian commas; the schedule is in percent");
  const pc = parseProposal({ ...base, feeType: "percent", fee: 1, constructionCost: 12345678, feePercent: 3.5 });
  check(pc.fee === 432098.73 && pc.constructionCost === 12345678 && pc.feePercent === 3.5, "a percentage fee is worked out from the construction cost (the typed fee is ignored)");
  check(parseProposal({ ...base, feeType: "percent", constructionCost: "" }).fee === 0, "a percentage draft without the cost is saved with no fee yet");
  for (const [body, name] of [
    [{ ...base, validUntil: "2026-12-01" }, "valid until before the proposal date"], [{ ...base, title: " " }, "no title"], [{ ...base, fee: -5 }, "a negative fee"],
    [{ ...base, feeType: "percent", constructionCost: 100, feePercent: 101 }, "more than 100%"], [{ ...base, schedule: [{ name: "A", percent: 0 }] }, "a payment of 0%"],
    [{ ...base, schedule: [{ name: "", percent: 10 }] }, "a payment without a name"], [{ ...base, schedule: Array.from({ length: 21 }, () => ({ name: "A", percent: 1 })) }, "more than 20 payments"],
    [{ ...base, scope: "x".repeat(8001) }, "a scope over 8000 characters"], [{ ...base, proposalDate: "2026-02-30" }, "a day that does not exist"],
  ] as const) await expectError(async () => parseProposal(body), (x: Err) => x?.statusCode === 422, `a proposal refuses ${name}`);
  await expectError(async () => parseProposalSettings({ validDays: 0 }), (x: Err) => x?.statusCode === 422, "a proposal is valid for at least a day");
  check(sendProblems({ scope: "", fee: 0, schedule: [{ name: "A", percent: 60 }], validUntil: "2026-01-01" }, "", today).length === 5, "sending needs the firm's name, scope, fee, a 100% schedule and a valid-until day not passed");
  check(sendProblems({ scope: "x", fee: 1, schedule: [{ name: "A", percent: 33.33 }, { name: "B", percent: 33.33 }, { name: "C", percent: 33.34 }], validUntil: today }, "Firm", today).length === 0, "33.33 + 33.33 + 33.34 is 100%");
  const am = scheduleAmounts(100000, [{ name: "A", percent: 33.33 }, { name: "B", percent: 33.33 }, { name: "C", percent: 33.34 }]);
  check(am.join() === "33330,33330,33340" && scheduleAmounts(1000.01, [{ name: "A", percent: 50 }, { name: "B", percent: 50 }]).reduce((a, b) => a + b, 0) === 1000.01, "the amounts add up to the fee exactly");
  check(proposalNumber("2026-12-16", 7) === "PR/26-27/0007" && proposalNumber("2027-03-31", 1) === "PR/26-27/0001" && proposalNumber("2027-04-01", 1) === "PR/27-28/0001", "numbers follow the financial year, from April");
  check(proposalLabel({ number: null, revision: 0 }) === "Draft R0" && shownStatus("sent", "2026-12-01", "2026-12-16") === "expired" && shownStatus("accepted", "2026-12-01", "2026-12-16") === "accepted", "labels, and a sent proposal past its date shows as expired");
  check(titleFromLead({ name: "Ravi", projectType: "Villa", location: "Kakkanad" }) === "Villa at Kakkanad" && titleFromLead({ name: "Ravi", projectType: "", location: "" }) === "Proposal for Ravi", "the title comes from the lead");
  await expectError(async () => parseAccept({ acceptedOn: addDays(today, 1), how: "email" }, "2026-01-01", today), (x: Err) => x?.statusCode === 422, "acceptance cannot be in the future");
  await expectError(async () => parseAccept({ acceptedOn: "2025-12-31", how: "email" }, "2026-01-01", today), (x: Err) => x?.statusCode === 422, "or before the proposal date");
  await expectError(async () => parseAccept({ acceptedOn: today, how: "fax" }, "2026-01-01", today), (x: Err) => x?.statusCode === 422, "or by an unknown way");

  console.log("[2] Setting up a firm with leads");
  const firm = await mkFirm(), other = await mkFirm();
  for (const x of [firm, other]) await prisma.firm.update({ where: { id: x.id }, data: { enabledFeatures: { push: ["CRM", "FINANCE"] } } });
  const [admin, tl, staff, acc] = [await mkUser(firm.id, "admin", "Admin A"), await mkUser(firm.id, "team_lead", "Lead L"), await mkUser(firm.id, "staff", "Staff S"), await mkUser(firm.id, "accounts", "Acc A")].map(ctxOf);
  const stranger = ctxOf(await mkUser(other.id, "admin"));
  const lead = await Leads.createLead(admin, { name: "Ravi Menon", company: "", phone: "9000000001", projectType: "Villa", location: "Kakkanad", expectedFee: 450000, source: "referral", ownerId: tl.userId });
  const lead2 = await Leads.createLead(admin, { name: "Second Lead", phone: "9000000002", source: "website", ownerId: staff.userId });

  console.log("[3] Standard texts and the first draft");
  await expectError(() => Pr.saveProposalSettings(acc, { scope: "x" }), says("Only an Admin", 403), "Accounts cannot change the standard texts");
  await Pr.saveProposalSettings(admin, { scope: "Concept to working drawings", included: "3 site visits", excluded: "Structural design", terms: "Fees are due within 7 days", validDays: 20 });
  check((await Pr.getProposalSettings(acc)).settings.validDays === 20, "Accounts reads them");
  let list = await Pr.listProposals(acc);
  check(list.proposals.length === 0 && list.leads.some((l) => l.id === lead.id) && list.leads.some((l) => l.id === lead2.id), "Accounts sees every lead that can get a proposal, also leads given to others");
  let d = await Pr.createProposal(acc, { leadId: lead.id });
  check(d.status === "draft" && d.number === null && d.label === "Draft R0" && d.title === "Villa at Kakkanad" && d.client.name === "Ravi Menon"
    && d.scope === "Concept to working drawings" && d.validUntil === addDays(today, 20) && d.fee === 450000 && d.gstRate === 0,
  "a draft starts from the lead (its expected fee) and the standard texts, without a number; no GST without a GSTIN");
  await expectError(() => Pr.createProposal(admin, { leadId: lead.id }), says("already has a proposal", 409), "a lead gets one proposal; changes are revisions");
  check((await Pr.listProposals(acc)).leads.every((l) => l.id !== lead.id), "and it leaves the list of leads without a proposal");
  await expectError(() => Pr.sendProposal(acc, d.id), says("Enter your registered name", 422), "it cannot be sent before the firm's Company Details are filled in");
  await prisma.firm.update({ where: { id: firm.id }, data: { legalName: "Test Studio LLP", registeredAddress: "2 Street, Kochi", stateCode: "32", gstin, pan: gstin.slice(2, 12) } });
  await Inv.saveInvoiceSettings(admin, { prefix: "TST", sacCode: "998321", gstRate: 18, dueDays: 10, paymentNote: "" });
  await expectError(() => Pr.sendProposal(acc, d.id), says("Add the payment schedule", 422), "or without a payment schedule");
  d = await Pr.updateProposal(acc, d.id, draftBody(d, { schedule: [{ name: "Advance", percent: 10 }, { name: "Concept", percent: 30 }, { name: "Working drawings", percent: 60 }], feeType: "percent", constructionCost: 15000000, feePercent: 3 }));
  check(d.fee === 450000 && d.gstRate === 18 && d.gst === 81000 && d.schedule.map((s) => s.amount).join() === "45000,135000,270000" && d.problems.length === 0,
    "saving works out the fee (3% of 1.5 crore), GST at the invoice settings' rate and each payment's amount");
  await expectError(() => Pr.updateProposal(admin, d.id, draftBody({ ...d, version: "2000-01-01T00:00:00.000Z" })), says("Somebody else changed", 409), "a page left open cannot overwrite a newer save");

  console.log("[4] Sending, numbering and the lead");
  const s0 = await Pr.sendProposal(acc, d.id);
  check(s0.status === "sent" && s0.number === proposalNumber(today, 1) && s0.label.endsWith(" R0") && s0.seller.legalName === "Test Studio LLP" && s0.sent?.by === "Acc A",
    "sending gives the first number of the year as R0 and freezes the firm's details");
  let ld = await Leads.getLead(tl, lead.id);
  check(ld.stage === "proposal_sent" && ld.notes.some((x) => x.text.startsWith(`Proposal ${s0.label} sent`)), "a new lead moves to Proposal sent, with a note");
  check(ld.proposals.length === 1 && ld.proposals[0].shown === "sent" && ld.proposals[0].sentDay === today && !JSON.stringify(ld).includes("450000") && !JSON.stringify(ld.notes).includes("₹"),
    "the Team Lead the lead is given to sees that it was sent, never the fee");
  await prisma.firm.update({ where: { id: firm.id }, data: { legalName: "Renamed LLP" } });
  check((await Pr.getProposal(admin, s0.id)).seller.legalName === "Test Studio LLP", "a sent proposal keeps the firm's details as they were");
  await expectError(() => Pr.updateProposal(acc, s0.id, draftBody(s0)), says("cannot change", 409), "a sent proposal cannot be edited");
  await expectError(() => Pr.deleteProposal(admin, s0.id), says("stays in the records", 409), "or deleted");
  await expectError(() => prisma.proposal.update({ where: { id: s0.id }, data: { fee: 1 } }), dbSays("PROPOSAL_LOCKED"), "the database refuses a change to a sent proposal");
  await expectError(() => prisma.proposal.delete({ where: { id: s0.id } }), dbSays("PROPOSAL_LOCKED"), "and its deletion");
  await expectError(() => prisma.proposal.update({ where: { id: s0.id }, data: { status: "draft" } }), dbSays("PROPOSAL_LOCKED"), "and turning it back into a draft");
  await expectError(() => prisma.proposal.create({ data: { firmId: firm.id, leadId: lead2.id, title: "x", proposalDate: today, validUntil: today, clientName: "x", status: "sent", createdById: admin.userId } }), dbSays("PROPOSAL_LOCKED|Proposal_sent_check"), "a proposal starts as a draft");
  await expectError(() => prisma.proposal.create({ data: { firmId: other.id, leadId: lead2.id, title: "x", proposalDate: today, validUntil: today, clientName: "x", createdById: stranger.userId } }), dbSays("Proposal_leadId_firmId_fkey|foreign key"), "a proposal cannot point at another firm's lead");
  const p2 = await Pr.createProposal(admin, { leadId: lead2.id });
  await Pr.updateProposal(admin, p2.id, draftBody(p2, { scope: "Interior", fee: 100000, schedule: [{ name: "All", percent: 100 }] }));
  const s2 = await Pr.sendProposal(admin, p2.id);
  check(s2.number === proposalNumber(today, 2) && (await Leads.getLead(admin, lead2.id)).stage === "proposal_sent", "the next proposal gets the next number");

  console.log("[5] Revisions");
  await expectError(() => Pr.reviseProposal(tl, s0.id), says("Only an Admin or Accounts", 403), "a Team Lead cannot revise");
  const r1 = await Pr.reviseProposal(admin, s0.id);
  check(r1.status === "draft" && r1.number === s0.number && r1.revision === 1 && r1.fee === 450000 && r1.schedule.length === 3 && r1.proposalDate === today && r1.revisions.length === 2,
    "a revision is a draft copy with the same number, R1, dated today");
  await expectError(() => Pr.reviseProposal(admin, s0.id), says("already a draft revision", 409), "one draft revision at a time");
  const r1s = await Pr.updateProposal(acc, r1.id, draftBody(r1, { feePercent: 2.8 }));
  check(r1s.fee === 420000, "the revision is changed: 2.8% now");
  const sent1 = await Pr.sendProposal(acc, r1.id);
  check(sent1.label === `${s0.number} R1` && (await Pr.getProposal(acc, s0.id)).status === "superseded", "sending R1 keeps the number and marks R0 replaced");
  list = await Pr.listProposals(acc);
  check(list.proposals.filter((x) => x.leadId === lead.id).length === 1 && list.proposals.find((x) => x.leadId === lead.id)?.label.endsWith("R1"), "the list shows each proposal once, at its newest revision");
  await expectError(() => Pr.acceptProposal(acc, s0.id, { acceptedOn: today, how: "email" }), says("Only the latest", 409), "a replaced revision cannot be accepted");

  console.log("[6] Who may see it");
  for (const who of [tl, staff]) {
    await expectError(() => Pr.listProposals(who), says("Only an Admin or Accounts", 403), `a ${who.role} cannot list proposals`);
    await expectError(() => Pr.getProposal(who, sent1.id), says("Only an Admin or Accounts", 403), "or open one");
    await expectError(() => Pr.createProposal(who, { leadId: lead2.id }), says("Only an Admin or Accounts", 403), "or write one");
    await expectError(() => Pr.getProposalSettings(who), says("Only an Admin or Accounts", 403), "or read the standard texts");
  }
  check((await Pr.listProposals(stranger)).proposals.length === 0, "another firm sees no proposal");
  await expectError(() => Pr.getProposal(stranger, sent1.id), says("not found", 404), "and cannot open one");
  await expectError(() => Pr.acceptProposal(stranger, sent1.id, { acceptedOn: today, how: "email" }), says("not found", 404), "or accept it");
  await expectError(() => Pr.createProposal(stranger, { leadId: lead2.id }), says("not found", 404), "or write one for this firm's lead");
  const roles = (await prisma.$queryRawUnsafe<Array<{ r: string }>>(`SELECT rolname AS r FROM pg_roles WHERE rolname IN ('archos_app_role','archos_runtime')`)).map((x) => x.r);
  for (const role of roles) {
    check((await asRole(role, other.id, (tx) => tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "Proposal"`)) as Array<{ n: number }>)[0].n === 0, `${role} sees no proposal of another firm`);
    await expectError(() => asRole(role, firm.id, (tx) => tx.$executeRawUnsafe(`UPDATE "Proposal" SET "fee" = 1 WHERE "status" <> 'draft'`)), dbSays("PROPOSAL_LOCKED"), `${role} cannot change a sent proposal either`);
  }
  const fi = (t: string) => FIRM_TABLES.findIndex((x) => x.table === t);
  check(fi("Proposal") >= 0 && fi("ProposalSettings") >= 0 && fi("Proposal") < fi("Lead"), "proposals are in the firm's data download and are deleted before leads");

  console.log("[7] Accepting, and the project made from the lead");
  await expectError(() => Leads.deleteLead(admin, lead.id), says("sent proposal", 409), "a lead with a sent proposal cannot be deleted");
  const r2 = await Pr.reviseProposal(admin, sent1.id);
  const acc1 = await Pr.acceptProposal(admin, sent1.id, { acceptedOn: today, how: "signed", note: "Signed copy in the file" });
  check(acc1.status === "accepted" && acc1.accepted?.how === "signed" && acc1.accepted.by === "Admin A" && !acc1.canRevise && !acc1.canAccept, "accepted, with the day, how and who recorded it");
  check(!(await prisma.proposal.findUnique({ where: { id: r2.id } })), "a draft revision written after it is removed");
  ld = await Leads.getLead(tl, lead.id);
  check(ld.stage === "won" && ld.followUpDate === null && ld.notes.some((x) => x.text.includes(`Proposal ${sent1.label} accepted (signed copy)`)) && ld.proposals[0].shown === "accepted", "the lead is won, with a note and no follow-up");
  await expectError(() => prisma.proposal.update({ where: { id: acc1.id }, data: { status: "sent" } }), dbSays("PROPOSAL_LOCKED"), "an acceptance cannot be undone in the database");
  await expectError(() => Pr.createProposal(admin, { leadId: lead.id }), says("already has a proposal", 409), "the won lead gets no new proposal");
  const cat = await prisma.projectCategory.create({ data: { firmId: firm.id, name: "Residential", slug: `residential-${Date.now()}` } as never });
  const tpl = await prisma.projectTemplate.create({ data: { firmId: firm.id, name: "T", feeStructure: "lump_sum", stages: { create: [{ name: "Concept", order: 1, isPaymentMilestone: true, paymentPercentage: 100 }, { name: "Working drawings", order: 2 }] } } as never });
  const withClient = await Leads.setLeadClient(tl, lead.id, { newClient: true, allowDuplicate: true });
  const project = await instantiateProjectFromTemplate(tl, { templateId: tpl.id, categoryId: cat.id, name: "Menon Villa", clientId: withClient.clientId!, clientName: "x", teamLeadId: tl.userId, leadId: lead.id } as never) as unknown as { id: string };
  const row = await prisma.project.findUnique({ where: { id: project.id }, select: { feeAgreed: true, projectValue: true } });
  check(row?.feeAgreed === 420000 && row?.projectValue === 15000000, "the project made by the Team Lead gets the accepted fee and the construction cost");
  const pay = await Payments.getProjectPayments(acc, project.id);
  const sug = pay.money!.suggested;
  check(pay.money!.fee === 420000 && pay.money!.suggestedFrom === "proposal" && pay.money!.proposal === sent1.label && sug.map((x) => `${x.name}:${x.percent}`).join() === "Advance:10,Concept:30,Working drawings:60",
    "the schedule editor starts with the proposal's payments, not the template's");
  const stages = await prisma.projectStage.findMany({ where: { projectId: project.id }, select: { id: true, name: true } });
  check(sug[0].stageId === "" && sug[1].stageId === stages.find((s) => s.name === "Concept")?.id && sug[2].stageId === stages.find((s) => s.name === "Working drawings")?.id, "payments named like a stage are linked to it");
  check(pay.money!.history.length === 1 && pay.money!.history[0].reason === `Accepted proposal ${sent1.label}` && pay.money!.history[0].to === 420000, "the fee history says where the fee came from");
  check(!JSON.stringify(await prisma.activityLog.findMany({ where: { firmId: firm.id } })).includes("420000"), "no amount in the activity log");
  await expectError(async () => Pr.sendProposal(admin, (await Pr.createProposal(admin, { leadId: (await Leads.createLead(admin, { name: "Third", phone: "9000000003", source: "other" })).id })).id), says("Enter the fee", 422), "an empty draft is not sent");
  const lostLead = await Leads.createLead(admin, { name: "Lost One", phone: "9000000004", source: "other" });
  await Leads.setLeadStage(admin, lostLead.id, { stage: "lost", lostReason: "Budget" });
  await expectError(() => Pr.createProposal(admin, { leadId: lostLead.id }), says("marked as lost", 409), "a lost lead gets no proposal");
  await Leads.deleteLead(admin, (await Leads.createLead(admin, { name: "Gone", phone: "9000000005", source: "other" })).id);
  const draftOnly = await Leads.createLead(admin, { name: "Draft Only", phone: "9000000006", source: "other" });
  await Pr.createProposal(acc, { leadId: draftOnly.id });
  await Leads.deleteLead(admin, draftOnly.id);
  check(!(await prisma.lead.findUnique({ where: { id: draftOnly.id } })) && (await prisma.proposal.count({ where: { leadId: draftOnly.id } })) === 0, "a lead with only a draft can be deleted, with its draft");

  console.log("[8] Routes");
  const get = (userId: string) => ListRoute.GET(new NextRequest("http://x/api/v1/proposals", { headers: { "x-test-user-id": userId } }), { params: Promise.resolve({}) });
  const ok = await get(acc.userId);
  check(ok.status === 200 && (await ok.json()).proposals.length >= 2 && (await get(staff.userId)).status === 403 && (await get(tl.userId)).status === 403, "the list route passes the same rules");
  const post = (userId: string, action: string) => ActionRoute.POST(new NextRequest(`http://x/api/v1/proposals/${s2.id}/${action}`, { method: "POST", body: "{}", headers: { "x-test-user-id": userId } }), { params: Promise.resolve({ proposalId: s2.id, action }) });
  check((await post(staff.userId, "revise")).status === 403 && (await post(acc.userId, "nonsense")).status === 404, "the action route refuses Staff and unknown actions");
  const noCrm = await mkFirm();
  const noCrmAdmin = await mkUser(noCrm.id, "admin");
  check((await get(noCrmAdmin.id)).status === 403, "a firm without the CRM module cannot use proposals");
}

main().then(async () => { const f = summary("proposals"); await prisma.$disconnect(); process.exit(f ? 1 : 0); }).catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
