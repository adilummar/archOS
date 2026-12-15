/**
 * Meetings redesign step 3 (docs/MEETINGS_PLAN.md, migration 20261213_meeting_action_items): action items.
 * WRITES test rows: run only on a disposable DB (test_ws_kit refuses anything but archos_remed* / archos_cr_test) and with the owner's OK.
 */
import { prisma, check, expectError, summary, ctxOf, mkFirm, mkUser, mkProject, asRole } from "./test_ws_kit";
import * as M from "./src/services/meeting.service";
import * as A from "./src/services/meeting-action-item.service";
import { getTodayInTimezone } from "./src/lib/timezone";

const addDays = (date: string, n: number) => new Date(new Date(date + "T00:00:00Z").getTime() + n * 86_400_000).toISOString().slice(0, 10);
const DAY = addDays(getTodayInTimezone("Asia/Kolkata"), 6);
// A Wednesday at least a week out: a working day under the default Monday-Friday week, for task due dates.
const WED = (() => { let d = addDays(DAY, 7); while (new Date(d + "T00:00:00Z").getUTCDay() !== 3) d = addDays(d, 1); return d; })();
const SUN = addDays(WED, 4);

async function main() {
  const F = await mkFirm();
  await prisma.firm.update({ where: { id: F.id }, data: { enabledFeatures: ["DASHBOARD", "PROJECTS", "TASKS", "STAFF", "MEETINGS", "SITE_REPORTS"], timezone: "Asia/Kolkata" } });
  const admin = await mkUser(F.id, "admin");
  const accounts = await mkUser(F.id, "accounts");
  const tl = await mkUser(F.id, "team_lead", "Lead One");
  const s1 = await mkUser(F.id, "staff", "Fathima Staff");
  const s2 = await mkUser(F.id, "staff", "Rashid Staff");
  const sOut = await mkUser(F.id, "staff", "Other Staff");
  const { project: P1, stage } = await mkProject(F.id, tl.id, [s1.id, s2.id], { stage: true });
  const { project: P2 } = await mkProject(F.id, null, [sOut.id]);
  const F2 = await mkFirm();
  await prisma.firm.update({ where: { id: F2.id }, data: { enabledFeatures: ["DASHBOARD", "PROJECTS", "MEETINGS"] } });
  const admin2 = await mkUser(F2.id, "admin");
  const staff2 = await mkUser(F2.id, "staff");
  const base = { title: "Design review", mode: "in_person", date: DAY, time: "10:00" };
  const m1 = await M.createMeeting(ctxOf(tl), P1.id, base);
  const m2 = await M.createMeeting(ctxOf(tl), P1.id, { ...base, date: addDays(DAY, 7), title: "Follow-up review" });
  const mX = await M.createMeeting(ctxOf(admin), P2.id, base);
  const mGone = await M.createMeeting(ctxOf(tl), P1.id, { ...base, title: "Will be cancelled" });
  await M.cancelMeeting(ctxOf(tl), mGone.id, { reason: "Client asked to drop this one" });

  console.log("\n[1] Adding items");
  const i1 = await A.addActionItem(ctxOf(tl), P1.id, { meetingId: m1.id, title: "  Send revised   floor plan ", ownerId: s1.id, dueDate: WED });
  check(i1.title === "Send revised floor plan" && i1.ownerKind === "staff" && i1.ownerLabel === "Fathima Staff", "a Team Lead adds an item for a staff member (title tidied)");
  check(i1.status === "open" && i1.meetingCode === m1.code && i1.dueDate === WED, "it is open, linked to the meeting and its number");
  const i2 = await A.addActionItem(ctxOf(s1), P1.id, { meetingId: m1.id, title: "Confirm tile choice", ownerKind: "client" });
  check(i2.ownerKind === "client" && i2.ownerId === null && i2.ownerLabel === "Client", "staff of the project add an item for the client");
  const i3 = await A.addActionItem(ctxOf(s2), P1.id, { meetingId: m1.id, title: "Beam sizes", ownerKind: "consultant", ownerName: " Ravi  (structure) " });
  check(i3.ownerLabel === "Consultant: Ravi (structure)", "a consultant owner keeps a tidied name");
  const i4 = await A.addActionItem(ctxOf(admin), P1.id, { meetingId: m1.id, title: "Ask for soil report", ownerKind: "consultant" });
  check(i4.ownerLabel === "Consultant" && i4.ownerName === null, "a consultant name is optional");
  await expectError(() => A.addActionItem(ctxOf(accounts), P1.id, { meetingId: m1.id, title: "x", ownerKind: "client" }), (e) => e.statusCode === 403, "accounts: 403");
  await expectError(() => A.addActionItem(ctxOf(sOut), P1.id, { meetingId: m1.id, title: "x", ownerKind: "client" }), (e) => e.statusCode === 404, "staff of another project: 404");
  await expectError(() => A.addActionItem(ctxOf(admin2), P1.id, { meetingId: m1.id, title: "x", ownerKind: "client" }), (e) => e.statusCode === 404, "another firm's admin: 404");
  await expectError(() => A.addActionItem(ctxOf(tl), P1.id, { meetingId: m1.id, title: "x", ownerId: sOut.id }), (e) => e.statusCode === 422, "an owner who is not on the project: 422");
  await expectError(() => A.addActionItem(ctxOf(tl), P1.id, { meetingId: m1.id, title: "x", ownerId: staff2.id }), (e) => e.statusCode === 422, "an owner from another firm: 422");
  await expectError(() => A.addActionItem(ctxOf(tl), P1.id, { meetingId: m1.id, title: "x" }), (e) => e.statusCode === 422, "a staff item with no owner: 422");
  await expectError(() => A.addActionItem(ctxOf(tl), P1.id, { meetingId: m1.id, title: "x", ownerKind: "vendor" }), (e) => e.statusCode === 422, "an unknown owner kind: 422");
  await expectError(() => A.addActionItem(ctxOf(tl), P1.id, { meetingId: m1.id, title: "   ", ownerKind: "client" }), (e) => e.statusCode === 422, "an empty title: 422");
  await expectError(() => A.addActionItem(ctxOf(tl), P1.id, { meetingId: m1.id, title: "x".repeat(301), ownerKind: "client" }), (e) => e.statusCode === 422, "a title over 300 characters: 422");
  await expectError(() => A.addActionItem(ctxOf(tl), P1.id, { meetingId: m1.id, title: "x", ownerKind: "client", dueDate: "20-12-2026" }), (e) => e.statusCode === 422, "a bad due date: 422");
  await expectError(() => A.addActionItem(ctxOf(tl), P1.id, { meetingId: m1.id, title: "x", ownerKind: "consultant", ownerName: "y".repeat(81) }), (e) => e.statusCode === 422, "a consultant name over 80 characters: 422");
  await expectError(() => A.addActionItem(ctxOf(admin), P1.id, { meetingId: mX.id, title: "x", ownerKind: "client" }), (e) => e.statusCode === 422, "a meeting of another project: 422");
  await expectError(() => A.addActionItem(ctxOf(tl), P1.id, { meetingId: mGone.id, title: "x", ownerKind: "client" }), (e) => e.statusCode === 409 && e.code === "MEETING_CANCELLED", "a cancelled meeting: 409");
  await expectError(() => A.addActionItem(ctxOf(tl), P1.id, { title: "x", ownerKind: "client" }), (e) => e.statusCode === 422, "no meeting: 422");

  console.log("\n[2] Listing");
  const list = await A.listActionItems(ctxOf(s2), P1.id);
  check(list.length === 4 && list.every((i) => i.projectId === P1.id), "everyone on the project sees the project's items");
  check(list.find((i) => i.id === i2.id)?.canDelete === false, "staff cannot delete someone else's item (canDelete false)");
  check((await A.listActionItems(ctxOf(s1), P1.id)).find((i) => i.id === i2.id)?.canDelete === true, "...but can delete their own");
  check((await A.listActionItems(ctxOf(tl), P1.id)).every((i) => i.canDelete), "a Team Lead of the project can delete any unconverted item");
  await expectError(() => A.listActionItems(ctxOf(sOut), P1.id), (e) => e.statusCode === 404, "staff of another project: 404");
  await expectError(() => A.listActionItems(ctxOf(accounts), P1.id), (e) => e.statusCode === 403, "accounts: 403");

  console.log("\n[3] Editing, done and reopen");
  const e1 = await A.updateActionItem(ctxOf(s2), i1.id, { title: "Send revised plan (v2)", dueDate: null });
  check(e1.title === "Send revised plan (v2)" && e1.dueDate === null, "staff of the project edit the title and clear the due date");
  const e2 = await A.updateActionItem(ctxOf(s1), i3.id, { ownerKind: "staff", ownerId: s2.id });
  check(e2.ownerKind === "staff" && e2.ownerId === s2.id && e2.ownerName === null, "changing a consultant item to a staff owner clears the name");
  const e3 = await A.updateActionItem(ctxOf(s1), i3.id, { ownerKind: "client" });
  check(e3.ownerKind === "client" && e3.ownerId === null, "changing to the client clears the staff owner");
  const d1 = await A.updateActionItem(ctxOf(s1), i2.id, { status: "done" });
  check(d1.status === "done" && d1.doneById === s1.id && !!d1.doneAt, "ticking done records who and when");
  const r1 = await A.updateActionItem(ctxOf(s2), i2.id, { status: "open" });
  check(r1.status === "open" && r1.doneById === null && r1.doneAt === null, "reopening clears it");
  await expectError(() => A.updateActionItem(ctxOf(s1), i2.id, { status: "closed" }), (e) => e.statusCode === 422, "an unknown status: 422");
  await expectError(() => A.updateActionItem(ctxOf(sOut), i2.id, { title: "x" }), (e) => e.statusCode === 404, "staff of another project: 404");
  await expectError(() => A.updateActionItem(ctxOf(admin2), i2.id, { title: "x" }), (e) => e.statusCode === 404, "another firm: 404");

  console.log("\n[4] Carry forward: reviewed in a later meeting");
  const v1 = await A.setActionItemReview(ctxOf(s2), i1.id, { meetingId: m2.id });
  check(v1.reviews.length === 1 && v1.reviews[0].meetingId === m2.id && v1.reviews[0].reviewedByName === "Rashid Staff", "staff tick an item as reviewed in a later meeting");
  check((await A.setActionItemReview(ctxOf(s1), i1.id, { meetingId: m2.id })).reviews.length === 1, "ticking twice keeps one tick");
  check((await A.setActionItemReview(ctxOf(s1), i1.id, { meetingId: m2.id, reviewed: false })).reviews.length === 0, "unticking removes it");
  await expectError(() => A.setActionItemReview(ctxOf(s1), i1.id, { meetingId: m1.id }), (e) => e.statusCode === 422, "not in the meeting it was agreed in: 422");
  await expectError(() => A.setActionItemReview(ctxOf(tl), i1.id, { meetingId: mGone.id }), (e) => e.statusCode === 409, "not in a cancelled meeting: 409");
  await expectError(() => A.setActionItemReview(ctxOf(admin), i1.id, { meetingId: mX.id }), (e) => e.statusCode === 422, "not in a meeting of another project: 422");
  await A.setActionItemReview(ctxOf(s1), i1.id, { meetingId: m2.id });

  console.log("\n[5] Delete");
  await expectError(() => A.deleteActionItem(ctxOf(s2), i2.id), (e) => e.statusCode === 403, "staff cannot delete an item someone else added: 403");
  const tmp = await A.addActionItem(ctxOf(s2), P1.id, { meetingId: m1.id, title: "Typo item", ownerKind: "client" });
  check((await A.deleteActionItem(ctxOf(s2), tmp.id)).deleted === true, "the person who added it can delete it");
  const tmp2 = await A.addActionItem(ctxOf(s2), P1.id, { meetingId: m1.id, title: "Another typo", ownerKind: "client" });
  check((await A.deleteActionItem(ctxOf(tl), tmp2.id)).deleted === true, "a Team Lead of the project can delete it");
  check(await prisma.activityLog.count({ where: { entity: "meeting_action_item", entityId: tmp.id, action: "deleted" } }) === 1, "the delete is in the activity log");

  console.log("\n[6] Convert to a task");
  await expectError(() => A.convertActionItem(ctxOf(s1), i1.id, { to: "task", stageId: stage!.id }), (e) => e.statusCode === 403, "staff cannot create tasks: 403");
  await expectError(() => A.convertActionItem(ctxOf(tl), i2.id, { to: "task", stageId: stage!.id }), (e) => e.statusCode === 422, "a client item cannot become a task: 422");
  await expectError(() => A.convertActionItem(ctxOf(tl), i1.id, { to: "task" }), (e) => e.statusCode === 422, "a stage is required: 422");
  await expectError(() => A.convertActionItem(ctxOf(tl), i1.id, { to: "task", stageId: stage!.id, priority: "urgent" }), (e) => e.statusCode === 422, "an unknown priority: 422");
  await expectError(() => A.convertActionItem(ctxOf(tl), i1.id, { to: "email" }), (e) => e.statusCode === 422, "an unknown target: 422");
  const sunday = await A.addActionItem(ctxOf(tl), P1.id, { meetingId: m1.id, title: "Due on a Sunday", ownerId: s1.id, dueDate: SUN });
  await expectError(() => A.convertActionItem(ctxOf(tl), sunday.id, { to: "task", stageId: stage!.id }), (e) => /non-working day/.test(String(e.message)), "a due date on a non-working day is refused, as for any task");
  check((await prisma.meetingActionItem.findUnique({ where: { id: sunday.id } }))?.status === "open", "...and the item stays open (nothing half-done)");
  await A.updateActionItem(ctxOf(tl), i1.id, { dueDate: WED });
  const c1 = await A.convertActionItem(ctxOf(tl), i1.id, { to: "task", stageId: stage!.id, priority: "high" });
  const task = await prisma.task.findUnique({ where: { id: c1.taskId! } });
  check(!!task && task.assigneeId === s1.id && task.stageId === stage!.id && task.priority === "high" && task.title === "Send revised plan (v2)", "the task takes the title, owner, stage and priority");
  check(task?.dueDate?.toISOString().slice(0, 10) === WED && task?.assignerId === tl.id, "...the due date, and the converter as assigner");
  check(c1.status === "done" && c1.taskTitle === task?.title && c1.taskStatus === "todo" && c1.canDelete === false, "the item is done and linked to the task");
  await expectError(() => A.updateActionItem(ctxOf(tl), i1.id, { status: "open" }), (e) => e.statusCode === 409 && e.code === "CONVERTED", "a converted item cannot be reopened: 409");
  await expectError(() => A.updateActionItem(ctxOf(tl), i1.id, { title: "x" }), (e) => e.statusCode === 409, "...or edited: 409");
  await expectError(() => A.deleteActionItem(ctxOf(admin), i1.id), (e) => e.statusCode === 409, "...or deleted: 409");
  await expectError(() => A.convertActionItem(ctxOf(tl), i1.id, { to: "issue" }), (e) => e.statusCode === 409, "...or converted again: 409");

  console.log("\n[7] Convert to a site issue");
  const c2 = await A.convertActionItem(ctxOf(s2), i3.id, { to: "issue", priority: "high" });
  const issue = await prisma.siteIssue.findUnique({ where: { id: c2.siteIssueId! } });
  check(!!issue && issue.projectId === P1.id && issue.priority === "high" && issue.assigneeId === null && issue.raisedById === s2.id, "staff turn a client item into a site issue (no assignee)");
  check(c2.status === "done" && c2.siteIssueStatus === "open", "the item is done and linked to the open issue");
  const staffItem = await A.addActionItem(ctxOf(tl), P1.id, { meetingId: m1.id, title: "Check parapet height", ownerId: s2.id, dueDate: WED });
  const c3 = await A.convertActionItem(ctxOf(tl), staffItem.id, { to: "issue" });
  const issue3 = await prisma.siteIssue.findUnique({ where: { id: c3.siteIssueId! } });
  check(issue3?.assigneeId === s2.id && issue3?.dueDate === WED && issue3?.priority === "medium", "a staff item's owner and due date carry over to the issue");
  const pB = (await mkProject(F2.id, null, [staff2.id])).project;
  const mB = await M.createMeeting(ctxOf(admin2), pB.id, base);
  const iB = await A.addActionItem(ctxOf(admin2), pB.id, { meetingId: mB.id, title: "x", ownerId: staff2.id });
  await expectError(() => A.convertActionItem(ctxOf(admin2), iB.id, { to: "task", stageId: "none" }), (e) => e.statusCode === 403 && e.code === "FEATURE_DISABLED", "a firm without Tasks cannot convert to a task: 403");
  await expectError(() => A.convertActionItem(ctxOf(admin2), iB.id, { to: "issue" }), (e) => e.statusCode === 403 && e.code === "FEATURE_DISABLED", "a firm without Site reports cannot convert to an issue: 403");

  console.log("\n[8] Deleting the meeting, cancelled project");
  const mTmp = await M.createMeeting(ctxOf(tl), P1.id, { ...base, title: "Short-lived" });
  const iTmp = await A.addActionItem(ctxOf(tl), P1.id, { meetingId: mTmp.id, title: "Survives the meeting", ownerKind: "client" });
  await A.setActionItemReview(ctxOf(tl), i2.id, { meetingId: mTmp.id });
  await M.deleteMeeting(ctxOf(admin), mTmp.id);
  const after = await prisma.meetingActionItem.findUnique({ where: { id: iTmp.id } });
  check(!!after && after.meetingId === null, "deleting a meeting keeps its items (meeting link cleared)");
  check(await prisma.meetingActionItemReview.count({ where: { meetingId: mTmp.id } }) === 0, "...and removes the review ticks made in it");
  const { project: P3 } = await mkProject(F.id, tl.id, [s1.id]);
  const m3 = await M.createMeeting(ctxOf(tl), P3.id, base);
  const i5 = await A.addActionItem(ctxOf(tl), P3.id, { meetingId: m3.id, title: "Before cancel", ownerKind: "client" });
  await prisma.project.update({ where: { id: P3.id }, data: { status: "cancelled" } });
  await expectError(() => A.updateActionItem(ctxOf(tl), i5.id, { status: "done" }), (e) => e.statusCode === 409 && e.code === "PROJECT_CANCELLED", "a cancelled project's items are read-only: 409");
  check((await A.listActionItems(ctxOf(s1), P3.id)).length === 1, "...but still listed");

  console.log("\n[9] Database guards and isolation");
  const seen = await asRole("archos_app_role", F2.id, (tx) => tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "MeetingActionItem" WHERE "projectId" = '${P1.id}'`));
  check((seen as Array<{ n: number }>)[0].n === 0, "row-level security: another firm sees none of the items");
  const own = await asRole("archos_app_role", F.id, (tx) => tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "MeetingActionItemReview" WHERE "itemId" = '${i1.id}'`));
  check((own as Array<{ n: number }>)[0].n === 1, "...while the owning firm sees its review ticks");
  await expectError(() => prisma.meetingActionItem.update({ where: { id: i2.id }, data: { meetingId: mX.id } }), (e) => /ACTION_ITEM_IMMUTABLE_FIELD|ACTION_ITEM_PROJECT/.test(String(e.message)), "the database refuses moving an item to another meeting");
  await expectError(() => prisma.meetingActionItem.create({ data: { firmId: F.id, projectId: P1.id, meetingId: mX.id, title: "x", ownerKind: "client", createdById: tl.id } }), (e) => /ACTION_ITEM_PROJECT/.test(String(e.message)), "...a meeting of another project");
  await expectError(() => prisma.meetingActionItem.create({ data: { firmId: F.id, projectId: P1.id, meetingId: m1.id, title: "x", ownerKind: "staff", createdById: tl.id } }), (e) => /owner_check/.test(String(e.message)), "...a staff item with no owner");
  await expectError(() => prisma.meetingActionItem.create({ data: { firmId: F.id, projectId: P1.id, meetingId: m1.id, title: "x", ownerKind: "staff", ownerId: staff2.id, createdById: tl.id } }), (e) => /ACTION_ITEM_OWNER_FIRM/.test(String(e.message)), "...an owner from another firm");
  await expectError(() => prisma.meetingActionItem.update({ where: { id: i2.id }, data: { taskId: task!.id } }), (e) => /state_check/.test(String(e.message)), "...an open item linked to a task");
  await expectError(() => prisma.meetingActionItemReview.create({ data: { itemId: i2.id, meetingId: mX.id, firmId: F.id, reviewedById: tl.id } }), (e) => /ACTION_ITEM_PROJECT/.test(String(e.message)), "...a review tick in another project's meeting");
  await prisma.task.delete({ where: { id: task!.id } });
  const unlinked = await prisma.meetingActionItem.findUnique({ where: { id: i1.id } });
  check(unlinked?.taskId === null && unlinked?.status === "done", "deleting the task keeps the item (done, link cleared)");

  if (summary("meeting action items")) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
