process.env.ARCHOS_TEST_MODE = "1"; // lets withAuth accept the x-test-user-id header in this in-process test (SEC-04)
/**
 * The meeting expense note is visible to Admin and Team Lead only: Staff payloads (list, get, project list, through the real API routes)
 * never carry the field or its text; Accounts see counts only. Disposable-DB only. Run: node run_db_test.cjs test_meeting_expense_note.ts
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, mkProject } from "./test_ws_kit";
import * as M from "./src/services/meeting.service";
import * as V from "./src/services/sitevisit.service";
import { getTodayInTimezone } from "./src/lib/timezone";
import { GET as meetingGet } from "./src/app/api/v1/meetings/[id]/route";
import { GET as meetingsGet } from "./src/app/api/v1/meetings/route";
import { GET as projectMeetingsGet } from "./src/app/api/v1/projects/[projectId]/meetings/route";

const SECRET = "Taxi 450 and client lunch 1800";
const TODAY = getTodayInTimezone("Asia/Kolkata");

async function main() {
  const F = await mkFirm();
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ["DASHBOARD", "PROJECTS", "TASKS", "STAFF", "ATTENDANCE", "MEETINGS", "SITE_REPORTS"] } });
  const admin = await mkUser(F.id, "admin");
  const accounts = await mkUser(F.id, "accounts");
  const tl = await mkUser(F.id, "team_lead");
  const staff = await mkUser(F.id, "staff");
  const { project: P } = await mkProject(F.id, tl.id, [staff.id]);

  const m = await M.createMeeting(ctxOf(admin), P.id, { title: "Client review", mode: "in_person", date: TODAY, time: "10:00", attendeeIds: [staff.id] });
  await M.markMeetingHeld(ctxOf(admin), m.id, { outcome: "Approved" });
  const amended = await M.amendMeetingNotes(ctxOf(admin), m.id, { expenseNote: SECRET });
  check(amended.expenseNote === SECRET, "(setup) the expense note was saved by the Admin");
  const stored = await prisma.meeting.findUnique({ where: { id: m.id } });
  check(stored?.expenseNote === SECRET, "(setup) it is stored in the database");

  const has = (o: unknown) => JSON.stringify(o).includes(SECRET);
  const hasKey = (o: any) => Object.prototype.hasOwnProperty.call(JSON.parse(JSON.stringify(o)), "expenseNote");

  console.log("\n[1] Admin and Team Lead keep it");
  check((await M.getMeeting(ctxOf(admin), m.id)).expenseNote === SECRET, "admin: get");
  check((await M.listMeetings(ctxOf(admin)))[0].expenseNote === SECRET, "admin: list");
  check((await M.getMeeting(ctxOf(tl), m.id)).expenseNote === SECRET, "team lead (leads the project): get");
  check((await M.listMeetings(ctxOf(tl), { projectId: P.id }))[0].expenseNote === SECRET, "team lead: project list");

  console.log("\n[2] Staff never receive it (service payloads)");
  const sGet = await M.getMeeting(ctxOf(staff), m.id);
  check(!hasKey(sGet) && !has(sGet), "get: the field and its text are absent");
  const sList = await M.listMeetings(ctxOf(staff));
  check(sList.length === 1 && !hasKey(sList[0]) && !has(sList), "list: absent");
  const sProj = await M.listMeetings(ctxOf(staff), { projectId: P.id });
  check(sProj.length === 1 && !has(sProj), "project list: absent");
  check(sGet.title === "Client review" && sGet.outcome === "Approved" && sGet.status === "held", "the rest of the record is intact for staff (title, outcome, status)");
  await expectError(() => M.amendMeetingNotes(ctxOf(staff), m.id, { expenseNote: "staff tries" }), (e) => e.statusCode === 403, "staff cannot amend notes (403)");

  console.log("\n[3] Staff never receive it (real API routes)");
  const req = (userId: string, url = "http://x/api") => new Request(url, { headers: { "x-test-user-id": userId } });
  const r1 = await meetingGet(req(staff.id), { params: Promise.resolve({ id: m.id }) });
  const t1 = await r1.text();
  check(r1.status === 200 && !t1.includes(SECRET) && !t1.includes("expenseNote"), "GET /meetings/{id} as staff: 200, no expense note in the raw body");
  const r2 = await meetingsGet(req(staff.id));
  const t2 = await r2.text();
  check(r2.status === 200 && !t2.includes(SECRET) && !t2.includes("expenseNote") && t2.includes("Client review"), "GET /meetings as staff: no expense note, meeting still listed");
  const r3 = await projectMeetingsGet(req(staff.id), { params: Promise.resolve({ projectId: P.id }) });
  const t3 = await r3.text();
  check(r3.status === 200 && !t3.includes(SECRET) && t3.includes("Client review"), "GET /projects/{id}/meetings as staff: no expense note");
  const r4 = await meetingGet(req(admin.id), { params: Promise.resolve({ id: m.id }) });
  check((await r4.text()).includes(SECRET), "control: the same route as admin carries it");
  const r5 = await meetingGet(req(tl.id), { params: Promise.resolve({ id: m.id }) });
  check((await r5.text()).includes(SECRET), "control: and as team lead");

  console.log("\n[4] Accounts and other paths");
  await expectError(() => M.getMeeting(ctxOf(accounts), m.id), (e) => e.statusCode === 403, "accounts: no meeting payload at all (403)");
  const logs = await prisma.activityLog.findMany({ where: { firmId: F.id, entity: "meeting", entityId: m.id } });
  check(!JSON.stringify(logs).includes(SECRET), "the activity log of the meeting never contains the note text (only the field names)");
  const v = await V.createSiteVisit(ctxOf(admin), P.id, { purpose: "Visit", date: TODAY, time: "11:00" });
  check(!hasKey(v) || (v as any).expenseNote === undefined || (v as any).expenseNote === null, "site visits have no expense note");

  summary("meeting expense note");
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
