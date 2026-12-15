#!/usr/bin/env node
/**
 * Demo environment for ONE test firm (default slug "dummy-1", the firm "DUMMY 1"). It first removes that firm's project data, then adds
 * 3 team leads (TL 01-03), 12 staff (Staff 01-12, 4 under each lead) and 24 projects (Project 01-24) at different stages, with
 * milestones, tasks, activity, meetings, site visits, site reports, finance, CRM, attendance, leave and holidays up to today.
 * NOTHING in any other firm is changed: every delete and insert names DUMMY 1's id, and the run stops if a statement touches another firm.
 *
 * Plain Node (CommonJS), so it runs on the server with only what the app already has: @prisma/client and bcryptjs.
 *
 *   node scripts/seed-demo-dummy1.cjs --plan-only        builds everything in memory and checks it; no database access
 *   node scripts/seed-demo-dummy1.cjs --check            reads the database only: what would be removed, how the run would go
 *   node scripts/seed-demo-dummy1.cjs                    removes DUMMY 1's project data and adds the demo data in ONE transaction
 *   node scripts/seed-demo-dummy1.cjs --reset-then-seed  the same in two transactions, when the database logins cannot do it in one
 *
 * Needs DATABASE_URL and PLATFORM_DATABASE_URL, as the app. Take a database backup first.
 *
 * What the reset removes, in DUMMY 1 only: projects and everything that hangs off them (stages, team, tasks, subtasks, comments, revisions,
 * work time, time logs, contractors, payment schedules, fee history, invoices, receipts, credit notes, meetings and their minutes and
 * action items, site visits, site reports, site issues), project drafts, clients, CRM leads and notes, the activity log, and the old
 * attendance and leave of the 15 demo people (if they exist from an earlier run). Other people's attendance and leave stay.
 * What it keeps: the firm, its admins and other people, settings, roles, modules, categories, templates, meeting and visit types,
 * holidays, invoice settings, alerts and notes.
 *
 * How it runs:
 *  - The firm is looked up by slug and never created. If it does not exist the script stops.
 *  - Every delete is "WHERE firmId = DUMMY 1" (rows without a firm column go with their parent) and returns the firm of each removed
 *    row; one row of another firm stops the run. Row counts of every firm-held table for all OTHER firms are taken before and after
 *    the reset inside the same snapshot; any difference stops the run. A stop rolls everything back.
 *  - Every insert is done as archos_app_role with app.current_firm_id = DUMMY 1, like the app, so row-level security refuses a row of
 *    another firm, and every generated row is checked to carry DUMMY 1's id before anything is written.
 *  - One transaction (reset + seed) when the platform login may also act as archos_app_role, or when nothing in DUMMY 1 needs the
 *    platform login to remove. Otherwise the script stops and says so; --reset-then-seed then runs the reset and the seed as two
 *    transactions (if the seed fails, DUMMY 1 is left without projects: run the script again, or restore the backup).
 *  - Running it again removes the earlier demo data and adds it afresh. The 15 demo logins are kept and updated, not duplicated.
 *
 * Logins: tl01@123 ... tl03@123 and staff01@123 ... staff12@123, password 12345678 for all 15 (stored as a bcrypt hash, like the app).
 * Override the firm with DEMO_FIRM_SLUG=<slug>. Override "today" with SEED_TODAY=YYYY-MM-DD (mainly for --plan-only).
 */
"use strict";

const crypto = require("crypto");

const SLUG = process.env.DEMO_FIRM_SLUG || "dummy-1";
const PASSWORD = "12345678";
const ARGS = process.argv.slice(2);
const PLAN_ONLY = ARGS.includes("--plan-only");
const CHECK_ONLY = ARGS.includes("--check");
const TWO_STEP = ARGS.includes("--reset-then-seed");
const MODULES_NEEDED = ["MEETINGS", "SITE_REPORTS", "LEAVE", "CRM", "FINANCE"];
const LEAVE_CAP_PER_YEAR = 15;
const KERALA = "32";

// ─── Deterministic random numbers (same data on every run for the same "today") ──────────────────────────────────────────
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let rnd = mulberry32(20261215);
const rint = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const chance = (p) => rnd() < p;
const uuid = () => crypto.randomUUID();

// ─── Dates (YYYY-MM-DD strings, UTC arithmetic) and firm-local times ────────────────────────────────────────────────────
const utcOf = (d) => { const [y, m, day] = d.split("-").map(Number); return new Date(Date.UTC(y, m - 1, day)); };
const fmt = (dt) => dt.toISOString().slice(0, 10);
const addDays = (d, n) => { const dt = utcOf(d); dt.setUTCDate(dt.getUTCDate() + n); return fmt(dt); };
const daysBetween = (a, b) => Math.round((utcOf(b) - utcOf(a)) / 86400000);
const isoDow = (d) => ((utcOf(d).getUTCDay() + 6) % 7) + 1; // 1 = Monday ... 7 = Sunday
const minDay = (a, b) => (a < b ? a : b);
const maxDay = (a, b) => (a > b ? a : b);
const pad2 = (n) => String(n).padStart(2, "0");
const hhmm = (mins) => `${pad2(Math.floor(mins / 60))}:${pad2(mins % 60)}`;
const toMins = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const inr = (n) => `₹${Math.round(n).toLocaleString("en-IN")}`;

function tzOffsetMinutes(tz, utcMs) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - utcMs) / 60000;
}
/** The UTC instant of a firm-local day and HH:MM. */
function zoned(day, time, tz) {
  const [y, m, d] = day.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  return new Date(guess - tzOffsetMinutes(tz, guess) * 60000);
}
function todayIn(tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minutes: +p.hour * 60 + +p.minute };
}
/** Not a weekend: Saturdays and Sundays move to the Monday, so meetings and visits fall on office days. */
const officeDay = (d) => (isoDow(d) === 7 ? addDays(d, 1) : isoDow(d) === 6 ? addDays(d, 2) : d);
const financialYear = (day) => { const [y, m] = day.split("-").map(Number); return m >= 4 ? y : y - 1; };
const fyLabel = (fy) => `${pad2(fy % 100)}-${pad2((fy + 1) % 100)}`;
const docNumber = (prefix, fy, seq) => `${prefix}/${fyLabel(fy)}/${String(seq).padStart(4, "0")}`;
const money = (n) => Math.round(n * 100) / 100;
/** Same as the app's slug for a category name. */
const slugifyCategory = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
/** Same as the database's fn_site_visit_type_key (used for meeting and visit type names). */
const typeKey = (n) => n.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(/\s+/).filter(Boolean)
  .map((w) => w.replace(/ing$/, "").replace(/(?<=..)s$/, "")).join("");

// ─── People: 3 teams of a lead and 4 staff ───────────────────────────────────────────────────────────────────────────────
const TEAMS = [
  {
    lead: { name: "TL 01", designation: "Senior Architect", joined: "2024-03-11", dob: "1986-03-11", color: "#2563eb" },
    staff: [
      { name: "Staff 01", designation: "Architect", joined: "2025-01-06", dob: "1993-07-21", color: "#db2777", role2: "design" },
      { name: "Staff 02", designation: "Site Engineer", joined: "2025-06-23", dob: "1994-01-05", color: "#059669", role2: "site" },
      { name: "Staff 03", designation: "Interior Designer", joined: "2025-11-03", dob: "1996-11-30", color: "#7c3aed", role2: "interior" },
      { name: "Staff 04", designation: "Junior Architect", joined: "2026-05-18", dob: "2001-04-18", color: "#ea580c", role2: "design", intern: true },
    ],
  },
  {
    lead: { name: "TL 02", designation: "Project Architect", joined: "2024-07-15", dob: "1988-09-02", color: "#0891b2" },
    staff: [
      { name: "Staff 05", designation: "Architect", joined: "2025-02-17", dob: "1994-05-14", color: "#be123c", role2: "design" },
      { name: "Staff 06", designation: "Site Engineer", joined: "2025-08-04", dob: "1995-12-09", color: "#4f46e5", role2: "site" },
      { name: "Staff 07", designation: "3D Visualiser", joined: "2026-01-12", dob: "1999-02-27", color: "#0d9488", role2: "viz" },
      { name: "Staff 08", designation: "Draughtsman", joined: "2026-08-03", dob: "1998-08-08", color: "#ca8a04", role2: "design" },
    ],
  },
  {
    lead: { name: "TL 03", designation: "Senior Architect", joined: "2024-10-07", dob: "1984-12-19", color: "#16a34a" },
    staff: [
      { name: "Staff 09", designation: "Architect", joined: "2025-04-07", dob: "1993-03-03", color: "#c026d3", role2: "design" },
      { name: "Staff 10", designation: "Site Engineer", joined: "2025-05-19", dob: "1995-06-25", color: "#dc2626", role2: "site" },
      { name: "Staff 11", designation: "Interior Designer", joined: "2025-09-15", dob: "1997-10-12", color: "#9333ea", role2: "interior" },
      { name: "Staff 12", designation: "MEP Coordinator", joined: "2026-03-09", dob: "1996-01-29", color: "#0284c7", role2: "mep" },
    ],
  },
];
/** "TL 01" -> tl01@123, "Staff 07" -> staff07@123 */
const loginOf = (name) => `${name.toLowerCase().replace(/\s+/g, "")}@123`;
const initialsOf = (name) => (name.startsWith("TL") ? `T${Number(name.slice(3))}` : `S${Number(name.slice(6))}`).slice(0, 3);
const DEMO_LOGINS = TEAMS.flatMap((t) => [t.lead, ...t.staff]).map((p) => loginOf(p.name));

// ─── Categories, stages and projects ─────────────────────────────────────────────────────────────────────────────────────
// The app's default category names; the firm's own category with the same slug is reused.
const CATEGORIES = {
  R: "Residential", C: "Commercial", IN: "Interior", H: "Hospitality", I: "Institutional", HC: "Healthcare",
  M: "Mixed-use", ID: "Industrial", RN: "Renovation", L: "Landscape & Exterior",
};
// role: who usually does the task (design, site, interior, viz, mep, lead); pay: share of the fee billed when the stage is done
const STAGE_LIB = {
  concept: { name: "Conceptual Design", days: 25, approval: false, pay: 10, desc: "Brief, site study and the first ideas.",
    tasks: [["Site study & client brief", "high", "design"], ["Concept sketches & zoning", "normal", "design"], ["Mood board & references", "normal", "interior"]] },
  schematic: { name: "Schematic Design", days: 30, approval: true, pay: 10, desc: "Plan options and massing for the client to choose from.",
    tasks: [["Schematic floor plans (options A & B)", "high", "design"], ["Massing model", "normal", "viz"], ["Area statement", "normal", "design"]] },
  dd: { name: "Design Development", days: 35, approval: false, pay: 10, desc: "The chosen option worked out in plans, sections and elevations.",
    tasks: [["Refined plans & sections", "high", "design"], ["Exterior elevations", "high", "design"], ["Material & finishes palette", "normal", "interior"]] },
  presentation: { name: "Client Presentation & Approval", days: 15, approval: true, pay: 5, desc: "3D views and walkthrough presented for the client's approval.",
    tasks: [["3D views & walkthrough", "high", "viz"], ["Presentation deck", "normal", "design"], ["Client approval meeting minutes", "normal", "lead"]] },
  wd: { name: "Working Drawings", days: 45, approval: false, pay: 20, desc: "Good-for-construction drawings and details.",
    tasks: [["GFC plans & sections", "high", "design"], ["Door & window schedules", "normal", "design"], ["Joinery details", "normal", "interior"], ["Toilet & kitchen details", "normal", "design"]] },
  coord: { name: "Structural & MEP Coordination", days: 25, approval: false, pay: 5, desc: "Structural and services drawings checked against the architecture.",
    tasks: [["Structural drawings review", "high", "design"], ["MEP layout coordination", "high", "mep"], ["Clash check & sleeve marking", "normal", "mep"]] },
  authority: { name: "Authority Approval", days: 30, approval: false, pay: 5, desc: "Permit drawings submitted to the local body and queries answered.",
    tasks: [["Permit drawings & forms", "high", "design"], ["Submission to local body", "normal", "lead"], ["Reply to authority queries", "normal", "design"]] },
  boq: { name: "BOQ & Tendering", days: 25, approval: false, pay: 5, desc: "Quantities, tender documents and contractor selection.",
    tasks: [["Bill of quantities", "high", "design"], ["Tender documents", "normal", "design"], ["Contractor bid evaluation", "high", "lead"]] },
  execution: { name: "Site Execution", days: 180, approval: false, pay: 25, desc: "Construction on site with regular inspections.",
    tasks: [["Site handover & marking", "high", "site"], ["Foundation & plinth check", "high", "site"], ["Structure & slab checks", "high", "site"], ["Finishes selection with client", "normal", "interior"], ["Snag list", "normal", "site"]] },
  handover: { name: "Handover", days: 20, approval: false, pay: 5, desc: "Final walkthrough, as-built drawings and sign-off.",
    tasks: [["Final walkthrough", "high", "site"], ["As-built drawings", "normal", "design"], ["Handover documents & sign-off", "normal", "lead"]] },
};
const FULL = ["concept", "schematic", "dd", "presentation", "wd", "coord", "authority", "boq", "execution", "handover"];
const TEMPLATES = {
  IN: { keys: ["concept", "dd", "presentation", "wd", "boq", "execution", "handover"], rename: { execution: "Fit-out Execution" } },
  RN: { keys: ["concept", "schematic", "presentation", "wd", "coord", "boq", "execution", "handover"], rename: { execution: "Renovation Works" } },
  L: { keys: ["concept", "schematic", "presentation", "wd", "boq", "execution", "handover"], rename: { execution: "Landscape Execution" } },
};
const templateOf = (cat) => TEMPLATES[cat] || { keys: FULL, rename: {} };

// kind: completed | ongoing | delayed | new | on_hold | upcoming. at: the current stage. f: how far into it (over 1 = running late).
// pay: paid | partial | unpaid | overdue. client: number of the client (Project 17 is a repeat client: Client 05).
const PROJECTS = [
  { n: 1, t: 0, cat: "R", kind: "completed", scale: 1.0, fee: 1450000, value: 9500000, pay: "paid", co: false, floors: "G+1" },
  { n: 2, t: 0, cat: "C", kind: "ongoing", at: "wd", f: 0.5, scale: 1.2, fee: 4200000, value: 64000000, pay: "partial", co: true, floors: "G+4", revise: true },
  { n: 3, t: 0, cat: "IN", kind: "ongoing", at: "execution", f: 0.4, scale: 0.5, fee: 850000, value: 4200000, pay: "unpaid", co: true, floors: "4th floor" },
  { n: 4, t: 0, cat: "H", kind: "on_hold", at: "boq", f: 0.3, scale: 1.1, fee: 3600000, value: 42000000, pay: "overdue", co: true, floors: "G (8 cottages)",
    hold: { reason: "Client funding approval pending", note: "Bank loan for phase 1 is under review. Work resumes once the sanction letter arrives." } },
  { n: 5, t: 0, cat: "HC", kind: "delayed", at: "authority", f: 1.5, scale: 1.0, fee: 2600000, value: 30000000, pay: "partial", co: true, floors: "G+2",
    delay: "Fire NOC query from the authority; resubmission pending" },
  { n: 6, t: 0, cat: "R", kind: "new", at: "concept", f: 0.3, scale: 1.0, fee: 1180000, value: 7800000, pay: "paid", co: false, floors: "G+1" },
  { n: 7, t: 0, cat: "M", kind: "ongoing", at: "execution", f: 0.3, scale: 1.35, fee: 5200000, value: 120000000, pay: "partial", co: true, floors: "G+6" },
  { n: 8, t: 0, cat: "L", kind: "upcoming", startsIn: 12, scale: 0.6, fee: 640000, value: 3100000, pay: "unpaid", co: false, floors: "Garden 1.2 acres" },
  { n: 9, t: 1, cat: "R", kind: "completed", scale: 0.95, fee: 1650000, value: 11000000, pay: "paid", co: false, floors: "G+1" },
  { n: 10, t: 1, cat: "C", kind: "ongoing", at: "coord", f: 0.6, scale: 1.3, fee: 4800000, value: 95000000, pay: "paid", co: true, floors: "G+5" },
  { n: 11, t: 1, cat: "RN", kind: "ongoing", at: "wd", f: 0.3, scale: 0.7, fee: 760000, value: 3800000, pay: "overdue", co: false, floors: "G+1" },
  { n: 12, t: 1, cat: "I", kind: "ongoing", at: "presentation", f: 0.5, scale: 1.1, fee: 2700000, value: 36000000, pay: "partial", co: true, floors: "G+2", revise: true },
  { n: 13, t: 1, cat: "ID", kind: "delayed", at: "wd", f: 1.4, scale: 1.2, fee: 3100000, value: 52000000, pay: "overdue", co: true, floors: "G (shed) + office G+1",
    delay: "Structural consultant's drawings arrived three weeks late" },
  { n: 14, t: 1, cat: "IN", kind: "completed", scale: 0.45, fee: 720000, value: 3600000, pay: "paid", co: true, floors: "Ground floor" },
  { n: 15, t: 1, cat: "R", kind: "on_hold", at: "schematic", f: 0.6, scale: 1.0, fee: 1250000, value: 8200000, pay: "unpaid", co: false, floors: "G+1",
    hold: { reason: "Waiting for land records", note: "The client is getting the land record corrected before the plans can be fixed." } },
  { n: 16, t: 1, cat: "HC", kind: "upcoming", startsIn: 24, scale: 1.0, fee: 1900000, value: 14000000, pay: "unpaid", co: true, floors: "G+1" },
  { n: 17, t: 2, cat: "R", kind: "ongoing", at: "dd", f: 0.5, scale: 1.0, fee: 1320000, value: 8800000, pay: "paid", co: false, floors: "G+1", client: 5 },
  { n: 18, t: 2, cat: "M", kind: "ongoing", at: "execution", f: 0.6, scale: 1.25, fee: 3900000, value: 72000000, pay: "partial", co: true, floors: "G+4" },
  { n: 19, t: 2, cat: "I", kind: "completed", scale: 1.15, fee: 2950000, value: 48000000, pay: "paid", co: true, floors: "G+3" },
  { n: 20, t: 2, cat: "L", kind: "ongoing", at: "execution", f: 0.5, scale: 0.6, fee: 690000, value: 4300000, pay: "unpaid", co: false, floors: "Courtyard & terrace" },
  { n: 21, t: 2, cat: "C", kind: "on_hold", at: "execution", f: 0.2, scale: 0.8, fee: 1050000, value: 7900000, pay: "overdue", co: true, floors: "G+1",
    hold: { reason: "Client travelling abroad", note: "The owner is away until February; site work paused after the footings." } },
  { n: 22, t: 2, cat: "H", kind: "delayed", at: "execution", f: 1.25, scale: 1.0, fee: 2400000, value: 26000000, pay: "partial", co: true, floors: "G+2",
    delay: "Monsoon rain held up the roof slab" },
  { n: 23, t: 2, cat: "RN", kind: "new", at: "concept", f: 0.6, scale: 0.7, fee: 560000, value: 2700000, pay: "paid", co: false, floors: "G" },
  { n: 24, t: 2, cat: "IN", kind: "new", at: "concept", f: 0.8, scale: 0.5, fee: 480000, value: 2400000, pay: "unpaid", co: true, floors: "1st floor" },
];
const pnum = (n) => pad2(n);
const LOCATIONS = ["Kakkanad, Kochi", "Edappally, Kochi", "Marine Drive, Kochi", "Kumarakom, Kottayam", "Thiruvalla, Pathanamthitta", "Pala, Kottayam",
  "Aluva, Ernakulam", "Fort Kochi, Kochi", "Ottapalam, Palakkad", "Mavoor Road, Kozhikode", "Thrissur East, Thrissur", "Kottakkal, Malappuram",
  "Kanjikode, Palakkad", "Infopark, Kochi", "Kowdiar, Thiruvananthapuram", "Kannur Town, Kannur", "Kalpathy, Palakkad", "Vyttila, Kochi",
  "Changanassery, Kottayam", "Vythiri, Wayanad", "Beach Road, Kollam", "Munnar, Idukki", "Alappuzha Town, Alappuzha", "Calicut Beach, Kozhikode"];

// Shown as "Key constraints" on a project's description tab (stored in the description's hidden meta line).
const CONSTRAINTS = [
  "Narrow road access; heavy deliveries only before 8 AM",
  "Existing coconut trees on the east edge to be kept",
  "Height limit near the airport funnel zone",
  "Shared compound wall with the neighbour; no setback relaxation",
  "Low-lying plot; plinth to be raised above flood level",
  "Client wants the work done in phases while the building is in use",
  "Heritage street front; facade changes need clearance",
  "Rock found at shallow depth in the soil test",
];
const MEETING_TYPES = ["Project kick-off", "Internal design review", "Team coordination", "Client presentation", "Client approval meeting", "Consultant coordination", "Progress review", "Handover meeting"];
const VISIT_TYPES = ["Measurement & survey", "Site inspection", "Progress monitoring", "Contractor coordination", "Material inspection", "Quality check", "Client site meeting", "Final handover"];
const CONTRACTORS = {
  structural: ["Contractor 01 Structural Consultants", "Contractor 02 Structural Designs"],
  civil: ["Contractor 03 Builders", "Contractor 04 Constructions", "Contractor 05 Builders"],
  electrical: ["Contractor 06 Electricals"],
  plumbing: ["Contractor 07 Plumbing Works"],
  interior: ["Contractor 08 Interiors", "Contractor 09 Fit-outs"],
  landscape: ["Contractor 10 Landscapes"],
  mep: ["Contractor 11 MEP Consultants"],
};
const MOOD = {
  weather: ["Sunny", "Cloudy", "Light rain in the morning", "Humid and clear", "Heavy rain after 3 PM", "Overcast"],
  materials: ["40 bags of cement, 2 loads of M-sand", "TMT bars 12 mm and 16 mm (3 tonnes)", "Laterite blocks (1,200 nos)", "Ready-mix concrete for slab (18 m3)", "Vitrified tiles for ground floor", "Electrical conduits and boxes", "None today"],
  work: [
    "Column reinforcement checked against drawings; cover blocks in place.",
    "Shuttering for the first floor slab completed and levels verified.",
    "Brickwork up to lintel level on the north side.",
    "Plinth beam concreting finished; curing started.",
    "Excavation for footings completed to founding level.",
    "Internal plastering on the ground floor about 60% done.",
    "Floor tiling in living and dining areas started.",
    "Electrical chasing and conduit laying on the first floor.",
  ],
  issues: [
    "Cover to bottom bars less than 40 mm at two footings; contractor to correct before the pour.",
    "Lintel level on the east wall 25 mm off; contractor to rectify.",
    "Water logging near the sump after rain; temporary drain to be made.",
    "Tile joints uneven in the dining area; to be redone.",
    "Window opening on the south elevation shifted by 100 mm against the GFC drawing.",
  ],
  decisions: [
    "Client agreed to change the staircase cladding to granite.",
    "Slab pour scheduled once cube test results are in.",
    "Contractor to submit a revised labour schedule by Monday.",
    "Kitchen window to be widened to 1.5 m as discussed with the client.",
  ],
  followUps: [
    "Check the corrected cover blocks before the next pour.",
    "Get the contractor's revised schedule and share it with the client.",
    "Confirm tile samples with the client this week.",
    "Re-measure the openings after the correction.",
    "Send the observations to the structural consultant.",
  ],
};
const MEETING_OUTCOMES = [
  "Client approved the direction with minor changes to the kitchen and utility area.",
  "Agreed to go ahead with Option B; revised plan to be shared next week.",
  "Elevation finishes finalised: laterite cladding with white plaster bands.",
  "Consultants aligned on beam depths; MEP sleeves to be marked on the GFC set.",
  "Budget reviewed with the client; landscape works moved to phase 2.",
  "Client asked for one more bedroom option on the first floor; team to revise.",
  "Work split agreed for the next two weeks; drawings due on Friday.",
];
const LEAVE_REASONS = { annual: ["Family trip", "Vacation with family", "Visiting hometown"], sick: ["Fever", "Viral infection", "Doctor's advice to rest"], casual: ["Personal work", "Bank and documents work", "Family function"], unpaid: ["Extended personal leave", "Wedding in the family"] };

// ─── Build everything in memory ──────────────────────────────────────────────────────────────────────────────────────────
// env: { firm, admin, today, nowMinutes, existing, seller, gstRate, dueDays, invoicePrefix }
// existing: { maxEmployeeNo, demoUsers: { login: { id, employeeId } }, holidays: [{ date, isRecurring }], categories: { slug: id },
//             meetingTypes: { key: id }, visitTypes: { key: id } }
function buildPlan(env) {
  rnd = mulberry32(20261215);
  const { firm, admin, today, nowMinutes, existing } = env;
  const tz = firm.timezone || "Asia/Kolkata";
  const at = (day, time) => zoned(day, time, tz);
  const firmId = firm.id;
  const yesterday = addDays(today, -1);
  const P = {
    users: [], userUpdates: [], profiles: [], profileUpserts: [], clients: [], categories: [], projects: [], stages: [], projectStaff: [],
    contractors: [], tasks: [], subtasks: [], comments: [], feeChanges: [], milestones: [], meetings: [], meetingAttendees: [], meetingUpdates: [],
    actionItems: [], visits: [], visitAttendees: [], visitUpdates: [], siteReports: [], siteIssues: [], invoices: [], invoiceLines: [],
    invoiceUpdates: [], receipts: [], allocations: [], leads: [], leadNotes: [], leaves: [], holidays: [], sessions: [], intervals: [], logs: [],
    completeLater: [], meetingTypes: [], visitTypes: [], people: [], projectInfo: [],
  };
  const log = (userId, projectId, entity, entityId, action, description, createdAt, metadata) =>
    P.logs.push({ id: uuid(), firmId, userId, projectId, entity, entityId, action, description, createdAt, ...(metadata ? { metadata } : {}) });

  // People: new logins are created, logins kept from an earlier run are updated
  const people = [];
  let emp = existing.maxEmployeeNo;
  TEAMS.forEach((team, ti) => {
    const all = [{ ...team.lead, role: "team_lead", team: ti, role2: "lead" }, ...team.staff.map((s) => ({ ...s, role: "staff", team: ti }))];
    for (const p of all) {
      const email = loginOf(p.name);
      const old = existing.demoUsers[email];
      const id = old ? old.id : uuid();
      const person = { ...p, id, email };
      people.push(person);
      const user = {
        name: p.name, role: p.role, designation: p.designation, phone: `+91 90000 ${String(10100 + people.length * 37).slice(-5)}`,
        avatarInitials: initialsOf(p.name), avatarColor: p.color, costRatePerHour: p.role === "team_lead" ? 950 : p.role2 === "site" ? 550 : 600,
        joinedAt: at(p.joined, "09:30"), status: "active", mustChangePassword: false,
      };
      const profile = {
        department: p.role2 === "site" ? "Site supervision" : p.role2 === "interior" ? "Interiors" : p.role2 === "mep" ? "Services" : p.role2 === "viz" ? "Visualisation" : "Design",
        employmentType: p.intern ? "intern" : "full_time", onNotice: false, dateOfBirth: p.dob,
        emergencyContactName: `${p.name} family`, emergencyContactPhone: `+91 90000 ${String(20200 + people.length * 41).slice(-5)}`,
      };
      if (old) {
        P.userUpdates.push({ id, data: user });
        const employeeId = old.employeeId || `EMP-${String(++emp).padStart(3, "0")}`;
        P.profileUpserts.push({ userId: id, create: { userId: id, firmId, employeeId, ...profile }, update: profile });
      } else {
        P.users.push({ id, firmId, email, ...user });
        P.profiles.push({ userId: id, firmId, employeeId: `EMP-${String(++emp).padStart(3, "0")}`, ...profile });
      }
      log(admin.id, null, "user", id, "created", `${p.name} joined as ${p.designation}`, at(p.joined, "10:00"), { role: p.role });
      if (p.role === "staff") log(admin.id, null, "user", id, "updated", `${p.name} now reports to ${team.lead.name}`, at(p.joined, "10:05"));
    }
  });
  P.people = people;
  const leads = people.filter((p) => p.role === "team_lead");
  const staffOf = (ti) => people.filter((p) => p.team === ti && p.role === "staff");
  const byLogin = Object.fromEntries(people.map((p) => [p.email, p]));

  // Holidays: recurring public holidays and a few one-off festival days (existing dates are kept as they are)
  const HOLIDAYS = [
    ["2026-01-26", "Republic Day", true], ["2026-05-01", "May Day", true], ["2026-08-15", "Independence Day", true], ["2026-10-02", "Gandhi Jayanti", true],
    ["2026-12-25", "Christmas", true], ["2025-09-05", "Thiruvonam", false], ["2026-08-26", "Thiruvonam", false], ["2025-10-20", "Deepavali", false], ["2026-11-09", "Deepavali", false],
  ];
  const holidayDates = new Set(existing.holidays.map((h) => h.date));
  for (const [date, name, isRecurring] of HOLIDAYS) {
    if (holidayDates.has(date)) continue;
    P.holidays.push({ id: uuid(), firmId, name, date, isRecurring, description: isRecurring ? "Public holiday" : "Festival holiday" });
  }
  const allHolidays = [...existing.holidays, ...P.holidays];
  const oneOff = new Set(allHolidays.filter((h) => !h.isRecurring).map((h) => h.date));
  const yearly = new Set(allHolidays.filter((h) => h.isRecurring).map((h) => h.date.slice(5)));
  const workweek = firm.workweekDays && firm.workweekDays.length ? firm.workweekDays : [1, 2, 3, 4, 5];
  const isWorkingDay = (d) => {
    const dow = isoDow(d);
    if (oneOff.has(d) || yearly.has(d.slice(5))) return false;
    if (!workweek.includes(dow)) return false;
    if (dow === 6) {
      const occ = Math.ceil(Number(d.slice(8, 10)) / 7);
      if (firm.saturdayPolicy === "all_off") return false;
      if (firm.saturdayPolicy === "second_fourth_off" && (occ === 2 || occ === 4)) return false;
      if (firm.saturdayPolicy === "first_third_off" && (occ === 1 || occ === 3)) return false;
    }
    return true;
  };

  // Categories and meeting / visit types (the firm's own are reused)
  const categoryId = {};
  for (const [code, name] of Object.entries(CATEGORIES)) {
    const slug = slugifyCategory(name);
    if (existing.categories[slug]) { categoryId[code] = existing.categories[slug]; continue; }
    const id = uuid();
    categoryId[code] = id;
    P.categories.push({ id, firmId, name, slug, description: `${name} projects`, isActive: true });
  }
  const meetingTypeId = {};
  for (const n of MEETING_TYPES) {
    const key = typeKey(n);
    if (existing.meetingTypes[key]) meetingTypeId[n] = existing.meetingTypes[key];
    else { const id = uuid(); meetingTypeId[n] = id; P.meetingTypes.push({ id, firmId, name: n, nameKey: key, createdById: admin.id }); }
  }
  const visitTypeId = {};
  for (const n of VISIT_TYPES) {
    const key = typeKey(n);
    if (existing.visitTypes[key]) visitTypeId[n] = existing.visitTypes[key];
    else { const id = uuid(); visitTypeId[n] = id; P.visitTypes.push({ id, firmId, name: n, nameKey: key, createdById: admin.id }); }
  }

  // Clients: one per project, Project 17 belongs to Client 05 (a repeat client)
  const clientRows = {};
  for (const pr of PROJECTS) {
    const no = pr.client || pr.n;
    if (clientRows[no]) continue;
    const spec = PROJECTS.find((x) => x.n === no);
    const name = `Client ${pnum(no)}`;
    clientRows[no] = {
      id: uuid(), firmId, name, company: spec.co ? `Client ${pnum(no)} Pvt Ltd` : null, phone: `+91 90000 ${String(30300 + no * 53).slice(-5)}`,
      email: `client${pnum(no)}@example.com`, address: `${LOCATIONS[no - 1]}, Kerala`, stateCode: KERALA, gstin: null,
      notes: spec.co ? "Company client; invoices to the company name." : "Individual client.",
    };
    P.clients.push(clientRows[no]);
  }

  const invoiceQueue = []; // issued and draft invoices, numbered in date order at the end
  const usedStarts = new Set();
  const OPEN_KIND = { 2: "in_progress", 3: "submitted_for_review", 5: "blocked", 6: "active", 7: "in_progress", 10: "revision_requested", 11: "active",
    12: "submitted_for_review", 13: "overdue", 17: "in_progress", 18: "revision_requested", 20: "in_progress", 22: "overdue", 23: "in_progress", 24: "submitted_for_review" };

  for (const pr of PROJECTS) {
    const name = `Project ${pnum(pr.n)}`;
    const lead = leads[pr.t];
    const team = staffOf(pr.t);
    const tpl = templateOf(pr.cat);
    const STAGES = tpl.keys.map((k) => ({ key: k, ...STAGE_LIB[k], name: tpl.rename[k] || STAGE_LIB[k].name }));
    const last = STAGES.length - 1;
    const projectId = uuid();
    const client = clientRows[pr.client || pr.n];
    const loc = LOCATIONS[pr.n - 1];
    const catName = CATEGORIES[pr.cat];

    // Timeline: work back from the last day work happened
    let dur = STAGES.map((s) => Math.max(7, Math.round(s.days * pr.scale * (0.85 + rnd() * 0.3))));
    const upcoming = pr.kind === "upcoming";
    const completed = pr.kind === "completed";
    const sCur = completed ? last : upcoming ? 0 : STAGES.findIndex((s) => s.key === pr.at);
    const f = completed ? 1 : upcoming ? 0 : pr.f;
    let anchor = yesterday;
    if (completed) anchor = addDays(today, -rint(30, 300));
    if (pr.kind === "on_hold") anchor = addDays(today, -rint(25, 80));
    const minStart = maxDay(addDays(lead.joined, 14), "2024-04-01");
    let start;
    const elapsedOf = () => dur.slice(0, sCur).reduce((a, b) => a + b, 0) + Math.round(f * dur[sCur]);
    if (upcoming) start = officeDay(addDays(today, pr.startsIn));
    else {
      start = officeDay(addDays(anchor, -elapsedOf()));
      if (start < minStart) {
        const factor = daysBetween(minStart, anchor) / elapsedOf();
        dur = dur.map((d) => Math.max(5, Math.floor(d * factor)));
        start = officeDay(addDays(anchor, -elapsedOf()));
        if (start < minStart) start = officeDay(minStart);
      }
    }
    while (usedStarts.has(start)) start = officeDay(addDays(start, 1));
    usedStarts.add(start);
    const createdDay = upcoming ? addDays(today, -rint(4, 10)) : start;
    const lastWorkDay = upcoming ? createdDay : anchor;
    const stageStart = []; let cursor = start;
    for (let i = 0; i < STAGES.length; i++) { stageStart.push(cursor); cursor = addDays(cursor, dur[i]); }
    const stageEnd = stageStart.map((s, i) => addDays(s, dur[i]));
    const finished = (i) => completed || (!upcoming && i < sCur);
    const isCurrent = (i) => !completed && !upcoming && i === sCur;
    const expectedEnd = stageEnd[last];
    const actualEnd = completed ? anchor : null;
    const holdFrom = pr.kind === "on_hold" ? anchor : null;

    const builtUp = Math.max(600, Math.round(pr.value / 3200 / 50) * 50);
    const fitOut = pr.cat === "IN";
    const outdoor = pr.cat === "L";
    const meta = {
      ...(fitOut ? {} : { plotArea: outdoor ? `${(builtUp / 4356).toFixed(1)} acres` : `${Math.max(6, Math.round(builtUp / 330))} cents` }),
      projectArea: fitOut ? `${builtUp.toLocaleString("en-IN")} sq ft carpet area` : outdoor ? `${builtUp.toLocaleString("en-IN")} sq ft of hardscape and planting` : `${builtUp.toLocaleString("en-IN")} sq ft built-up`,
      keyConstraints: CONSTRAINTS[pr.n % CONSTRAINTS.length],
    };
    const priority = pr.kind === "delayed" || pr.fee >= 4000000 ? "High" : pr.kind === "on_hold" || pr.kind === "upcoming" ? "Low" : "Medium";
    const priorityWhy = { High: pr.kind === "delayed" ? "running behind the agreed dates" : "one of the firm's largest fees", Medium: "on its planned schedule", Low: pr.kind === "on_hold" ? "on hold" : "not started yet" }[priority];
    const brief = `${catName} project for ${client.company || client.name} at ${loc}. ${fitOut ? `Fit-out on the ${pr.floors}, about` : outdoor ? "Landscape works over about" : `Built as ${pr.floors}, about`} ${meta.projectArea}. ` +
      `Estimated construction budget ${inr(pr.value)}; design fee ${inr(pr.fee)}. Priority: ${priority} (${priorityWhy}).`;

    const projectRow = {
      id: projectId, firmId, clientId: client.id, teamLeadId: lead.id, name, clientName: client.company || client.name,
      status: pr.kind === "on_hold" ? "on_hold" : "active", location: loc, startDate: at(start, "09:30"), expectedEndDate: at(expectedEnd, "18:00"),
      actualEndDate: actualEnd ? at(actualEnd, "18:00") : null, projectValue: pr.value, feeAgreed: pr.fee, feeStructure: "per_stage",
      description: `<!-- meta: ${JSON.stringify(meta)} -->\n\n${brief}`,
      code: null, floors: pr.floors, categoryId: categoryId[pr.cat], createdAt: at(createdDay, "10:15"),
      ...(pr.hold ? { statusReason: pr.hold.reason, statusEffectiveDate: at(holdFrom, "10:00"), expectedResumeDate: at(addDays(today, rint(30, 75)), "10:00"), statusNote: pr.hold.note } : {}),
    };
    P.projects.push(projectRow);
    P.projectInfo.push({ id: projectId, name, kind: pr.kind, pay: pr.pay, cat: catName, start, team: lead.name });
    if (completed) P.completeLater.push(projectId);
    log(lead.id, projectId, "project", projectId, "created", `${name} was created for ${client.company || client.name} (${catName})`, at(createdDay, "10:15"));
    if (pr.hold) log(lead.id, projectId, "project", projectId, "status_changed", `${name} put on hold: ${pr.hold.reason}`, at(holdFrom, "10:00"), { toStatus: "on_hold" });
    if (completed) log(lead.id, projectId, "project", projectId, "status_changed", `${name} was completed and handed over`, at(actualEnd, "18:00"), { toStatus: "completed" });
    if (pr.delay) log(lead.id, projectId, "project", projectId, "updated", `Delay reported on ${name}: ${pr.delay}`, at(officeDay(addDays(lastWorkDay, -rint(6, 14))), "12:15"));

    // Team on the project
    const members = [lead, ...team.filter((p) => p.joined <= (completed ? anchor : today))];
    for (const m of members) {
      const day = maxDay(createdDay, m.joined);
      P.projectStaff.push({ projectId, userId: m.id, status: "active", assignedAt: at(day, "10:30") });
      if (m.role === "staff") log(lead.id, projectId, "project_staff", projectId, "project_membership_added", `${m.name} was added to ${name}`, at(day, "10:30"), { userId: m.id });
    }

    // Consultants and contractors
    if (!upcoming) {
      const disciplines = pr.cat === "IN" ? ["interior", "electrical"] : pr.cat === "L" ? ["landscape", "civil"] : pr.cat === "H" ? ["structural", "civil", "landscape"]
        : pr.cat === "RN" ? ["civil", "electrical", "plumbing"] : ["structural", "civil", "electrical", "plumbing"];
      if (pr.value > 40000000) disciplines.push("mep");
      for (const d of disciplines) {
        const list = CONTRACTORS[d];
        P.contractors.push({ id: uuid(), firmId, projectId, name: list[pr.n % list.length], discipline: d, createdById: lead.id, createdAt: at(minDay(addDays(start, rint(1, 20)), lastWorkDay), "11:00") });
      }
    }

    // Stages and tasks: only the first unfinished task of the project is open, as in the app
    const stageIds = [];
    const actualStageEnd = [];
    let prevTask = null;
    const whoDoes = (role, day, salt) => {
      if (role === "lead") return lead;
      const ready = team.filter((p) => p.joined <= day);
      const match = ready.filter((p) => p.role2 === role || (role === "viz" && p.role2 === "design") || (role === "mep" && p.role2 === "design"));
      const exact = ready.filter((p) => p.role2 === role);
      const pool = exact.length ? exact : match.length ? match : ready;
      return pool.length ? pool[salt % pool.length] : lead;
    };
    STAGES.forEach((st, i) => {
      const stageId = uuid();
      stageIds.push(stageId);
      const sStart = stageStart[i];
      const sEnd = stageEnd[i];
      const done = finished(i);
      const current = isCurrent(i);
      const endDay = done ? maxDay(sStart, minDay(addDays(sEnd, rint(-3, 6)), lastWorkDay)) : null;
      actualStageEnd.push(endDay);
      let approval = null;
      if (st.approval) approval = done ? "approved" : current ? (pr.n === 12 ? "revision_requested" : f > 0.4 ? "pending" : null) : null;
      P.stages.push({
        id: stageId, projectId, name: st.name, order: i + 1, status: done ? "completed" : current ? (pr.kind === "delayed" && pr.n === 5 ? "blocked" : "in_progress") : "pending",
        isClientApprovalRequired: st.approval, clientApprovalStatus: approval,
        clientApprovalNote: approval === "revision_requested" ? "Client wants the auditorium moved to the ground floor before approving." : null,
        clientApprovedAt: approval === "approved" ? at(endDay, "16:00") : null, startDate: done || current ? at(sStart, "09:30") : null,
        plannedEndDate: at(sEnd, "18:00"), actualEndDate: done ? at(endDay, "18:00") : null, description: st.desc, createdAt: at(createdDay, "10:15"),
      });
      if (done || current) log(lead.id, projectId, "stage", stageId, "status_changed", `${st.name} started on ${name}`, at(sStart, "10:00"), { toStatus: "in_progress" });
      if (done) log(lead.id, projectId, "stage", stageId, "status_changed", `${st.name} completed on ${name}`, at(endDay, "17:30"), { toStatus: "completed" });
      if (done && ["coord", "authority", "execution"].includes(st.key)) {
        const pool = P.contractors.filter((c) => c.projectId === projectId);
        const want = { coord: ["structural", "mep", "electrical"], authority: ["civil", "structural"], execution: ["civil", "electrical", "interior", "landscape"] }[st.key];
        const consultant = pool.find((c) => c.discipline === want[0]) || pool.find((c) => want.includes(c.discipline)) || null;
        if (consultant) {
          const fee = Math.round((pr.fee * (st.key === "execution" ? 0.05 : 0.03)) / 500) * 500;
          log(admin.id, projectId, "project", projectId, "updated", `Consultant payment of ${inr(fee)} released to ${consultant.name} (${consultant.discipline}) for ${st.name} on ${name}`, at(officeDay(minDay(addDays(endDay, 3), lastWorkDay)), "15:20"), { kind: "consultant_payment", amount: fee });
        }
      }
      if (approval === "approved") log(lead.id, projectId, "stage", stageId, "approved", `Client approved ${st.name} for ${name}`, at(endDay, "16:00"));
      if (approval === "revision_requested") log(lead.id, projectId, "stage", stageId, "revision_requested", `Client asked for changes to ${st.name} on ${name}`, at(officeDay(addDays(lastWorkDay, -3)), "16:30"));

      const n = st.tasks.length;
      const doneCount = done ? n : current ? Math.min(n - 1, Math.floor(Math.min(f, 0.99) * n)) : 0;
      st.tasks.forEach(([title, priority, role], k) => {
        const taskId = uuid();
        const tStart = addDays(sStart, Math.floor((k * dur[i]) / n));
        const tDue = officeDay(addDays(sStart, Math.floor(((k + 1) * dur[i]) / n)));
        const assignee = whoDoes(role, minDay(tStart, today), pr.n + i + k);
        const reviewer = assignee.id === lead.id ? admin : lead;
        const row = {
          id: taskId, firmId, projectId, stageId, assigneeId: assignee.id, assignerId: lead.id, title,
          description: `${title} for ${name} (${st.name}). Estimated effort: ${Math.max(1, daysBetween(tStart, tDue))} days. Depends on: ${prevTask ? `"${prevTask}"` : "project kick-off and the client brief"}.`,
          order: k + 1, priority, dueDate: at(tDue, "18:00"), startDate: at(tStart, "09:30"), createdAt: at(createdDay, "10:20"), status: "future", revisionCount: 0, tags: [],
        };
        prevTask = title;
        const openHere = !P.tasks.some((t) => t.projectId === projectId && !["completed", "cancelled", "future"].includes(t.status));
        if (k < doneCount) {
          const finish = maxDay(minDay(addDays(tDue, rint(-3, 2)), lastWorkDay), tStart);
          const submitted = maxDay(minDay(addDays(finish, -1), finish), tStart);
          const startedOn = minDay(tStart, submitted);
          const hadRework = chance(0.18);
          Object.assign(row, {
            status: "completed", startedAt: at(startedOn, "10:05"), firstSubmittedAt: at(hadRework ? maxDay(startedOn, addDays(submitted, -3)) : submitted, "16:40"),
            lastSubmittedAt: at(submitted, "16:40"), completedAt: at(finish, "17:30"), approvedAt: at(finish, "17:30"), approvalStatus: "approved",
            approvalNote: "Approved", approvedById: reviewer.id, revisionCount: hadRework ? 1 : 0,
          });
          log(lead.id, projectId, "task", taskId, "assigned", `${title} on ${name} assigned to ${assignee.name}`, at(createdDay, "10:20"), { assigneeId: assignee.id });
          log(assignee.id, projectId, "task", taskId, "start", `${assignee.name} started "${title}" on ${name}`, at(startedOn, "10:05"));
          log(assignee.id, projectId, "task", taskId, "updated", `${assignee.name} sent "${title}" on ${name} for review`, at(submitted, "16:40"), { toStatus: "submitted_for_review" });
          if (hadRework) log(reviewer.id, projectId, "task", taskId, "revision_requested", `Rework asked on "${title}" (${name})`, at(maxDay(startedOn, addDays(submitted, -2)), "11:00"));
          log(reviewer.id, projectId, "task", taskId, "approved", `${reviewer.name} approved "${title}" on ${name}`, at(finish, "17:30"), { toStatus: "completed" });
          if (k === 0 && chance(0.6)) {
            const file = `${name} - ${title.replace(/[^A-Za-z0-9 &]/g, "")} rev ${hadRework ? "B" : "A"}.pdf`;
            P.comments.push({ id: uuid(), firmId, taskId, authorId: assignee.id, body: `Uploaded "${file}" to the project folder (demo file reference).`, createdAt: at(submitted, "16:30") });
            log(assignee.id, projectId, "task", taskId, "updated", `Document "${file}" uploaded on ${name}`, at(submitted, "16:30"));
          }
          if (k === 1 && assignee.id !== lead.id && chance(0.4)) {
            P.comments.push({ id: uuid(), firmId, taskId, authorId: assignee.id, body: `@${lead.name} should the setbacks follow the revised survey?`, mentionedUserIds: [lead.id], createdAt: at(startedOn, "12:10") });
            P.comments.push({ id: uuid(), firmId, taskId, authorId: lead.id, body: `@${assignee.name} yes, use the revised survey dated last week.`, mentionedUserIds: [assignee.id], createdAt: at(startedOn, "15:45") });
          }
        } else if (k === doneCount && (current || (upcoming && i === 0)) && openHere) {
          // The one open task of the project
          const kind = upcoming ? "active" : pr.kind === "on_hold" ? "on_hold" : OPEN_KIND[pr.n] || "in_progress";
          row.status = kind === "active" ? "active" : kind === "submitted_for_review" || kind === "revision_requested" ? kind : "in_progress";
          log(lead.id, projectId, "task", taskId, "assigned", `${title} on ${name} assigned to ${assignee.name}`, at(minDay(createdDay, lastWorkDay), "10:20"), { assigneeId: assignee.id });
          const startedOn = minDay(tStart, lastWorkDay);
          if (row.status !== "active") {
            row.startedAt = at(startedOn, "09:50");
            log(assignee.id, projectId, "task", taskId, "start", `${assignee.name} started "${title}" on ${name}`, at(startedOn, "09:50"));
          }
          let sub = null;
          if (kind === "submitted_for_review" || kind === "revision_requested") {
            sub = maxDay(minDay(addDays(startedOn, rint(2, 6)), addDays(lastWorkDay, -1)), startedOn);
            row.firstSubmittedAt = at(sub, "17:10");
            row.lastSubmittedAt = row.firstSubmittedAt;
            log(assignee.id, projectId, "task", taskId, "updated", `${assignee.name} sent "${title}" on ${name} for review`, row.firstSubmittedAt, { toStatus: "submitted_for_review" });
            P.comments.push({ id: uuid(), firmId, taskId, authorId: assignee.id, body: `Uploaded "${name} - ${title} draft.pdf" (demo file reference). Please review.`, createdAt: row.firstSubmittedAt });
          }
          if (kind === "revision_requested") {
            const back = minDay(addDays(sub, 1), lastWorkDay);
            Object.assign(row, { approvalStatus: "revision_requested", approvalNote: "Room sizes do not match the client's brief; please revise and resubmit.", revisionCount: 1 });
            P.comments.push({ id: uuid(), firmId, taskId, authorId: reviewer.id, body: `@${assignee.name} room sizes need to match the brief. Also check the staircase headroom.`, mentionedUserIds: [assignee.id], createdAt: at(back, "11:20") });
            log(reviewer.id, projectId, "task", taskId, "revision_requested", `${reviewer.name} asked for rework on "${title}" (${name})`, at(back, "11:20"), { toStatus: "revision_requested" });
          }
          if (kind === "blocked" || kind === "on_hold") {
            Object.assign(row, { isBlocked: true, blockedReason: kind === "on_hold" ? pr.hold.reason : pr.delay });
            log(assignee.id, projectId, "task", taskId, "updated", `"${title}" on ${name} is blocked: ${row.blockedReason}`, at(officeDay(minDay(addDays(startedOn, 3), lastWorkDay)), "12:00"));
          }
          if (kind === "overdue" || (pr.kind === "delayed" && kind !== "blocked")) Object.assign(row, { isAtRisk: true, riskReason: pr.delay || "Waiting for consultant inputs" });
          if (pr.kind === "ongoing" && tDue < today && !row.isAtRisk && chance(0.5)) Object.assign(row, { isAtRisk: true, riskReason: pick(["Waiting for consultant inputs", "Client feedback delayed", "Revised survey data needed"]) });
          ["Collect inputs and references", "Prepare first draft", "Internal check with team lead"].forEach((s, si) => {
            const isDone = row.status === "submitted_for_review" || (row.status !== "active" && si === 0);
            P.subtasks.push({ id: uuid(), taskId, title: s, completed: isDone, createdById: lead.id, assignedToId: assignee.id, createdAt: at(minDay(tStart, lastWorkDay), "09:40"),
              completedAt: isDone ? at(minDay(addDays(startedOn, si + 1), lastWorkDay), "15:00") : null });
          });
        }
        P.tasks.push(row);
      });
    });

    // Finance: fee history, payment schedule (milestones add up to the fee), invoices
    const fee = pr.fee;
    const firstFee = pr.revise ? Math.round(fee * 0.88) : fee;
    P.feeChanges.push({ id: uuid(), firmId, projectId, oldFee: null, newFee: firstFee, reason: "", createdById: admin.id, createdAt: at(createdDay, "10:30") });
    if (pr.revise) {
      const when = minDay(addDays(start, Math.round(dur[0] * 1.5)), lastWorkDay);
      P.feeChanges.push({ id: uuid(), firmId, projectId, oldFee: firstFee, newFee: fee, reason: "Scope increased: client added a basement parking level and a terrace garden", createdById: admin.id, createdAt: at(when, "12:00") });
      log(admin.id, projectId, "project", projectId, "updated", `Fee for ${name} revised from ${inr(firstFee)} to ${inr(fee)}`, at(when, "12:00"));
    }
    const payTotal = STAGES.reduce((a, s) => a + s.pay, 0);
    const amounts = STAGES.map((s) => Math.round((fee * s.pay) / payTotal));
    amounts[last] = fee - amounts.slice(0, -1).reduce((a, b) => a + b, 0);
    amounts.forEach((amount, i) => {
      const milestoneId = uuid();
      const label = i === 0 ? `Advance on signing (${STAGES[0].name})` : `${STAGES[i].name} completed`;
      P.milestones.push({ id: milestoneId, firmId, projectId, name: label, order: i + 1, amount, stageId: stageIds[i], expectedDate: i === 0 ? start : stageEnd[i], createdById: admin.id, createdAt: at(createdDay, "10:40") });
      if (i === 0) {
        const invDay = officeDay(addDays(createdDay, 2));
        if (invDay <= today) invoiceQueue.push({ projectId, pr, name, client, milestoneId, amount, invDay, desc: label });
      } else if (finished(i)) {
        const invDay = officeDay(minDay(addDays(actualStageEnd[i], rint(0, 5)), lastWorkDay));
        if (invDay <= today) invoiceQueue.push({ projectId, pr, name, client, milestoneId, amount, invDay: maxDay(invDay, addDays(createdDay, 3)), desc: label });
      } else if (isCurrent(i) && i > 0 && pr.kind === "ongoing" && pr.n % 3 === 0) {
        invoiceQueue.push({ projectId, pr, name, client, milestoneId, amount, invDay: minDay(officeDay(addDays(today, -2)), today), desc: label, draft: true });
      }
    });

    // Meetings
    const idx = (key) => STAGES.findIndex((s) => s.key === key);
    const reached = (key) => { const i = idx(key); return i >= 0 && (finished(i) || isCurrent(i)); };
    const mid = (i) => officeDay(addDays(stageStart[i], Math.round(dur[i] / 2)));
    const plan = [];
    plan.push({ title: `${name} kick-off`, type: "Project kick-off", day: upcoming ? officeDay(start) : officeDay(addDays(start, 2)), client: true, mode: "in_person", future: upcoming });
    for (const key of ["concept", "schematic", "dd"]) if (reached(key) && (finished(idx(key)) || f > 0.4)) plan.push({ title: `Design review: ${STAGES[idx(key)].name}`, type: "Internal design review", day: mid(idx(key)), client: false, mode: "in_person" });
    for (const key of ["schematic", "presentation"]) {
      if (!reached(key)) continue;
      const i = idx(key);
      if (finished(i) || f > 0.6) plan.push({ title: `Client presentation: ${STAGES[i].name}`, type: "Client presentation", day: officeDay(addDays(stageEnd[i], -4)), client: true, mode: "in_person", expense: true });
      if (finished(i)) plan.push({ title: `Client approval: ${STAGES[i].name}`, type: "Client approval meeting", day: officeDay(actualStageEnd[i]), client: true, mode: "in_person" });
    }
    if (reached("wd")) plan.push({ title: "Team coordination: drawing schedule", type: "Team coordination", day: officeDay(addDays(stageStart[idx("wd")], 3)), client: false, mode: "in_person" });
    if (reached("coord")) plan.push({ title: "Structural and MEP coordination", type: "Consultant coordination", day: mid(idx("coord")), client: false, mode: "phone", consultants: ["Structural consultant", "MEP consultant"] });
    if (reached("execution")) {
      const i = idx("execution");
      const until = finished(i) ? actualStageEnd[i] : lastWorkDay;
      const count = Math.min(3, Math.floor(daysBetween(stageStart[i], until) / 45) + 1);
      for (let r = 0; r < count; r++) plan.push({ title: `Progress review ${r + 1}`, type: "Progress review", day: officeDay(addDays(stageStart[i], Math.round(((r + 0.5) * daysBetween(stageStart[i], until)) / count))), client: true, mode: "in_person", site: true, expense: true });
    }
    if (finished(last)) plan.push({ title: `${name} handover`, type: "Handover meeting", day: officeDay(actualStageEnd[last]), client: true, mode: "in_person", site: true });
    if (pr.n % 4 === 1 && !upcoming && daysBetween(start, lastWorkDay) > 30) plan.push({ title: "Budget discussion", type: "Client presentation", day: officeDay(addDays(start, Math.round(daysBetween(start, lastWorkDay) / 2))), client: true, mode: "phone", cancel: true });
    if (["ongoing", "delayed", "new"].includes(pr.kind)) {
      plan.push({ title: pick(["Weekly progress review", "Design changes discussion", "Material selection meeting", "Client feedback session"]), type: pick(["Progress review", "Client presentation", "Internal design review"]), day: officeDay(addDays(today, rint(2, 16))), client: chance(0.6), mode: "in_person", future: true });
      if (pr.n % 5 === 0) plan.push({ title: "Follow-up on approvals", type: "Client approval meeting", day: officeDay(addDays(today, -rint(3, 9))), client: true, mode: "phone", pending: true });
    }
    const meetDays = new Set();
    for (const m of plan) {
      if (!m.future && m.day > lastWorkDay) continue;
      if (m.pending && m.day >= today) continue;
      let day = m.day;
      while (meetDays.has(day)) day = officeDay(addDays(day, 1));
      if (!m.future && day > lastWorkDay) continue;
      meetDays.add(day);
      const time = pick(["10:00", "10:30", "11:00", "14:30", "15:00", "16:00"]);
      const duration = pick([45, 60, 60, 90]);
      const createdOn = minDay(maxDay(createdDay, addDays(day, -rint(3, 8))), yesterday);
      const id = uuid();
      const startsAt = at(day, time);
      const held = !m.future && !m.cancel && !m.pending;
      P.meetings.push({
        id, firmId, projectId, title: m.title, date: day, time, startsAt, durationMinutes: duration, mode: m.mode,
        location: m.mode === "in_person" ? (m.site ? `Site, ${loc}` : m.client ? "Studio conference room" : "Studio design room") : null,
        clientAttending: m.client, agenda: `${m.title} for ${name}: progress since the last meeting, open decisions, next steps.`, status: "scheduled", createdById: lead.id,
        code: null, meetingTypeId: meetingTypeId[m.type], organiserId: lead.id, consultants: m.consultants || [], createdAt: at(createdOn, "12:00"),
        ...(held && m.type === "Consultant coordination" ? { expenseNote: `Consultant sitting fee ${inr(rint(20, 60) * 250)}, travel ${inr(rint(4, 15) * 100)}` }
          : held && m.expense && chance(0.6) ? { expenseNote: `${m.site ? "Site travel" : "Travel"} and refreshments ${inr(rint(6, 30) * 100)}` } : {}),
      });
      const invited = [lead, ...members.filter((p) => p.id !== lead.id && p.joined <= day).slice(0, rint(1, 3))];
      invited.forEach((u, ui) => P.meetingAttendees.push({ meetingId: id, userId: u.id, attended: held ? !(ui > 0 && chance(0.15)) : null, createdAt: at(createdOn, "12:00") }));
      log(lead.id, projectId, "meeting", id, "created", `Meeting "${m.title}" for ${name} set for ${day} ${time}`, at(createdOn, "12:00"));
      if (held) {
        const end = new Date(startsAt.getTime() + duration * 60000);
        const outcome = pick(MEETING_OUTCOMES);
        P.meetingUpdates.push({
          id, data: {
            status: "held", heldAt: end, heldById: lead.id, outcome, minutesNotes: `Discussed: ${m.title.toLowerCase()}. ${outcome} Owners and dates are in the action items.`,
            minutesStatus: "final", minutesFinalisedAt: new Date(end.getTime() + 3600000), minutesFinalisedById: lead.id, actualStartAt: startsAt, actualEndAt: end,
          },
        });
        log(lead.id, projectId, "meeting", id, "updated", m.client ? `Client discussion on ${name}: ${outcome}` : `Meeting "${m.title}" held for ${name}`, end);
        for (const u of invited.slice(1)) log(u.id, projectId, "meeting", id, "updated", `${u.name} attended "${m.title}" (${name})`, end);
        const owner = invited[invited.length - 1];
        const due = addDays(day, 7);
        const isDone = due < addDays(today, -3) || pr.kind !== "ongoing";
        P.actionItems.push({
          id: uuid(), firmId, projectId, meetingId: id, title: pick(["Share the revised plan with the client", "Update drawings with the agreed changes", "Send the BOQ to the client", "Collect consultant inputs"]),
          ownerKind: "staff", ownerId: owner.id, ownerName: null, dueDate: due, status: isDone ? "done" : "open",
          doneAt: isDone ? at(minDay(addDays(day, rint(2, 6)), minDay(lastWorkDay, yesterday)), "15:30") : null, doneById: isDone ? owner.id : null,
          createdById: lead.id, createdAt: end,
        });
        if (m.client && chance(0.5)) P.actionItems.push({ id: uuid(), firmId, projectId, meetingId: id, title: "Client to confirm the finishes", ownerKind: "client", ownerId: null, ownerName: null,
          dueDate: addDays(day, 10), status: isDone ? "done" : "open", doneAt: isDone ? at(minDay(addDays(day, rint(3, 9)), minDay(lastWorkDay, yesterday)), "16:00") : null,
          doneById: isDone ? lead.id : null, createdById: lead.id, createdAt: end });
      } else if (m.cancel) {
        const cancelledOn = maxDay(createdOn, addDays(day, -1));
        P.meetingUpdates.push({ id, data: { status: "cancelled", cancelledAt: at(cancelledOn, "17:00"), cancelledById: lead.id, cancelReason: "Client asked to postpone; a new date will be set after the bank meeting." } });
        log(lead.id, projectId, "meeting", id, "cancelled", `Meeting "${m.title}" for ${name} was cancelled`, at(cancelledOn, "17:00"));
      }
    }

    // Site visits: survey at the start, checks during approvals, tendering and site work, handover walkthrough
    const site = team.find((p) => p.role2 === "site");
    const vplan = [];
    vplan.push({ purpose: "Site measurement and survey", type: "Measurement & survey", day: upcoming ? officeDay(addDays(start, 3)) : officeDay(addDays(start, 5)), future: upcoming });
    if (reached("authority")) vplan.push({ purpose: "Site inspection for the permit drawings", type: "Site inspection", day: mid(idx("authority")) });
    if (reached("boq")) vplan.push({ purpose: "Contractor walkthrough for the tender", type: "Contractor coordination", day: mid(idx("boq")) });
    if (reached("execution")) {
      const i = idx("execution");
      const until = finished(i) ? actualStageEnd[i] : lastWorkDay;
      const span = daysBetween(stageStart[i], until);
      const count = Math.min(8, Math.max(1, Math.floor(span / 21)));
      const types = ["Site inspection", "Progress monitoring", "Material inspection", "Contractor coordination", "Quality check", "Client site meeting"];
      for (let v = 0; v < count; v++) {
        const type = types[(v + pr.n) % types.length];
        vplan.push({ purpose: `${type} visit ${v + 1}`, type, day: officeDay(addDays(stageStart[i], Math.round(((v + 0.5) * span) / count))), report: true });
      }
      if (isCurrent(i) && pr.kind !== "on_hold") {
        vplan.push({ purpose: "Weekly site inspection", type: "Site inspection", day: officeDay(addDays(today, rint(1, 9))), future: true });
        if (pr.n % 3 === 0) vplan.push({ purpose: "Concrete cube test witnessing", type: "Quality check", day: officeDay(addDays(today, -rint(2, 6))), pending: true });
        if (pr.n % 2 === 0) vplan.push({ purpose: "Slab reinforcement check", type: "Quality check", day: officeDay(addDays(today, -rint(12, 30))), cancel: true });
      }
    }
    if (finished(last) || isCurrent(last)) vplan.push({ purpose: "Final handover walkthrough", type: "Final handover", day: officeDay(minDay(addDays(stageStart[last], Math.round(dur[last] * 0.6)), lastWorkDay)), report: true });
    const visitDays = new Set();
    const heldVisits = [];
    for (const v of vplan) {
      if (!v.future && v.day > lastWorkDay) continue;
      if (v.pending && v.day >= today) continue;
      let day = v.day;
      while (visitDays.has(day)) day = officeDay(addDays(day, 1));
      if (!v.future && day > lastWorkDay) continue;
      if (v.cancel && day >= today) continue;
      visitDays.add(day);
      const time = pick(["09:30", "10:00", "10:30", "14:00", "15:00"]);
      const createdOn = minDay(maxDay(createdDay, addDays(day, -rint(2, 6))), yesterday);
      const id = uuid();
      const assignee = site && site.joined <= day ? site : lead;
      const startsAt = at(day, time);
      P.visits.push({
        id, firmId, projectId, purpose: v.purpose, date: day, time, startsAt, durationMinutes: 120, location: loc, clientAttending: v.type === "Client site meeting" || chance(0.2),
        agenda: `${v.purpose} on ${name}; check the work against the GFC drawings.`, status: "scheduled", createdById: lead.id,
        code: null, visitTypeId: visitTypeId[v.type], assigneeId: assignee.id, createdAt: at(createdOn, "11:00"),
      });
      const held = !v.future && !v.cancel && !v.pending;
      const attendees = assignee.id === lead.id ? [lead] : [assignee, ...(chance(0.5) ? [lead] : [])];
      attendees.forEach((u) => P.visitAttendees.push({ siteVisitId: id, userId: u.id, attended: held ? true : null, createdAt: at(createdOn, "11:00") }));
      log(lead.id, projectId, "site_visit", id, "created", `Site visit "${v.purpose}" on ${name} planned for ${day}`, at(createdOn, "11:00"));
      if (held) {
        const end = new Date(startsAt.getTime() + 120 * 60000);
        const obs = v.report ? `${pick(MOOD.work)} Follow-up: ${pick(MOOD.followUps)}` : v.type === "Measurement & survey"
          ? "Site measured and levels taken; existing trees and the drain on the east side noted. Follow-up: share the survey drawing with the team."
          : `Checked as planned; no major issues. Follow-up: ${pick(MOOD.followUps)}`;
        P.visitUpdates.push({ id, data: { status: "held", heldAt: end, heldById: assignee.id, observations: obs } });
        for (const u of attendees) log(u.id, projectId, "site_visit", id, "updated", `${u.name} visited the site of ${name}: ${v.purpose}`, end);
        heldVisits.push({ id, day, time, assignee, report: v.report });
      } else if (v.cancel) {
        P.visitUpdates.push({ id, data: { status: "cancelled", cancelledAt: at(addDays(day, -1), "18:00"), cancelledById: lead.id, cancelReason: "Heavy rain forecast; the contractor postponed the slab work." } });
        log(lead.id, projectId, "site_visit", id, "cancelled", `Site visit "${v.purpose}" on ${name} was cancelled`, at(addDays(day, -1), "18:00"));
      }
    }
    heldVisits.forEach((v, vi) => {
      if (!v.report) return;
      const next = heldVisits[vi + 1];
      const left = hhmm(Math.min(toMins(v.time) + rint(90, 180), 23 * 60));
      const hasIssue = vi % 3 === 1;
      const reportId = uuid();
      P.siteReports.push({
        id: reportId, firmId, projectId, siteVisitId: v.id, date: v.day, reportedById: v.assignee.id, weather: pick(MOOD.weather), workCompleted: pick(MOOD.work),
        mistakesOrIssues: hasIssue ? pick(MOOD.issues) : null, materialsReceived: pick(MOOD.materials), workersPresent: rint(6, 28), arrivedTime: v.time, leftTime: left,
        decisions: pick(MOOD.decisions), followUpPriority: hasIssue ? "high" : pick(["low", "medium"]), nextVisitDate: next ? next.day : null, createdAt: at(v.day, left),
      });
      log(v.assignee.id, projectId, "site_report", reportId, "created", `Site report for ${name} filed for ${v.day}`, at(v.day, left));
      if (hasIssue) {
        const resolved = daysBetween(v.day, today) > 14;
        const issueId = uuid();
        const title = pick(["Cover to reinforcement short", "Wall alignment off drawing", "Water logging near sump", "Uneven tile joints", "Opening size mismatch"]);
        P.siteIssues.push({
          id: issueId, firmId, projectId, raisedOnVisitId: v.id, title, description: pick(MOOD.issues), priority: pick(["high", "medium"]), status: resolved ? "resolved" : "open",
          assigneeId: v.assignee.id, dueDate: addDays(v.day, 7), raisedById: v.assignee.id, resolvedAt: resolved ? at(minDay(addDays(v.day, rint(3, 10)), yesterday), "16:00") : null,
          resolvedById: resolved ? v.assignee.id : null, resolutionNote: resolved ? "Contractor corrected it; checked on the next visit." : null, createdAt: at(v.day, left),
        });
        log(v.assignee.id, projectId, "site_issue", issueId, "raised", `Site issue on ${name}: ${title}`, at(v.day, left));
      }
    });

    // CRM: the won lead behind this project, with its quotation
    const leadId = uuid();
    const owner = pr.t === 0 ? admin : lead;
    const opened = addDays(createdDay, -rint(20, 60));
    const wonOn = addDays(createdDay, -1);
    const qNo = `QT-${start.slice(2, 4)}-${pnum(pr.n)}`;
    P.leads.push({
      id: leadId, firmId, name: client.name, company: client.company || "", phone: client.phone, email: client.email, projectType: catName, location: loc, expectedFee: fee,
      source: ["referral", "walk_in", "website", "social_media", "cold_call", "other"][pr.n % 6], stage: "won", ownerId: owner.id, followUpDate: null, followUpNote: "", lostReason: "",
      closedAt: at(wonOn, "17:00"), clientId: client.id, projectId, createdById: owner.id, createdAt: at(opened, "11:00"),
    });
    P.leadNotes.push({ id: uuid(), firmId, leadId, kind: "call", text: `First call with ${client.name}: wants a ${catName.toLowerCase()} project at ${loc}.`, createdById: owner.id, createdAt: at(opened, "11:10") });
    P.leadNotes.push({ id: uuid(), firmId, leadId, kind: "meeting", text: "Met at the studio; shared past work and discussed the scope.", createdById: owner.id, createdAt: at(addDays(opened, 7), "15:00") });
    P.leadNotes.push({ id: uuid(), firmId, leadId, kind: "message", text: `Quotation ${qNo} sent: design fee ${inr(firstFee)} on a stage-wise payment schedule.`, createdById: owner.id, createdAt: at(addDays(opened, 12), "18:00") });
    P.leadNotes.push({ id: uuid(), firmId, leadId, kind: "change", text: "Stage changed to Won", createdById: owner.id, createdAt: at(wonOn, "17:00") });
    log(owner.id, null, "lead", leadId, "created", `Lead ${client.name} was added`, at(opened, "11:00"));
    log(owner.id, null, "lead", leadId, "updated", `Lead ${client.name} was won (${name})`, at(wonOn, "17:00"));
  }

  // The pipeline: prospective clients at every stage, and a repeat enquiry from an existing client
  const PIPELINE = [
    [1, false, "R", "Tripunithura, Kochi", 1350000, "new", "website"],
    [2, false, "IN", "Panampilly Nagar, Kochi", 480000, "new", "social_media"],
    [3, true, "C", "Thrissur Round, Thrissur", 2200000, "contacted", "referral"],
    [4, false, "R", "Kottayam Town, Kottayam", 1150000, "contacted", "walk_in"],
    [5, true, "HC", "Perinthalmanna, Malappuram", 2600000, "contacted", "cold_call"],
    [6, true, "H", "Munnar, Idukki", 3400000, "proposal_sent", "referral"],
    [7, false, "RN", "Kannur Town, Kannur", 690000, "proposal_sent", "website"],
    [8, true, "ID", "Kanjikode, Palakkad", 2900000, "proposal_sent", "other"],
    [9, true, "C", "MG Road, Kochi", 1650000, "negotiation", "cold_call"],
    [10, false, "L", "Calicut Beach, Kozhikode", 520000, "negotiation", "social_media"],
    [11, false, "R", "Ponnani, Malappuram", 1050000, "lost", "walk_in", "Went with a contractor who offered design and build together"],
    [12, true, "I", "Kalpetta, Wayanad", 1450000, "lost", "referral", "Project postponed for a year; budget not approved"],
    [13, false, "R", "Kollam Town, Kollam", 1200000, "lost", "website", "Fee higher than the client's budget"],
    [14, true, "M", "Vyttila, Kochi", 3800000, "lost", "other", "Client chose an architect based in Bengaluru"],
  ];
  const ownerOf = (i) => (i % 4 === 0 ? admin : leads[i % 3]);
  PIPELINE.forEach(([no, co, cat, loc, fee, stage, source, lostReason], i) => {
    const id = uuid();
    const owner = ownerOf(i);
    const name = `Prospect ${pnum(no)}`;
    const opened = addDays(today, -rint(5, stage === "lost" ? 200 : 70));
    const closed = stage === "lost" ? minDay(addDays(opened, rint(15, 40)), yesterday) : null;
    P.leads.push({
      id, firmId, name, company: co ? `${name} Pvt Ltd` : "", phone: `+91 90000 ${String(40400 + no * 61).slice(-5)}`, email: `prospect${pnum(no)}@example.com`,
      projectType: CATEGORIES[cat], location: loc, expectedFee: fee, source, stage, ownerId: owner.id,
      followUpDate: stage === "lost" ? null : addDays(today, i % 4 === 0 ? -2 : rint(1, 12)),
      followUpNote: stage === "lost" ? "" : pick(["Call to check on site documents", "Send the revised fee proposal", "Fix a site visit date", "Share sample projects"]),
      lostReason: stage === "lost" ? lostReason : "", closedAt: closed ? at(closed, "17:30") : null, clientId: null, projectId: null, createdById: owner.id, createdAt: at(opened, "10:30"),
    });
    P.leadNotes.push({ id: uuid(), firmId, leadId: id, kind: "call", text: `Enquiry for a ${CATEGORIES[cat].toLowerCase()} project at ${loc}.`, createdById: owner.id, createdAt: at(opened, "10:40") });
    if (stage !== "new") P.leadNotes.push({ id: uuid(), firmId, leadId: id, kind: pick(["meeting", "message"]), text: pick(["Shared the portfolio and discussed scope.", "Client sent the plot sketch and photos.", "Visited the plot with the client."]), createdById: owner.id, createdAt: at(minDay(addDays(opened, 4), yesterday), "16:00") });
    if (["proposal_sent", "negotiation", "lost"].includes(stage)) P.leadNotes.push({ id: uuid(), firmId, leadId: id, kind: "message", text: `Quotation QT-P${pnum(no)} sent for ${inr(fee)}.`, createdById: owner.id, createdAt: at(minDay(addDays(opened, 6), yesterday), "18:00") });
    if (stage === "negotiation") P.leadNotes.push({ id: uuid(), firmId, leadId: id, kind: "meeting", text: "Client asked for a 10% discount; discussing a reduced scope instead.", createdById: owner.id, createdAt: at(minDay(addDays(opened, 9), yesterday), "15:30") });
    if (stage === "lost") P.leadNotes.push({ id: uuid(), firmId, leadId: id, kind: "change", text: "Stage changed to Lost", createdById: owner.id, createdAt: at(closed, "17:30") });
    log(owner.id, null, "lead", id, "created", `Lead ${name} was added`, at(opened, "10:30"));
    if (stage === "lost") log(owner.id, null, "lead", id, "updated", `Lead ${name} was lost: ${lostReason}`, at(closed, "17:30"));
  });
  {
    const c9 = P.clients.find((c) => c.name === "Client 09");
    const id = uuid();
    const opened = addDays(today, -rint(10, 25));
    P.leads.push({
      id, firmId, name: c9.name, company: c9.company || "", phone: c9.phone, email: c9.email, projectType: "Interior", location: "Ottapalam, Palakkad", expectedFee: 450000,
      source: "referral", stage: "proposal_sent", ownerId: leads[1].id, followUpDate: addDays(today, 4), followUpNote: "Call about the interior proposal", lostReason: "",
      closedAt: null, clientId: c9.id, projectId: null, createdById: leads[1].id, createdAt: at(opened, "11:30"),
    });
    P.leadNotes.push({ id: uuid(), firmId, leadId: id, kind: "call", text: "Existing client (Project 09) wants interiors for the same house.", createdById: leads[1].id, createdAt: at(opened, "11:40") });
    P.leadNotes.push({ id: uuid(), firmId, leadId: id, kind: "message", text: `Quotation QT-${today.slice(2, 4)}-R09 sent for ${inr(450000)}.`, createdById: leads[1].id, createdAt: at(minDay(addDays(opened, 5), yesterday), "17:00") });
    log(leads[1].id, null, "lead", id, "created", "Lead Client 09 (repeat client) was added", at(opened, "11:30"));
  }

  // Invoices and receipts, numbered in date order. pay profile: paid | partial (last invoice 60% paid) | unpaid | overdue (last ones unpaid)
  const seller = env.seller;
  const gstRate = seller.gstin ? env.gstRate : 0;
  const prefix = env.invoicePrefix;
  const invSeq = {};
  const rcSeq = {};
  invoiceQueue.sort((a, b) => (a.invDay < b.invDay ? -1 : a.invDay > b.invDay ? 1 : a.pr.n - b.pr.n));
  const issuedOf = {};
  for (const q of invoiceQueue) if (!q.draft) (issuedOf[q.projectId] ||= []).push(q.milestoneId);
  const receiptQueue = [];
  for (const q of invoiceQueue) {
    const id = uuid();
    const extras = [];
    if (/authority/i.test(q.desc) && chance(0.7)) extras.push([`Authority fees paid on the client's behalf (reimbursable)`, rint(8, 25) * 1000]);
    if (/coordination|execution|works/i.test(q.desc) && chance(0.5)) extras.push([`Structural consultant fee (pass-through)`, rint(15, 60) * 1000]);
    if (chance(0.25)) extras.push([pick([`Reimbursable: site travel and conveyance`, `Reimbursable: printing and drawing sets`, `Reimbursable: model and render charges`]), rint(15, 90) * 100]);
    const taxable = money(q.amount + extras.reduce((a, [, v]) => a + v, 0));
    const local = KERALA === seller.stateCode || !seller.stateCode;
    const tax = (r) => Math.round(Math.round(taxable * 100) * Math.round(r * 1000) / 100000) / 100;
    const cgst = local ? tax(gstRate / 2) : 0;
    const sgst = cgst;
    const igst = local ? 0 : tax(gstRate);
    const total = money(taxable + cgst + sgst + igst);
    const dueDate = addDays(q.invDay, env.dueDays);
    P.invoices.push({
      id, firmId, projectId: q.projectId, clientId: q.client.id, status: "draft", invoiceDate: q.invDay, dueDate, buyerName: q.client.company || q.client.name,
      buyerAddress: q.client.address, buyerGstin: "", buyerState: KERALA, taxable: 0, gstRate: 0, cgst: 0, sgst: 0, igst: 0, total: 0, notes: `${q.name}: ${q.desc}`,
      createdById: admin.id, createdAt: at(q.invDay, "11:00"),
    });
    P.invoiceLines.push({ id: uuid(), firmId, invoiceId: id, milestoneId: q.milestoneId, order: 1, description: `${q.name}: ${q.desc}`, amount: money(q.amount) });
    extras.forEach(([desc, amt], k) => P.invoiceLines.push({ id: uuid(), firmId, invoiceId: id, milestoneId: null, order: k + 2, description: desc, amount: amt }));
    if (q.draft) { P.invoiceUpdates.push({ id, data: { taxable, gstRate, cgst, sgst, igst, total } }); continue; }
    const fy = financialYear(q.invDay);
    const seq = (invSeq[fy] = (invSeq[fy] || 0) + 1);
    const number = docNumber(prefix, fy, seq);
    P.invoiceUpdates.push({ id, data: { status: "issued", number, financialYear: fy, sequence: seq, seller, issuedAt: at(q.invDay, "11:30"), issuedById: admin.id, taxable, gstRate, cgst, sgst, igst, total } });
    log(admin.id, q.projectId, "invoice", id, "created", `Invoice ${number} for ${inr(total)} issued on ${q.name}`, at(q.invDay, "11:30"));
    const list = issuedOf[q.projectId];
    const pos = list.indexOf(q.milestoneId);
    const fromEnd = list.length - 1 - pos;
    let share = 1;
    if (q.pr.kind !== "completed") {
      if (q.pr.pay === "partial" && fromEnd === 0) share = 0.6;
      if (q.pr.pay === "unpaid" && (fromEnd === 0 || (fromEnd === 1 && list.length > 3))) share = 0;
      if (q.pr.pay === "overdue" && fromEnd === 0) share = 0;
    }
    if (!share) continue;
    const paidOn = q.pr.pay === "overdue" || q.pr.pay === "partial" ? minDay(addDays(q.invDay, rint(10, 30)), yesterday) : minDay(addDays(q.invDay, rint(3, 24)), yesterday);
    if (paidOn < q.invDay) continue;
    receiptQueue.push({ invoiceId: id, q, total, taxable, paidOn, share, number });
  }
  receiptQueue.sort((a, b) => (a.paidOn < b.paidOn ? -1 : a.paidOn > b.paidOn ? 1 : 0));
  for (const r of receiptQueue) {
    const fy = financialYear(r.paidOn);
    const seq = (rcSeq[fy] = (rcSeq[fy] || 0) + 1);
    const id = uuid();
    const full = r.share === 1;
    const withTds = full && !!r.q.client.company && r.taxable >= 30000;
    const tds = withTds ? money(r.taxable * 0.1) : 0;
    const amount = full ? money(r.total - tds) : money(r.total * r.share);
    const number = docNumber("RC", fy, seq);
    P.receipts.push({
      id, firmId, projectId: r.q.projectId, clientId: r.q.client.id, status: "issued", number, financialYear: fy, sequence: seq, receivedOn: r.paidOn,
      payerName: r.q.client.company || r.q.client.name, amount, tds, method: ["bank", "upi", "bank", "cheque"][seq % 4], reference: `TXN${String(100000 + seq * 37 + fy).slice(-6)}`,
      note: full ? "" : `Part payment against ${r.number}; balance promised next month.`, seller, tdsCertificate: withTds && seq % 2 === 0, createdById: admin.id, createdAt: at(r.paidOn, "15:00"),
    });
    P.allocations.push({ id: uuid(), firmId, receiptId: id, invoiceId: r.invoiceId, amount: money(amount + tds), createdById: admin.id, createdAt: at(r.paidOn, "15:00") });
    log(admin.id, r.q.projectId, "receipt", id, "created", `Payment ${number} of ${inr(amount)} received on ${r.q.name}${full ? "" : " (part payment)"}`, at(r.paidOn, "15:00"));
  }

  // Leave: several requests a year per person on different dates; approved and pending days stay within 15 a year
  const TYPES = ["annual", "casual", "sick", "annual", "casual", "unpaid", "sick"];
  const leaveDays = new Map();
  const reviewerOf = (p) => (p.role === "team_lead" ? admin : leads[p.team]);
  const lastYear = Number(addDays(today, 40).slice(0, 4));
  people.forEach((p, pi) => {
    const set = new Set();
    leaveDays.set(p.id, set);
    const ranges = [];
    for (let y = Number(p.joined.slice(0, 4)); y <= lastYear; y++) {
      const from = maxDay(`${y}-01-02`, addDays(p.joined, 21));
      const to = minDay(`${y}-12-31`, addDays(today, 40));
      const span = daysBetween(from, to);
      if (span < 20) continue;
      const budget = Math.max(2, Math.min(LEAVE_CAP_PER_YEAR, Math.round((LEAVE_CAP_PER_YEAR * span) / 365) - rint(0, 4)));
      let used = 0; let made = 0; let tries = 0; let rejected = 0;
      while (made < 6 && tries < 80 && used < budget) {
        tries += 1;
        const type = TYPES[(pi + made + tries) % TYPES.length];
        const s = officeDay(addDays(from, rint(0, span)));
        if (s > to || !isWorkingDay(s)) continue;
        const len = type === "sick" ? rint(1, 2) : type === "annual" ? rint(2, 4) : type === "unpaid" ? rint(1, 3) : 1;
        let e = s; let counted = 1;
        while (counted < len) { e = addDays(e, 1); if (isWorkingDay(e)) counted += 1; }
        if (ranges.some((r) => !(e < r[0] || s > r[1]))) continue;
        let days = 0; for (let d = s; d <= e; d = addDays(d, 1)) if (isWorkingDay(d)) days += 1;
        if (!days) continue;
        let status = s > today ? (chance(0.6) ? "pending" : "approved") : (type !== "sick" && rejected === 0 && chance(0.25) ? "rejected" : "approved");
        if (status !== "rejected" && used + days > budget) continue;
        const requestedOn = maxDay(minDay(addDays(s, type === "sick" ? 0 : -rint(3, 20)), yesterday), p.joined);
        const reviewer = reviewerOf(p);
        const reviewedOn = minDay(maxDay(requestedOn, addDays(requestedOn, 1)), yesterday);
        ranges.push([s, e]);
        made += 1;
        if (status === "rejected") rejected += 1; else used += days;
        const row = {
          id: uuid(), firmId, userId: p.id, type, startDate: s, endDate: e, days, reason: pick(LEAVE_REASONS[type]), status,
          reviewedById: status === "pending" ? null : reviewer.id, reviewedAt: status === "pending" ? null : at(maxDay(reviewedOn, requestedOn), "12:30"),
          rejectionNote: status === "rejected" ? "Project submission due that week; please pick another date." : null, createdAt: at(requestedOn, "09:45"),
        };
        P.leaves.push(row);
        log(p.id, null, "leave", row.id, "requested", `${p.name} applied for ${type} leave, ${s} to ${e}`, at(requestedOn, "09:45"));
        if (status !== "pending") log(reviewer.id, null, "leave", row.id, status, `${reviewer.name} ${status} ${p.name}'s leave (${s} to ${e})`, row.reviewedAt);
        if (status === "approved") for (let d = s; d <= e; d = addDays(d, 1)) set.add(d);
      }
    }
  });

  // Attendance: every working day from the joining day up to today. Each person has their own habits.
  const officeStart = firm.officeStartTime || "09:15";
  const grace = firm.lateGraceMinutes || 0;
  const startM = toMins(officeStart);
  people.forEach((p, pi) => {
    const absentP = 0.01 + (pi % 5) * 0.01;
    const lateP = [0.04, 0.22, 0.1, 0.15, 0.06][pi % 5];
    const halfP = [0.01, 0.03, 0.02, 0.04, 0.015][(pi + 2) % 5];
    const missP = [0, 0.01, 0.005, 0.015, 0.008][(pi + 1) % 5];
    for (let d = p.joined; d <= today; d = addDays(d, 1)) {
      if (!isWorkingDay(d)) continue;
      if (leaveDays.get(p.id).has(d)) continue;
      if (d !== today && chance(absentP)) continue; // absent, no check-in
      const isToday = d === today;
      let inM = startM - rint(2, 30); // usually a little early; late only on their late days
      if (chance(lateP)) inM = startM + grace + rint(3, 45);
      inM = Math.max(8 * 60, inM);
      if (isToday && nowMinutes < inM + 15) continue; // not in yet
      const lunchOut = 13 * 60 + rint(0, 20);
      const lunchIn = lunchOut + rint(30, 50);
      let outM = 18 * 60 + rint(-20, 70);
      if (chance(0.03)) outM = Math.max(outM, 20 * 60 + rint(0, 40)); // a late evening
      const checkIn = at(d, hhmm(inM));
      const late = inM > startM + grace;
      const lateFields = { lateStatus: late ? "late" : "on_time", lateMinutes: late ? inM - startM : 0, lateReason: null, lateOfficeStartTime: officeStart, lateGraceMinutesApplied: grace };
      const sessionId = uuid();
      if (isToday && nowMinutes < outM) {
        const intervals = [];
        if (nowMinutes > lunchIn) {
          intervals.push({ id: uuid(), sessionId, intervalIndex: 1, checkInTime: checkIn, checkOutTime: at(d, hhmm(lunchOut)), durationMinutes: lunchOut - inM, status: "completed", createdAt: checkIn });
          intervals.push({ id: uuid(), sessionId, intervalIndex: 2, checkInTime: at(d, hhmm(lunchIn)), checkOutTime: null, durationMinutes: null, status: "active", createdAt: at(d, hhmm(lunchIn)) });
        } else {
          intervals.push({ id: uuid(), sessionId, intervalIndex: 1, checkInTime: checkIn, checkOutTime: null, durationMinutes: null, status: "active", createdAt: checkIn });
        }
        const workedSoFar = intervals.filter((x) => x.status === "completed").reduce((a, x) => a + x.durationMinutes, 0);
        P.sessions.push({ id: sessionId, firmId, userId: p.id, date: d, checkInTime: checkIn, checkOutTime: null, status: "working", totalWorkMinutes: workedSoFar, totalBreakMinutes: 0, totalElapsedMinutes: nowMinutes - inM, ...lateFields, createdAt: checkIn });
        P.intervals.push(...intervals);
        continue;
      }
      if (!isToday && chance(missP)) {
        // Forgot to check out: the app closes such a day as a missed checkout for review
        P.sessions.push({ id: sessionId, firmId, userId: p.id, date: d, checkInTime: checkIn, checkOutTime: null, status: "missed_checkout", totalWorkMinutes: 0, totalBreakMinutes: 0, totalElapsedMinutes: 0,
          isFlagged: true, flaggedReason: "UNCLOSED_PAST_SESSION", ...lateFields, createdAt: checkIn });
        P.intervals.push({ id: uuid(), sessionId, intervalIndex: 1, checkInTime: checkIn, checkOutTime: null, durationMinutes: null, status: "abandoned", createdAt: checkIn });
        continue;
      }
      if (!isToday && chance(halfP)) {
        // Half day: one block of about four hours
        const outH = inM + rint(225, 260);
        P.sessions.push({ id: sessionId, firmId, userId: p.id, date: d, checkInTime: checkIn, checkOutTime: at(d, hhmm(outH)), status: "checked_out", totalWorkMinutes: outH - inM, totalBreakMinutes: 0, totalElapsedMinutes: outH - inM, ...lateFields, createdAt: checkIn });
        P.intervals.push({ id: uuid(), sessionId, intervalIndex: 1, checkInTime: checkIn, checkOutTime: at(d, hhmm(outH)), durationMinutes: outH - inM, status: "completed", createdAt: checkIn });
        continue;
      }
      const morning = lunchOut - inM;
      const afternoon = outM - lunchIn;
      P.sessions.push({ id: sessionId, firmId, userId: p.id, date: d, checkInTime: checkIn, checkOutTime: at(d, hhmm(outM)), status: "checked_out", totalWorkMinutes: morning + afternoon, totalBreakMinutes: 0, totalElapsedMinutes: outM - inM, ...lateFields, createdAt: checkIn });
      P.intervals.push({ id: uuid(), sessionId, intervalIndex: 1, checkInTime: checkIn, checkOutTime: at(d, hhmm(lunchOut)), durationMinutes: morning, status: "completed", createdAt: checkIn });
      P.intervals.push({ id: uuid(), sessionId, intervalIndex: 2, checkInTime: at(d, hhmm(lunchIn)), checkOutTime: at(d, hhmm(outM)), durationMinutes: afternoon, status: "completed", createdAt: at(d, hhmm(lunchIn)) });
    }
  });

  // Nothing is stamped later than the moment the script runs (today's planned work happens at fixed hours)
  const nowTs = at(today, hhmm(Math.min(nowMinutes, 23 * 60 + 59)));
  const cap = (dt) => (dt && dt > nowTs ? new Date(nowTs.getTime() - 60000) : dt);
  for (const l of P.logs) l.createdAt = cap(l.createdAt);
  for (const i of P.invoices) i.createdAt = cap(i.createdAt);
  for (const u of P.invoiceUpdates) if (u.data.issuedAt) u.data.issuedAt = cap(u.data.issuedAt);
  for (const r of P.receipts) if (r.createdAt) r.createdAt = cap(r.createdAt);

  // Numbers the app gives on create: projects, meetings and site visits in creation order, per year
  const numberRows = (rows, prefixCode, digits) => {
    const seq = {};
    [...rows].sort((a, b) => a.createdAt - b.createdAt).forEach((r) => {
      const y = r.createdAt.toISOString().slice(0, 4);
      seq[y] = (seq[y] || 0) + 1;
      r.code = `${prefixCode}-${y}-${String(seq[y]).padStart(digits, "0")}`;
    });
  };
  numberRows(P.projects, "ARC", 3);
  numberRows(P.meetings, "MT", 3);
  numberRows(P.visits, "SV", 3);

  void byLogin;
  return { P, people };
}

// ─── Checks on the plan, before anything is written ──────────────────────────────────────────────────────────────────────
function checkPlan(P, today, firmId) {
  const problems = [];
  const day = (dt) => dt.toISOString().slice(0, 10);
  const dayRe = /^\d{4}-\d{2}-\d{2}$/; const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
  const people = P.people;
  if (people.length !== 15) problems.push("not 15 people");
  if (new Set(people.map((p) => p.email)).size !== 15) problems.push("logins are not 15 distinct values");
  if (people.some((p) => !/^(tl|staff)\d{2}@123$/.test(p.email))) problems.push("login format");
  if (new Set(people.map((p) => p.name)).size !== 15) problems.push("names are not distinct");
  if (new Set(people.map((p) => p.joined)).size !== 15) problems.push("joining dates are not distinct");
  if (people.filter((p) => p.role === "team_lead").length !== 3) problems.push("not 3 team leads");
  for (let t = 0; t < 3; t++) if (people.filter((p) => p.team === t && p.role === "staff").length !== 4) problems.push(`team ${t + 1} does not have 4 staff`);
  if (people.some((p) => p.joined > today)) problems.push("someone joins after today");

  // Every row of the plan belongs to this firm
  for (const [key, rows] of Object.entries(P)) {
    if (!Array.isArray(rows)) continue;
    for (const r of rows) if (r && typeof r === "object" && "firmId" in r && r.firmId !== firmId) { problems.push(`${key}: a row for another firm`); break; }
  }
  for (const u of P.profileUpserts) if (u.create.firmId !== firmId) problems.push("profile for another firm");
  const ids = (rows) => new Set(rows.map((r) => r.id));
  const projectIds = ids(P.projects); const taskIds = ids(P.tasks); const meetingIds = ids(P.meetings); const visitIds = ids(P.visits); const sessionIds = ids(P.sessions);
  const userIds = new Set(people.map((p) => p.id));
  for (const r of [...P.projectStaff, ...P.stages]) if (!projectIds.has(r.projectId)) problems.push("team or stage row of an unknown project");
  for (const r of P.subtasks) if (!taskIds.has(r.taskId)) problems.push("subtask of an unknown task");
  for (const r of P.meetingAttendees) if (!meetingIds.has(r.meetingId)) problems.push("attendee of an unknown meeting");
  for (const r of P.visitAttendees) if (!visitIds.has(r.siteVisitId)) problems.push("attendee of an unknown visit");
  for (const r of P.intervals) if (!sessionIds.has(r.sessionId)) problems.push("check-in of an unknown day");
  for (const r of P.sessions) if (!userIds.has(r.userId)) problems.push("attendance for someone outside the demo team");

  // Projects
  if (P.projects.length !== 24) problems.push("not 24 projects");
  const names = P.projects.map((p) => p.name).sort();
  if (names.join() !== Array.from({ length: 24 }, (_, i) => `Project ${pad2(i + 1)}`).join()) problems.push("project names are not Project 01 to Project 24");
  if (new Set(P.projects.map((p) => day(p.startDate))).size !== 24) problems.push("project start dates are not distinct");
  if (new Set(P.projects.map((p) => p.code)).size !== 24) problems.push("project codes repeat");
  if (new Set(P.projects.map((p) => p.categoryId)).size < 8) problems.push("fewer than 8 categories");
  const joinedOf = Object.fromEntries(people.map((p) => [p.id, p.joined]));
  for (const p of P.projects) if (day(p.startDate) < joinedOf[p.teamLeadId]) problems.push(`${p.name} starts before its team lead joined`);
  for (const ps of P.projectStaff) if (day(ps.assignedAt) < joinedOf[ps.userId]) problems.push("added to a project before joining");
  for (const t of P.tasks) if (t.status !== "future" && t.assigneeId && day(t.startDate) < joinedOf[t.assigneeId] && t.status === "completed") problems.push(`${t.title} done before the assignee joined`);
  const kinds = new Set(P.projectInfo.map((x) => x.kind));
  for (const k of ["completed", "ongoing", "delayed", "new", "on_hold", "upcoming"]) if (!kinds.has(k)) problems.push(`no ${k} project`);

  // Tasks: one open task per project (the app's sequence rule), nothing finished in the future
  const openBy = {};
  for (const t of P.tasks) if (!["completed", "cancelled", "future"].includes(t.status)) openBy[t.projectId] = (openBy[t.projectId] || 0) + 1;
  for (const p of P.projects) {
    const done = P.completeLater.includes(p.id);
    if (done && openBy[p.id]) problems.push(`${p.name} is completed but has open tasks`);
    if (!done && openBy[p.id] !== 1) problems.push(`${p.name} has ${openBy[p.id] || 0} open tasks`);
  }
  for (const t of P.tasks) if (t.completedAt && day(t.completedAt) > today) problems.push("task completed in the future");
  for (const s of ["completed", "in_progress", "active", "future", "submitted_for_review", "revision_requested"]) if (!P.tasks.some((t) => t.status === s)) problems.push(`no task with status ${s}`);
  if (!P.tasks.some((t) => t.isBlocked)) problems.push("no blocked task");
  if (!P.tasks.some((t) => t.status !== "completed" && t.status !== "future" && t.dueDate && day(t.dueDate) < today)) problems.push("no overdue task");

  // Meetings and visits
  for (const m of P.meetings) if (!dayRe.test(m.date) || !timeRe.test(m.time) || !/^MT-\d{4}-\d{3,}$/.test(m.code)) problems.push(`meeting ${m.code} date/time/code`);
  for (const v of P.visits) if (!dayRe.test(v.date) || !timeRe.test(v.time) || !/^SV-\d{4}-\d{3,}$/.test(v.code)) problems.push(`visit ${v.code} date/time/code`);
  if (new Set(P.meetings.map((m) => m.code)).size !== P.meetings.length) problems.push("meeting codes repeat");
  if (new Set(P.visits.map((m) => m.code)).size !== P.visits.length) problems.push("visit codes repeat");
  for (const u of [...P.meetingUpdates, ...P.visitUpdates]) if (u.data.status === "cancelled" && u.data.cancelReason.replace(/\s/g, "").length < 10) problems.push("cancel reason too short");
  const meetingDay = Object.fromEntries(P.meetings.map((m) => [m.id, m.date]));
  const visitDay = Object.fromEntries(P.visits.map((v) => [v.id, v.date]));
  for (const a of P.meetingAttendees) if (joinedOf[a.userId] > meetingDay[a.meetingId]) problems.push("meeting attendee had not joined");
  for (const a of P.visitAttendees) if (joinedOf[a.userId] > visitDay[a.siteVisitId]) problems.push("visit attendee had not joined");
  for (const u of P.meetingUpdates) if (u.data.status === "held" && meetingDay[u.id] > today) problems.push("meeting held in the future");
  for (const u of P.visitUpdates) if (u.data.status === "held" && visitDay[u.id] > today) problems.push("visit held in the future");
  for (const r of P.siteReports) if (r.leftTime <= r.arrivedTime) problems.push(`site report ${r.date} times`);
  for (const a of P.actionItems) {
    if (a.ownerKind === "staff" && (!a.ownerId || a.ownerName)) problems.push("staff action item owner");
    if (a.ownerKind === "client" && (a.ownerId || a.ownerName)) problems.push("client action item owner");
    if (a.status === "done" && (!a.doneAt || !a.doneById)) problems.push("action item done without who and when");
  }

  // Leave: no overlaps, within 15 days a year (approved and pending), every status present, after joining
  const byUser = {};
  for (const l of P.leaves) (byUser[l.userId] ||= []).push(l);
  for (const [uid, list] of Object.entries(byUser)) {
    list.sort((a, b) => (a.startDate < b.startDate ? -1 : 1));
    for (let i = 1; i < list.length; i++) if (list[i].startDate <= list[i - 1].endDate) problems.push("overlapping leave");
    const perYear = {};
    for (const l of list) {
      if (l.startDate < joinedOf[uid]) problems.push("leave before joining");
      if (l.status === "approved" || l.status === "pending") perYear[l.startDate.slice(0, 4)] = (perYear[l.startDate.slice(0, 4)] || 0) + l.days;
    }
    for (const [y, n] of Object.entries(perYear)) if (n > LEAVE_CAP_PER_YEAR) problems.push(`more than ${LEAVE_CAP_PER_YEAR} leave days in ${y}`);
  }
  for (const s of ["approved", "pending", "rejected"]) if (!P.leaves.some((l) => l.status === s)) problems.push(`no ${s} leave`);
  if (Object.keys(byUser).length !== 15) problems.push("someone has no leave");

  // Attendance
  const sessKeys = new Set();
  for (const s of P.sessions) {
    const k = `${s.userId}|${s.date}`;
    if (sessKeys.has(k)) problems.push(`two sessions ${k}`);
    sessKeys.add(k);
    if (s.date > today) problems.push("attendance in the future");
    if (s.date < joinedOf[s.userId]) problems.push("attendance before joining");
    if (s.lateStatus === "late" && !(s.lateMinutes >= 1)) problems.push("late minutes");
  }
  for (const s of ["checked_out", "missed_checkout"]) if (!P.sessions.some((x) => x.status === s)) problems.push(`no attendance day with status ${s}`);

  // Money: milestones add up to the fee, fee history ends at the fee, receipts never exceed the invoice
  const feeOf = Object.fromEntries(P.projects.map((p) => [p.id, p.feeAgreed]));
  const msSum = {};
  for (const m of P.milestones) msSum[m.projectId] = (msSum[m.projectId] || 0) + m.amount;
  for (const [pid, sum] of Object.entries(msSum)) if (Math.abs(sum - feeOf[pid]) > 0.001) problems.push("payment schedule does not add up to the fee");
  const lastFee = {};
  for (const c of [...P.feeChanges].sort((a, b) => a.createdAt - b.createdAt)) lastFee[c.projectId] = c.newFee;
  for (const p of P.projects) if (lastFee[p.id] !== p.feeAgreed) problems.push(`${p.name} fee history does not end at the fee`);
  for (const r of P.receipts) if (!(r.amount > 0)) problems.push("empty receipt");
  const inv = new Map(P.invoiceUpdates.map((u) => [u.id, u.data]));
  for (const [, d] of inv) if (Math.abs(money(d.taxable + d.cgst + d.sgst + d.igst) - d.total) > 0.001) problems.push("invoice total does not add up");
  const lineSum = new Map();
  for (const l of P.invoiceLines) lineSum.set(l.invoiceId, money((lineSum.get(l.invoiceId) || 0) + l.amount));
  for (const [id, d] of inv) if (Math.abs((lineSum.get(id) || 0) - d.taxable) > 0.001) problems.push("invoice lines do not add up to the taxable amount");
  if (!P.invoiceLines.some((l) => !l.milestoneId)) problems.push("no expense or consultant lines on any invoice");
  for (const l of P.invoiceLines) if (l.milestoneId && P.invoiceLines.some((o) => o !== l && o.milestoneId === l.milestoneId)) problems.push("a milestone is billed twice");
  const paid = {};
  const rcAmt = Object.fromEntries(P.receipts.map((r) => [r.id, money(r.amount + r.tds)]));
  const rcAlloc = {};
  for (const a of P.allocations) { paid[a.invoiceId] = money((paid[a.invoiceId] || 0) + a.amount); rcAlloc[a.receiptId] = money((rcAlloc[a.receiptId] || 0) + a.amount); }
  for (const [id, amt] of Object.entries(paid)) { const d = inv.get(id); if (!d || d.status !== "issued" || amt > d.total + 0.001) problems.push("receipt more than the invoice, or against a draft"); }
  for (const [id, amt] of Object.entries(rcAlloc)) if (Math.abs(amt - rcAmt[id]) > 0.001) problems.push("receipt not fully allocated");
  const issued = P.invoiceUpdates.filter((u) => u.data.status === "issued");
  const settled = issued.filter((u) => Math.abs((paid[u.id] || 0) - u.data.total) < 0.01).length;
  const part = issued.filter((u) => paid[u.id] && Math.abs(paid[u.id] - u.data.total) >= 0.01).length;
  const unpaidInv = issued.filter((u) => !paid[u.id]);
  if (!settled || !part || !unpaidInv.length) problems.push("invoices are not a mix of paid, part paid and unpaid");
  const invDue = Object.fromEntries(P.invoices.map((i) => [i.id, i.dueDate]));
  if (!unpaidInv.some((u) => invDue[u.id] < today)) problems.push("no overdue invoice");
  if (!P.invoiceUpdates.some((u) => !u.data.status)) problems.push("no draft invoice");

  // CRM
  for (const l of P.leads) {
    if (l.stage === "won" && (!l.closedAt || l.followUpDate)) problems.push("won lead");
    if (l.stage === "lost" && (!l.closedAt || !l.lostReason.trim() || l.followUpDate || l.projectId)) problems.push("lost lead");
    if (!["won", "lost"].includes(l.stage) && (l.closedAt || l.projectId || l.lostReason)) problems.push("open lead");
  }
  for (const s of ["new", "contacted", "proposal_sent", "negotiation", "won", "lost"]) if (!P.leads.some((l) => l.stage === s)) problems.push(`no ${s} lead`);
  const wonFor = {};
  for (const l of P.leads) if (l.projectId) wonFor[l.projectId] = (wonFor[l.projectId] || 0) + 1;
  for (const p of P.projects) if (wonFor[p.id] !== 1) problems.push(`${p.name} does not have exactly one won lead`);

  // Activity log: nothing in the future, nothing repeated word for word at the same moment
  const seen = new Set();
  for (const l of P.logs) {
    if (day(l.createdAt) > today) problems.push(`activity in the future: ${l.description}`);
    const k = `${l.entityId}|${l.action}|${l.description}|${l.createdAt.toISOString()}`;
    if (seen.has(k)) problems.push(`repeated activity: ${l.description}`);
    seen.add(k);
  }
  return [...new Set(problems)];
}

function summary(P, today) {
  const count = (arr, f) => arr.reduce((m, x) => { const k = f(x); m[k] = (m[k] || 0) + 1; return m; }, {});
  const issued = P.invoiceUpdates.filter((u) => u.data.status === "issued");
  const paid = {};
  for (const a of P.allocations) paid[a.invoiceId] = money((paid[a.invoiceId] || 0) + a.amount);
  const due = Object.fromEntries(P.invoices.map((i) => [i.id, i.dueDate]));
  const billed = money(issued.reduce((a, u) => a + u.data.total, 0));
  const settled = money(Object.values(paid).reduce((a, b) => a + b, 0));
  const overdue = money(issued.filter((u) => due[u.id] < today).reduce((a, u) => a + u.data.total - (paid[u.id] || 0), 0));
  return {
    people: P.people.length, newLogins: P.users.length, updatedLogins: P.userUpdates.length,
    projects: P.projects.length, projectKinds: count(P.projectInfo, (x) => x.kind), categories: new Set(P.projectInfo.map((x) => x.cat)).size,
    stages: P.stages.length, tasks: P.tasks.length, taskStatus: count(P.tasks, (t) => (t.isBlocked ? "blocked" : t.status)), subtasks: P.subtasks.length, comments: P.comments.length,
    meetings: P.meetings.length, meetingStatus: count(P.meetings, (m) => (P.meetingUpdates.find((u) => u.id === m.id) || { data: { status: m.date > today ? "upcoming" : "scheduled" } }).data.status),
    siteVisits: P.visits.length, siteReports: P.siteReports.length, siteIssues: P.siteIssues.length, actionItems: P.actionItems.length,
    clients: P.clients.length, leads: P.leads.length, leadStages: count(P.leads, (l) => l.stage), paymentMilestones: P.milestones.length,
    invoices: P.invoices.length, issuedInvoices: issued.length, receipts: P.receipts.length,
    billed: inr(billed), received: inr(settled), outstanding: inr(billed - settled), overdue: inr(overdue),
    leaves: P.leaves.length, leaveStatus: count(P.leaves, (l) => l.status), holidaysAdded: P.holidays.length,
    attendanceDays: P.sessions.length, attendanceStatus: count(P.sessions, (s) => (s.status === "checked_out" && P.intervals.filter((x) => x.sessionId === s.id).length === 1 ? "half_day" : s.status)),
    lateDays: P.sessions.filter((s) => s.lateStatus === "late").length, activityLogs: P.logs.length,
  };
}

// ─── The reset: what goes, in an order the foreign keys allow (same order as the app's own firm delete) ─────────────────
// scope "firm": WHERE firmId = DUMMY 1. "demo": also only the 15 demo people. "segments": time per task on DUMMY 1's attendance days.
// Rows without a firm column (stages, project team, subtasks, reviews, attendees, check-ins, breaks) go with their parent row.
const RESET_STEPS = [
  ["TaskWorkSessionAdjustment", "firm"], ["TaskWorkSessionDeclaration", "firm"], ["TaskWorkSession", "firm"],
  ["MeetingActionItemReview", "firm"], ["MeetingActionItem", "firm"], ["MeetingMinutesRevision", "firm"], ["MeetingScheduleChange", "firm"],
  ["SiteIssueCheck", "firm"], ["SiteIssue", "firm"], ["SiteReport", "firm"], ["SiteVisitScheduleChange", "firm"], ["SiteVisit", "firm"], ["Meeting", "firm"],
  ["TaskAssignmentOverride", "firm"], ["TaskRevision", "firm"], ["TaskClientRevisionEvent", "firm"], ["TaskClientRevision", "firm"], ["TaskComment", "firm"],
  ["TaskTimeSegment", "segments"], ["Task", "firm"], ["TimeLog", "firm"], ["ActivityLog", "firm"], ["ProjectContractor", "firm"],
  ["ReceiptAllocation", "firm"], ["CreditNote", "firm"], ["Receipt", "firm"], ["InvoiceLine", "firm"], ["Invoice", "firm"],
  ["PaymentMilestone", "firm"], ["ProjectFeeChange", "firm"], ["ProjectDraft", "firm"], ["LeadNote", "firm"], ["Lead", "firm"], ["Project", "firm"], ["Client", "firm"],
  ["AttendanceCorrectionRequest", "demo"], ["AttendanceSession", "demo"], ["LeaveRequest", "demo"],
];
// Removed together with their parent (counted, never deleted directly)
const CASCADED = [
  ["ProjectStage", "projectId", "Project"], ["ProjectStaff", "projectId", "Project"], ["Subtask", "taskId", "Task"], ["TaskReviewCycle", "taskId", "Task"],
  ["MeetingAttendee", "meetingId", "Meeting"], ["SiteVisitAttendee", "siteVisitId", "SiteVisit"],
];
// Need the platform login (protected history, issued documents) whenever they hold rows
const PLATFORM_ONLY = new Set(["TaskWorkSessionAdjustment", "TaskWorkSessionDeclaration", "TaskWorkSession", "AttendanceCorrectionRequest", "MeetingActionItemReview",
  "MeetingMinutesRevision", "MeetingScheduleChange", "SiteVisitScheduleChange", "SiteIssueCheck", "TaskRevision", "TaskClientRevisionEvent", "TaskClientRevision",
  "ReceiptAllocation", "CreditNote", "Receipt"]);
// Every table that holds firm data (as src/services/firm-data.ts), for the before/after counts of the OTHER firms
const ALL_FIRM_TABLES = [
  ["TaskWorkSessionAdjustment"], ["TaskWorkSessionDeclaration"], ["TaskWorkSession"], ["AttendanceCorrectionRequest"], ["MeetingActionItemReview"], ["MeetingActionItem"],
  ["MeetingMinutesRevision"], ["MeetingScheduleChange"], ["MeetingAttendee", "meetingId", "Meeting"], ["SiteIssueCheck"], ["SiteIssue"], ["SiteReport"],
  ["SiteVisitScheduleChange"], ["SiteVisitAttendee", "siteVisitId", "SiteVisit"], ["SiteVisit"], ["Meeting"], ["SiteVisitType"], ["MeetingType"], ["TaskAssignmentOverride"],
  ["TaskReviewCycle", "taskId", "Task"], ["TaskRevision"], ["TaskClientRevisionEvent"], ["TaskClientRevision"], ["TaskComment"], ["Subtask", "taskId", "Task"], ["Task"],
  ["TimeLog"], ["TaskTimeSegment", "sessionId", "AttendanceSession"], ["BreakRecord", "sessionId", "AttendanceSession"],
  ["AttendanceWorkInterval", "sessionId", "AttendanceSession"], ["AttendanceSession"], ["ActivityLog"], ["AlertState"], ["AlertRule"], ["LeaveRequest"], ["FirmHoliday"],
  ["ProjectContractor"], ["ProjectStaff", "projectId", "Project"], ["ReceiptAllocation"], ["CreditNote"], ["Receipt"], ["InvoiceLine"], ["Invoice"], ["InvoiceSettings"],
  ["PaymentMilestone"], ["ProjectFeeChange"], ["ProjectStage", "projectId", "Project"], ["ProjectDraft"], ["LeadNote"], ["Lead"], ["Project"], ["ProjectCategory"],
  ["ProjectTemplate"], ["Client"], ["UserProfile"], ["User"], ["FirmNote"], ["Subscription"], ["BillingInvoice"], ["PlatformAuditLog"],
];

function deleteSql(table, scope) {
  const tail = `SELECT count(*)::int AS n, count(*) FILTER (WHERE f IS DISTINCT FROM $1)::int AS bad FROM d`;
  if (scope === "segments") return `WITH d AS (DELETE FROM "TaskTimeSegment" s USING "AttendanceSession" a WHERE s."sessionId" = a."id" AND a."firmId" = $1 RETURNING a."firmId" AS f) ${tail}`;
  if (scope === "demo") return `WITH d AS (DELETE FROM "${table}" WHERE "firmId" = $1 AND "userId" = ANY($2::text[]) RETURNING "firmId" AS f) ${tail}`;
  return `WITH d AS (DELETE FROM "${table}" WHERE "firmId" = $1 RETURNING "firmId" AS f) ${tail}`;
}

/** Rows of DUMMY 1 the reset would remove, per table (read only). */
async function countInFirm(db, firmId, demoIds) {
  const parts = RESET_STEPS.map(([t, scope]) => (scope === "segments"
    ? `SELECT '${t}' AS t, count(*)::int AS n FROM "TaskTimeSegment" s JOIN "AttendanceSession" a ON a."id" = s."sessionId" WHERE a."firmId" = $1`
    : `SELECT '${t}' AS t, count(*)::int AS n FROM "${t}" WHERE "firmId" = $1${scope === "demo" ? ` AND "userId" = ANY($2::text[])` : ""}`));
  for (const [t, col, parent] of CASCADED) parts.push(`SELECT '${t}' AS t, count(*)::int AS n FROM "${t}" c JOIN "${parent}" p ON p."id" = c."${col}" WHERE p."firmId" = $1`);
  parts.push(`SELECT 'Meeting not scheduled' AS t, count(*)::int AS n FROM "Meeting" WHERE "firmId" = $1 AND "status" <> 'scheduled'`);
  parts.push(`SELECT 'SiteVisit not scheduled' AS t, count(*)::int AS n FROM "SiteVisit" WHERE "firmId" = $1 AND "status" <> 'scheduled'`);
  parts.push(`SELECT 'Invoice not draft' AS t, count(*)::int AS n FROM "Invoice" WHERE "firmId" = $1 AND "status" <> 'draft'`);
  parts.push(`SELECT 'Project completed' AS t, count(*)::int AS n FROM "Project" WHERE "firmId" = $1 AND "status" = 'completed'`);
  parts.push(`SELECT 'AttendanceSession pointing at a project' AS t, count(*)::int AS n FROM "AttendanceSession" WHERE "firmId" = $1 AND ("currentProjectId" IS NOT NULL OR "currentTaskId" IS NOT NULL)`);
  const rows = await db.$queryRawUnsafe(parts.join(" UNION ALL "), firmId, demoIds);
  return Object.fromEntries(rows.map((r) => [r.t, r.n]));
}

/** Row counts of every firm-held table for all firms except DUMMY 1. */
async function countOthers(db, firmId) {
  const parts = ALL_FIRM_TABLES.map(([t, col, parent]) => (col
    ? `SELECT '${t}' AS t, count(*)::bigint AS n FROM "${t}" c JOIN "${parent}" p ON p."id" = c."${col}" WHERE p."firmId" IS DISTINCT FROM $1`
    : `SELECT '${t}' AS t, count(*)::bigint AS n FROM "${t}" WHERE "firmId" IS DISTINCT FROM $1`));
  parts.push(`SELECT 'Firm' AS t, count(*)::bigint AS n FROM "Firm" WHERE "id" <> $1`);
  const rows = await db.$queryRawUnsafe(parts.join(" UNION ALL "), firmId);
  return Object.fromEntries(rows.map((r) => [r.t, Number(r.n)]));
}
function sameCounts(before, after) {
  return Object.keys(before).filter((t) => before[t] !== after[t]).map((t) => `${t}: ${before[t]} -> ${after[t]}`);
}

/** Deletes DUMMY 1's project data. Every statement names the firm and reports the firm of each removed row. */
async function resetFirm(tx, firmId, demoIds, purge) {
  if (purge) await tx.$queryRawUnsafe(`SELECT set_config('archos.tenant_purge', 'on', true)`);
  const removed = {};
  for (const [table, scope] of RESET_STEPS) {
    const sql = deleteSql(table, scope);
    const rows = scope === "demo" ? await tx.$queryRawUnsafe(sql, firmId, demoIds) : await tx.$queryRawUnsafe(sql, firmId);
    const { n, bad } = rows[0];
    if (bad) throw new Error(`Stopped: removing from ${table} touched ${bad} row(s) outside the firm. Nothing was changed.`);
    if (n) removed[table] = n;
  }
  if (purge) await tx.$queryRawUnsafe(`SELECT set_config('archos.tenant_purge', 'off', true)`);
  return removed;
}

async function switchToAppRole(tx, adminId, firmId) {
  const rows = await tx.$queryRaw`WITH s AS (SELECT set_config('role', 'archos_app_role', true) AS r, set_config('app.current_user_id', ${adminId}, true) AS u, set_config('app.current_firm_id', ${firmId}, true) AS f) SELECT current_user::text AS role, current_setting('app.current_firm_id', true) AS firm FROM s`;
  if (!rows[0] || rows[0].role !== "archos_app_role" || rows[0].firm !== firmId) throw new Error("Could not switch to archos_app_role for the firm. Nothing was changed.");
}

async function createMany(delegate, rows, size = 500) {
  for (let i = 0; i < rows.length; i += size) await delegate.createMany({ data: rows.slice(i, i + size) });
}

/** Writes the plan, as archos_app_role inside the firm. */
async function seedFirm(tx, ctx) {
  const { firm, P, hash, company, features, prefix, settingsExist, settingsDefaults } = ctx;
  const left = await tx.project.count({ where: { firmId: firm.id } });
  if (left) throw new Error(`The firm still has ${left} project(s) after the reset. Nothing more was written.`);
  await tx.firm.update({ where: { id: firm.id }, data: { ...company, enabledFeatures: features } });
  if (!settingsExist) await tx.invoiceSettings.create({ data: { firmId: firm.id, prefix, ...settingsDefaults } });
  else if (ctx.prefixWasEmpty) await tx.invoiceSettings.update({ where: { firmId: firm.id }, data: { prefix } });
  // Other people's attendance days that pointed at removed projects or tasks
  await tx.$executeRawUnsafe(`UPDATE "AttendanceSession" SET "currentProjectId" = NULL, "currentTaskId" = NULL WHERE "firmId" = $1 AND ("currentProjectId" IS NOT NULL OR "currentTaskId" IS NOT NULL)`, firm.id);

  // People
  await createMany(tx.user, P.users.map((u) => ({ ...u, passwordHash: hash })));
  for (const u of P.userUpdates) await tx.user.update({ where: { id: u.id }, data: { ...u.data, passwordHash: hash } });
  await createMany(tx.userProfile, P.profiles);
  for (const u of P.profileUpserts) await tx.userProfile.upsert({ where: { userId: u.userId }, create: u.create, update: u.update });
  await createMany(tx.firmHoliday, P.holidays);
  await createMany(tx.projectCategory, P.categories);
  await createMany(tx.meetingType, P.meetingTypes);
  await createMany(tx.siteVisitType, P.visitTypes);
  // Projects and their work
  await createMany(tx.client, P.clients);
  await createMany(tx.project, P.projects);
  await createMany(tx.projectStaff, P.projectStaff);
  await createMany(tx.projectContractor, P.contractors);
  await createMany(tx.projectStage, P.stages);
  await createMany(tx.task, P.tasks);
  await createMany(tx.subtask, P.subtasks);
  await createMany(tx.taskComment, P.comments);
  // Money
  await createMany(tx.projectFeeChange, P.feeChanges);
  await createMany(tx.paymentMilestone, P.milestones);
  await createMany(tx.invoice, P.invoices);
  await createMany(tx.invoiceLine, P.invoiceLines);
  for (const u of P.invoiceUpdates) await tx.invoice.update({ where: { id: u.id }, data: u.data });
  await createMany(tx.receipt, P.receipts);
  for (const a of P.allocations) await tx.receiptAllocation.create({ data: a });
  // Meetings and site visits: created scheduled with their people, then marked held or cancelled
  await createMany(tx.meeting, P.meetings);
  await createMany(tx.meetingAttendee, P.meetingAttendees);
  for (const u of P.meetingUpdates) await tx.meeting.update({ where: { id: u.id }, data: u.data });
  await createMany(tx.meetingActionItem, P.actionItems);
  await createMany(tx.siteVisit, P.visits);
  await createMany(tx.siteVisitAttendee, P.visitAttendees);
  for (const u of P.visitUpdates) await tx.siteVisit.update({ where: { id: u.id }, data: u.data });
  await createMany(tx.siteReport, P.siteReports);
  await createMany(tx.siteIssue, P.siteIssues);
  // CRM, leave, attendance, activity
  await createMany(tx.lead, P.leads);
  await createMany(tx.leadNote, P.leadNotes);
  await createMany(tx.leaveRequest, P.leaves);
  await createMany(tx.attendanceSession, P.sessions);
  await createMany(tx.attendanceWorkInterval, P.intervals, 1000);
  await createMany(tx.activityLog, P.logs, 1000);
  // Completed projects last: the database locks a completed project's work
  if (P.completeLater.length) await tx.project.updateMany({ where: { firmId: firm.id, id: { in: P.completeLater } }, data: { status: "completed" } });
  const made = await tx.project.count({ where: { firmId: firm.id } });
  if (made !== 24) throw new Error(`Expected 24 projects in the firm after the seed, found ${made}. Rolled back.`);
}

// ─── Running it ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const SETTINGS_DEFAULTS = { sacCode: "", gstRate: 18, dueDays: 15, paymentNote: "Bank transfer or UPI to the firm's account. Please quote the invoice number.", terms: "Payment due within 15 days of the invoice date." };
const PLACEHOLDER_FIRM = { id: "plan-only-firm", name: "DUMMY 1", timezone: "Asia/Kolkata", officeStartTime: "09:15", lateGraceMinutes: 0, workweekDays: [1, 2, 3, 4, 5], saturdayPolicy: "all_off" };

function printPlan(P, today, problems) {
  console.log(JSON.stringify({ today, ...summary(P, today) }, null, 2));
  console.log(problems.length ? `PROBLEMS:\n- ${problems.join("\n- ")}` : "Plan checks passed.");
  for (const p of P.people) console.log(`  ${(p.role === "team_lead" ? "Team Lead" : "Staff").padEnd(9)} ${p.name.padEnd(9)} ${p.email.padEnd(14)} ${p.designation.padEnd(20)} joined ${p.joined}`);
}

function invoicePrefixFor(legalName) {
  const words = (legalName || "INV").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).filter((w) => w && !["THE", "AND", "OF", "PVT", "LTD", "LLP"].includes(w));
  return (words.length > 1 ? words.map((w) => w[0]).join("") : words[0] || "").slice(0, 4) || "INV";
}

async function main() {
  if (PLAN_ONLY) {
    const now = todayIn("Asia/Kolkata");
    const today = process.env.SEED_TODAY || now.day;
    const env = {
      firm: PLACEHOLDER_FIRM, admin: { id: "plan-only-admin", name: "Admin" }, today, nowMinutes: process.env.SEED_TODAY ? 24 * 60 : now.minutes,
      existing: { maxEmployeeNo: 100, demoUsers: {}, holidays: [], categories: {}, meetingTypes: {}, visitTypes: {} },
      seller: { legalName: "DUMMY 1", address: "Kochi, Kerala", stateCode: KERALA, gstin: "", pan: "", email: "", phone: "", ...SETTINGS_DEFAULTS },
      gstRate: 18, dueDays: 15, invoicePrefix: "D1",
    };
    const { P } = buildPlan(env);
    const problems = checkPlan(P, today, PLACEHOLDER_FIRM.id);
    printPlan(P, today, problems);
    process.exit(problems.length ? 1 : 0);
  }

  for (const v of ["DATABASE_URL", "PLATFORM_DATABASE_URL"]) if (!process.env[v]) throw new Error(`${v} is not set. Load the app's .env first.`);
  const { PrismaClient } = require("@prisma/client");
  const bcrypt = require("bcryptjs");
  const platform = new PrismaClient({ datasources: { db: { url: process.env.PLATFORM_DATABASE_URL } } });
  const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  try {
    // 1. Read only, with explicit firm filters
    const firm = await platform.firm.findUnique({ where: { slug: SLUG } });
    if (!firm) throw new Error(`No firm with slug "${SLUG}". Nothing was changed.`);
    if (!/dummy/i.test(firm.name) && process.env.DEMO_FIRM_SLUG === undefined) throw new Error(`The firm with slug "${SLUG}" is called "${firm.name}", not DUMMY 1. Nothing was changed.`);
    const taken = await platform.user.findMany({ where: { email: { in: DEMO_LOGINS } }, select: { id: true, email: true, firmId: true } });
    const elsewhere = taken.filter((u) => u.firmId !== firm.id);
    if (elsewhere.length) throw new Error(`These logins belong to another firm: ${elsewhere.map((u) => u.email).join(", ")}. Nothing was changed.`);
    const demoIds = taken.map((u) => u.id);
    const admin = await platform.user.findFirst({ where: { firmId: firm.id, role: "admin", status: "active", id: { notIn: demoIds } }, orderBy: { createdAt: "asc" }, select: { id: true, name: true } });
    if (!admin) throw new Error(`${firm.name} has no active admin to record as the creator. Nothing was changed.`);
    const [profiles, holidays, categories, mTypes, vTypes, settings, otherUsers] = await Promise.all([
      platform.userProfile.findMany({ where: { firmId: firm.id }, select: { userId: true, employeeId: true } }),
      platform.firmHoliday.findMany({ where: { firmId: firm.id }, select: { date: true, isRecurring: true } }),
      platform.projectCategory.findMany({ where: { firmId: firm.id }, select: { id: true, name: true, slug: true } }),
      platform.meetingType.findMany({ where: { firmId: firm.id }, select: { id: true, nameKey: true } }),
      platform.siteVisitType.findMany({ where: { firmId: firm.id }, select: { id: true, nameKey: true } }),
      platform.invoiceSettings.findUnique({ where: { firmId: firm.id } }),
      platform.user.findMany({ where: { firmId: firm.id, id: { notIn: demoIds } }, select: { name: true, email: true, role: true, status: true } }),
    ]);
    for (const n of [...MEETING_TYPES, ...VISIT_TYPES]) {
      const r = await platform.$queryRaw`SELECT fn_site_visit_type_key(${n}) AS k`;
      if (r[0].k !== typeKey(n)) throw new Error(`The type name key for "${n}" differs from the database (${r[0].k}). Nothing was changed.`);
    }
    const profileOf = Object.fromEntries(profiles.map((p) => [p.userId, p.employeeId]));
    const catMap = {};
    for (const c of categories) { catMap[c.slug] = c.id; catMap[slugifyCategory(c.name)] ||= c.id; }
    const existing = {
      maxEmployeeNo: profiles.reduce((m, p) => { const x = /^EMP-(\d+)$/.exec(p.employeeId || ""); return x ? Math.max(m, +x[1]) : m; }, 100),
      demoUsers: Object.fromEntries(taken.map((u) => [u.email, { id: u.id, employeeId: profileOf[u.id] || null }])),
      holidays, categories: catMap,
      meetingTypes: Object.fromEntries(mTypes.map((t) => [t.nameKey, t.id])),
      visitTypes: Object.fromEntries(vTypes.map((t) => [t.nameKey, t.id])),
    };
    const company = { legalName: firm.legalName || firm.name, registeredAddress: firm.registeredAddress || "2nd Floor, Pioneer Towers, MG Road, Ernakulam, Kochi, Kerala 682016", stateCode: firm.stateCode || KERALA };
    const features = [...new Set([...(firm.enabledFeatures || []), ...MODULES_NEEDED])];
    const prefix = (settings && settings.prefix) || invoicePrefixFor(company.legalName);
    const s = settings || SETTINGS_DEFAULTS;
    const seller = {
      legalName: company.legalName, address: company.registeredAddress, stateCode: company.stateCode, gstin: firm.gstin || "", pan: firm.pan || "",
      email: firm.billingEmail || firm.email || "", phone: firm.phone || "", sacCode: s.sacCode || "", paymentNote: s.paymentNote || "", terms: s.terms || "",
    };
    const tz = firm.timezone || "Asia/Kolkata";
    const now = todayIn(tz);
    const today = process.env.SEED_TODAY || now.day;
    const { P } = buildPlan({ firm, admin, today, nowMinutes: process.env.SEED_TODAY ? 24 * 60 : now.minutes, existing, seller, gstRate: Number(s.gstRate), dueDays: s.dueDays || 15, invoicePrefix: prefix });
    const problems = checkPlan(P, today, firm.id);

    // What the reset would remove, and which logins can do it
    const inFirm = await countInFirm(platform, firm.id, demoIds);
    const roles = (await platform.$queryRawUnsafe(`SELECT r.rolname AS name FROM pg_roles r WHERE pg_has_role(current_user, r.oid, 'MEMBER')`)).map((r) => r.name);
    const me = await platform.$queryRawUnsafe(`SELECT current_user::text AS name, rolbypassrls AS bypass FROM pg_roles WHERE rolname = current_user`);
    const platformCanPurge = roles.includes("archos_platform") || roles.includes("archos_staging_platform");
    const platformCanSeed = roles.includes("archos_app_role") && me[0].bypass;
    const withRows = RESET_STEPS.map(([t]) => t).filter((t) => inFirm[t] > 0);
    const privs = await platform.$queryRawUnsafe(
      `SELECT t AS name, has_table_privilege('archos_app_role', format('%I', t), 'DELETE') AS ok FROM unnest($1::text[]) AS t`, withRows);
    const tenantCanDelete = privs.every((r) => r.ok);
    const needsPurge = withRows.some((t) => PLATFORM_ONLY.has(t)) || ["Meeting not scheduled", "SiteVisit not scheduled", "Invoice not draft", "Project completed"].some((k) => inFirm[k] > 0);
    const route = platformCanPurge && platformCanSeed ? "one" : !needsPurge && tenantCanDelete ? "tenant" : platformCanPurge ? "two" : "none";
    const routeText = {
      one: "one all-or-nothing transaction with the platform login (reset with the app's purge switch, then the seed as archos_app_role)",
      tenant: "one all-or-nothing transaction with the app's own login (nothing in DUMMY 1 needs the purge switch)",
      two: "two steps: the reset with the platform login, then the seed with the app's login (needs --reset-then-seed)",
      none: "none: neither login can remove DUMMY 1's protected records",
    }[route];

    const report = () => {
      console.log(`Firm: ${firm.name} (slug ${SLUG}, id ${firm.id}). Admin recorded as creator: ${admin.name}.`);
      console.log(`Demo logins already in this firm: ${taken.length} of 15.`);
      const others = otherUsers.filter((u) => u.status === "active");
      console.log(`Other users in ${firm.name} (kept, with their attendance and leave): ${others.map((u) => `${u.name} (${u.role})`).join(", ") || "none"}.`);
      console.log(`The reset would remove from ${firm.name} only:`);
      for (const [t, n] of Object.entries(inFirm)) if (n) console.log(`  ${t.padEnd(40)} ${n}`);
      console.log(`Route: ${routeText}.`);
    };
    report();
    if (problems.length) throw new Error(`The generated data failed its checks: ${problems.join("; ")}. Nothing was changed.`);
    if (CHECK_ONLY) { printPlan(P, today, problems); console.log("Check only. Nothing was changed."); return; }
    if (route === "none") throw new Error("Neither database login can remove DUMMY 1's protected records (they need the platform login's purge switch). Nothing was changed.");
    if (route === "two" && !TWO_STEP) throw new Error("This needs two steps (reset, then seed), so it can't be all-or-nothing. Run again with --reset-then-seed after taking the backup. Nothing was changed.");

    const hash = await bcrypt.hash(PASSWORD, 10);
    const ctx = { firm, P, hash, company, features, prefix, settingsExist: !!settings, prefixWasEmpty: !!settings && !settings.prefix, settingsDefaults: SETTINGS_DEFAULTS };
    const TX = { maxWait: 20000, timeout: 20 * 60 * 1000 };
    let removed;

    if (route === "one") {
      removed = await platform.$transaction(async (tx) => {
        const before = await countOthers(tx, firm.id);
        const r = await resetFirm(tx, firm.id, demoIds, true);
        await switchToAppRole(tx, admin.id, firm.id);
        await seedFirm(tx, ctx);
        await tx.$executeRawUnsafe("RESET ROLE");
        const diff = sameCounts(before, await countOthers(tx, firm.id));
        if (diff.length) throw new Error(`Stopped: rows of other firms would change (${diff.join(", ")}). Rolled back, nothing was changed.`);
        return r;
      }, { ...TX, isolationLevel: "RepeatableRead" });
    } else if (route === "tenant") {
      removed = await prisma.$transaction(async (tx) => {
        await switchToAppRole(tx, admin.id, firm.id);
        const r = await resetFirm(tx, firm.id, demoIds, false);
        await seedFirm(tx, ctx);
        return r;
      }, TX);
    } else {
      removed = await platform.$transaction(async (tx) => {
        const before = await countOthers(tx, firm.id);
        const r = await resetFirm(tx, firm.id, demoIds, true);
        const diff = sameCounts(before, await countOthers(tx, firm.id));
        if (diff.length) throw new Error(`Stopped: rows of other firms would change (${diff.join(", ")}). Rolled back, nothing was changed.`);
        return r;
      }, { ...TX, isolationLevel: "RepeatableRead" });
      console.log(`Step 1 done: ${firm.name}'s project data was removed.`);
      try {
        await prisma.$transaction(async (tx) => { await switchToAppRole(tx, admin.id, firm.id); await seedFirm(tx, ctx); }, TX);
      } catch (err) {
        throw new Error(`Step 2 (adding the demo data) failed and was rolled back: ${err.message}. ${firm.name} is now empty of projects; restore the backup or run the script again.`);
      }
    }

    console.log(`Done. ${firm.name} (${SLUG}) was reset and filled with demo data. No other firm was touched.`);
    console.log("Removed:", JSON.stringify(removed));
    console.log(JSON.stringify(summary(P, today), null, 2));
    console.log(`Invoice prefix: ${prefix}. Modules on: ${MODULES_NEEDED.join(", ")} (plus what the firm had).`);
    console.log(`Logins (password ${PASSWORD}):`);
    for (const p of P.people) console.log(`  ${p.email.padEnd(14)} ${p.name} (${p.role === "team_lead" ? "Team Lead" : "Staff"}, ${p.designation})`);
    const plan = await platform.firm.findUnique({ where: { id: firm.id }, select: { projectLimitOverride: true, plan: { select: { name: true, projectLimit: true } } } });
    const limit = plan.projectLimitOverride ?? (plan.plan && plan.plan.projectLimit);
    if (limit) {
      const live = await platform.project.count({ where: { firmId: firm.id, status: { notIn: ["completed", "cancelled", "on_hold"] } } });
      if (live > limit) console.log(`Note: the firm's plan (${plan.plan.name}) allows ${limit} live projects and it now has ${live}. New projects will be refused until the limit is raised.`);
    }
    console.log("Sign out and in again to see the modules (the app caches them for about 30 seconds).");
  } finally {
    await prisma.$disconnect();
    await platform.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err && err.message ? err.message : err);
    process.exit(1);
  });
}
module.exports = { buildPlan, checkPlan, summary, RESET_STEPS, CASCADED, ALL_FIRM_TABLES, PLATFORM_ONLY, deleteSql, countInFirm, countOthers, resetFirm, switchToAppRole };
