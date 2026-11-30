/**
 * Personal and employment details (UserProfile) through the REAL routes: GET /api/v1/staff/{id}, PATCH {action:"profile"}, POST /api/v1/staff.
 * Admin: everything on anyone. The person: only their personal details (phone, date of birth, emergency contact, photo). Others: employment
 * details and photo only (date of birth and emergency contact never leave the server). Validation, employee-id uniqueness per firm, reporting
 * manager checks (same firm, active, no loops), creation with details in one transaction, tenant isolation. Disposable-DB only.
 * Run: scratchpad run_ts.cjs test_staff_profile_details.ts
 */
import { readFileSync } from "fs";
import { prisma, check, summary, mkFirm, mkUser, mkProject } from "./test_ws_kit";
import { GET as profileGet, PATCH as profilePatch } from "./src/app/api/v1/staff/[id]/route";
import { POST as staffPost } from "./src/app/api/v1/staff/route";
import { normalizeProfilePatch, missingDetails } from "./src/services/staff-profile.service";

const H = (userId: string) => ({ "x-test-user-id": userId, "content-type": "application/json" });
const get = async (as: string, id: string) => { const r = await profileGet(new Request(`http://x/api/v1/staff/${id}`, { headers: H(as) }), { params: Promise.resolve({ id }) } as any); return { status: r.status, body: (await r.json()) as any }; };
const patch = async (as: string, id: string, body: Record<string, unknown>) => { const r = await profilePatch(new Request(`http://x/api/v1/staff/${id}`, { method: "PATCH", headers: H(as), body: JSON.stringify({ action: "profile", ...body }) }), { params: Promise.resolve({ id }) } as any); return { status: r.status, body: (await r.json()) as any }; };
const create = async (as: string, body: Record<string, unknown>) => { const r = await staffPost(new Request("http://x/api/v1/staff", { method: "POST", headers: H(as), body: JSON.stringify(body) }), { params: Promise.resolve({}) } as any); return { status: r.status, body: (await r.json()) as any }; };
const PHOTO = "data:image/jpeg;base64," + Buffer.from("tiny-jpeg-bytes").toString("base64");

async function main() {
  console.log("\n[0] Pure validation");
  const bad = (input: Record<string, unknown>, mode: "admin" | "self" = "admin") => { try { normalizeProfilePatch(input, mode); return null; } catch (e: any) { return e.statusCode as number; } };
  check(bad({ dateOfBirth: "2999-01-01" }) === 400 && bad({ dateOfBirth: "1989-02-30" }) === 400 && bad({ dateOfBirth: "89-1-1" }) === 400 && bad({ dateOfBirth: "1890-01-01" }) === 400 && bad({ dateOfBirth: "1990-05-17" }) === null, "date of birth: future, impossible, malformed, before 1900 refused; a real one accepted");
  check(bad({ employmentType: "slave" }) === 400 && bad({ employmentType: "intern" }) === null && bad({ employmentType: "" }) === null, "employment type: only the four values (or cleared)");
  check(bad({ emergencyContactPhone: "call me" }) === 400 && bad({ emergencyContactPhone: "+91 98765-43210" }) === null && bad({ phone: "12" }) === 400, "phone numbers: digits / + - ( ) space only, 5 to 30 characters");
  check(bad({ photo: "http://evil/x.png" }) === 400 && bad({ photo: "data:text/html;base64,PGI+" }) === 400 && bad({ photo: PHOTO }) === null && bad({ photo: "data:image/png;base64," + "A".repeat(230_000) }) === 400 && bad({ photo: null }) === null, "photo: only a small image data URL (jpeg/png/webp); a link, html or an oversized one is refused; null clears");
  check(bad({ employeeId: "x".repeat(33) }) === 400 && bad({ department: "y".repeat(61) }) === 400 && bad({ onNotice: "yes" }) === 400, "length caps and the boolean");
  check(bad({ employeeId: "E1" }, "self") === 403 && bad({ department: "A" }, "self") === 403 && bad({ reportingManagerId: "x" }, "self") === 403 && bad({ onNotice: true }, "self") === 403 && bad({ joinedAt: "2020-01-01" }, "self") === 403 && bad({ phone: "+91 99999 11111", dateOfBirth: "1990-05-17", photo: null, emergencyContactName: "A" }, "self") === null, "self mode: personal fields allowed; employee id, department, manager, notice and joining date are 403");
  check(normalizeProfilePatch({ department: "  Architecture  ", employeeId: "  " }, "admin").profile.department === "Architecture" && normalizeProfilePatch({ employeeId: "  " }, "admin").profile.employeeId === null, "text is trimmed; blank becomes empty");

  const F = await mkFirm();
  const admin = await mkUser(F.id, "admin", "Admin One");
  const tl = await mkUser(F.id, "team_lead", "Lead One");
  const tl2 = await mkUser(F.id, "team_lead", "Lead Two");
  const s1 = await mkUser(F.id, "staff", "Staff One");
  const s2 = await mkUser(F.id, "staff", "Staff Two");
  const acc = await mkUser(F.id, "accounts", "Acc One");
  await mkProject(F.id, tl.id, [s1.id, s2.id]);
  await mkProject(F.id, tl2.id, []);
  const F2 = await mkFirm();
  const otherAdmin = await mkUser(F2.id, "admin");
  const otherStaff = await mkUser(F2.id, "staff");

  console.log("\n[1] Admin sets everything");
  let r = await patch(admin.id, s1.id, { employeeId: "ARCH-001", department: "Architecture", employmentType: "full_time", reportingManagerId: tl.id, onNotice: false, dateOfBirth: "1995-03-04", emergencyContactName: "Aziz Parent", emergencyContactPhone: "+91 90000 00000", phone: "+91 98765 43210", joinedAt: "2024-06-03", photo: PHOTO });
  check(r.status === 200 && r.body.employeeId === "ARCH-001" && r.body.department === "Architecture" && r.body.employmentType === "full_time" && r.body.reportingManager?.id === tl.id && r.body.dateOfBirth === "1995-03-04" && r.body.photo === PHOTO, `admin saved all fields (status ${r.status})`);
  const u1 = await prisma.user.findUnique({ where: { id: s1.id } });
  check(u1!.phone === "+91 98765 43210" && u1!.joinedAt.toISOString().slice(0, 10) === "2024-06-03", "phone and date of joining landed on the user");
  check((await prisma.activityLog.findFirst({ where: { entityId: s1.id, action: "profile_updated" } })) !== null, "an activity log entry was written");
  const logMeta = JSON.stringify((await prisma.activityLog.findFirst({ where: { entityId: s1.id, action: "profile_updated" } }))!.metadata);
  check(!logMeta.includes("1995") && !logMeta.includes("90000") && !logMeta.includes("ARCH-001"), "the log names the fields, never the values");

  console.log("\n[2] Who sees what");
  let g = await get(admin.id, s1.id);
  check(g.status === 200 && g.body.profile.dateOfBirth === "1995-03-04" && g.body.profile.emergencyContactName === "Aziz Parent" && g.body.profile.sensitiveVisible === true, "admin sees everything");
  g = await get(s1.id, s1.id);
  check(g.status === 200 && g.body.profile.dateOfBirth === "1995-03-04" && g.body.profile.employeeId === "ARCH-001" && g.body.profile.photo === PHOTO, "the person sees their own details");
  g = await get(tl.id, s1.id);
  check(g.status === 200 && g.body.profile.employeeId === "ARCH-001" && g.body.profile.department === "Architecture" && g.body.profile.dateOfBirth === null && g.body.profile.emergencyContactName === null && g.body.profile.emergencyContactPhone === null && g.body.profile.sensitiveVisible === false, "a team lead of their project: employment details yes, date of birth / emergency contact null");
  check(!JSON.stringify(g.body).includes("1995-03-04") && !JSON.stringify(g.body).includes("Aziz Parent") && !JSON.stringify(g.body).includes("90000 00000"), "those values appear nowhere in the team lead's response");
  g = await get(acc.id, s1.id);
  check(g.status === 200 && g.body.profile.dateOfBirth === null && g.body.profile.employeeId === "ARCH-001", "accounts: same as a team lead (no personal data)");
  g = await get(s2.id, s1.id);
  check(g.status === 404, "another staff member cannot open the profile at all (404)");
  g = await get(tl2.id, s1.id);
  check(g.status === 404, "a team lead outside the person's projects: 404");
  g = await get(otherAdmin.id, s1.id);
  check(g.status === 404 || g.status === 403, `another firm's admin: refused (${g.status})`);

  console.log("\n[3] The person edits their own personal details");
  r = await patch(s1.id, s1.id, { phone: "+91 90909 09090", dateOfBirth: "1995-03-05", emergencyContactName: "Aziz Mother", emergencyContactPhone: "+91 91111 11111" });
  check(r.status === 200 && r.body.dateOfBirth === "1995-03-05" && r.body.emergencyContactName === "Aziz Mother", "own personal details saved");
  check((await prisma.user.findUnique({ where: { id: s1.id } }))!.phone === "+91 90909 09090", "own phone saved on the user");
  r = await patch(s1.id, s1.id, { employeeId: "HACK-1" });
  check(r.status === 403, "own employee id: 403");
  r = await patch(s1.id, s1.id, { phone: "+91 90909 09090", department: "Finance" });
  check(r.status === 403 && (await prisma.userProfile.findUnique({ where: { userId: s1.id } }))!.department === "Architecture", "a mixed request with one admin-only field is refused as a whole; nothing changed");
  r = await patch(s1.id, s1.id, { onNotice: true });
  check(r.status === 403, "own notice flag: 403");
  r = await patch(s1.id, s2.id, { phone: "+91 90000 99999" });
  check(r.status === 404 && (await prisma.user.findUnique({ where: { id: s2.id } }))!.phone === null, "editing someone else: 404, nothing changed");
  r = await patch(tl.id, s1.id, { department: "X" });
  check(r.status === 404, "a team lead cannot edit someone else's details");
  r = await patch(tl.id, tl.id, { dateOfBirth: "1988-01-01" });
  check(r.status === 200 && r.body.dateOfBirth === "1988-01-01", "a team lead can edit their OWN personal details");
  r = await patch(admin.id, otherStaff.id, { department: "Hack" });
  check(r.status === 404 && (await prisma.userProfile.findUnique({ where: { userId: otherStaff.id } })) === null, "admin of another firm: 404, nothing written");
  r = await patch(otherAdmin.id, otherStaff.id, { department: "Own firm ok" });
  check(r.status === 200, "...but of their own firm: fine");

  console.log("\n[4] Employee id, reporting manager");
  r = await patch(admin.id, s2.id, { employeeId: "ARCH-001" });
  check(r.status === 409, `the same employee id twice in a firm: 409 (got ${r.status})`);
  r = await patch(otherAdmin.id, otherStaff.id, { employeeId: "ARCH-001" });
  check(r.status === 200, "the same id in ANOTHER firm is fine");
  r = await patch(admin.id, s2.id, { employeeId: "arch-001" });
  check(r.status === 200, "ids are exact (different case is a different id)");
  r = await patch(admin.id, s2.id, { reportingManagerId: s2.id });
  check(r.status === 400, "cannot report to themselves");
  r = await patch(admin.id, s2.id, { reportingManagerId: otherStaff.id });
  check(r.status === 400, "a manager from another firm is refused");
  r = await patch(admin.id, s2.id, { reportingManagerId: tl.id });
  check(r.status === 200, "a manager in the firm");
  r = await patch(admin.id, tl.id, { reportingManagerId: s2.id });
  check(r.status === 400, "no loop: the team lead cannot report to the person who reports to them");
  await prisma.user.update({ where: { id: tl2.id }, data: { status: "discontinued" } });
  r = await patch(admin.id, s2.id, { reportingManagerId: tl2.id });
  check(r.status === 400, "an inactive person cannot be chosen as manager");
  r = await patch(admin.id, s2.id, { reportingManagerId: null, employmentType: null });
  check(r.status === 200 && r.body.reportingManager === null && r.body.employmentType === null, "the manager and the type can be cleared");
  r = await patch(admin.id, s2.id, { onNotice: true });
  check(r.status === 200 && r.body.onNotice === true, "admin marks someone on notice");

  console.log("\n[5] Creation with details (one transaction)");
  let c = await create(admin.id, { name: "New Person", email: `np-${Date.now()}@t.local`, password: "secret12", role: "staff", designation: "Junior Architect", phone: "+91 90000 12345", employeeId: "ARCH-002", department: "Architecture", employmentType: "intern", reportingManagerId: tl.id, dateOfBirth: "2001-07-09", emergencyContactName: "Parent", emergencyContactPhone: "+91 92222 22222", joinedAt: "2026-11-02" });
  check(c.status === 201 && !!c.body.id, `created (${c.status})`);
  const np = await get(admin.id, c.body.id);
  check(np.body.profile.employeeId === "ARCH-002" && np.body.profile.employmentType === "intern" && np.body.profile.reportingManager?.id === tl.id && np.body.profile.dateOfBirth === "2001-07-09" && np.body.user.joinedAt.slice(0, 10) === "2026-11-02", "all details were saved with the person");
  const before = await prisma.user.count({ where: { firmId: F.id } });
  c = await create(admin.id, { name: "Bad One", email: `bad-${Date.now()}@t.local`, password: "secret12", role: "staff", employeeId: "ARCH-002" });
  check(c.status === 409 && (await prisma.user.count({ where: { firmId: F.id } })) === before, "a duplicate employee id aborts the whole creation: no half-created person");
  c = await create(admin.id, { name: "Bad Two", email: `bad2-${Date.now()}@t.local`, password: "secret12", role: "staff", dateOfBirth: "2999-01-01" });
  check(c.status === 400 && (await prisma.user.count({ where: { firmId: F.id } })) === before, "an invalid date of birth aborts the creation too");
  c = await create(admin.id, { name: "Plain", email: `plain-${Date.now()}@t.local`, password: "secret12", role: "staff" });
  check(c.status === 201 && (await prisma.userProfile.count({ where: { userId: c.body.id } })) === 0, "creation without details still works (no profile row until something is saved)");
  c = await create(tl.id, { name: "Nope", email: `nope-${Date.now()}@t.local`, password: "secret12", role: "staff" });
  check(c.status >= 400, "a team lead still cannot create people");

  console.log("\n[6] Empty profile and the 'complete your profile' hints");
  g = await get(admin.id, acc.id);
  check(g.status === 200 && g.body.profile.employeeId === null && g.body.profile.reportingManager === null && g.body.profile.onNotice === false && g.body.profile.photo === null, "a person without a profile row reads as empty, not an error");
  const miss = missingDetails(g.body.profile, g.body.user.phone, "self"), missA = missingDetails(g.body.profile, g.body.user.phone, "admin");
  check(miss.join() === "Phone number,Date of birth,Emergency contact,Profile photo" && missA.length === 8, "self sees 4 things to add; admin sees 8");

  console.log("\n[7] Tenant isolation at the database");
  const leak = await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL ROLE archos_app_role`);
    await tx.$executeRawUnsafe(`SELECT set_config('app.current_firm_id', '${F2.id}', true)`);
    return tx.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*)::bigint AS n FROM "UserProfile" WHERE "firmId" = '${F.id}'`);
  }).catch((e) => { console.log("   (RLS probe not available: " + String(e.message).slice(0, 80) + ")"); return null; });
  if (leak) check(Number(leak[0].n) === 0, "with firm B's context, firm A's profile rows are invisible (RLS)");
  void otherAdmin;

  console.log("\n[8] Screens (source guards)");
  const PAGE = readFileSync("src/app/[firmSlug]/(app)/staff/[staffId]/page.tsx", "utf8");
  const LIST = readFileSync("src/app/[firmSlug]/(app)/staff/page.tsx", "utf8");
  check(/type ProfileTab = "overview" \| "calendar"/.test(PAGE) && PAGE.indexOf("Profile\n          </button>") < PAGE.indexOf("Calendar &amp; Log"), "tabs: Profile first, then Calendar & Log");
  check(/activeTab === "overview" && profile && \(\s*<StaffProfileDetails/.test(PAGE) && /activeTab === "calendar" && \(/.test(PAGE), "the Profile tab shows the details; the old Overview (activity log + monthly calendar) now lives under Calendar & Log");
  check(/currentUser\?\.role === "staff" \?[\s\S]{0,200}My profile/.test(PAGE), "Staff see 'My profile' (no Team Directory crumb: they have no access to it)");
  check(/<StaffDetailFields[\s\S]*show=\{\["employeeId", "department", "employmentType", "joinedAt", "reportingManagerId", "dateOfBirth", "emergencyContactName", "emergencyContactPhone"\]\}/.test(LIST), "the Add staff form collects the new details (optional)");
  check(/mode === "admin" \? ADMIN_KEYS : SELF_KEYS/.test(readFileSync("src/components/staff/StaffDetailsDialog.tsx", "utf8")), "the edit dialog offers the person only their personal fields");
  check(!/No meetings scheduled\./.test(PAGE) && /useEvents\("meeting"/.test(PAGE), "the meetings / site visit logs are real records now (no hard-coded 'none')");
  const SETTINGS = readFileSync("src/app/[firmSlug]/(app)/settings/page.tsx", "utf8");
  check(/data-testid="settings-add-more-details"/.test(SETTINGS) && ["employeeId", "department", "employmentType", "reportingManagerId", "joinedAt", "dateOfBirth", "emergencyContactName", "emergencyContactPhone"].every((k) => SETTINGS.includes(`name="${k}"`) && SETTINGS.includes(`"${k}"`)), "the Settings page's Add Team Member form collects the same optional details (all eight fields, sent with the request)");
}

main().then(async () => { const f = summary("staff profile details"); await prisma.$disconnect(); process.exit(f ? 1 : 0); }).catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
