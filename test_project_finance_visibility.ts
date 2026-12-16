process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * Project finance is ADMIN-ONLY. Through the REAL routes, per role (admin / team lead / staff / accounts):
 *   - project list, project detail, update, create-from-template, cancel, template list, save-as-template: Team Lead, Staff and
 *     Accounts never get projectValue / feeAgreed / feeStructure (nor a template's feeStructure or per-stage payment milestones) anywhere in the
 *     JSON (checked on the serialized body, so a nested copy would be caught too);
 *   - a Team Lead cannot set them: create ignores them, update drops them (no error), save-as-template does not copy the project's fee structure;
 *   - Admin still sees and can change everything.
 * Disposable-DB only. Run: scratchpad run_ts.cjs test_project_finance_visibility.ts
 */
import { prisma, check, summary, mkFirm, mkUser, mkProject } from "./test_ws_kit";
import { GET as listGet } from "./src/app/api/v1/projects/route";
import { GET as detailGet, PATCH as detailPatch } from "./src/app/api/v1/projects/[projectId]/route";
import { POST as instantiatePost } from "./src/app/api/v1/projects/instantiate/route";
import { POST as cancelPost } from "./src/app/api/v1/projects/[projectId]/cancel/route";
import { POST as saveTplPost } from "./src/app/api/v1/projects/[projectId]/save-as-template/route";
import { GET as templatesGet } from "./src/app/api/v1/templates/route";
import { GET as staffGet } from "./src/app/api/v1/staff/route";
import { getStaffProfile } from "./src/services/staff.service";
import { getStaff as getUsers } from "./src/services/user.service";

const FEE = 7654321, VALUE = 98765432, PCT = 37.5;
const hdr = (id: string) => ({ "x-test-user-id": id, "content-type": "application/json" });
const ctx = (p: Record<string, string> = {}) => ({ params: Promise.resolve(p) } as any);
const SENSITIVE = ["feeAgreed", "projectValue", "feeStructure", "isPaymentMilestone", "paymentPercentage", String(FEE), String(VALUE)];
const leaks = (body: unknown) => SENSITIVE.filter((k) => JSON.stringify(body).includes(k));

async function main() {
  const F = await mkFirm();
  const admin = await mkUser(F.id, "admin");
  const lead = await mkUser(F.id, "team_lead", "Lead");
  const staff = await mkUser(F.id, "staff");
  const acc = await mkUser(F.id, "accounts");
  const { project: P } = await mkProject(F.id, lead.id, [staff.id]);
  await prisma.project.update({ where: { id: P.id }, data: { feeAgreed: FEE, projectValue: VALUE, feeStructure: "lump_sum" } });
  const tpl = await prisma.projectTemplate.create({
    data: { firmId: F.id, name: "T", feeStructure: "percentage", stages: { create: [{ name: "S1", order: 1, isPaymentMilestone: true, paymentPercentage: PCT, drawingTypesExpected: [] }] } },
  });

  const call = async (fn: any, userId: string, url: string, init: any = {}, params: Record<string, string> = {}) => {
    const res = await fn(new Request(url, { headers: hdr(userId), ...init }), ctx(params));
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const roles = [["team lead", lead], ["staff", staff], ["accounts", acc]] as const;

  console.log("\n[1] Project list and detail");
  const aList = await call(listGet, admin.id, "http://x/api/v1/projects");
  const aRow = aList.body.find((p: any) => p.id === P.id);
  check(aRow?.feeAgreed === FEE && aRow?.projectValue === VALUE && aRow?.feeStructure === "lump_sum", "admin list: value, fee and fee structure present");
  const aDet = await call(detailGet, admin.id, "http://x/api/v1/projects/p", {}, { projectId: P.id });
  check(aDet.body.feeAgreed === FEE && aDet.body.projectValue === VALUE && aDet.body.feeStructure === "lump_sum", "admin detail: value, fee and fee structure present");
  for (const [name, u] of roles) {
    const l = await call(listGet, u.id, "http://x/api/v1/projects");
    const d = await call(detailGet, u.id, "http://x/api/v1/projects/p", {}, { projectId: P.id });
    // accounts has no project scope in the list (firm-wide only for admin); the project may be absent for it: the body must still be clean
    check(l.status === 200 && leaks(l.body).length === 0, `${name}: list has no finance data anywhere (${leaks(l.body).join(",") || "clean"})`);
    check(d.status === 200 && d.body && leaks(d.body).length === 0, `${name}: detail has no finance data anywhere (${leaks(d.body).join(",") || "clean"}), project itself still returned`);
  }
  const lRow = (await call(listGet, lead.id, "http://x/api/v1/projects")).body.find((p: any) => p.id === P.id);
  check(!!lRow && lRow.name === P.name && Array.isArray(lRow.stages), "the lead still gets the whole project, only the money fields are gone");

  console.log("\n[2] Writes: only Admin can set project money");
  const leadPatch = await call(detailPatch, lead.id, "http://x/api/v1/projects/p", { method: "PATCH", body: JSON.stringify({ location: "Calicut", feeAgreed: 1, projectValue: 2, feeStructure: "per_stage" }) }, { projectId: P.id });
  check(leadPatch.status === 200 && leaks(leadPatch.body).length === 0, "team lead PATCH succeeds and the response has no finance data");
  let row = await prisma.project.findUnique({ where: { id: P.id } });
  check(row!.location === "Calicut", "the non-finance part of the lead's update was applied");
  check(row!.feeAgreed === FEE && row!.projectValue === VALUE && row!.feeStructure === "lump_sum", "the lead's feeAgreed / projectValue / feeStructure were dropped (DB unchanged)");
  const adminPatch = await call(detailPatch, admin.id, "http://x/api/v1/projects/p", { method: "PATCH", body: JSON.stringify({ feeAgreed: 111111 }) }, { projectId: P.id });
  row = await prisma.project.findUnique({ where: { id: P.id } });
  check(adminPatch.status === 200 && row!.feeAgreed === 111111 && adminPatch.body.feeAgreed === 111111, "admin can still change the fee (and sees it in the response)");
  await prisma.project.update({ where: { id: P.id }, data: { feeAgreed: FEE } });

  console.log("\n[3] Create from template");
  const leadCreate = await call(instantiatePost, lead.id, "http://x/api/v1/projects/instantiate", { method: "POST", body: JSON.stringify({ templateId: tpl.id, name: "By lead", feeAgreed: 555, projectValue: 666 }) });
  check(leadCreate.status === 201 && leaks(leadCreate.body).length === 0, `team lead create: 201 and no finance data in the response (${leaks(leadCreate.body).join(",") || "clean"})`);
  const byLead = await prisma.project.findUnique({ where: { id: leadCreate.body.id } });
  check(byLead!.feeAgreed === null && byLead!.projectValue === null, "the lead's feeAgreed / projectValue were ignored on create (stored empty)");
  const adminCreate = await call(instantiatePost, admin.id, "http://x/api/v1/projects/instantiate", { method: "POST", body: JSON.stringify({ templateId: tpl.id, name: "By admin", feeAgreed: 555, projectValue: 666 }) });
  const byAdmin = await prisma.project.findUnique({ where: { id: adminCreate.body.id } });
  check(adminCreate.status === 201 && byAdmin!.feeAgreed === 555 && byAdmin!.projectValue === 666 && adminCreate.body.feeAgreed === 555, "admin create stores and returns them");

  console.log("\n[4] Templates");
  const aTpl = await call(templatesGet, admin.id, "http://x/api/v1/templates");
  const aT = aTpl.body.find((t: any) => t.id === tpl.id);
  check(aT.feeStructure === "percentage" && aT.stages[0].isPaymentMilestone === true && aT.stages[0].paymentPercentage === PCT, "admin sees the template's fee structure and the stage payment milestone");
  for (const [name, u] of roles) {
    const t = await call(templatesGet, u.id, "http://x/api/v1/templates");
    const mine = t.body.find((x: any) => x.id === tpl.id);
    check(t.status === 200 && !!mine && mine.name === "T" && mine.stages.length === 1 && leaks(t.body).length === 0, `${name}: template list still usable (name, stages) with no fee structure / payment milestone (${leaks(t.body).join(",") || "clean"})`);
  }

  console.log("\n[5] Save project as template");
  const saved = await call(saveTplPost, lead.id, "http://x/api/v1/projects/p/save-as-template", { method: "POST", body: JSON.stringify({ templateName: "From lead", feeStructure: "lump_sum" }) }, { projectId: P.id });
  check(saved.status === 201 && leaks(saved.body).length === 0, "team lead save-as-template: 201 and no finance data in the response");
  const savedRow = await prisma.projectTemplate.findFirst({ where: { firmId: F.id, name: "From lead" } });
  check(savedRow!.feeStructure === "per_stage", "the lead's template did NOT copy the project's fee structure (default per_stage)");

  console.log("\n[7] Staff directory: no colleague cost rate, never a password hash");
  await prisma.user.updateMany({ where: { firmId: F.id }, data: { costRatePerHour: 777 } });
  const rowsOf = (b: any): any[] => (Array.isArray(b) ? b : []);
  const aStaff = rowsOf((await call(staffGet, admin.id, "http://x/api/v1/staff")).body);
  check(aStaff.length > 0 && aStaff.every((x) => x.costRatePerHour === 777), "admin: every cost rate present");
  check(aStaff.every((x) => !("passwordHash" in x)), "admin: no password hash");
  for (const [name, u] of [["team lead", lead], ["staff", staff], ["accounts", acc]] as const) {
    const rows = rowsOf((await call(staffGet, u.id, "http://x/api/v1/staff")).body);
    const others = rows.filter((x) => x.id !== u.id);
    const own = rows.find((x) => x.id === u.id);
    check(rows.length > 0, `${name}: directory still returned (${rows.length} rows)`);
    check(others.every((x) => !("costRatePerHour" in x)), `${name}: no colleague's cost rate`);
    check(rows.every((x) => !("passwordHash" in x)), `${name}: no password hash on any row`);
    if (own) check(own.costRatePerHour === 777, `${name}: own cost rate still visible to themself`);
  }
  const tlProfile: any = await getStaffProfile({ userId: lead.id, firmId: F.id, role: "team_lead" }, staff.id);
  check(tlProfile.user.costRatePerHour === undefined && !("passwordHash" in tlProfile.user), "team lead viewing a member's profile: no cost rate, no hash");
  const adminProfile: any = await getStaffProfile({ userId: admin.id, firmId: F.id, role: "admin" }, staff.id);
  check(adminProfile.user.costRatePerHour === 777 && !("passwordHash" in adminProfile.user), "admin profile: cost rate yes, hash never");
  const tlUsers: any[] = await getUsers({ userId: lead.id, firmId: F.id, role: "team_lead" }, F.id);
  check(tlUsers.filter((x) => x.id !== lead.id).every((x) => x.costRatePerHour === undefined), "user.service getStaff for a team lead: no colleague cost rate");

  console.log("\n[6] Cancel");
  const { project: P2 } = await mkProject(F.id, lead.id, [staff.id]);
  await prisma.project.update({ where: { id: P2.id }, data: { feeAgreed: FEE, projectValue: VALUE } });
  const cancel = await call(cancelPost, lead.id, "http://x/api/v1/projects/p/cancel", { method: "POST", body: JSON.stringify({ reason: "client withdrew" }) }, { projectId: P2.id });
  check(cancel.status === 200 && cancel.body.success === true && leaks(cancel.body).length === 0, "team lead cancel: ok and the returned project has no finance data");
}

main().then(async () => { const f = summary("project finance visibility"); await prisma.$disconnect(); process.exit(f ? 1 : 0); }).catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
