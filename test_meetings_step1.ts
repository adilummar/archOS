/**
 * Meetings redesign step 1 (docs/MEETINGS_PLAN.md, migration 20261212_meeting_details):
 * meeting number MT-YYYY-NNN, the firm's own meeting types, organiser, consultants, who may cancel, and the meeting clash check.
 * WRITES test rows: run only on a disposable DB (test_ws_kit refuses anything but archos_remed* / archos_cr_test) and with the owner's OK.
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, mkProject } from "./test_ws_kit";
import * as M from "./src/services/meeting.service";
import * as V from "./src/services/sitevisit.service";
import { listMeetingTypes, createMeetingType, updateMeetingType, DEFAULT_MEETING_TYPES } from "./src/services/meeting-type.service";
import { listVisitTypes } from "./src/services/sitevisit-type.service";
import { getMeetingClashes, getSiteVisitClashes } from "./src/services/sitevisit-clash.service";
import { getTodayInTimezone } from "./src/lib/timezone";

const addDays = (date: string, n: number) => new Date(new Date(date + "T00:00:00Z").getTime() + n * 86_400_000).toISOString().slice(0, 10);
const DAY = addDays(getTodayInTimezone("Asia/Kolkata"), 6);
const REASON = "Client asked to move it to next month";

async function main() {
  const F = await mkFirm();
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ["DASHBOARD", "PROJECTS", "TASKS", "STAFF", "MEETINGS", "SITE_REPORTS"], timezone: "Asia/Kolkata" } });
  const admin = await mkUser(F.id, "admin");
  const accounts = await mkUser(F.id, "accounts");
  const tl = await mkUser(F.id, "team_lead", "Lead One");
  const s1 = await mkUser(F.id, "staff", "Fathima Staff");
  const s2 = await mkUser(F.id, "staff", "Rashid Staff");
  const sOut = await mkUser(F.id, "staff", "Other Staff");
  const { project: P1 } = await mkProject(F.id, tl.id, [s1.id, s2.id]);
  const { project: P2 } = await mkProject(F.id, null, [sOut.id]);
  const F2 = await mkFirm();
  await prisma.firm.update({ where: { id: F2.id }, data: { enabledFeatures: ["DASHBOARD", "PROJECTS", "MEETINGS", "SITE_REPORTS"] } });
  const admin2 = await mkUser(F2.id, "admin");
  const staff2 = await mkUser(F2.id, "staff");
  const base = { title: "Initial meeting", mode: "in_person", date: DAY, time: "10:00" };

  console.log("\n[1] Meeting types: the firm's own list");
  const types = await listMeetingTypes(ctxOf(s1));
  check(types.length === DEFAULT_MEETING_TYPES.length && types.some((t) => t.name === "Client discussion"), "a new firm gets the standard meeting types on first use");
  const added = await createMeetingType(ctxOf(s1), { name: "  Structural   coordination " });
  check(added.name === "Structural coordination", "staff can add a type (name tidied)");
  check((await listMeetingTypes(ctxOf(tl))).some((t) => t.id === added.id), "everyone in the firm sees the type staff added");
  await expectError(() => createMeetingType(ctxOf(tl), { name: "structural-coordinations" }), (e) => e.statusCode === 409 && e.code === "DUPLICATE" && e.existing?.id === added.id, "a near-duplicate is refused with the existing type (409)");
  check(!(await listMeetingTypes(ctxOf(admin2))).some((t) => t.name === "Structural coordination"), "another firm never sees it");
  await expectError(() => listMeetingTypes(ctxOf(accounts)), (e) => e.statusCode === 403, "accounts: 403");
  await expectError(() => updateMeetingType(ctxOf(s1), added.id, { archived: true }), (e) => e.statusCode === 403, "only an Admin archives a type (staff 403)");
  await expectError(() => updateMeetingType(ctxOf(admin2), added.id, { archived: true }), (e) => e.statusCode === 404, "another firm's admin: 404");
  check(!(await listVisitTypes(ctxOf(s1))).some((t) => t.name === "Structural coordination"), "meeting types are separate from site visit types");
  const typeB = (await listMeetingTypes(ctxOf(admin2)))[0];

  console.log("\n[2] Number, organiser, type, consultants");
  const m1 = await M.createMeeting(ctxOf(tl), P1.id, { ...base, meetingTypeId: types[0].id, attendeeIds: [s1.id] });
  const year = new Date().getUTCFullYear();
  check(m1.code === `MT-${year}-001`, `the first meeting of a new firm is MT-${year}-001 (got ${m1.code})`);
  check(m1.organiserId === tl.id && m1.organiserName === "Lead One", "the organiser defaults to whoever schedules it");
  check(m1.meetingTypeName === types[0].name, "the type name comes back with the meeting");
  check(Array.isArray(m1.consultants) && m1.consultants.length === 0, "no consultants by default");
  const pair = await Promise.all([M.createMeeting(ctxOf(admin), P1.id, base), M.createMeeting(ctxOf(admin), P1.id, base)]);
  check(new Set([m1.code, ...pair.map((p: any) => p.code)]).size === 3, "two meetings created at the same moment get different numbers");
  const mb = await M.createMeeting(ctxOf(admin2), (await mkProject(F2.id, null, [staff2.id])).project.id, base);
  check(mb.code === `MT-${year}-001`, "numbers are per firm (another firm also starts at 001)");
  const m2 = await M.createMeeting(ctxOf(admin), P1.id, { ...base, organiserId: s2.id, consultants: [" Structural  Eng ", "structural eng", "MEP consultant", ""] });
  check(m2.organiserId === s2.id, "an Admin can make a project member the organiser");
  check(JSON.stringify(m2.consultants) === JSON.stringify(["Structural Eng", "MEP consultant"]), "consultant names are tidied, blanks and repeats dropped");
  await expectError(() => M.createMeeting(ctxOf(admin), P1.id, { ...base, organiserId: sOut.id }), (e) => e.statusCode === 422, "an organiser who is not on the project: 422");
  await expectError(() => M.createMeeting(ctxOf(admin), P1.id, { ...base, organiserId: staff2.id }), (e) => e.statusCode === 422, "an organiser from another firm: 422");
  await expectError(() => M.updateMeeting(ctxOf(admin), m2.id, { organiserId: "" }), (e) => e.statusCode === 422, "the organiser cannot be cleared: 422");
  await expectError(() => M.createMeeting(ctxOf(admin), P1.id, { ...base, meetingTypeId: typeB.id }), (e) => e.statusCode === 422, "another firm's meeting type: 422");
  await expectError(() => M.createMeeting(ctxOf(admin), P1.id, { ...base, consultants: Array.from({ length: 11 }, (_, i) => `C${i}`) }), (e) => e.statusCode === 422, "more than 10 consultants: 422");
  await expectError(() => M.createMeeting(ctxOf(admin), P1.id, { ...base, consultants: ["x".repeat(81)] }), (e) => e.statusCode === 422, "a consultant name over 80 characters: 422");
  await expectError(() => M.createMeeting(ctxOf(admin), P1.id, { ...base, consultants: "Ravi" }), (e) => e.statusCode === 422, "consultants must be a list: 422");
  const archived = await createMeetingType(ctxOf(admin), { name: "Old format review" });
  const withOld = await M.createMeeting(ctxOf(admin), P1.id, { ...base, meetingTypeId: archived.id });
  await updateMeetingType(ctxOf(admin), archived.id, { archived: true });
  await expectError(() => M.createMeeting(ctxOf(admin), P1.id, { ...base, meetingTypeId: archived.id }), (e) => e.statusCode === 422, "an archived type cannot be picked for a new meeting");
  check((await M.updateMeeting(ctxOf(admin), withOld.id, { meetingTypeId: archived.id, agenda: "kept" })).meetingTypeId === archived.id, "...but a meeting that already has it keeps it");
  const up = await M.updateMeeting(ctxOf(s1), m1.id, { meetingTypeId: added.id, consultants: ["Ravi (structure)"] });
  check(up.meetingTypeId === added.id && up.consultants[0] === "Ravi (structure)", "staff of the project can change the type and consultants");
  await expectError(() => prisma.meeting.update({ where: { id: m1.id }, data: { organiserId: staff2.id } }), (e) => /MEETING_ORGANISER_FIRM/.test(String(e.message)), "the database refuses an organiser from another firm");

  console.log("\n[3] Who may cancel");
  const own = await M.createMeeting(ctxOf(s1), P1.id, base);
  check(own.organiserId === s1.id && own.canCancel === true, "staff who scheduled it are the organiser and may cancel it");
  check((await M.getMeeting(ctxOf(s2), own.id)).canCancel === false, "another staff member of the project may not (canCancel false)");
  await expectError(() => M.cancelMeeting(ctxOf(s2), own.id, { reason: REASON }), (e) => e.statusCode === 403, "...and gets 403 trying");
  check((await M.cancelMeeting(ctxOf(s1), own.id, { reason: REASON })).status === "cancelled", "the organiser cancels it");
  const byLead = await M.createMeeting(ctxOf(s2), P1.id, base);
  check((await M.getMeeting(ctxOf(tl), byLead.id)).canCancel === true && (await M.cancelMeeting(ctxOf(tl), byLead.id, { reason: REASON })).status === "cancelled", "the project's Team Lead may cancel a staff member's meeting");
  const byAdmin = await M.createMeeting(ctxOf(s2), P1.id, base);
  check((await M.cancelMeeting(ctxOf(admin), byAdmin.id, { reason: REASON })).status === "cancelled", "an Admin may cancel any meeting");
  await expectError(() => M.deleteMeeting(ctxOf(s1), m1.id), (e) => e.statusCode === 403, "permanent delete stays Admin-only");
  const visitStaff = await V.createSiteVisit(ctxOf(admin), P1.id, { purpose: "Plinth check", date: DAY, time: "14:00", attendeeIds: [s1.id] });
  await expectError(() => V.updateSiteVisit(ctxOf(s1), visitStaff.id, { location: "x" }), (e) => e.statusCode === 403, "site visits are unchanged: staff still cannot edit them (403)");

  console.log("\n[4] Clash check for meetings");
  const cl = await getMeetingClashes(ctxOf(s1), P1.id, { date: DAY });
  const fat = cl.people.find((p) => p.userId === s1.id)!;
  check(!!fat && fat.bookings.some((b) => b.kind === "siteVisit" && b.title === "Plinth check") && fat.bookings.some((b) => b.kind === "meeting"), "staff of the project can run it; it lists site visits and meetings");
  const ex = await getMeetingClashes(ctxOf(s1), P1.id, { date: DAY, excludeId: m1.id });
  check(ex.people.find((p) => p.userId === s1.id)!.bookings.filter((b) => b.kind === "meeting").length === fat.bookings.filter((b) => b.kind === "meeting").length - 1, "the meeting being edited is not reported as its own clash");
  const fromVisit = await getSiteVisitClashes(ctxOf(tl), P1.id, { date: DAY, excludeId: visitStaff.id });
  check(fromVisit.people.find((p) => p.userId === s1.id)!.bookings.some((b) => b.kind === "meeting") && !fromVisit.people.find((p) => p.userId === s1.id)!.bookings.some((b) => b.kind === "siteVisit"), "the site visit check still lists meetings and excludes the visit being edited");
  await expectError(() => getSiteVisitClashes(ctxOf(s1), P1.id, { date: DAY }), (e) => e.statusCode === 403, "staff still cannot run the site visit check (403)");
  await expectError(() => getMeetingClashes(ctxOf(sOut), P1.id, { date: DAY }), (e) => e.statusCode === 404, "staff of another project: 404");
  await expectError(() => getMeetingClashes(ctxOf(accounts), P1.id, { date: DAY }), (e) => e.statusCode === 403, "accounts: 403");
  await expectError(() => getMeetingClashes(ctxOf(admin2), P1.id, { date: DAY }), (e) => e.statusCode === 404, "another firm: 404");
  await expectError(() => getMeetingClashes(ctxOf(s1), P1.id, { date: "07/12/2026" }), (e) => e.statusCode === 422, "bad date: 422");
  const p2m = await M.createMeeting(ctxOf(admin), P2.id, { ...base, attendeeIds: [] });
  check(!!p2m.id, "(setup) a meeting on another project");

  console.log("\n[5] Database");
  const dup = await prisma.$queryRawUnsafe<any[]>(`SELECT count(*)::int n FROM (SELECT "firmId", code FROM "Meeting" WHERE code IS NOT NULL GROUP BY 1, 2 HAVING count(*) > 1) d`);
  check(dup[0].n === 0, "no two meetings of a firm share a number");
  const missing = await prisma.$queryRawUnsafe<any[]>(`SELECT count(*)::int n FROM "Meeting" WHERE code IS NULL OR "organiserId" IS NULL`);
  check(missing[0].n === 0, "every meeting (old ones included) has a number and an organiser after the migration");
  const rls = await prisma.$queryRawUnsafe<any[]>(`SELECT relrowsecurity r FROM pg_class WHERE relname = 'MeetingType'`);
  check(rls[0]?.r === true, "row-level security is on for MeetingType");

  summary("meetings step 1");
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
