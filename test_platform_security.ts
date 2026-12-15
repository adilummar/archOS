/**
 * Super Admin security, step 1 (docs/SAAS_PLAN.md, migration 20261216_platform_security) against the real local database.
 * WRITES test rows: test_ws_kit refuses anything but archos_remed* / archos_cr_test. Audit rows are append-only and stay behind.
 */
import bcrypt from "bcryptjs";
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, uid, deleteFirmNow } from "./test_ws_kit";
import { PlatformService } from "./src/services/platform.service";
import { listPlatformAudit } from "./src/services/platform-audit.service";
import { getAuthContext } from "./src/services/auth.service";
import { changeOwnPassword } from "./src/services/own-password.service";
import { createUser, updateUser } from "./src/services/user.service";
import { withAuthTx } from "./src/lib/db-tx";
import { parseNewFirm } from "./src/lib/platform-firm-input";
import { resetLoginThrottle } from "./src/lib/login-throttle";
import { confirmTwoStep, disableTwoStep, getTwoStepStatus, startTwoStep, verifySecondStep } from "./src/services/platform-two-step.service";
import { currentStep, matchTotp, openSecret, toBase32, totpCode } from "./src/lib/totp";

const actor = { id: "test-admin", email: "tester@platform.local", ip: "10.0.0.1" };
const status = (code: number) => (e: any) => e?.statusCode === code;
const audit = (firmId: string) => prisma.platformAuditLog.findMany({ where: { firmId }, orderBy: { createdAt: "asc" } });
const newFirm = (name: string, extra: object = {}) => PlatformService.createFirmWithAdmin(actor, parseNewFirm({ name, adminName: "Asha", adminEmail: `${uid("adm")}@t.local`, ...extra }));

async function main() {
  console.log("\n[1] Creating a firm");
  const name = uid("SaaS Test");
  const firm = await newFirm(name, { planType: "professional", phone: "+91 98765 43210" });
  const firmsBefore = await prisma.firm.count();
  await expectError(() => newFirm(`  ${name.toUpperCase()}  `), status(409), "a second firm with the same name (other case and spacing) is refused");
  check((await prisma.firm.count()) === firmsBefore, "and nothing is created");
  const admin = await prisma.user.findFirstOrThrow({ where: { firmId: firm.id } });
  check(firm.planType === "professional", "the chosen plan is saved");
  check((await PlatformService.listFirms()).find((f) => f.id === firm.id)?.planType === "professional", "the firms list shows the plan");
  check(admin.mustChangePassword && (await bcrypt.compare(firm._tempAdminPassword, admin.passwordHash!)), "the first admin gets a temporary password");
  const reserved = await newFirm("Super Admin");
  check(/^super-admin-\d+$/.test(reserved.slug), `a firm called "Super Admin" does not take our address (${reserved.slug})`);
  await expectError(() => newFirm("x", { slug: firm.slug }), (e) => e.message === "DUPLICATE_FIRM_SLUG", "a taken address is refused");
  await expectError(() => newFirm(name, { adminEmail: admin.email }), (e) => e.message === "DUPLICATE_ADMIN_EMAIL", "a taken admin email is refused");

  console.log("\n[2] What the browser gets");
  const seen = JSON.stringify(await PlatformService.getFirm(firm.id));
  check(seen.includes(admin.email) && !seen.includes("passwordHash") && !seen.includes(admin.passwordHash!) && !seen.includes("costRate"), "a firm's page gets its admins without password hashes or cost rates");

  console.log("\n[3] Temporary passwords");
  await expectError(() => getAuthContext(admin.id), (e) => e.message === "PASSWORD_CHANGE_REQUIRED", "nothing works with a temporary password");
  await expectError(() => changeOwnPassword(admin.id, "wrong-one", "my-own-password", null), status(400), "the current password must be right");
  await expectError(() => changeOwnPassword(admin.id, firm._tempAdminPassword, "short", null), status(400), "a short password is refused");
  await expectError(() => changeOwnPassword(admin.id, firm._tempAdminPassword, "é".repeat(40), null), status(400), "a password over 72 bytes is refused");
  await expectError(() => changeOwnPassword(admin.id, firm._tempAdminPassword, firm._tempAdminPassword, null), status(400), "keeping the temporary password is refused");
  await expectError(() => getAuthContext(admin.id), (e) => e.message === "PASSWORD_CHANGE_REQUIRED", "still locked after the failed tries");
  await changeOwnPassword(admin.id, firm._tempAdminPassword, "my-own-password", null);
  check((await getAuthContext(admin.id)).role === "admin", "after choosing a password everything works");
  resetLoginThrottle();
  for (let i = 0; i < 5; i++) await changeOwnPassword(admin.id, "guess", "my-own-password2", null).catch(() => null);
  await expectError(() => changeOwnPassword(admin.id, "my-own-password", "my-own-password2", null), status(429), "guessing the current password is limited");
  resetLoginThrottle();

  const ctx = ctxOf(admin);
  const staff = await createUser(ctx, { name: "New Staff", email: `${uid("st")}@t.local`, role: "staff", password: "given-by-admin" });
  await expectError(() => getAuthContext(staff.id), (e) => e.message === "PASSWORD_CHANGE_REQUIRED", "a new staff member must choose their own password");
  await changeOwnPassword(staff.id, "given-by-admin", "staffs-own-one", null);
  await getAuthContext(staff.id); // now cached
  await updateUser(ctx, staff.id, { password: "reset-by-admin" });
  await expectError(() => getAuthContext(staff.id), (e) => e.message === "PASSWORD_CHANGE_REQUIRED", "a reset by the firm's admin locks the open session at once");
  await updateUser(ctx, staff.id, { phone: "9876543299" });
  check((await prisma.user.findUniqueOrThrow({ where: { id: staff.id } })).mustChangePassword, "an ordinary edit does not lift it");
  await updateUser(ctx, admin.id, { password: "admins-new-one" });
  check((await getAuthContext(admin.id)).userId === admin.id, "an admin changing their own password is not locked");
  await expectError(() => createUser(ctx, { name: "Short", email: `${uid("sh")}@t.local`, role: "staff", password: "1234567" }), status(400), "a new staff password needs 8 characters");
  await expectError(() => updateUser(ctx, staff.id, { password: "123456" }), status(400), "so does a reset");
  const other = await mkFirm(); const stranger = await mkUser(other.id, "staff");
  await expectError(() => updateUser(ctx, stranger.id, { password: "cross-firm-pass" }), (e) => /not found/i.test(e.message), "an admin cannot set a password in another firm");

  console.log("\n[4] Changes and their record");
  await expectError(() => PlatformService.updateFirm(actor, firm.id, { status: "SUSPENDED" }), status(400), "an edit cannot change the status");
  await PlatformService.updateFirm(actor, firm.id, { phone: "+91 98765 45600", planType: "enterprise" });
  await PlatformService.updateFirm(actor, firm.id, { phone: "+91 98765 45600" });
  await PlatformService.updateFirmFeatures(actor, firm.id, ["DASHBOARD", "PROJECTS", "TASKS", "STAFF", "ALERTS"]);
  await PlatformService.setFirmStatus(actor, firm.id, "SUSPENDED");
  await expectError(() => getAuthContext(admin.id), (e) => e.message === "FIRM_SUSPENDED", "suspending locks the firm at once");
  await PlatformService.setFirmStatus(actor, firm.id, "ACTIVE");
  await PlatformService.resetUserPassword(actor, firm.id, admin.id, "support-reset");
  await expectError(() => getAuthContext(admin.id), (e) => e.message === "PASSWORD_CHANGE_REQUIRED", "a Super Admin reset gives a temporary password");
  await expectError(() => PlatformService.resetUserPassword(actor, firm.id, stranger.id, "support-reset"), status(404), "a reset must name a user of that firm");
  await expectError(() => PlatformService.resetUserPassword(actor, firm.id, admin.id, "short"), status(400), "a reset needs 8 characters");
  await expectError(() => PlatformService.setFirmStatus(actor, "nope", "ACTIVE"), status(404), "an unknown firm is 'not found'");
  await deleteFirmNow(actor, firm.id);
  check((await prisma.firm.findUnique({ where: { id: firm.id } })) === null, "the firm is deleted");
  const log = await audit(firm.id);
  check(log.map((r) => r.action).join() === "firm_created,firm_updated,plan_changed,features_changed,firm_suspended,firm_activated,user_password_reset,firm_archived,firm_deleted", "every change is recorded once, unchanged saves are not, and the record outlives the firm");
  check(log.every((r) => r.adminEmail === actor.email && r.ip === actor.ip && r.firmName === name), "each entry says who, from where, and which firm");
  const text = JSON.stringify(log);
  check(!text.includes(firm._tempAdminPassword) && !text.includes("support-reset") && text.includes("off: ATTENDANCE") && text.includes("on: ALERTS"), "details are readable and hold no password");
  const before = await prisma.platformAuditLog.count();
  await expectError(() => PlatformService.deleteFirm(actor, "nope", "x"), status(404), "deleting an unknown firm fails");
  check((await prisma.platformAuditLog.count()) === before, "a failed change leaves no record");

  console.log("\n[5] The log itself");
  await expectError(() => prisma.platformAuditLog.update({ where: { id: log[0].id }, data: { detail: "x" } }), (e) => /AUDIT_APPEND_ONLY/.test(e.message), "an entry cannot be changed");
  await expectError(() => prisma.platformAuditLog.delete({ where: { id: log[0].id } }), (e) => /AUDIT_APPEND_ONLY/.test(e.message), "or deleted");
  const t = ctxOf(stranger);
  await expectError(() => withAuthTx(t, (tx) => tx.platformAuditLog.findMany({ take: 1 })), (e) => /permission denied/i.test(e.message), "a firm's database role cannot read the log");
  const open = await prisma.$queryRaw<{ rolname: string }[]>`SELECT r.rolname FROM pg_roles r JOIN pg_tables t ON t.schemaname = 'public' AND t.tablename = 'PlatformAdmin' AND t.tableowner <> r.rolname WHERE r.rolname IN ('archos_app_role','archos_staging_app_role','archos_app','archos_runtime','archos_staging_runtime') AND has_table_privilege(r.rolname, '"PlatformAdmin"', 'SELECT,INSERT,UPDATE,DELETE')`;
  check(open.length === 0, `no tenant or app login role can reach the Super Admin accounts (${open.map((r) => r.rolname).join(", ") || "none"})`);
  await expectError(() => withAuthTx(t, (tx) => tx.platformAdmin.findMany({ take: 1 })), (e) => /permission denied/i.test(e.message), "nor the Super Admin accounts");
  const p1 = await listPlatformAudit();
  const all = await prisma.platformAuditLog.count();
  if (p1.nextCursor) { const p2 = await listPlatformAudit({ cursor: p1.nextCursor }); check(!p2.rows.some((r) => p1.rows.find((x) => x.id === r.id)), "the second page has no repeats"); }
  check(p1.rows.length === Math.min(50, all) && (await listPlatformAudit({ firmId: firm.id })).rows.length === 9, "the list pages and filters by firm");

  console.log("\n[6] Two-step login");
  const rfc = toBase32(Buffer.from("12345678901234567890"));
  check(rfc === "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ" && totpCode(rfc, 1) === "287082" && totpCode(rfc, Math.floor(1111111109 / 30)) === "081804" && totpCode(rfc, Math.floor(20000000000 / 30)) === "353130", "codes match the published RFC 6238 examples");
  check(matchTotp(rfc, "287082", 59_000) === 1 && matchTotp(rfc, "287082", 89_000) === 1 && matchTotp(rfc, "287082", 125_000) === null && matchTotp(rfc, "28708", 59_000) === null, "a code lives for its 30 seconds and one step either side");
  const pa = await prisma.platformAdmin.create({ data: { email: `${uid("pa")}@platform.local`, name: "QA", passwordHash: await bcrypt.hash("platform-pass", 10) } });
  const me = { id: pa.id, email: pa.email, ip: null };
  const row = () => prisma.platformAdmin.findUniqueOrThrow({ where: { id: pa.id } });
  await expectError(() => startTwoStep(me, "wrong"), status(400), "setup needs the password");
  const { secret } = await startTwoStep(me, "platform-pass");
  check(!(await row()).totpSecret!.includes(secret) && openSecret((await row()).totpSecret!) === secret, "the key is stored encrypted");
  check(!(await getTwoStepStatus(pa.id)).enabled, "it stays off until a code is proven");
  await expectError(() => confirmTwoStep(me, "000000"), status(400), "a wrong code does not switch it on");
  const on = await confirmTwoStep(me, totpCode(secret, currentStep() - 1));
  check(on.recoveryCodes.length === 8 && new Set(on.recoveryCodes).size === 8 && on.recoveryCodes.every((c) => /^[A-Z2-7]{5}-[A-Z2-7]{5}$/.test(c)) && on.sessionVersion === 2, "switching on gives 8 recovery codes and ends other sessions");
  check(!(await row()).recoveryCodes.some((h) => on.recoveryCodes.includes(h)), "recovery codes are stored hashed");
  await expectError(() => startTwoStep(me, "platform-pass"), status(409), "the key cannot be replaced while it is on");
  await expectError(() => verifySecondStep(pa.id, totpCode(secret, currentStep() - 1), null), status(400), "the code used for setup does not work again");
  const now = totpCode(secret, currentStep());
  const both = await Promise.allSettled([verifySecondStep(pa.id, now, null), verifySecondStep(pa.id, now, null)]);
  check(both.filter((r) => r.status === "fulfilled").length === 1, "the same code sent twice at once signs in once");
  const rc = on.recoveryCodes[0];
  await verifySecondStep(pa.id, rc.toLowerCase().replace("-", " "), null);
  check((await getTwoStepStatus(pa.id)).recoveryCodesLeft === 7, "a recovery code works, however it is typed");
  await expectError(() => verifySecondStep(pa.id, rc, null), status(400), "but only once");
  resetLoginThrottle();
  for (let i = 0; i < 5; i++) await verifySecondStep(pa.id, "123456", null).catch(() => null);
  await expectError(() => verifySecondStep(pa.id, on.recoveryCodes[1], null), status(429), "guessing codes is limited");
  resetLoginThrottle();
  await expectError(() => disableTwoStep(me, "wrong", on.recoveryCodes[1]), status(400), "switching off needs the password");
  await expectError(() => disableTwoStep(me, "platform-pass", "000000"), status(400), "and a code");
  await disableTwoStep(me, "platform-pass", on.recoveryCodes[1]);
  const off = await row();
  check(!off.totpEnabledAt && !off.totpSecret && off.recoveryCodes.length === 0, "switching off removes the key and the codes");
  const acts = (await prisma.platformAuditLog.findMany({ where: { adminId: pa.id } }));
  check(["two_step_enabled", "two_step_disabled", "recovery_code_used", "sign_in_failed", "sign_in_blocked"].every((a) => acts.some((x) => x.action === a)) && !JSON.stringify(acts).includes(secret), "all of it is in the log, without the key");
  await prisma.platformAdmin.delete({ where: { id: pa.id } });

  await deleteFirmNow(actor, reserved.id);
  await prisma.firm.delete({ where: { id: other.id } });
  const failed = summary("test_platform_security");
  await prisma.$disconnect();
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
