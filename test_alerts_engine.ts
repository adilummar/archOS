// Pure test (no database) of the Alert Centre rules engine, src/lib/alerts.ts.
// Clock pinned to Thu 10 Dec 2026 12:00 IST; firm week Mon-Fri, Saturdays off, firm timezone Asia/Kolkata.
import {
  computeAlerts, mergeRules, ALERT_RULE_DEFAULTS, shortHash, nthWorkingDayAfter, workingDaysAfter,
  type AlertInput, type AlertTask, type Alert, type AlertRuleKey,
} from "./src/lib/alerts";

let pass = 0, fail = 0;
const check = (c: unknown, l: string) => { if (c) { pass++; console.log("  PASS  " + l); } else { fail++; console.log("  FAIL  " + l); } };
const ist = (s: string) => new Date(`${s}:00+05:30`);
const NOW = ist("2026-12-10T12:00");
const CAL = { workweekDays: [1, 2, 3, 4, 5], saturdayPolicy: "all_off", holidays: [], timezone: "Asia/Kolkata" };

const A = "admin1", L = "lead1", S1 = "staff1", S2 = "staff2", X = "acct1";
let seq = 0;
const task = (o: Partial<AlertTask>): AlertTask => ({
  id: `t${++seq}`, projectId: "P1", title: `Task ${seq}`, status: "in_progress", isArchived: false, assigneeId: S1,
  createdAt: ist("2026-11-01T10:00"), dueDate: null, lastTouchedAt: ist("2026-12-09T10:00"), lastSubmittedAt: null, revisionCount: 0, ...o,
});

function base(): AlertInput {
  seq = 0;
  return {
    now: NOW, timezone: "Asia/Kolkata", calendar: CAL, rules: mergeRules([]),
    features: { meetings: true, siteVisits: true, attendance: true }, officeStartTime: "09:15",
    people: [{ id: A, name: "Rashid", role: "admin" }, { id: L, name: "Lena", role: "team_lead" }, { id: S1, name: "Afsal", role: "staff" },
      { id: S2, name: "Navas", role: "staff" }, { id: X, name: "Accounts", role: "accounts" }],
    projects: [
      { id: "P1", name: "Farm House", status: "active", teamLeadId: L, alertInactiveDays: 30, lastActivityAt: ist("2026-11-20T10:00"), createdAt: ist("2026-10-01T10:00") },
      { id: "P2", name: "Bimin Residence", status: "active", teamLeadId: null, alertInactiveDays: null, lastActivityAt: ist("2026-11-25T10:00"), createdAt: ist("2026-10-01T10:00") },
      { id: "P3", name: "On Hold House", status: "on_hold", teamLeadId: L, alertInactiveDays: null, lastActivityAt: ist("2026-09-01T10:00"), createdAt: ist("2026-08-01T10:00") },
    ],
    stages: [], tasks: [], cycles: [], events: [], leave: [], lateCounts: [], projectStatusChanges: [],
  };
}
const run = (i: AlertInput) => computeAlerts(i);
const of = (alerts: Alert[], rule: AlertRuleKey) => alerts.filter((a) => a.rule === rule);
const same = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join();

console.log("[helpers]");
check(nthWorkingDayAfter("2026-12-04", 3, CAL) === "2026-12-09", "3rd working day after Fri 4 Dec is Wed 9 Dec (weekend skipped)");
check(workingDaysAfter("2026-12-04", "2026-12-10", CAL) === 4, "working days after Fri 4 up to Thu 10 = 4");
check(shortHash("a,b") === shortHash("a,b") && shortHash("a,b") !== shortHash("a,c"), "group hash is stable and changes with the set");
check(run(base()).today === "2026-12-10", "today is the firm day");
{ const i = base(); i.now = new Date("2026-12-09T19:00:00Z"); check(run(i).today === "2026-12-10", "00:30 IST is already 10 Dec (not the UTC 9th)"); }

console.log("\n[task untouched]");
{
  const i = base();
  i.tasks = [
    task({ id: "old", title: "Landscape layout", lastTouchedAt: ist("2026-12-04T17:00") }),
    task({ id: "fresh", lastTouchedAt: ist("2026-12-08T10:00") }),
    task({ id: "rev", status: "review", lastTouchedAt: ist("2026-12-01T10:00") }),
    task({ id: "done", status: "done", lastTouchedAt: ist("2026-11-01T10:00") }),
    task({ id: "noone", assigneeId: null, lastTouchedAt: ist("2026-11-01T10:00"), createdAt: ist("2026-12-09T10:00") }),
    task({ id: "hold", projectId: "P3", lastTouchedAt: ist("2026-11-01T10:00") }),
    task({ id: "arch", isArchived: true, lastTouchedAt: ist("2026-11-01T10:00") }),
  ];
  const u = of(run(i).alerts, "task_untouched");
  check(u.length === 1 && u[0].link?.id === "old", "only the task idle 4 working days fires (fresh / in review / done / unassigned / on-hold project / archived do not)");
  check(u[0]?.title === `"Landscape layout" untouched for 4 working days`, "title counts working days");
  check(same(u[0]?.recipientIds ?? [], [S1, L]), "sent to assignee and team lead");
  check(u[0]?.severity === "warning" && u[0]?.daysOpen === 1 && u[0]?.firedAt.startsWith("2026-12-09"), "fired Wed 9 Dec (3rd working day), open 1 day, warning");
  check(u[0]?.key === "task_untouched:old:2026-12-04", "key = task + last touch day");
  i.rules = mergeRules([{ ruleKey: "task_untouched", enabled: false }]);
  check(of(run(i).alerts, "task_untouched").length === 0, "rule switched off: nothing");
  i.rules = mergeRules([{ ruleKey: "task_untouched", days: 5 }]);
  check(of(run(i).alerts, "task_untouched").length === 0, "fires after 5 working days: not yet");
}

console.log("\n[unassigned]");
{
  const i = base();
  i.tasks = [
    task({ id: "u1", assigneeId: null, title: "Tender notes", createdAt: ist("2026-12-01T10:00") }),
    task({ id: "u2", assigneeId: null, title: "Client revision log", createdAt: ist("2026-12-05T10:00") }),
    task({ id: "u3", assigneeId: null, createdAt: ist("2026-12-09T10:00") }),
    task({ id: "u4", projectId: "P2", assigneeId: null, createdAt: ist("2026-12-01T10:00") }),
  ];
  const u = of(run(i).alerts, "task_unassigned");
  const p1 = u.find((a) => a.projectId === "P1"), p2 = u.find((a) => a.projectId === "P2");
  check(u.length === 2, "one alert per project");
  check(p1?.title === "2 tasks need an owner" && p1.detail.includes(`"Tender notes", "Client revision log"`), "P1 groups the two older than 3 days (the 1-day-old one is left out)");
  check(same(p1?.recipientIds ?? [], [L]), "sent to the project's team lead");
  check(same(p2?.recipientIds ?? [], [A]), "project without a lead: sent to Admin");
  check(p1?.link?.kind === "projectTasks" && p1.link.id === "P1", "links to the project's task list (not its overview)");
  const k1 = p1?.key;
  i.tasks.push(task({ id: "u5", assigneeId: null, createdAt: ist("2026-12-02T10:00") }));
  check(of(run(i).alerts, "task_unassigned").find((a) => a.projectId === "P1")?.key !== k1, "a different set of tasks is a new alert (new key)");
}

console.log("\n[overdue]");
{
  const i = base();
  i.tasks = [
    task({ id: "o1", assigneeId: S2, title: "MEP coordination", dueDate: ist("2026-12-01T18:00") }),
    task({ id: "o2", assigneeId: S2, title: "Door schedule", dueDate: ist("2026-12-03T18:00") }),
    task({ id: "o3", assigneeId: S2, dueDate: ist("2026-12-07T18:00") }),
    task({ id: "o4", assigneeId: S2, status: "review", dueDate: ist("2026-12-02T18:00"), title: "Site levels" }),
    task({ id: "o5", assigneeId: S2, status: "done", dueDate: ist("2026-11-01T18:00") }),
  ];
  const o = of(run(i).alerts, "task_overdue");
  check(o.length === 1 && o[0].title === "3 tasks overdue by more than 5 days", "groups per project + assignee; 3-day-late and done tasks excluded; a task in review still counts as overdue (app definition)");
  check(o[0]?.link?.kind === "projectTasks", "several overdue tasks: links to the project's task list");
  check(o[0]?.severity === "critical" && o[0]?.dueDay === "2026-12-01", "critical, earliest due day shown");
  check(same(o[0]?.recipientIds ?? [], [S2, L]), "sent to assignee and team lead");
  i.rules = mergeRules([{ ruleKey: "task_overdue", sentTo: ["admin"] }]);
  check(same(of(run(i).alerts, "task_overdue")[0]?.recipientIds ?? [], [A]), "Admin can change who it is sent to");
  i.tasks = [task({ id: "o6", title: "Section A-A", dueDate: "2026-12-02" })];
  check(of(run(i).alerts, "task_overdue")[0]?.title === `"Section A-A" is 8 days overdue`, "single task: named, days late (date-only due date)");
}

console.log("\n[project inactive + escalation]");
{
  const i = base();
  const p = of(run(i).alerts, "project_inactive");
  check(p.length === 1 && p[0].projectId === "P2", "P2 idle 15 days fires; P1 (own limit 30 days, idle 20) and on-hold P3 do not");
  check(p[0]?.title === "Bimin Residence has had no activity for 15 days" && p[0]?.detail.endsWith("The limit for this project is 7 days."), "title and limit");
  check(p[0]?.daysOpen === 8 && p[0]?.severity === "critical" && p[0]?.escalated, "open 8 days: warning moved up to critical (escalation after 7 days)");
  i.rules = mergeRules([{ ruleKey: "escalation", enabled: false }]);
  const q = of(run(i).alerts, "project_inactive")[0];
  check(q?.severity === "warning" && !q?.escalated, "escalation off: stays a warning");
  i.rules = mergeRules([{ ruleKey: "escalation", days: 10 }]);
  check(of(run(i).alerts, "project_inactive")[0]?.severity === "warning", "escalation after 10 days: not yet");
}
{
  const i = base();
  i.tasks = [...i.tasks, task({ id: "oz", assigneeId: S2, title: "Late drawing", dueDate: ist("2026-12-01T18:00") })];
  const all = run(i).alerts;
  const crit = all.filter((x) => x.severity === "critical");
  const firstEsc = crit.findIndex((x) => x.escalated);
  check(firstEsc === -1 || crit.slice(firstEsc).every((x) => x.escalated), "within critical, genuine (overdue) alerts come before escalated ones");
  check(crit.some((x) => !x.escalated) && crit.some((x) => x.escalated), "the fixture has both kinds (so the order check means something)");
}

console.log("\n[milestone at risk]");
{
  const i = base();
  i.stages = [
    { id: "s1", projectId: "P1", name: "Briefing & Feasibility", status: "in_progress", isArchived: false, plannedEndDate: "2026-12-14", tasksTotal: 18, tasksDone: 0 },
    { id: "s2", projectId: "P1", name: "Concept", status: "in_progress", isArchived: false, plannedEndDate: "2026-12-14", tasksTotal: 5, tasksDone: 3 },
    { id: "s3", projectId: "P1", name: "Later", status: "in_progress", isArchived: false, plannedEndDate: "2026-12-25", tasksTotal: 5, tasksDone: 0 },
    { id: "s4", projectId: "P1", name: "Archived", status: "in_progress", isArchived: true, plannedEndDate: "2026-12-14", tasksTotal: 5, tasksDone: 0 },
    { id: "s5", projectId: "P1", name: "Empty", status: "in_progress", isArchived: false, plannedEndDate: "2026-12-14", tasksTotal: 0, tasksDone: 0 },
    { id: "s6", projectId: "P1", name: "Today", status: "in_progress", isArchived: false, plannedEndDate: "2026-12-10", tasksTotal: 4, tasksDone: 1 },
  ];
  const m = of(run(i).alerts, "milestone_at_risk");
  check(m.length === 2, "fires for under 50% done ending within 7 days (not 60% done, not 15 days away, not archived, not empty)");
  check(m.some((a) => a.title === "Briefing & Feasibility ends in 4 days with 0 of 18 tasks done" && a.dueDay === "2026-12-14"), "title and end day");
  check(m.some((a) => a.title === "Today ends today with 1 of 4 tasks done"), "ends today wording");
}

console.log("\n[review updates]");
{
  const i = base();
  i.tasks = [
    task({ id: "sub", title: "Section A-A", assigneeId: S2, status: "review", lastSubmittedAt: ist("2026-12-10T09:00"), revisionCount: 1 }),
    task({ id: "first", title: "Ground floor plan", assigneeId: S1, status: "submitted_for_review", lastSubmittedAt: ist("2026-12-09T09:00") }),
    task({ id: "ret", title: "East elevation", assigneeId: S2, status: "revision_requested", revisionCount: 2 }),
    task({ id: "resub", assigneeId: S1, status: "review", lastSubmittedAt: ist("2026-12-08T10:00"), revisionCount: 1 }),
    task({ id: "appr", title: "Staircase detail", assigneeId: S2, status: "approved", revisionCount: 1 }),
    task({ id: "old", assigneeId: S2, status: "approved" }),
  ];
  i.cycles = [
    { taskId: "ret", status: "revision_requested", at: ist("2026-12-10T11:00"), reviewerId: A, remark: "dimension strings need a second pass", revisionNumber: 2 },
    { taskId: "resub", status: "revision_requested", at: ist("2026-12-05T10:00"), reviewerId: L, remark: null, revisionNumber: 1 },
    { taskId: "appr", status: "approved", at: ist("2026-12-07T10:00"), reviewerId: A, remark: null, revisionNumber: 1 },
    { taskId: "old", status: "approved", at: ist("2026-11-01T10:00"), reviewerId: A, remark: null, revisionNumber: 0 },
  ];
  const out = run(i);
  const s = of(out.alerts, "task_submitted");
  check(s.length === 3, "every task waiting for review has a submitted alert");
  check(s.some((a) => a.title === `Navas resubmitted "Section A-A" (Rev 1)` && a.badge === "Rev 1"), "resubmitted with revision badge");
  check(s.some((a) => a.title === `Afsal submitted "Ground floor plan" for review` && same(a.recipientIds, [L])), "first submission, sent to the team lead");
  const r = of(out.alerts, "task_returned");
  check(r.length === 1 && r[0].title === `"East elevation" returned for changes` && r[0].badge === "Rev 2", "returned (the resubmitted one is not)");
  check(r[0]?.detail === "Rashid: dimension strings need a second pass" && same(r[0].recipientIds, [S2]), "remark shown, sent to the assignee");
  const ap = of(out.alerts, "task_approved");
  check(ap.length === 1 && ap[0].title === `"Staircase detail" approved after 1 revision` && ap[0].severity === "done", "approved inside the 14-day window only, severity done");
  check(out.activity.length === 6 && out.activity[0].kind === "returned", "activity: 3 submissions + 3 review outcomes in the window (the November one left out), newest first");
}

console.log("\n[leave clash, staff load, late check-ins]");
{
  const i = base();
  const ev = (o: Partial<AlertInput["events"][number]>) => ({ kind: "siteVisit" as const, id: "v", projectId: "P1", title: "Plinth checking", date: "2026-12-12",
    startsAt: ist("2026-12-12T10:00"), durationMinutes: 120, status: "scheduled", createdById: L, assigneeId: null, attendeeIds: [S1], createdAt: ist("2026-12-09T10:00"), hasNotes: false, ...o });
  i.events = [ev({ id: "v1" }), ev({ id: "m1", kind: "meeting", title: "Client review", date: "2026-12-15", attendeeIds: [S2] })];
  i.leave = [
    { id: "l1", userId: S1, startDate: "2026-12-11", endDate: "2026-12-12", status: "pending", createdAt: ist("2026-12-10T07:00") },
    { id: "l2", userId: S2, startDate: "2026-12-14", endDate: "2026-12-14", status: "approved", createdAt: ist("2026-12-01T07:00") },
    { id: "l3", userId: S2, startDate: "2026-12-15", endDate: "2026-12-15", status: "rejected", createdAt: ist("2026-12-01T07:00") },
    { id: "l4", userId: S1, startDate: "2026-12-11", endDate: "2026-12-11", status: "approved", createdAt: ist("2026-12-01T07:00") },
  ];
  i.tasks = [
    ...[1, 3].map((d) => task({ assigneeId: S2, dueDate: ist(`2026-12-0${d}T18:00`) })),
    ...[1, 2, 3, 4, 5].map(() => task({ assigneeId: S2, dueDate: ist("2026-12-11T18:00") })),
    task({ assigneeId: S2, dueDate: ist("2026-12-18T18:00") }),
    task({ assigneeId: S2, status: "review", dueDate: ist("2026-12-11T18:00") }),
    task({ assigneeId: S1, dueDate: ist("2026-12-11T18:00") }),
  ];
  i.lateCounts = [{ userId: S1, count: 3 }, { userId: S2, count: 2 }];
  const out = run(i);
  const lc = of(out.alerts, "leave_clash");
  check(lc.length === 1 && lc[0].key === "leave_clash:l1:v1", "pending leave over the visit clashes; approved leave on other days (11 Dec, 14 Dec) and rejected leave do not");
  const l1 = lc.find((a) => a.key === "leave_clash:l1:v1");
  check(l1?.title === "Leave request clashes with a site visit" && l1?.detail === `Afsal requested 11 Dec to 12 Dec. The site visit "Plinth checking" is on 12 Dec.`, "wording");
  check(same(l1?.recipientIds ?? [], [A, L]), "sent to Admin and the team lead");
  const nav = out.load.find((l) => l.userId === S2), afs = out.load.find((l) => l.userId === S1);
  check(nav?.tasksDue === 7 && nav?.overdue === 2 && nav?.workingDays === 2 && nav?.perDay === 3.5 && nav?.level === "over", "Navas: 7 open tasks (2 overdue, review and next week excluded) over Thu + Fri = 3.5 a day, over the limit 3");
  check(afs?.workingDays === 1 && afs?.leaveDays === 1 && afs?.tasksDue === 1 && afs?.perDay === 1 && afs?.level === "good" && afs?.visits === 1, "Afsal: on leave Friday, 1 working day left, 1 task: good; the Saturday visit he is invited to is counted");
  check(!out.load.some((l) => l.userId === X), "Accounts has no load card");
  const sl = of(out.alerts, "staff_load");
  check(sl.length === 1 && sl[0].title === "Navas has 7 tasks due in 2 working days" && sl[0].detail.startsWith("3.5 a day, the limit is 3 · 2 overdue"), "load alert for Navas only");
  check(same(sl[0]?.recipientIds ?? [], [L]), "load: sent to the team lead of the projects involved");
  i.rules = mergeRules([{ ruleKey: "staff_load", threshold: 4 }]);
  check(of(run(i).alerts, "staff_load").length === 0, "limit raised to 4: no load alert");
  const late = of(out.alerts, "late_checkins");
  check(late.length === 1 && late[0].title === "Afsal checked in late 3 times this month" && same(late[0].recipientIds, [A]), "late check-ins: 3 or more, to Admin");
  i.features.attendance = false;
  check(of(run(i).alerts, "late_checkins").length === 0, "attendance off: no late check-in alerts");
  i.features.siteVisits = false;
  check(of(run(i).alerts, "leave_clash").length === 0, "site visits off: their clashes are not raised");
}

console.log("\n[weekend: load window moves to next week]");
{
  const i = base();
  i.now = ist("2026-12-12T12:00"); // Saturday
  i.tasks = [task({ assigneeId: S2, dueDate: ist("2026-12-16T18:00") })];
  const nav = run(i).load.find((l) => l.userId === S2);
  check(nav?.windowStart === "2026-12-14" && nav?.workingDays === 5 && nav?.tasksDue === 1, "Saturday: next week's 5 working days");
}

console.log("\n[report / minutes missing]");
{
  const i = base();
  const ev = (o: Partial<AlertInput["events"][number]>) => ({ kind: "siteVisit" as const, id: "v", projectId: "P1", title: "Plinth checking", date: "2026-12-08",
    startsAt: ist("2026-12-08T10:00"), durationMinutes: 120, status: "scheduled", createdById: L, assigneeId: S1, attendeeIds: [], createdAt: ist("2026-12-01T10:00"), hasNotes: false, ...o });
  i.events = [
    ev({ id: "v1" }),
    ev({ id: "v2", hasNotes: true }),
    ev({ id: "v3", date: "2026-12-10", startsAt: ist("2026-12-10T09:00") }),
    ev({ id: "v4", date: "2026-10-20", startsAt: ist("2026-10-20T09:00") }),
    ev({ id: "v5", status: "cancelled" }),
    ev({ id: "v6", assigneeId: null }),
    ev({ id: "m1", kind: "meeting", title: "Client review", status: "held", date: "2026-12-09", startsAt: ist("2026-12-09T10:00"), durationMinutes: 60, assigneeId: null }),
    ev({ id: "m2", kind: "meeting", status: "held", hasNotes: true, assigneeId: null }),
    ev({ id: "m3", kind: "meeting", status: "scheduled", assigneeId: null }),
  ];
  const out = run(i);
  const v = of(out.alerts, "visit_report_missing");
  check(v.length === 2 && v.some((a) => a.key === "visit_report_missing:v1") && v.some((a) => a.key === "visit_report_missing:v6"), "report missing 48 h after the visit (with report / not yet 24 h / older than 30 days / cancelled: no)");
  check(same(v.find((a) => a.key.endsWith("v1"))?.recipientIds ?? [], [S1]) && same(v.find((a) => a.key.endsWith("v6"))?.recipientIds ?? [], [L]), "sent to the visit assignee, else whoever scheduled it");
  check(v.find((a) => a.key.endsWith("v1"))?.detail === `"Plinth checking" on 8 Dec has no report after 2 days.`, "wording");
  const m = of(out.alerts, "minutes_missing");
  check(m.length === 1 && m[0].key === "minutes_missing:m1" && same(m[0].recipientIds, [L]) && m[0].detail.endsWith("after 25 hours."), "minutes missing for the held meeting only, to its creator");
  i.features.meetings = false;
  check(of(run(i).alerts, "minutes_missing").length === 0, "meetings off: nothing");
}

console.log("\n[meeting reminder]");
{
  const i = base();
  const mt = (o: Partial<AlertInput["events"][number]>) => ({ kind: "meeting" as const, id: "m", projectId: "P1", title: "Client review", date: "2026-12-11", time: "11:00",
    startsAt: ist("2026-12-11T11:00"), durationMinutes: 60, status: "scheduled", createdById: L, assigneeId: null, attendeeIds: [S1, S2], createdAt: ist("2026-12-01T10:00"),
    hasNotes: false, organiserId: S1, started: false, ...o });
  i.events = [
    mt({ id: "r1" }),                                                                          // tomorrow 11:00
    mt({ id: "r2", date: "2026-12-10", time: "15:00", startsAt: ist("2026-12-10T15:00") }),     // today, later
    mt({ id: "r3", date: "2026-12-10", time: "10:00", startsAt: ist("2026-12-10T10:00") }),     // today, already past start
    mt({ id: "r4", date: "2026-12-14", startsAt: ist("2026-12-14T11:00") }),                     // Monday: too far for 1 day
    mt({ id: "r5", date: "2026-12-10", time: "15:00", startsAt: ist("2026-12-10T15:00"), started: true }), // timer running
    mt({ id: "r6", status: "held" }),
    mt({ id: "r7", projectId: "P2", attendeeIds: [], organiserId: null, createdById: A }),
  ];
  const r = of(run(i).alerts, "meeting_reminder");
  check(same(r.map((a) => a.key.split(":")[1]), ["r1", "r2", "r7"]), "reminds for scheduled meetings from 1 day before until they start (not past, running, held or too far ahead)");
  const r1 = r.find((a) => a.key.includes("r1"))!, r2 = r.find((a) => a.key.includes("r2"))!;
  check(r1.title === "Meeting tomorrow at 11:00" && r1.badge === "Tomorrow" && r2.title === "Meeting today at 15:00" && r2.badge === "Today", "wording: today / tomorrow");
  check(r1.detail === `"Client review", 2 people invited.` && r1.dueDay === "2026-12-11" && r1.link?.kind === "meeting" && r1.severity === "update", "detail, due day, link, update severity");
  check(same(r1.recipientIds, [S1, S2]), "sent to everyone invited and the organiser");
  check(same(r.find((a) => a.key.includes("r7"))!.recipientIds, [A]), "no invitees and no organiser: the person who scheduled it");
  check(r1.key === "meeting_reminder:r1:2026-12-11T11:00", "key includes date and time, so a reschedule is unread again");
  i.rules = mergeRules([{ key: "meeting_reminder", days: 0 }]);
  check(same(of(run(i).alerts, "meeting_reminder").map((a) => a.key.split(":")[1]), ["r2"]), "0 days: on the day only");
  i.rules = mergeRules([{ key: "meeting_reminder", days: 4 }]);
  check(of(run(i).alerts, "meeting_reminder").some((a) => a.key.includes("r4") && a.title === "Meeting on 14 Dec at 11:00"), "4 days ahead: Monday's meeting, with its date");
  i.rules = mergeRules([{ key: "meeting_reminder", sentTo: ["creator"] }]);
  check(same(of(run(i).alerts, "meeting_reminder").find((a) => a.key.includes("r1"))!.recipientIds, [S1]), "organiser only when Admin sends it to the organiser only");
  i.rules = mergeRules([{ key: "meeting_reminder", enabled: false }]);
  check(of(run(i).alerts, "meeting_reminder").length === 0, "rule off: nothing");
  i.rules = mergeRules([]); i.features.meetings = false;
  check(of(run(i).alerts, "meeting_reminder").length === 0, "meetings off: nothing");
  // minutes missing now goes to the organiser, and Discussion alone counts as minutes (hasNotes is set by the service)
  const j = base();
  j.events = [mt({ id: "h1", status: "held", date: "2026-12-08", startsAt: ist("2026-12-08T10:00"), organiserId: S2 })];
  check(same(of(run(j).alerts, "minutes_missing")[0]?.recipientIds ?? [], [S2]), "minutes missing goes to the organiser");
}

console.log("\n[rules merge]");
{
  const r = mergeRules([{ ruleKey: "task_overdue", days: 9, severity: "bogus", sentTo: ["admin", "nobody"] }, { ruleKey: "not_a_rule", days: 1 }, { ruleKey: "task_submitted", days: 4 }]);
  check(r.task_overdue.days === 9 && r.task_overdue.severity === "critical" && same(r.task_overdue.sentTo, ["admin"]), "stored values over defaults; bad severity / recipient ignored");
  check(r.task_submitted.days === null, "a rule without a day setting keeps none");
  check(Object.keys(r).length === Object.keys(ALERT_RULE_DEFAULTS).length, "unknown rules ignored");
  check(ALERT_RULE_DEFAULTS.escalation.days === 7, "escalation default is 7 days (owner 2026-12-10)");
}

console.log("\n[task mention]");
{
  const i = base();
  const m = { commentId: "c1", taskId: "t9", taskTitle: "Working drawings", projectId: "P1", projectName: "Farm House", authorId: L, at: ist("2026-12-10T11:00"), excerpt: "Please check @Afsal", recipientIds: [S1] };
  i.mentions = [m, { ...m, commentId: "c2", recipientIds: [] }];
  const al = of(run(i).alerts, "task_mention");
  check(al.length === 1, "one alert per comment that still has a recipient");
  check(al[0]?.key === "task_mention:c1" && same(al[0].recipientIds, [S1]), "keyed by the comment, sent only to the mentioned person");
  check(al[0]?.title === 'Lena mentioned you on "Working drawings"' && al[0].detail === "Please check @Afsal", "title names the author and task; detail is the comment");
  check(al[0]?.kind === "update" && al[0].severity === "update" && al[0].link?.kind === "task" && al[0].link.id === "t9", "an update alert that opens the task");
  i.rules = mergeRules([{ ruleKey: "task_mention", enabled: false }]);
  check(of(run(i).alerts, "task_mention").length === 0, "turning the rule off stops it");
  const r = mergeRules([{ ruleKey: "task_mention", sentTo: ["admin"] }]);
  check(r.task_mention.sentTo.length === 0, "a stored recipient list is ignored for the mention rule");
}

console.log(`\n=== alerts engine: ${pass} passed, ${fail} failed ===`);
if (fail) process.exit(1);
