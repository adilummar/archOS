/**
 * Leave policy, balances, allowances, extra leave and the request rules (docs/ME_TAB_PLAN.md step 2; migration 20261227_leave_policy).
 * WRITES test rows: test_ws_kit refuses anything but archos_remed* / archos_cr_test.
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkProject, mkUser } from "./test_ws_kit";
import * as Policy from "./src/services/leave-policy.service";
import * as Leave from "./src/services/leave.service";
import { getStaffProfile } from "./src/services/staff.service";

const says = (text: string, code?: number) => (e: any) =>
  (code === undefined || (e?.statusCode ?? e?.status) === code) && String(e?.message).includes(text);
const isCode = (code: string) => (e: any) => e?.code === code;

/** The first `n` Monday-Friday dates on or after `from` (YYYY-MM-DD). */
function weekdays(from: string, n: number): string[] {
  const out: string[] = [];
  const d = new Date(from + "T00:00:00Z");
  while (out.length < n) {
    const wd = d.getUTCDay();
    if (wd >= 1 && wd <= 5) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

async function main() {
  const firm = await mkFirm(), other = await mkFirm();
  const admin = ctxOf(await mkUser(firm.id, "admin")), tl = ctxOf(await mkUser(firm.id, "team_lead"));
  const staff = ctxOf(await mkUser(firm.id, "staff")), staff2 = ctxOf(await mkUser(firm.id, "staff")), acc = ctxOf(await mkUser(firm.id, "accounts"));
  const stranger = ctxOf(await mkUser(other.id, "admin"));
  await mkProject(firm.id, tl.userId, [staff.userId]); // staff2 is NOT in the Team Lead's team

  console.log("[1] Policy: defaults for a firm without seeded types, who may change it");
  const p0 = await Policy.getLeavePolicy(staff);
  const Y = p0.currentYear;
  const days = weekdays(`${Y}-02-02`, 40);
  check(p0.types.map((t) => t.code).join(",") === "annual,casual,sick,unpaid,other", "five default types");
  check(p0.types[0].yearlyDays === 21 && p0.types.slice(1).every((t) => t.yearlyDays === null), "Annual 21, the rest no limit");
  check(p0.allowHalfDayLeave && p0.leaveOverBalance === "warn" && p0.leaveGrantBy === "admin" && p0.leaveYearStartMonth === 1, "simple defaults");
  await expectError(() => Policy.updateLeavePolicy(staff, { allowHalfDayLeave: false }), says("Only an Admin", 403), "Staff cannot change the policy");
  await expectError(() => Policy.updateLeavePolicy(tl, { allowHalfDayLeave: false }), says("Only an Admin", 403), "a Team Lead cannot either");
  const types = (over: Record<string, object> = {}, extra: object[] = []) =>
    [...p0.types.map((t) => ({ code: t.code, name: t.name, yearlyDays: t.yearlyDays, carryForwardMax: t.carryForwardMax, active: t.active, ...(over[t.code] ?? {}) })), ...extra];
  await expectError(() => Policy.updateLeavePolicy(admin, { types: types({ sick: { yearlyDays: 2.25 } }) }), says("whole or half days", 422), "quarter days refused");
  await expectError(() => Policy.updateLeavePolicy(admin, { types: types({ casual: { name: "Annual" } }) }), says("Two leave types", 422), "duplicate names refused");
  await expectError(() => Policy.updateLeavePolicy(admin, { types: types(Object.fromEntries(p0.types.map((t) => [t.code, { active: false }]))) }), says("at least one", 422), "all types off refused");
  await expectError(() => Policy.updateLeavePolicy(admin, { leaveOverBalance: "maybe" }), says("Choose what happens", 422), "unknown over-balance choice refused");
  const p1 = await Policy.updateLeavePolicy(admin, { types: types({ annual: { yearlyDays: 12, carryForwardMax: 3 }, sick: { yearlyDays: 6 }, other: { active: false } }, [{ name: "Study leave", yearlyDays: 5 }]) });
  check(p1.types.length === 6 && p1.types.every((t) => t.id), "types saved to the database (6, incl. the new one)");
  check(p1.types.find((t) => t.name === "Study leave")?.code === "study_leave", "new type gets a code from its name");
  check(p1.types.find((t) => t.code === "other")?.active === false, "a type can be switched off");
  check((await prisma.firm.findUnique({ where: { id: firm.id } }))?.annualLeaveQuota === 12, "the old annual quota follows the Annual type");
  const p1b = await Policy.updateLeavePolicy(admin, { types: [{ code: "annual", name: "Annual", yearlyDays: 12, carryForwardMax: 3 }] });
  check(p1b.types.length === 6, "a type left out of the list is kept, never deleted");
  check((await prisma.activityLog.count({ where: { firmId: firm.id, entity: "leave_policy" } })) >= 1, "policy changes are logged");

  console.log("[2] Requests: type, half day, balances");
  await expectError(() => Leave.createLeaveRequest(staff, { type: "other", startDate: days[0], endDate: days[0] }), says("leave type your firm offers"), "a switched-off type cannot be requested");
  await expectError(() => Leave.createLeaveRequest(staff, { type: "bogus", startDate: days[0], endDate: days[0] }), says("leave type your firm offers"), "an unknown type cannot be requested");
  await expectError(() => Leave.createLeaveRequest(staff, { type: "annual", startDate: days[0], endDate: days[1], halfDay: "first" }), says("same day"), "a half day over two days is refused");
  await expectError(() => Leave.createLeaveRequest(staff, { type: "annual", startDate: days[0], endDate: days[0], halfDay: "morning" }), says("first half or the second"), "a half day is first or second");
  const half = await Leave.createLeaveRequest(staff, { type: "annual", startDate: days[0], endDate: days[0], halfDay: "first" });
  check(half.days === 1 && half.halfDay === "first" && half.overBalance === null, "half day stored as one day with halfDay=first");
  const two = await Leave.createLeaveRequest(staff, { type: "annual", startDate: days[1], endDate: days[2] });
  const sick = await Leave.createLeaveRequest(staff, { type: "sick", startDate: days[3], endDate: days[3] });
  let b = (await Policy.getPersonLeave(staff, staff.userId)).rows;
  const annual = () => b.find((r) => r.code === "annual")!;
  check(annual().pending === 2.5 && annual().taken === 0 && annual().left === 12, "pending 2.5 shown separately; nothing taken yet");
  await Leave.approveLeaveRequest(admin, half.id);
  await Leave.approveLeaveRequest(admin, two.id);
  await Leave.approveLeaveRequest(admin, sick.id);
  b = (await Policy.getPersonLeave(staff, staff.userId)).rows;
  check(annual().taken === 2.5 && annual().left === 9.5 && annual().pending === 0, "approved: 12 − 2.5 = 9.5 left");
  check(b.find((r) => r.code === "sick")?.taken === 1 && annual().taken === 2.5, "sick days are counted on their own, not off Annual");
  check(b.find((r) => r.code === "casual")?.limited === false && b.find((r) => r.code === "casual")?.left === null, "no-limit type shows days taken only");

  await Policy.updateLeavePolicy(admin, { allowHalfDayLeave: false });
  await expectError(() => Leave.createLeaveRequest(staff, { type: "annual", startDate: days[4], endDate: days[4], halfDay: "second" }), says("does not allow half-day"), "half days refused when the firm switches them off");
  await Policy.updateLeavePolicy(admin, { allowHalfDayLeave: true });

  console.log("[3] Allowance and extra leave");
  await expectError(() => Policy.setAllowance(tl, { userId: staff.userId, typeCode: "annual", days: 5 }), says("Only an Admin", 403), "a Team Lead cannot change an allowance");
  await expectError(() => Policy.setAllowance(admin, { userId: staff.userId, typeCode: "casual", days: 5 }), says("no yearly limit", 422), "no allowance on a no-limit type");
  await expectError(() => Policy.setAllowance(admin, { userId: staff.userId, typeCode: "annual", days: 5.3 }), says("half days", 422), "allowance in half days only");
  await expectError(() => Policy.setAllowance(stranger, { userId: staff.userId, typeCode: "annual", days: 5 }), says("not found", 404), "another firm's Admin cannot");
  await Policy.setAllowance(admin, { userId: staff.userId, typeCode: "annual", days: 8 });
  await Policy.setAllowance(admin, { userId: staff.userId, typeCode: "annual", days: 4 });
  b = (await Policy.getPersonLeave(admin, staff.userId)).rows;
  check(annual().allowed === 4 && annual().left === 1.5, "the latest allowance wins: 4 − 2.5 = 1.5");
  await expectError(() => Policy.addAdjustment(admin, { userId: staff.userId, typeCode: "annual", days: 1 }), says("reason is required", 422), "extra leave needs a reason");
  await expectError(() => Policy.addAdjustment(admin, { userId: staff.userId, typeCode: "annual", days: 0, reason: "x" }), says("Enter the days", 422), "zero days refused");
  await expectError(() => Policy.addAdjustment(tl, { userId: staff.userId, typeCode: "annual", days: 1, reason: "x" }), says("cannot give extra leave", 403), "Team Lead cannot give extra leave while the firm says Admin only");
  const adj = await Policy.addAdjustment(admin, { userId: staff.userId, typeCode: "annual", days: 1.5, reason: "Worked on a holiday" });
  check(adj.days === 1.5, "Admin gives 1.5 extra days");
  b = (await Policy.getPersonLeave(admin, staff.userId)).rows;
  check(annual().extra === 1.5 && annual().left === 3, "extra leave counts: 4 + 1.5 − 2.5 = 3");
  await expectError(() => prisma.leaveAdjustment.update({ where: { id: adj.id }, data: { days: 9 } }), says("LEAVE_ADJUSTMENT_LOCKED"), "an extra-leave entry cannot be changed");
  await expectError(() => prisma.leaveAdjustment.delete({ where: { id: adj.id } }), says("LEAVE_ADJUSTMENT_LOCKED"), "or deleted");
  await Policy.updateLeavePolicy(admin, { leaveGrantBy: "admin_and_lead" });
  check((await Policy.addAdjustment(tl, { userId: staff.userId, typeCode: "annual", days: -0.5, reason: "Correction" })).days === -0.5, "with admin_and_lead a Team Lead takes back days from their team");
  await expectError(() => Policy.addAdjustment(tl, { userId: tl.userId, typeCode: "annual", days: 1, reason: "x" }), says("yourself", 403), "a Team Lead cannot give themselves extra leave");
  await expectError(() => Policy.addAdjustment(tl, { userId: staff2.userId, typeCode: "annual", days: 1, reason: "x" }), says("not found", 404), "nor to staff outside their team");
  await expectError(() => Policy.addAdjustment(staff, { userId: staff2.userId, typeCode: "annual", days: 1, reason: "x" }), says("cannot give extra leave", 403), "Staff cannot give extra leave");
  b = (await Policy.getPersonLeave(staff, staff.userId)).rows;
  check(annual().left === 2.5, "4 + 1.5 − 0.5 − 2.5 = 2.5 left");

  console.log("[4] Over balance: warn, then block");
  const over = await Leave.createLeaveRequest(staff, { type: "annual", startDate: days[5], endDate: days[7] });
  check(over.overBalance?.[0]?.over === true && over.overBalance[0].leftAfter === -0.5, "warn: 3 days with 2.5 left goes through, flagged −0.5");
  const list = await Leave.getLeaveRequests(admin, { status: "pending" });
  const seen = list.find((r: any) => r.id === over.id) as any;
  check(seen?.balanceCheck?.over === true && seen.balanceCheck.parts[0].left === 2.5 && seen.balanceCheck.parts[0].leftAfter === -0.5, "the approver sees the balance next to the request");
  await Policy.updateLeavePolicy(admin, { leaveOverBalance: "block" });
  await expectError(() => Leave.approveLeaveRequest(admin, over.id), says("does not have enough", 409), "block: approving an over-balance request is refused");
  await expectError(() => Leave.createLeaveRequest(staff, { type: "annual", startDate: days[8], endDate: days[8] }), says("Not enough Annual leave left", 422), "block: a new request is refused while the pending one already uses more than is left");
  await Leave.cancelLeaveRequest(staff, over.id);
  const ok = await Leave.createLeaveRequest(staff, { type: "annual", startDate: days[8], endDate: days[9] });
  check(ok.overBalance === null, "block: 2 days of 2.5 left are allowed");
  await expectError(() => Leave.createLeaveRequest(staff, { type: "annual", startDate: days[10], endDate: days[10] }), says("0.5 day(s) available"), "block: the pending days count, so 1 more day is refused (0.5 left)");
  check(Boolean(await Leave.createLeaveRequest(staff, { type: "annual", startDate: days[10], endDate: days[10], halfDay: "second" })), "block: half a day still fits exactly");
  check(Boolean(await Leave.createLeaveRequest(staff, { type: "casual", startDate: days[11], endDate: days[15] })), "a no-limit type is never over");
  await Policy.updateLeavePolicy(admin, { leaveOverBalance: "warn" });

  console.log("[5] Who sees what");
  const forStaff = await Policy.getLeaveBalances(staff);
  check(forStaff.people.length === 1 && forStaff.people[0].user.id === staff.userId, "Staff see only their own balances");
  check(forStaff.canGrant === false && forStaff.canSetAllowance === false, "Staff cannot grant or set allowances");
  await expectError(() => Policy.getPersonLeave(staff, staff2.userId), says("not found", 404), "Staff cannot open a colleague's leave");
  await expectError(() => Policy.getPersonLeave(acc, staff.userId), says("not found", 404), "Accounts cannot either");
  const forTl = await Policy.getLeaveBalances(tl);
  check(forTl.people.map((p) => p.user.id).sort().join() === [tl.userId, staff.userId].sort().join(), "a Team Lead sees themselves and their team only");
  const forAdmin = await Policy.getLeaveBalances(admin);
  check(forAdmin.people.length === 4 && !forAdmin.people.some((p) => p.user.id === admin.userId), "Admin sees everybody but Admins (4)");
  await expectError(() => Policy.getPersonLeave(stranger, staff.userId), says("not found", 404), "another firm's Admin cannot see this firm's leave");
  check((await Policy.getLeaveBalances(stranger)).people.length === 0, "and their own table has no one from this firm");
  const lastYear = await Policy.getLeaveBalances(admin, { year: Y - 1 });
  check(lastYear.year === Y - 1 && lastYear.people.every((p) => p.rows.every((r) => r.taken === 0)), "another leave year can be shown");
  await expectError(() => Policy.getLeaveBalances(admin, { year: "abc" }), says("Unknown leave year", 422), "a bad year is refused");

  console.log("[6] Staff list and person page use the new balance");
  const profile: any = await getStaffProfile(admin, staff.userId);
  check(profile?.stats?.leaveBalance === 2.5 || profile?.leaveBalance === 2.5, "person page: Annual left = 2.5 (the old formula would subtract sick days too)");

  console.log("[7] Carry forward into next year");
  const next = (await Policy.getPersonLeave(admin, staff.userId, { year: Y + 1 })).rows.find((r) => r.code === "annual")!;
  check(next.carried === 2.5 && next.allowed === 12 && next.left === 14.5, "next year: 12 + 2.5 carried (cap 3) = 14.5");

  console.log("[8] Isolation in the database");
  const leaked = await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL ROLE archos_app_role`);
    await tx.$executeRawUnsafe(`SELECT set_config('app.current_firm_id', '${other.id}', true)`);
    const r: any[] = await tx.$queryRawUnsafe(`SELECT count(*)::int n FROM "LeaveAdjustment" WHERE "firmId" = '${firm.id}'`);
    const t: any[] = await tx.$queryRawUnsafe(`SELECT count(*)::int n FROM "LeaveType" WHERE "firmId" = '${firm.id}'`);
    return r[0].n + t[0].n;
  });
  check(leaked === 0, "RLS: another firm's session sees none of this firm's leave types or extra leave");

  process.exit(summary("leave policy") ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
