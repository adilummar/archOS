#!/usr/bin/env node
/**
 * Demo data for ONE test firm (default slug "dummy-1", the firm "DUMMY 1"): 3 team leads, 12 staff (4 under each lead) and 24
 * projects at different stages, with tasks, activity, meetings, site visits, site reports, finance, CRM, attendance, leave and
 * holidays up to today. Nothing in any other firm is read for writing or changed.
 *
 * Plain Node (CommonJS), so it runs on the server with only what the app already has: @prisma/client and bcryptjs.
 *
 *   node scripts/seed-demo-dummy1.cjs --plan-only   builds everything in memory and prints the counts; no database access
 *   node scripts/seed-demo-dummy1.cjs               writes it (needs DATABASE_URL and PLATFORM_DATABASE_URL, as the app)
 *
 * Safety:
 *  - The firm is looked up by slug and never created. If it does not exist the script stops.
 *  - Every row is written in ONE transaction as archos_app_role with app.current_firm_id set to that firm, exactly like the app,
 *    so row-level security keeps every write inside the firm. Any error rolls everything back.
 *  - Idempotent: when the 15 demo logins already exist in the firm it prints "already seeded" and changes nothing. If only some of
 *    them exist, or one of the logins belongs to another firm, it stops without writing.
 *  - The firm's existing people, projects and settings stay as they are. Company details and the invoice number prefix are
 *    filled in only when they are empty (invoices need them). The modules the data needs are switched on for this firm.
 *
 * Logins: first name in lower case + "@123" (for example arjun@123), password 12345678 for all 15 demo people.
 * Override the firm with DEMO_FIRM_SLUG=<slug>. Override "today" with SEED_TODAY=YYYY-MM-DD (mainly for --plan-only).
 */
"use strict";

const crypto = require("crypto");

const SLUG = process.env.DEMO_FIRM_SLUG || "dummy-1";
const PASSWORD = "12345678";
const PLAN_ONLY = process.argv.includes("--plan-only");
const MODULES_NEEDED = ["MEETINGS", "SITE_REPORTS", "LEAVE", "CRM", "FINANCE"];
const ATTENDANCE_FROM = "2026-04-01";

// ─── Deterministic random numbers (same data on every run) ───────────────────────────────────────────────────────────────
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261215);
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
/** Not a Sunday; Saturdays move to Monday too, so meetings and visits fall on office days. */
const officeDay = (d) => (isoDow(d) === 7 ? addDays(d, 1) : isoDow(d) === 6 ? addDays(d, 2) : d);
const financialYear = (day) => { const [y, m] = day.split("-").map(Number); return m >= 4 ? y : y - 1; };
const fyLabel = (fy) => `${pad2(fy % 100)}-${pad2((fy + 1) % 100)}`;
const docNumber = (prefix, fy, seq) => `${prefix}/${fyLabel(fy)}/${String(seq).padStart(4, "0")}`;
const money = (n) => Math.round(n * 100) / 100;

// ─── People ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
const TEAMS = [
  {
    lead: { name: "Arjun Menon", designation: "Senior Architect", joined: "2019-06-17", dob: "1986-03-11", color: "#2563eb" },
    staff: [
      { name: "Sneha Pillai", designation: "Architect", joined: "2021-08-02", dob: "1993-07-21", color: "#db2777" },
      { name: "Vishnu Das", designation: "Site Engineer", joined: "2022-03-14", dob: "1994-01-05", color: "#059669", site: true },
      { name: "Anjali Krishnan", designation: "Interior Designer", joined: "2023-01-09", dob: "1996-11-30", color: "#7c3aed" },
      { name: "Nikhil Thomas", designation: "Draughtsman", joined: "2025-11-03", dob: "1999-04-18", color: "#ea580c" },
    ],
  },
  {
    lead: { name: "Kavya Nair", designation: "Project Architect", joined: "2020-02-10", dob: "1988-09-02", color: "#0891b2" },
    staff: [
      { name: "Meera Joseph", designation: "Architect", joined: "2021-11-22", dob: "1994-05-14", color: "#be123c" },
      { name: "Aditya Rao", designation: "3D Visualiser", joined: "2022-07-18", dob: "1995-12-09", color: "#4f46e5" },
      { name: "Fathima Rasheed", designation: "Junior Architect", joined: "2024-06-10", dob: "1999-02-27", color: "#0d9488" },
      { name: "Rohan Mathew", designation: "Site Engineer", joined: "2026-02-02", dob: "1998-08-08", color: "#ca8a04", site: true },
    ],
  },
  {
    lead: { name: "Rahul Varma", designation: "Senior Architect", joined: "2018-09-03", dob: "1984-12-19", color: "#16a34a" },
    staff: [
      { name: "Divya Suresh", designation: "Architect", joined: "2022-01-24", dob: "1993-03-03", color: "#c026d3" },
      { name: "Karthik Iyer", designation: "Site Engineer", joined: "2023-05-15", dob: "1995-06-25", color: "#dc2626", site: true },
      { name: "Neha George", designation: "Interior Designer", joined: "2024-09-02", dob: "1997-10-12", color: "#9333ea" },
      { name: "Abhishek Kurian", designation: "Junior Architect", joined: "2026-06-15", dob: "2000-01-29", color: "#0284c7" },
    ],
  },
];
const loginOf = (name) => `${name.split(" ")[0].toLowerCase()}@123`;
const initialsOf = (name) => name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();

// ─── Projects, clients and stages ────────────────────────────────────────────────────────────────────────────────────────
const KERALA = "32";
const CATEGORIES = ["Residential", "Commercial", "Interior", "Hospitality", "Institutional"];
// status: active | on_hold | completed | cancelled; stage: index of the current stage; f: how far into that stage (0..1)
const PROJECTS = [
  // Team 0: Arjun Menon
  { t: 0, name: "Varghese Residence", client: ["Thomas Varghese", null], cat: "Residential", loc: "Kakkanad, Kochi", floors: "G+1", fee: 1450000, value: 9500000, status: "active", stage: 4, f: 0.6, scale: 1.0 },
  { t: 0, name: "Palm Grove Villas", client: ["Sajan Paul", "Palm Grove Developers"], cat: "Residential", loc: "Kalamassery, Kochi", floors: "G+1 (12 villas)", fee: 4200000, value: 64000000, status: "active", stage: 2, f: 0.4, scale: 1.3 },
  { t: 0, name: "Marine Drive Office Interiors", client: ["Reshma Basheer", "Coastline Shipping Agencies"], cat: "Interior", loc: "Marine Drive, Kochi", floors: "4th floor", fee: 850000, value: 4200000, status: "completed", stage: 5, f: 1, scale: 0.45 },
  { t: 0, name: "Chacko Family Home", client: ["Biju Chacko", null], cat: "Residential", loc: "Pala, Kottayam", floors: "G+1", fee: 1180000, value: 7800000, status: "active", stage: 0, f: 0.5, scale: 1.0 },
  { t: 0, name: "Lakeshore Resort Cottages", client: ["Anoop Shenoy", "Lakeshore Hospitality"], cat: "Hospitality", loc: "Kumarakom, Kottayam", floors: "G (8 cottages)", fee: 3600000, value: 42000000, status: "on_hold", stage: 3, f: 0.3, scale: 1.2,
    hold: { reason: "Client funding approval pending", note: "Bank loan for phase 1 is under review. Resume once sanction letter arrives." } },
  { t: 0, name: "Sunrise Apartments", client: ["Sunil Kumar", "Sunrise Builders"], cat: "Residential", loc: "Edappally, Kochi", floors: "G+6", fee: 5200000, value: 120000000, status: "active", stage: 5, f: 0.3, scale: 1.35 },
  { t: 0, name: "Kurian Clinic Renovation", client: ["Dr. Elizabeth Kurian", "Kurian Medical Clinic"], cat: "Commercial", loc: "Thiruvalla, Pathanamthitta", floors: "G+1", fee: 760000, value: 3800000, status: "active", stage: 1, f: 0.7, scale: 0.6 },
  { t: 0, name: "Green Leaf Café", client: ["Ashwin Prakash", "Green Leaf Foods"], cat: "Hospitality", loc: "Fort Kochi, Kochi", floors: "G", fee: 640000, value: 3100000, status: "active", stage: 3, f: 0.6, scale: 0.5 },
  // Team 1: Kavya Nair
  { t: 1, name: "Nair Heritage Home", client: ["Gopinath Nair", null], cat: "Residential", loc: "Ottapalam, Palakkad", floors: "G+1", fee: 1650000, value: 11000000, status: "completed", stage: 5, f: 1, scale: 0.95 },
  { t: 1, name: "Skyline Business Centre", client: ["Faisal Kareem", "Skyline Realtors"], cat: "Commercial", loc: "Mavoor Road, Kozhikode", floors: "G+5", fee: 4800000, value: 95000000, status: "active", stage: 4, f: 0.25, scale: 1.3 },
  { t: 1, name: "Mathai Residence", client: ["Jacob Mathai", null], cat: "Residential", loc: "Thrissur East, Thrissur", floors: "G+1", fee: 1250000, value: 8200000, status: "active", stage: 1, f: 0.2, scale: 1.0 },
  { t: 1, name: "Silver Sands Beach House", client: ["Priya Menon", null], cat: "Residential", loc: "Cherai, Ernakulam", floors: "G+1", fee: 1900000, value: 14000000, status: "active", stage: 2, f: 0.8, scale: 1.0 },
  { t: 1, name: "Ayurveda Wellness Centre", client: ["Vaidyan Krishnadas", "Dhanwantari Ayurveda Trust"], cat: "Institutional", loc: "Kottakkal, Malappuram", floors: "G+2", fee: 2700000, value: 36000000, status: "on_hold", stage: 1, f: 0.5, scale: 1.1,
    hold: { reason: "Waiting for land use clearance", note: "Panchayat building permit query on setback; client is getting the land record corrected." } },
  { t: 1, name: "Kuruvilla Villa", client: ["Sam Kuruvilla", null], cat: "Residential", loc: "Kowdiar, Thiruvananthapuram", floors: "G+2", fee: 2100000, value: 16500000, status: "active", stage: 4, f: 0.85, scale: 1.0 },
  { t: 1, name: "Harbour View Showroom", client: ["Imran Sait", "Sait Motors"], cat: "Commercial", loc: "Beach Road, Kollam", floors: "G+1", fee: 980000, value: 6200000, status: "cancelled", stage: 0, f: 0.8, scale: 0.7,
    cancel: "Client dropped the showroom after the dealership agreement fell through." },
  { t: 1, name: "Coconut Grove Homestay", client: ["Leela Antony", null], cat: "Hospitality", loc: "Kumbalangi, Ernakulam", floors: "G+1", fee: 890000, value: 5400000, status: "active", stage: 0, f: 0.2, scale: 0.8 },
  // Team 2: Rahul Varma
  { t: 2, name: "Iyer Residence", client: ["Ramesh Iyer", null], cat: "Residential", loc: "Kalpathy, Palakkad", floors: "G+1", fee: 1320000, value: 8800000, status: "completed", stage: 5, f: 1, scale: 0.9 },
  { t: 2, name: "Tech Park Cafeteria", client: ["Faisal Kareem", "Skyline Realtors"], cat: "Interior", loc: "Infopark, Kochi", floors: "Ground floor", fee: 720000, value: 3600000, status: "completed", stage: 5, f: 1, scale: 0.4 },
  { t: 2, name: "Riverbank Apartments", client: ["Manoj Pillai", "Riverbank Homes"], cat: "Residential", loc: "Aluva, Ernakulam", floors: "G+4", fee: 3900000, value: 72000000, status: "active", stage: 4, f: 0.45, scale: 1.25 },
  { t: 2, name: "St. Mary's School Block", client: ["Fr. Joseph Puthenpura", "St. Mary's Educational Society"], cat: "Institutional", loc: "Changanassery, Kottayam", floors: "G+3", fee: 2950000, value: 48000000, status: "active", stage: 3, f: 0.2, scale: 1.15 },
  { t: 2, name: "Rasheed Farmhouse", client: ["Abdul Rasheed", null], cat: "Residential", loc: "Vythiri, Wayanad", floors: "G", fee: 1150000, value: 7400000, status: "active", stage: 2, f: 0.1, scale: 0.9 },
  { t: 2, name: "City Dental Studio", client: ["Dr. Arun Nambiar", "City Dental Care"], cat: "Interior", loc: "Kannur Town, Kannur", floors: "1st floor", fee: 560000, value: 2700000, status: "active", stage: 5, f: 0.8, scale: 0.45 },
  { t: 2, name: "Joseph Residence Extension", client: ["Vincent Joseph", null], cat: "Residential", loc: "Alappuzha Town, Alappuzha", floors: "G+1 (extension)", fee: 690000, value: 4300000, status: "on_hold", stage: 4, f: 0.1, scale: 0.7,
    hold: { reason: "Client travelling abroad", note: "Owner is in the Gulf until February; site work paused after footing." } },
  { t: 2, name: "Malabar Spice Restaurant", client: ["Shihab Thangal", "Malabar Spice Hospitality"], cat: "Hospitality", loc: "Beach Road, Kozhikode", floors: "G+1", fee: 1050000, value: 7900000, status: "active", stage: 1, f: 0.4, scale: 0.7 },
];

const STAGES = [
  { name: "Schematic Design", days: 35, approval: true, tasks: [["Site Analysis & Measurements", "high"], ["Zoning & Concept Sketches", "normal"], ["Initial Floor Plans (Options A & B)", "high"], ["Client Presentation - Concept", "normal"]] },
  { name: "Design Development", days: 45, approval: true, tasks: [["Refined Floor Plans", "high"], ["3D Massing & Exterior Elevations", "high"], ["Basic MEP Coordination Layouts", "normal"], ["Client Presentation - 3D Walkthrough", "normal"]] },
  { name: "Working Drawings", days: 60, approval: false, tasks: [["GFC Floor Plans & Sections", "high"], ["Structural Drawings (from Consultant)", "high"], ["Detailed MEP Drawings", "high"], ["Joinery & Interior Details", "normal"], ["Door & Window Schedules", "normal"]] },
  { name: "Tender", days: 30, approval: false, tasks: [["Prepare Bill of Quantities (BOQ)", "high"], ["Issue Tender Documents to Contractors", "normal"], ["Evaluate Contractor Bids", "high"]] },
  { name: "Construction", days: 270, approval: false, tasks: [["Site Handover & Marking", "high"], ["Plinth Level Check", "high"], ["Roof Slab Casting Site Visit", "high"], ["Flooring & Finishes Selection", "normal"]] },
  { name: "Final Handover", days: 30, approval: false, tasks: [["Punch List Walkthrough", "high"], ["As-Built Drawings Compilation", "normal"], ["Project Closure Sign-off", "normal"]] },
];
const PAY_SPLIT = [10, 15, 25, 10, 30, 10];
const PAY_NAMES = ["Advance on signing", "Design development approval", "Working drawings issue", "Tender documents", "Construction stage", "Handover"];

const MEETING_TYPES = ["Client discussion", "Design review", "Client presentation", "Internal review", "Site briefing", "Consultant coordination", "Project kick-off"];
const VISIT_TYPES = ["Site marking & layout", "Excavation inspection", "Footing check", "Foundation & plinth check", "Column check", "Slab & shuttering check", "Brickwork check", "Plastering check", "Finishing check", "Final handover"];
const CONTRACTORS = {
  structural: ["Sreenivas Structural Consultants", "Kerala Struct Designs", "Anand & Associates Structural"],
  civil: ["Malabar Builders", "Periyar Constructions", "Thomas & Sons Contractors", "Sahya Infra Builders"],
  electrical: ["Bright Line Electricals", "Volt Kerala Services"],
  plumbing: ["Aqua Line Plumbing Works"],
  interior: ["Woodcraft Interiors", "Casa Fitouts"],
  landscape: ["Green Thumb Landscapes"],
  mep: ["Unicorn MEP Consultants"],
};
const MOOD = {
  weather: ["Sunny", "Cloudy", "Light rain in the morning", "Humid and clear", "Heavy rain after 3 PM", "Overcast"],
  materials: ["40 bags of cement, 2 loads of M-sand", "TMT bars 12 mm and 16 mm (3 tonnes)", "Laterite blocks (1,200 nos)", "Ready-mix concrete for slab (18 m3)", "Vitrified tiles for ground floor", "Electrical conduits and boxes", "None today"],
  work: [
    "Column reinforcement checked against drawings; cover blocks in place.",
    "Shuttering for first floor slab completed and levels verified.",
    "Brickwork up to lintel level on the north side.",
    "Plinth beam concreting finished; curing started.",
    "Excavation for footings completed to founding level.",
    "Internal plastering on ground floor about 60% done.",
    "Floor tiling in living and dining areas started.",
    "Electrical chasing and conduit laying on first floor.",
  ],
  issues: [
    "Cover to bottom bars less than 40 mm at two footings; asked contractor to correct before pour.",
    "Lintel level on east wall 25 mm off; contractor to rectify.",
    "Water logging near the sump after rain; temporary drain to be made.",
    "Tile joints uneven in the dining area; to be redone.",
    "Window opening on south elevation shifted by 100 mm against GFC drawing.",
  ],
  decisions: [
    "Client agreed to change the staircase cladding to granite.",
    "Slab pour scheduled once cube test results are in.",
    "Contractor to submit revised labour schedule by Monday.",
    "Kitchen window to be widened to 1.5 m as discussed with the client.",
  ],
};
const MEETING_OUTCOMES = [
  "Client approved the concept direction with minor changes to the kitchen and utility area.",
  "Agreed to go ahead with Option B; revised plan to be shared by next week.",
  "Elevation finishes finalised: laterite cladding with white plaster bands.",
  "Consultants aligned on beam depths; MEP sleeves to be marked on the GFC set.",
  "Budget reviewed with the client; landscape works moved to phase 2.",
  "Client asked for one more bedroom option on the first floor; team to revise.",
];
const LEAVE_REASONS = { annual: ["Family trip", "Vacation with family", "Visiting hometown"], sick: ["Fever", "Viral infection", "Doctor's advice to rest"], casual: ["Personal work", "Bank and documents work", "Family function"], unpaid: ["Extended personal leave", "Wedding in the family"] };

// ─── Build everything in memory ──────────────────────────────────────────────────────────────────────────────────────────
function buildPlan(env) {
  const { firm, admin, today, nowMinutes, existing } = env;
  const tz = firm.timezone || "Asia/Kolkata";
  const at = (day, time) => zoned(day, time, tz);
  const firmId = firm.id;
  const P = {
    users: [], profiles: [], clients: [], categories: [], projects: [], stages: [], projectStaff: [], contractors: [], tasks: [], subtasks: [],
    comments: [], feeChanges: [], milestones: [], meetings: [], meetingAttendees: [], meetingUpdates: [], actionItems: [], visits: [],
    visitAttendees: [], visitUpdates: [], siteReports: [], siteIssues: [], invoices: [], invoiceLines: [], invoiceUpdates: [], receipts: [],
    allocations: [], leads: [], leadNotes: [], leaves: [], holidays: [], sessions: [], intervals: [], logs: [], completeLater: [],
    meetingTypes: [], visitTypes: [],
  };
  const log = (userId, projectId, entity, entityId, action, description, createdAt, metadata) =>
    P.logs.push({ id: uuid(), firmId, userId, projectId, entity, entityId, action, description, createdAt, ...(metadata ? { metadata } : {}) });

  // People
  const people = [];
  let emp = existing.maxEmployeeNo;
  TEAMS.forEach((team, ti) => {
    const all = [{ ...team.lead, role: "team_lead", team: ti }, ...team.staff.map((s) => ({ ...s, role: "staff", team: ti }))];
    for (const p of all) {
      const id = uuid();
      emp += 1;
      const person = { ...p, id, email: loginOf(p.name) };
      people.push(person);
      P.users.push({
        id, firmId, name: p.name, email: person.email, role: p.role, designation: p.designation, phone: `+91 90000 ${String(10100 + people.length * 37).slice(-5)}`,
        avatarInitials: initialsOf(p.name), avatarColor: p.color, costRatePerHour: p.role === "team_lead" ? 950 : p.site ? 550 : 600,
        joinedAt: at(p.joined, "09:30"), status: "active", mustChangePassword: false,
      });
      P.profiles.push({
        userId: id, firmId, employeeId: `EMP-${String(emp).padStart(3, "0")}`, department: p.site ? "Site supervision" : p.designation === "Interior Designer" ? "Interiors" : "Design",
        employmentType: p.designation === "Junior Architect" && p.joined >= "2026-01-01" ? "intern" : "full_time", onNotice: false, dateOfBirth: p.dob,
        emergencyContactName: `${p.name.split(" ")[1]} family`, emergencyContactPhone: `+91 90000 ${String(20200 + people.length * 41).slice(-5)}`,
      });
      log(admin.id, null, "user", id, "created", `${p.name} joined as ${p.designation}`, at(p.joined, "10:00"), { role: p.role });
    }
  });
  const leads = people.filter((p) => p.role === "team_lead");
  const teamOf = (ti) => people.filter((p) => p.team === ti);
  const joinedBy = (p, day) => p.joined <= day;

  // Holidays (fixed-date public holidays; existing dates kept)
  const HOLIDAYS = [["2026-01-26", "Republic Day"], ["2026-05-01", "May Day"], ["2026-08-15", "Independence Day"], ["2026-10-02", "Gandhi Jayanti"], ["2026-12-25", "Christmas"]];
  for (const [date, name] of HOLIDAYS) {
    if (existing.holidayDates.has(date)) continue;
    P.holidays.push({ id: uuid(), firmId, name, date, isRecurring: true, description: "Public holiday" });
  }
  const holidaySet = new Set([...existing.holidayDates, ...P.holidays.map((h) => h.date)]);
  const workweek = firm.workweekDays && firm.workweekDays.length ? firm.workweekDays : [1, 2, 3, 4, 5];
  const isWorkingDay = (d) => {
    const dow = isoDow(d);
    if (holidaySet.has(d)) return false;
    if (!workweek.includes(dow)) return false;
    if (dow === 6) {
      const occ = Math.ceil(Number(d.slice(8, 10)) / 7);
      if (firm.saturdayPolicy === "all_off") return false;
      if (firm.saturdayPolicy === "second_fourth_off" && (occ === 2 || occ === 4)) return false;
      if (firm.saturdayPolicy === "first_third_off" && (occ === 1 || occ === 3)) return false;
    }
    return true;
  };

  // Categories and meeting / visit types (reuse the firm's own when they exist)
  const categoryId = {};
  for (const c of CATEGORIES) {
    if (existing.categories[c]) { categoryId[c] = existing.categories[c]; continue; }
    const id = uuid();
    categoryId[c] = id;
    P.categories.push({ id, firmId, name: c, slug: c.toLowerCase(), description: `${c} projects`, isActive: true });
  }
  const meetingTypeId = {};
  for (const n of MEETING_TYPES) {
    const key = env.typeKey(n);
    if (existing.meetingTypes[key]) meetingTypeId[n] = existing.meetingTypes[key];
    else { const id = uuid(); meetingTypeId[n] = id; P.meetingTypes.push({ id, firmId, name: n, nameKey: key, createdById: admin.id }); }
  }
  const visitTypeId = {};
  for (const n of VISIT_TYPES) {
    const key = env.typeKey(n);
    if (existing.visitTypes[key]) visitTypeId[n] = existing.visitTypes[key];
    else { const id = uuid(); visitTypeId[n] = id; P.visitTypes.push({ id, firmId, name: n, nameKey: key, createdById: admin.id }); }
  }

  // Clients (one per distinct name)
  const clientIds = {};
  const clientRows = {};
  for (const pr of PROJECTS) {
    const [contact, company] = pr.client;
    if (clientIds[contact]) continue;
    const id = uuid();
    clientIds[contact] = id;
    const town = pr.loc.split(", ").pop();
    const slugName = contact.toLowerCase().replace(/^(dr|fr)\.\s+/, "").replace(/[^a-z ]/g, "").trim().replace(/\s+/g, ".");
    const row = {
      id, firmId, name: contact, company, phone: `+91 90000 ${String(30300 + Object.keys(clientIds).length * 53).slice(-5)}`, email: `${slugName}@example.com`,
      address: `${pr.loc}, Kerala`, stateCode: KERALA, gstin: null, notes: company ? `Contact person for ${company}` : `Owner, ${town}`,
    };
    clientRows[contact] = row;
    P.clients.push(row);
  }

  // Codes: continue after the firm's existing numbers for each year
  const nextCode = (bucket, year) => { bucket[year] = (bucket[year] || 0) + 1; return bucket[year]; };
  const projCodeSeq = { ...existing.projectCodeMax };
  const meetCodeSeq = { ...existing.meetingCodeMax };
  const visitCodeSeq = { ...existing.visitCodeMax };

  const invoiceQueue = []; // issued and draft invoices, numbered in date order at the end
  let leadCount = 0;
  const usedStarts = new Set();

  PROJECTS.forEach((pr, pi) => {
    const lead = leads[pr.t];
    const team = teamOf(pr.t).filter((p) => p.role === "staff");
    const site = team.find((p) => p.site);
    const projectId = uuid();

    // Timeline
    const dur = STAGES.map((s) => Math.max(10, Math.round(s.days * pr.scale * (0.85 + rnd() * 0.3))));
    let anchor = addDays(today, -1); // the last day work happened (yesterday for live projects, so nothing is dated later today)
    if (pr.status === "completed") anchor = addDays(today, -rint(25, 260));
    if (pr.status === "on_hold") anchor = addDays(today, -rint(25, 80));
    if (pr.status === "cancelled") anchor = addDays(today, -rint(40, 120));
    const sCur = pr.stage;
    const elapsed = dur.slice(0, sCur).reduce((a, b) => a + b, 0) + Math.round(pr.f * dur[sCur]);
    let start = officeDay(addDays(anchor, -elapsed));
    while (usedStarts.has(start)) start = officeDay(addDays(start, 1));
    usedStarts.add(start);
    const stageStart = []; let cursor = start;
    for (let i = 0; i < STAGES.length; i++) { stageStart.push(cursor); cursor = addDays(cursor, dur[i]); }
    const stageEnd = stageStart.map((s, i) => addDays(s, dur[i]));
    const finished = (i) => pr.status === "completed" || i < sCur;
    const expectedEnd = stageEnd[STAGES.length - 1];
    const actualEnd = pr.status === "completed" ? anchor : null;
    const holdFrom = pr.status === "on_hold" ? anchor : null;
    const lastWorkDay = anchor;

    const year = Number(start.slice(0, 4));
    const code = `ARC-${year}-${String(nextCode(projCodeSeq, year)).padStart(3, "0")}`;
    const client = clientRows[pr.client[0]];
    const members = [lead, ...team.filter((p) => p.joined <= lastWorkDay)];
    const projectRow = {
      id: projectId, firmId, clientId: client.id, teamLeadId: lead.id, name: pr.name, clientName: pr.client[1] || pr.client[0],
      status: pr.status === "completed" ? "active" : pr.status, location: pr.loc, startDate: at(start, "09:30"), expectedEndDate: at(expectedEnd, "18:00"),
      actualEndDate: actualEnd ? at(actualEnd, "18:00") : null, projectValue: pr.value, feeAgreed: pr.fee, feeStructure: "per_stage",
      description: `${pr.cat} project: ${pr.name.toLowerCase().includes("interior") ? "interior fit-out" : "architecture and site supervision"} for ${pr.client[1] || pr.client[0]} at ${pr.loc}.`,
      code, floors: pr.floors, categoryId: categoryId[pr.cat], createdAt: at(start, "10:15"),
      ...(pr.hold ? { statusReason: pr.hold.reason, statusEffectiveDate: at(holdFrom, "10:00"), expectedResumeDate: at(addDays(today, rint(30, 75)), "10:00"), statusNote: pr.hold.note } : {}),
    };
    P.projects.push(projectRow);
    if (pr.status === "completed") P.completeLater.push(projectId);
    log(lead.id, projectId, "project", projectId, "created", `Project ${pr.name} (${code}) was created`, at(start, "10:15"));

    // Team on the project
    for (const m of members) {
      const joinedProject = maxDay(start, m.joined);
      P.projectStaff.push({ projectId, userId: m.id, status: "active", assignedAt: at(joinedProject, "10:30") });
      if (m.role === "staff") log(lead.id, projectId, "project_staff", projectId, "project_membership_added", `${m.name} was added to ${pr.name}`, at(joinedProject, "10:30"), { userId: m.id });
    }

    // Contractors
    const disciplines = pr.cat === "Interior" ? ["interior", "electrical"] : pr.cat === "Hospitality" ? ["structural", "civil", "landscape"] : ["structural", "civil", "electrical", "plumbing"];
    if (pr.value > 40000000) disciplines.push("mep");
    for (const d of disciplines) P.contractors.push({ id: uuid(), firmId, projectId, name: pick(CONTRACTORS[d]), discipline: d, createdById: lead.id, createdAt: at(addDays(start, rint(1, 20)), "11:00") });

    // Stages and tasks (one sequence per project: only the first unfinished task is open)
    const stageIds = [];
    let openTask = null;
    let order = 0;
    STAGES.forEach((st, i) => {
      const stageId = uuid();
      stageIds.push(stageId);
      const sStart = stageStart[i];
      const sEnd = stageEnd[i];
      const done = finished(i);
      const current = !done && i === sCur;
      const actualStageEnd = done ? minDay(addDays(sEnd, rint(-3, 6)), lastWorkDay) : null;
      P.stages.push({
        id: stageId, projectId, name: st.name, order: i + 1, status: done ? "completed" : current ? "in_progress" : "pending",
        isClientApprovalRequired: st.approval, clientApprovalStatus: st.approval ? (done ? "approved" : current && pr.f > 0.6 ? "pending" : null) : null,
        clientApprovedAt: st.approval && done ? at(actualStageEnd, "16:00") : null, startDate: done || current ? at(sStart, "09:30") : null,
        plannedEndDate: at(sEnd, "18:00"), actualEndDate: done ? at(actualStageEnd, "18:00") : null, createdAt: at(start, "10:15"),
      });
      if (done) log(lead.id, projectId, "stage", stageId, "status_changed", `${st.name} was completed`, at(actualStageEnd, "17:30"), { toStatus: "completed" });
      if (done || current) log(lead.id, projectId, "stage", stageId, "status_changed", `${st.name} started`, at(sStart, "10:00"), { toStatus: "in_progress" });

      const n = st.tasks.length;
      const doneCount = done ? n : current ? Math.floor(pr.f * n) : 0;
      st.tasks.forEach(([title, priority], k) => {
        const taskId = uuid();
        order += 1;
        const tStart = addDays(sStart, Math.floor((k * dur[i]) / n));
        const tDue = officeDay(addDays(sStart, Math.floor(((k + 1) * dur[i]) / n)));
        const pool = [...team.filter((p) => joinedBy(p, tStart))];
        const assignee = st.name === "Construction" || title.includes("Walkthrough") ? site && joinedBy(site, tStart) ? site : lead : pool.length ? pool[(pi + k + i) % pool.length] : lead;
        const reviewer = assignee.id === lead.id ? admin : lead;
        const row = {
          id: taskId, firmId, projectId, stageId, assigneeId: assignee.id, assignerId: lead.id, title, order: k + 1, priority,
          dueDate: at(tDue, "18:00"), startDate: at(tStart, "09:30"), createdAt: at(start, "10:20"), status: "future", revisionCount: 0, tags: [],
        };
        if (k < doneCount) {
          const finish = minDay(addDays(tDue, rint(-3, 2)), lastWorkDay);
          const submitted = minDay(addDays(finish, -1), finish);
          const startedOn = minDay(tStart, submitted);
          const hadRework = chance(0.18);
          Object.assign(row, {
            status: "completed", startedAt: at(startedOn, "10:05"), firstSubmittedAt: at(hadRework ? maxDay(startedOn, addDays(submitted, -3)) : submitted, "16:40"),
            lastSubmittedAt: at(submitted, "16:40"), completedAt: at(finish, "11:30"), approvedAt: at(finish, "11:30"), approvalStatus: "approved",
            approvalNote: "Approved", approvedById: reviewer.id, revisionCount: hadRework ? 1 : 0,
          });
          log(assignee.id, projectId, "task", taskId, "start", `Started "${title}"`, at(startedOn, "10:05"));
          log(assignee.id, projectId, "task", taskId, "updated", `Submitted "${title}" for review`, at(submitted, "16:40"), { toStatus: "submitted_for_review" });
          log(reviewer.id, projectId, "task", taskId, "approved", `Approved "${title}"`, at(finish, "11:30"), { toStatus: "completed" });
        } else if (k === doneCount && (current || (!done && i === sCur))) {
          // The one open task of the project
          if (pr.status === "cancelled") {
            row.status = "cancelled";
          } else {
            const kinds = pr.status === "on_hold" ? ["in_progress", "active"] : ["in_progress", "submitted_for_review", "revision_requested", "active", "in_progress"];
            const kind = kinds[pi % kinds.length];
            row.status = kind;
            const startedOn = minDay(tStart, lastWorkDay);
            if (kind !== "active") {
              row.startedAt = at(startedOn, "09:50");
              log(assignee.id, projectId, "task", taskId, "start", `Started "${title}"`, at(startedOn, "09:50"));
            }
            if (kind === "submitted_for_review" || kind === "revision_requested") {
              const sub = minDay(addDays(startedOn, rint(2, 6)), addDays(lastWorkDay, -1));
              row.firstSubmittedAt = at(maxDay(sub, startedOn), "17:10");
              row.lastSubmittedAt = row.firstSubmittedAt;
              log(assignee.id, projectId, "task", taskId, "updated", `Submitted "${title}" for review`, row.firstSubmittedAt, { toStatus: "submitted_for_review" });
              P.comments.push({ id: uuid(), firmId, taskId, authorId: assignee.id, body: "Uploaded the drawings to the project folder. Please review the revised layout.", createdAt: row.firstSubmittedAt });
            }
            if (kind === "revision_requested") {
              const back = minDay(addDays(maxDay(sub0(row), startedOn), 1), lastWorkDay);
              Object.assign(row, { approvalStatus: "revision_requested", approvalNote: "Toilet sizes do not match the client's brief; please revise and resubmit.", revisionCount: 1 });
              P.comments.push({ id: uuid(), firmId, taskId, authorId: reviewer.id, body: `@${assignee.name.split(" ")[0]} toilet sizes need to match the brief. Also check the staircase headroom.`, mentionedUserIds: [assignee.id], createdAt: at(back, "11:20") });
              log(reviewer.id, projectId, "task", taskId, "revision_requested", `Asked for rework on "${title}"`, at(back, "11:20"), { toStatus: "revision_requested" });
            }
            if (pr.status === "active" && tDue < today && chance(0.6)) Object.assign(row, { isAtRisk: true, riskReason: pick(["Waiting for consultant inputs", "Client feedback delayed", "Revised survey data needed"]) });
            // Subtasks for the open task
            const subs = ["Collect inputs and references", "Prepare first draft", "Internal check with team lead"];
            subs.forEach((s, si) => {
              const completed = kind !== "active" && si === 0 ? true : kind === "submitted_for_review" ? true : false;
              P.subtasks.push({ id: uuid(), taskId, title: s, completed, createdById: lead.id, assignedToId: assignee.id, createdAt: at(tStart, "09:40"), completedAt: completed ? at(minDay(addDays(tStart, si + 1), lastWorkDay), "15:00") : null });
            });
            openTask = row;
          }
        } else if (pr.status === "cancelled" && !done) {
          row.status = "cancelled";
        }
        P.tasks.push(row);
      });
    });
    void openTask;

    // Finance: fee history, payment schedule, invoices
    {
      const fee = pr.fee;
      P.feeChanges.push({ id: uuid(), firmId, projectId, oldFee: null, newFee: pi % 6 === 1 ? Math.round(fee * 0.88) : fee, reason: "", createdById: admin.id, createdAt: at(start, "10:30") });
      if (pi % 6 === 1) {
        const when = minDay(addDays(start, Math.round(dur[0] * 1.5)), lastWorkDay);
        P.feeChanges.push({ id: uuid(), firmId, projectId, oldFee: Math.round(fee * 0.88), newFee: fee, reason: "Scope increased: client added a basement parking level and a terrace garden", createdById: admin.id, createdAt: at(when, "12:00") });
        log(admin.id, projectId, "project", projectId, "updated", `Fee revised from ₹${Math.round(fee * 0.88).toLocaleString("en-IN")} to ₹${fee.toLocaleString("en-IN")}`, at(when, "12:00"));
      }
      const amounts = PAY_SPLIT.map((pct) => Math.round((fee * pct) / 100));
      amounts[amounts.length - 1] = fee - amounts.slice(0, -1).reduce((a, b) => a + b, 0);
      amounts.forEach((amount, i) => {
        const milestoneId = uuid();
        P.milestones.push({ id: milestoneId, firmId, projectId, name: PAY_NAMES[i], order: i + 1, amount, stageId: stageIds[i], expectedDate: i === 0 ? start : stageEnd[i], createdById: admin.id, createdAt: at(start, "10:40") });
        // Invoice the advance on signing and every finished stage; the current stage gets a draft on some projects
        const billable = i === 0 ? true : finished(i);
        if (billable) {
          const invDay = officeDay(i === 0 ? addDays(start, 2) : minDay(addDays(stageEnd[i], rint(0, 5)), lastWorkDay));
          if (invDay > today) return;
          invoiceQueue.push({ projectId, project: pr, client, milestoneId, amount, invDay, desc: `${PAY_NAMES[i]} (${STAGES[i].name})`, lastWorkDay, pi });
        } else if (i === sCur && pr.status === "active" && pi % 4 === 2) {
          invoiceQueue.push({ projectId, project: pr, client, milestoneId, amount, invDay: officeDay(minDay(addDays(today, -2), today)), desc: `${PAY_NAMES[i]} (${STAGES[i].name})`, draft: true, pi });
        }
      });
    }

    // Meetings
    const meetingPlan = [];
    meetingPlan.push({ title: "Project kick-off with client", type: "Project kick-off", day: officeDay(addDays(start, 2)), client: true, mode: "in_person" });
    if (finished(0) || sCur > 0) meetingPlan.push({ title: "Concept presentation", type: "Client presentation", day: officeDay(addDays(stageEnd[0], -3)), client: true, mode: "in_person" });
    if (finished(1) || sCur > 1) meetingPlan.push({ title: "3D walkthrough review with client", type: "Client presentation", day: officeDay(addDays(stageEnd[1], -4)), client: true, mode: "in_person" });
    if (finished(1) || (sCur === 1 && pr.f > 0.3)) meetingPlan.push({ title: "Internal design review", type: "Design review", day: officeDay(addDays(stageStart[1], Math.round(dur[1] / 2))), client: false, mode: "in_person" });
    if (finished(2) || (sCur === 2 && pr.f > 0.3)) meetingPlan.push({ title: "Structural and MEP coordination", type: "Consultant coordination", day: officeDay(addDays(stageStart[2], Math.round(dur[2] / 3))), client: false, mode: "phone", consultants: ["Structural consultant", "MEP consultant"] });
    if (finished(3) || (sCur === 3 && pr.f > 0.5)) meetingPlan.push({ title: "Tender evaluation discussion", type: "Client discussion", day: officeDay(addDays(stageEnd[3], -5)), client: true, mode: "in_person" });
    if (finished(4) || (sCur === 4 && pr.f > 0.3)) meetingPlan.push({ title: "Site progress review", type: "Site briefing", day: officeDay(addDays(stageStart[4], Math.round(dur[4] / 3))), client: true, mode: "in_person" });
    if (pi % 4 === 1 && start < addDays(lastWorkDay, -20)) meetingPlan.push({ title: "Budget discussion", type: "Client discussion", day: officeDay(addDays(start, Math.round(daysBetween(start, lastWorkDay) / 2))), client: true, mode: "phone", cancel: true });
    if (pr.status === "active") {
      meetingPlan.push({ title: pick(["Weekly progress review", "Design changes discussion", "Material selection meeting", "Client feedback session"]), type: pick(["Client discussion", "Internal review", "Design review"]), day: officeDay(addDays(today, rint(2, 16))), client: chance(0.6), mode: "in_person", future: true });
      if (pi % 5 === 0) meetingPlan.push({ title: "Follow-up on approvals", type: "Client discussion", day: officeDay(addDays(today, -rint(3, 9))), client: true, mode: "phone", pending: true });
    }
    for (const m of meetingPlan) {
      if (m.day > lastWorkDay && !m.future) continue;
      if (m.pending && m.day >= today) continue;
      const day = m.day;
      const time = pick(["10:00", "10:30", "11:00", "14:30", "15:00", "16:00"]);
      const duration = pick([45, 60, 60, 90]);
      const createdOn = minDay(maxDay(start, addDays(day, -rint(3, 8))), addDays(today, -1));
      const cy = Number(createdOn.slice(0, 4));
      const id = uuid();
      const startsAt = at(day, time);
      const row = {
        id, firmId, projectId, title: m.title, date: day, time, startsAt, durationMinutes: duration, mode: m.mode,
        location: m.mode === "in_person" ? (m.type === "Site briefing" ? `Site, ${pr.loc}` : "Studio conference room") : null,
        clientAttending: m.client, agenda: `Discuss ${m.title.toLowerCase()} for ${pr.name}.`, status: "scheduled", createdById: lead.id,
        code: `MT-${cy}-${String(nextCode(meetCodeSeq, cy)).padStart(3, "0")}`, meetingTypeId: meetingTypeId[m.type], organiserId: lead.id,
        consultants: m.consultants || [], createdAt: at(createdOn, "12:00"),
      };
      P.meetings.push(row);
      const invited = [lead, ...members.filter((p) => p.id !== lead.id && p.joined <= day).slice(0, rint(1, 2))];
      const held = !m.future && !m.cancel && !m.pending && day <= lastWorkDay;
      invited.forEach((u, ui) => P.meetingAttendees.push({ meetingId: id, userId: u.id, attended: held ? !(ui > 0 && chance(0.15)) : null, createdAt: at(createdOn, "12:00") }));
      log(lead.id, projectId, "meeting", id, "created", `Meeting "${m.title}" scheduled for ${day} ${time}`, at(createdOn, "12:00"));
      if (held) {
        const end = new Date(startsAt.getTime() + duration * 60000);
        P.meetingUpdates.push({
          id, data: {
            status: "held", heldAt: end, heldById: lead.id, outcome: pick(MEETING_OUTCOMES), minutesNotes: `Attendees reviewed ${m.title.toLowerCase()}. Points agreed are listed in the action items.`,
            minutesStatus: "final", minutesFinalisedAt: new Date(end.getTime() + 3600000), minutesFinalisedById: lead.id, actualStartAt: startsAt, actualEndAt: end,
          },
        });
        log(lead.id, projectId, "meeting", id, "updated", `Meeting "${m.title}" was held`, end);
        const owner = invited[invited.length - 1];
        const due = addDays(day, 7);
        const isDone = due < addDays(today, -3) || pr.status !== "active";
        P.actionItems.push({
          id: uuid(), firmId, projectId, meetingId: id, title: pick(["Share revised plan with client", "Update drawings with agreed changes", "Send BOQ to the client", "Collect consultant inputs"]),
          ownerKind: "staff", ownerId: owner.id, ownerName: null, dueDate: due, status: isDone ? "done" : "open",
          doneAt: isDone ? at(minDay(addDays(day, rint(2, 6)), lastWorkDay < today ? lastWorkDay : today), "15:30") : null, doneById: isDone ? owner.id : null,
          createdById: lead.id, createdAt: end,
        });
      } else if (m.cancel) {
        const cancelledOn = maxDay(createdOn, addDays(day, -1));
        P.meetingUpdates.push({ id, data: { status: "cancelled", cancelledAt: at(cancelledOn, "17:00"), cancelledById: lead.id, cancelReason: "Client asked to postpone; will set a new date after the bank meeting." } });
        log(lead.id, projectId, "meeting", id, "cancelled", `Meeting "${m.title}" was cancelled`, at(cancelledOn, "17:00"));
      }
    }

    // Site visits: survey at the start, regular checks during construction, handover walkthrough
    const visitPlan = [];
    visitPlan.push({ purpose: "Site survey and measurements", day: officeDay(addDays(start, 5)), type: null, report: false });
    if (pr.cat !== "Interior" && (finished(4) || sCur === 4)) {
      const cStart = stageStart[4];
      const cEnd = finished(4) ? stageEnd[4] : lastWorkDay;
      const span = daysBetween(cStart, cEnd);
      const count = Math.min(8, Math.max(1, Math.floor(span / 21)));
      for (let v = 0; v < count; v++) {
        const day = officeDay(addDays(cStart, Math.round(((v + 0.5) * span) / count)));
        const totalFrac = daysBetween(cStart, day) / dur[4];
        const type = VISIT_TYPES[Math.min(8, Math.floor(totalFrac * 9))];
        visitPlan.push({ purpose: type, day, type, report: true });
      }
      if (pr.status === "active" && sCur === 4) {
        visitPlan.push({ purpose: "Weekly site inspection", day: officeDay(addDays(today, rint(1, 9))), type: VISIT_TYPES[Math.min(8, Math.floor((daysBetween(cStart, today) / dur[4]) * 9) + 1)], future: true });
        if (pi % 3 === 0) visitPlan.push({ purpose: "Concrete cube test witnessing", day: officeDay(addDays(today, -rint(2, 6))), type: null, pending: true });
        if (pi % 2 === 0) visitPlan.push({ purpose: "Slab reinforcement check", day: officeDay(addDays(today, -rint(12, 30))), type: "Slab & shuttering check", cancel: true });
      }
    }
    if (pr.cat === "Interior" && (finished(4) || sCur >= 4)) visitPlan.push({ purpose: "Fit-out progress check", day: officeDay(addDays(stageStart[4], Math.round(dur[4] / 2))), type: "Finishing check", report: true });
    if (finished(5) || sCur === 5) visitPlan.push({ purpose: "Final handover walkthrough", day: officeDay(minDay(addDays(stageStart[5], Math.round(dur[5] * 0.6)), lastWorkDay)), type: "Final handover", report: true });

    let lastReportDay = null;
    const visitRows = [];
    for (const v of visitPlan) {
      if (v.day > lastWorkDay && !v.future) continue;
      if (v.pending && v.day >= today) continue;
      const time = pick(["09:30", "10:00", "10:30", "14:00", "15:00"]);
      const createdOn = minDay(maxDay(start, addDays(v.day, -rint(2, 6))), addDays(today, -1));
      const cy = Number(createdOn.slice(0, 4));
      const id = uuid();
      const assignee = site && site.joined <= v.day ? site : lead;
      const startsAt = at(v.day, time);
      const row = {
        id, firmId, projectId, purpose: v.purpose, date: v.day, time, startsAt, durationMinutes: 120, location: pr.loc, clientAttending: chance(0.3),
        agenda: `Check ${v.purpose.toLowerCase()} against GFC drawings.`, status: "scheduled", createdById: lead.id,
        code: `SV-${cy}-${String(nextCode(visitCodeSeq, cy)).padStart(3, "0")}`, visitTypeId: v.type ? visitTypeId[v.type] : null, assigneeId: assignee.id, createdAt: at(createdOn, "11:00"),
      };
      P.visits.push(row);
      const attendees = assignee.id === lead.id ? [lead] : [assignee, ...(chance(0.5) ? [lead] : [])];
      const held = !v.future && !v.cancel && !v.pending;
      attendees.forEach((u) => P.visitAttendees.push({ siteVisitId: id, userId: u.id, attended: held ? true : null, createdAt: at(createdOn, "11:00") }));
      log(lead.id, projectId, "site_visit", id, "created", `Site visit "${v.purpose}" planned for ${v.day}`, at(createdOn, "11:00"));
      if (held) {
        const end = new Date(startsAt.getTime() + 120 * 60000);
        const obs = v.report ? pick(MOOD.work) : "Site measured and levels taken; existing trees and the drain on the east side noted.";
        P.visitUpdates.push({ id, data: { status: "held", heldAt: end, heldById: assignee.id, observations: obs } });
        log(assignee.id, projectId, "site_visit", id, "updated", `Site visit "${v.purpose}" was held`, end);
        visitRows.push({ id, day: v.day, time, assignee, report: v.report });
      } else if (v.cancel) {
        P.visitUpdates.push({ id, data: { status: "cancelled", cancelledAt: at(addDays(v.day, -1), "18:00"), cancelledById: lead.id, cancelReason: "Heavy rain forecast; contractor postponed the slab work." } });
        log(lead.id, projectId, "site_visit", id, "cancelled", `Site visit "${v.purpose}" was cancelled`, at(addDays(v.day, -1), "18:00"));
      }
    }
    visitRows.forEach((v, vi) => {
      if (!v.report) return;
      const next = visitRows[vi + 1];
      const arrived = v.time;
      const left = hhmm(Math.min(toMins(arrived) + rint(90, 180), 23 * 60));
      const hasIssue = vi % 3 === 1;
      const reportId = uuid();
      P.siteReports.push({
        id: reportId, firmId, projectId, siteVisitId: v.id, date: v.day, reportedById: v.assignee.id, weather: pick(MOOD.weather), workCompleted: pick(MOOD.work),
        mistakesOrIssues: hasIssue ? pick(MOOD.issues) : null, materialsReceived: pick(MOOD.materials), workersPresent: rint(6, 28), arrivedTime: arrived, leftTime: left,
        decisions: pick(MOOD.decisions), followUpPriority: hasIssue ? "high" : pick(["low", "medium"]), nextVisitDate: next ? next.day : null, createdAt: at(v.day, left),
      });
      log(v.assignee.id, projectId, "site_report", reportId, "created", `Site report filed for ${v.day}`, at(v.day, left));
      lastReportDay = v.day;
      if (hasIssue) {
        const resolved = daysBetween(v.day, today) > 14;
        const issueId = uuid();
        P.siteIssues.push({
          id: issueId, firmId, projectId, raisedOnVisitId: v.id, title: pick(["Cover to reinforcement short", "Wall alignment off drawing", "Water logging near sump", "Uneven tile joints", "Opening size mismatch"]),
          description: pick(MOOD.issues), priority: pick(["high", "medium"]), status: resolved ? "resolved" : "open", assigneeId: v.assignee.id, dueDate: addDays(v.day, 7), raisedById: v.assignee.id,
          resolvedAt: resolved ? at(addDays(v.day, rint(3, 10)), "16:00") : null, resolvedById: resolved ? v.assignee.id : null, resolutionNote: resolved ? "Contractor corrected it; checked on the next visit." : null,
          createdAt: at(v.day, left),
        });
        log(v.assignee.id, projectId, "site_issue", issueId, "raised", `Site issue raised: ${P.siteIssues[P.siteIssues.length - 1].title}`, at(v.day, left));
      }
    });
    void lastReportDay;

    // CRM: the won lead behind this project
    leadCount += 1;
    const leadId = uuid();
    const leadOpened = addDays(start, -rint(20, 60));
    const owner = pr.t === 0 ? admin : lead;
    P.leads.push({
      id: leadId, firmId, name: pr.client[0], company: pr.client[1] || "", phone: client.phone, email: client.email, projectType: pr.cat, location: pr.loc, expectedFee: pr.fee,
      source: pick(["referral", "referral", "walk_in", "website", "social_media"]), stage: "won", ownerId: owner.id, followUpDate: null, followUpNote: "", lostReason: "",
      closedAt: at(addDays(start, -1), "17:00"), clientId: client.id, projectId, createdById: owner.id, createdAt: at(leadOpened, "11:00"),
    });
    P.leadNotes.push({ id: uuid(), firmId, leadId, kind: "call", text: `First call with ${pr.client[0]}; wants a ${pr.cat.toLowerCase()} project at ${pr.loc}.`, createdById: owner.id, createdAt: at(leadOpened, "11:10") });
    P.leadNotes.push({ id: uuid(), firmId, leadId, kind: "meeting", text: "Met at the studio, shared past work and the fee proposal.", createdById: owner.id, createdAt: at(addDays(leadOpened, 7), "15:00") });
    P.leadNotes.push({ id: uuid(), firmId, leadId, kind: "change", text: "Stage changed to Won", createdById: owner.id, createdAt: at(addDays(start, -1), "17:00") });
    log(owner.id, null, "lead", leadId, "updated", `Lead ${pr.client[0]} was won`, at(addDays(start, -1), "17:00"));
  });

  // Open and lost leads (the pipeline)
  const PIPELINE = [
    ["Deepak Warrier", "", "Residential", "Tripunithura, Kochi", 1350000, "new", "website"],
    ["Ancy Mathew", "", "Interior", "Panampilly Nagar, Kochi", 480000, "new", "social_media"],
    ["Hari Shankar", "Shankar Textiles", "Commercial", "Thrissur Round, Thrissur", 2200000, "contacted", "referral"],
    ["Liya Francis", "", "Residential", "Kottayam Town, Kottayam", 1150000, "contacted", "walk_in"],
    ["Nandakumar P", "Hill View Resorts", "Hospitality", "Munnar, Idukki", 3400000, "proposal_sent", "referral"],
    ["Sabitha Rajan", "", "Residential", "Kannur Town, Kannur", 990000, "proposal_sent", "website"],
    ["Jose Antony", "Antony Jewellers", "Commercial", "MG Road, Kochi", 1650000, "negotiation", "cold_call"],
    ["Sreeja Unnikrishnan", "", "Interior", "Calicut Beach, Kozhikode", 620000, "negotiation", "social_media"],
    ["Mohammed Ashraf", "", "Residential", "Ponnani, Malappuram", 1050000, "lost", "walk_in", "Went with a local contractor who offered design and build together"],
    ["Bindu Raghavan", "Little Steps Play School", "Institutional", "Kalpetta, Wayanad", 1450000, "lost", "referral", "Project postponed for a year; budget not approved"],
    ["Vivek Chandran", "", "Residential", "Kollam Town, Kollam", 1200000, "lost", "website", "Fee higher than the client's budget"],
  ];
  PIPELINE.forEach(([name, company, type, loc, fee, stage, source, lostReason], i) => {
    const id = uuid();
    const owner = i % 3 === 0 ? admin : leads[i % 3];
    const opened = addDays(today, -rint(5, stage === "lost" ? 160 : 70));
    const closed = stage === "lost" ? minDay(addDays(opened, rint(15, 40)), addDays(today, -1)) : null;
    const slugName = name.toLowerCase().replace(/[^a-z ]/g, "").trim().replace(/\s+/g, ".");
    P.leads.push({
      id, firmId, name, company, phone: `+91 90000 ${String(40400 + i * 61).slice(-5)}`, email: `${slugName}@example.com`, projectType: type, location: loc, expectedFee: fee,
      source, stage, ownerId: owner.id, followUpDate: stage === "lost" ? null : addDays(today, i % 4 === 0 ? -2 : rint(1, 12)),
      followUpNote: stage === "lost" ? "" : pick(["Call to check on site documents", "Send revised fee proposal", "Fix a site visit date", "Share sample projects"]),
      lostReason: stage === "lost" ? lostReason : "", closedAt: closed ? at(closed, "17:30") : null, clientId: null, projectId: null, createdById: owner.id, createdAt: at(opened, "10:30"),
    });
    P.leadNotes.push({ id: uuid(), firmId, leadId: id, kind: "call", text: `Enquiry for a ${type.toLowerCase()} project at ${loc}.`, createdById: owner.id, createdAt: at(opened, "10:40") });
    if (stage !== "new") P.leadNotes.push({ id: uuid(), firmId, leadId: id, kind: pick(["meeting", "message"]), text: pick(["Shared portfolio and discussed scope.", "Client sent plot sketch and photos.", "Visited the plot with the client."]), createdById: owner.id, createdAt: at(minDay(addDays(opened, 4), today), "16:00") });
    if (stage === "lost") P.leadNotes.push({ id: uuid(), firmId, leadId: id, kind: "change", text: "Stage changed to Lost", createdById: owner.id, createdAt: at(closed, "17:30") });
    log(owner.id, null, "lead", id, "created", `Lead ${name} was added`, at(opened, "10:30"));
  });
  void leadCount;

  // Invoices and receipts, numbered in date order after the firm's existing ones
  const seller = env.seller;
  const gstRate = seller.gstin ? env.gstRate : 0;
  const prefix = env.invoicePrefix;
  const invSeq = { ...existing.invoiceSeqMax };
  const rcSeq = { ...existing.receiptSeqMax };
  invoiceQueue.sort((a, b) => (a.invDay < b.invDay ? -1 : a.invDay > b.invDay ? 1 : a.pi - b.pi));
  const lastIssuedPerProject = {};
  for (const q of invoiceQueue) if (!q.draft) lastIssuedPerProject[q.projectId] = q.milestoneId;
  const receiptQueue = [];
  for (const q of invoiceQueue) {
    const id = uuid();
    const taxable = money(q.amount);
    const local = KERALA === seller.stateCode || !seller.stateCode;
    const tax = (r) => Math.round(Math.round(taxable * 100) * Math.round(r * 1000) / 100000) / 100;
    const cgst = local ? tax(gstRate / 2) : 0;
    const sgst = cgst;
    const igst = local ? 0 : tax(gstRate);
    const total = money(taxable + cgst + sgst + igst);
    const dueDate = addDays(q.invDay, env.dueDays);
    P.invoices.push({
      id, firmId, projectId: q.projectId, clientId: q.client.id, status: "draft", invoiceDate: q.invDay, dueDate, buyerName: q.client.company || q.client.name,
      buyerAddress: q.client.address, buyerGstin: "", buyerState: KERALA, taxable: 0, gstRate: 0, cgst: 0, sgst: 0, igst: 0, total: 0, notes: "",
      createdById: admin.id, createdAt: at(q.invDay, "11:00"),
    });
    P.invoiceLines.push({ id: uuid(), firmId, invoiceId: id, milestoneId: q.milestoneId, order: 1, description: q.desc, amount: taxable });
    if (q.draft) {
      P.invoiceUpdates.push({ id, data: { taxable, gstRate, cgst, sgst, igst, total } });
      continue;
    }
    const fy = financialYear(q.invDay);
    const seq = nextCode(invSeq, fy);
    const number = docNumber(prefix, fy, seq);
    P.invoiceUpdates.push({ id, data: { status: "issued", number, financialYear: fy, sequence: seq, seller, issuedAt: at(q.invDay, "11:30"), issuedById: admin.id, taxable, gstRate, cgst, sgst, igst, total } });
    log(admin.id, q.projectId, "project", q.projectId, "updated", `Invoice ${number} was issued`, at(q.invDay, "11:30"));
    // Paid, except the latest invoice of a live project (left outstanding, some past due)
    const outstanding = lastIssuedPerProject[q.projectId] === q.milestoneId && q.project.status === "active" && q.pi % 3 !== 0;
    if (outstanding) continue;
    const paidOn = minDay(addDays(q.invDay, rint(3, 24)), addDays(today, -1));
    if (paidOn < q.invDay) continue;
    receiptQueue.push({ invoiceId: id, q, total, taxable, paidOn });
  }
  receiptQueue.sort((a, b) => (a.paidOn < b.paidOn ? -1 : a.paidOn > b.paidOn ? 1 : 0));
  for (const r of receiptQueue) {
    const fy = financialYear(r.paidOn);
    const seq = nextCode(rcSeq, fy);
    const id = uuid();
    const withTds = r.q.client.company && r.taxable >= 30000;
    const tds = withTds ? money(r.taxable * 0.1) : 0;
    const amount = money(r.total - tds);
    P.receipts.push({
      id, firmId, projectId: r.q.projectId, clientId: r.q.client.id, status: "issued", number: docNumber("RC", fy, seq), financialYear: fy, sequence: seq, receivedOn: r.paidOn,
      payerName: r.q.client.company || r.q.client.name, amount, tds, method: pick(["bank", "bank", "upi", "cheque"]), reference: `TXN${String(100000 + seq * 37 + fy).slice(-6)}`,
      note: "", seller, tdsCertificate: withTds && chance(0.5), createdById: admin.id, createdAt: at(r.paidOn, "15:00"),
    });
    P.allocations.push({ id: uuid(), firmId, receiptId: id, invoiceId: r.invoiceId, amount: money(amount + tds), createdById: admin.id, createdAt: at(r.paidOn, "15:00") });
    log(admin.id, r.q.projectId, "project", r.q.projectId, "updated", `Payment ${docNumber("RC", fy, seq)} received`, at(r.paidOn, "15:00"));
  }

  // Leave: 3 to 5 requests per person on different dates, never overlapping
  const LEAVE_TYPES = ["annual", "sick", "casual", "annual", "casual", "sick", "unpaid"];
  const leaveDays = new Map(); // userId -> Set of approved leave days (no attendance then)
  const busyRanges = new Map();
  const reviewerOf = (p) => (p.role === "team_lead" ? admin : leads[p.team]);
  people.forEach((p, idx) => {
    const set = new Set();
    leaveDays.set(p.id, set);
    const ranges = [];
    busyRanges.set(p.id, ranges);
    const from = maxDay("2026-01-05", addDays(p.joined, 30));
    const span = daysBetween(from, addDays(today, 30));
    if (span < 20) return;
    const count = 3 + (idx % 3);
    let attempts = 0;
    while (ranges.length < count && attempts < 60) {
      attempts += 1;
      const type = LEAVE_TYPES[(idx + ranges.length + attempts) % LEAVE_TYPES.length];
      const startD = officeDay(addDays(from, rint(0, span)));
      const len = type === "sick" ? rint(1, 2) : type === "annual" ? rint(2, 4) : type === "unpaid" ? rint(2, 3) : 1;
      let endD = startD; let counted = 1;
      while (counted < len) { endD = addDays(endD, 1); if (isWorkingDay(endD)) counted += 1; }
      if (ranges.some((r) => !(endD < r[0] || startD > r[1]))) continue;
      let days = 0; for (let d = startD; d <= endD; d = addDays(d, 1)) if (isWorkingDay(d)) days += 1;
      if (!days) continue;
      const requestedOn = maxDay(minDay(addDays(startD, -rint(3, 20)), addDays(today, -1)), p.joined);
      let status;
      if (startD > today) status = chance(0.5) ? "pending" : "approved";
      else status = chance(0.12) ? "rejected" : "approved";
      if (type === "sick" && startD <= today) status = "approved";
      const reviewer = reviewerOf(p);
      const reviewedOn = maxDay(requestedOn, minDay(addDays(requestedOn, 1), addDays(today, -1)));
      ranges.push([startD, endD]);
      const row = {
        id: uuid(), firmId, userId: p.id, type, startDate: startD, endDate: endD, days, reason: pick(LEAVE_REASONS[type]), status,
        reviewedById: status === "pending" ? null : reviewer.id, reviewedAt: status === "pending" ? null : at(reviewedOn, "12:30"),
        rejectionNote: status === "rejected" ? "Project submission due that week; please pick another date." : null, createdAt: at(requestedOn, "09:45"),
      };
      P.leaves.push(row);
      log(p.id, null, "leave", row.id, "requested", `${p.name} requested ${type} leave from ${startD} to ${endD}`, at(requestedOn, "09:45"));
      if (status !== "pending") log(reviewer.id, null, "leave", row.id, status, `${status === "approved" ? "Approved" : "Rejected"} leave for ${p.name} (${startD} to ${endD})`, at(reviewedOn, "12:30"));
      if (status === "approved") for (let d = startD; d <= endD; d = addDays(d, 1)) set.add(d);
    }
  });

  // Attendance: every working day from ATTENDANCE_FROM (or the joining day) up to today
  const officeStart = firm.officeStartTime || "09:15";
  const grace = firm.lateGraceMinutes || 0;
  const startM = toMins(officeStart);
  people.forEach((p, idx) => {
    const habit = idx % 5; // some people are usually early, some often late
    for (let d = maxDay(ATTENDANCE_FROM, p.joined); d <= today; d = addDays(d, 1)) {
      if (!isWorkingDay(d)) continue;
      if (leaveDays.get(p.id).has(d)) continue;
      if (chance(0.015)) continue; // an occasional unmarked day
      const isToday = d === today;
      let inM = startM - rint(5, 25) + (habit === 0 ? rint(0, 35) : habit === 1 ? rint(-5, 12) : rint(0, 20));
      if (chance(0.08)) inM += rint(20, 50);
      inM = Math.max(8 * 60, inM);
      if (isToday && nowMinutes < inM + 15) continue; // not in yet
      const lunchOut = 13 * 60 + rint(0, 20);
      const lunchIn = lunchOut + rint(30, 50);
      let outM = 18 * 60 + rint(-20, 70);
      const checkIn = at(d, hhmm(inM));
      const late = inM > startM + grace;
      const lateFields = { lateStatus: late ? "late" : "on_time", lateMinutes: late ? inM - startM : 0, lateReason: null, lateOfficeStartTime: officeStart, lateGraceMinutesApplied: grace };
      const sessionId = uuid();
      const working = isToday && nowMinutes < outM;
      if (working) {
        // Checked in today and still working: the morning block closed at lunch if lunch is over, an open block now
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
      if (chance(0.03)) outM = Math.max(outM, 20 * 60 + rint(0, 40)); // a late evening
      const morning = lunchOut - inM;
      const afternoon = outM - lunchIn;
      P.sessions.push({
        id: sessionId, firmId, userId: p.id, date: d, checkInTime: checkIn, checkOutTime: at(d, hhmm(outM)), status: "checked_out", totalWorkMinutes: morning + afternoon,
        totalBreakMinutes: 0, totalElapsedMinutes: outM - inM, ...lateFields, createdAt: checkIn,
      });
      P.intervals.push({ id: uuid(), sessionId, intervalIndex: 1, checkInTime: checkIn, checkOutTime: at(d, hhmm(lunchOut)), durationMinutes: morning, status: "completed", createdAt: checkIn });
      P.intervals.push({ id: uuid(), sessionId, intervalIndex: 2, checkInTime: at(d, hhmm(lunchIn)), checkOutTime: at(d, hhmm(outM)), durationMinutes: afternoon, status: "completed", createdAt: at(d, hhmm(lunchIn)) });
      if (idx % 4 === 0 && rnd() < 0.08) log(p.id, null, "attendance", sessionId, "checked_out", `${p.name} checked out`, at(d, hhmm(outM)));
    }
  });

  return { P, people };
}
// The first submission day of a task row (string), used when it was sent back for rework.
function sub0(row) { return row.firstSubmittedAt ? row.firstSubmittedAt.toISOString().slice(0, 10) : "1970-01-01"; }

// ─── Checks on the plan, before anything is written ──────────────────────────────────────────────────────────────────────
function checkPlan(P, today) {
  const problems = [];
  const dayRe = /^\d{4}-\d{2}-\d{2}$/; const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
  const emails = new Set(P.users.map((u) => u.email));
  if (emails.size !== 15) problems.push("logins are not 15 distinct values");
  if (new Set(P.users.map((u) => u.name)).size !== 15) problems.push("names are not distinct");
  if (new Set(P.users.map((u) => u.joinedAt.toISOString().slice(0, 10))).size !== 15) problems.push("joining dates are not distinct");
  if (P.projects.length !== 24) problems.push("not 24 projects");
  if (new Set(P.projects.map((p) => p.startDate.toISOString().slice(0, 10))).size !== 24) problems.push("project start dates are not distinct");
  if (new Set(P.projects.map((p) => p.code)).size !== 24) problems.push("project codes repeat");
  for (const m of P.meetings) if (!dayRe.test(m.date) || !timeRe.test(m.time)) problems.push(`meeting ${m.code} date/time`);
  for (const v of P.visits) if (!dayRe.test(v.date) || !timeRe.test(v.time)) problems.push(`visit ${v.code} date/time`);
  if (new Set(P.meetings.map((m) => m.code)).size !== P.meetings.length) problems.push("meeting codes repeat");
  if (new Set(P.visits.map((m) => m.code)).size !== P.visits.length) problems.push("visit codes repeat");
  for (const u of P.meetingUpdates) if (u.data.status === "cancelled" && u.data.cancelReason.replace(/\s/g, "").length < 10) problems.push("cancel reason too short");
  for (const r of P.siteReports) if (r.leftTime <= r.arrivedTime) problems.push(`site report ${r.date} times`);
  const byUser = {};
  for (const l of P.leaves) {
    if (l.status !== "pending" && l.status !== "approved") continue;
    (byUser[l.userId] ||= []).push(l);
  }
  for (const list of Object.values(byUser)) {
    list.sort((a, b) => (a.startDate < b.startDate ? -1 : 1));
    for (let i = 1; i < list.length; i++) if (list[i].startDate <= list[i - 1].endDate) problems.push("overlapping leave");
  }
  const sessKeys = new Set();
  for (const s of P.sessions) {
    const k = `${s.userId}|${s.date}`;
    if (sessKeys.has(k)) problems.push(`two sessions ${k}`);
    sessKeys.add(k);
    if (s.date > today) problems.push("attendance in the future");
    if (s.lateStatus === "late" && !(s.lateMinutes >= 1)) problems.push("late minutes");
  }
  for (const r of P.receipts) if (!(r.amount + r.tds > 0)) problems.push("empty receipt");
  for (const u of P.invoiceUpdates) if (u.data.status === "issued" && !(u.data.taxable > 0)) problems.push("issued invoice with no amount");
  const inv = new Map(P.invoiceUpdates.map((u) => [u.id, u.data]));
  const paid = {};
  for (const a of P.allocations) { paid[a.invoiceId] = money((paid[a.invoiceId] || 0) + a.amount); }
  for (const [id, amt] of Object.entries(paid)) if (amt > inv.get(id).total) problems.push("receipt more than invoice");
  for (const t of P.tasks) if (t.completedAt && t.completedAt.toISOString().slice(0, 10) > today) problems.push("task completed in the future");
  for (const l of P.leads) {
    if (l.stage === "won" && (!l.closedAt || l.followUpDate)) problems.push("won lead");
    if (l.stage === "lost" && (!l.closedAt || !l.lostReason || l.followUpDate)) problems.push("lost lead");
    if (!["won", "lost"].includes(l.stage) && (l.closedAt || l.projectId)) problems.push("open lead");
  }
  for (const a of P.actionItems) if (a.status === "done" && (!a.doneAt || !a.doneById)) problems.push("action item");
  return problems;
}

function summary(P) {
  const count = (arr, key) => arr.reduce((m, x) => ((m[x[key]] = (m[x[key]] || 0) + 1), m), {});
  return {
    people: P.users.length, projects: P.projects.length, projectStatus: count(P.projects.map((p) => ({ s: P.completeLater.includes(p.id) ? "completed" : p.status })), "s"),
    stages: P.stages.length, tasks: P.tasks.length, taskStatus: count(P.tasks, "status"), subtasks: P.subtasks.length, comments: P.comments.length,
    meetings: P.meetings.length, siteVisits: P.visits.length, siteReports: P.siteReports.length, siteIssues: P.siteIssues.length, actionItems: P.actionItems.length,
    clients: P.clients.length, leads: P.leads.length, leadStages: count(P.leads, "stage"), paymentMilestones: P.milestones.length,
    invoices: P.invoices.length, issuedInvoices: P.invoiceUpdates.filter((u) => u.data.status === "issued").length, receipts: P.receipts.length,
    leaves: P.leaves.length, leaveStatus: count(P.leaves, "status"), holidays: P.holidays.length, attendanceDays: P.sessions.length, activityLogs: P.logs.length,
  };
}

// ─── Writing ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function createMany(delegate, rows, size = 500) {
  for (let i = 0; i < rows.length; i += size) await delegate.createMany({ data: rows.slice(i, i + size) });
}

async function main() {
  const firmPlaceholder = { id: "plan-only-firm", timezone: "Asia/Kolkata", officeStartTime: "09:15", lateGraceMinutes: 0, workweekDays: [1, 2, 3, 4, 5], saturdayPolicy: "all_off", name: "DUMMY 1" };
  if (PLAN_ONLY) {
    const now = todayIn("Asia/Kolkata");
    const today = process.env.SEED_TODAY || now.day;
    const env = {
      firm: firmPlaceholder, admin: { id: "plan-only-admin", name: "Admin" }, today, nowMinutes: process.env.SEED_TODAY ? 24 * 60 : now.minutes,
      typeKey: (n) => n.toLowerCase().replace(/\s+/g, " ").trim(),
      existing: { maxEmployeeNo: 0, holidayDates: new Set(), categories: {}, meetingTypes: {}, visitTypes: {}, projectCodeMax: {}, meetingCodeMax: {}, visitCodeMax: {}, invoiceSeqMax: {}, receiptSeqMax: {} },
      seller: { legalName: "DUMMY 1", address: "Kochi, Kerala", stateCode: KERALA, gstin: "", pan: "", email: "", phone: "", sacCode: "", paymentNote: "", terms: "" },
      gstRate: 18, dueDays: 15, invoicePrefix: "D1",
    };
    const { P } = buildPlan(env);
    const problems = checkPlan(P, today);
    console.log(JSON.stringify({ today, ...summary(P) }, null, 2));
    console.log(problems.length ? `PROBLEMS:\n- ${[...new Set(problems)].join("\n- ")}` : "Plan checks passed.");
    for (const u of P.users) console.log(`  ${u.role.padEnd(9)} ${u.name.padEnd(18)} ${u.email.padEnd(16)} joined ${u.joinedAt.toISOString().slice(0, 10)}`);
    process.exit(problems.length ? 1 : 0);
  }

  for (const v of ["DATABASE_URL", "PLATFORM_DATABASE_URL"]) if (!process.env[v]) throw new Error(`${v} is not set. Load the app's .env first.`);
  const { PrismaClient } = require("@prisma/client");
  const bcrypt = require("bcryptjs");
  const platform = new PrismaClient({ datasources: { db: { url: process.env.PLATFORM_DATABASE_URL } } });
  const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  try {
    // 1. Read-only checks with the platform connection
    const firm = await platform.firm.findUnique({ where: { slug: SLUG } });
    if (!firm) throw new Error(`No firm with slug "${SLUG}". Nothing was changed.`);
    const people = TEAMS.flatMap((t) => [t.lead, ...t.staff]);
    const logins = people.map((p) => loginOf(p.name));
    const taken = await platform.user.findMany({ where: { email: { in: logins } }, select: { email: true, firmId: true } });
    const elsewhere = taken.filter((u) => u.firmId !== firm.id);
    if (elsewhere.length) throw new Error(`These logins belong to another firm: ${elsewhere.map((u) => u.email).join(", ")}. Nothing was changed.`);
    if (taken.length === logins.length) { console.log(`${firm.name} (${SLUG}) already has the demo data. Nothing was changed.`); return; }
    if (taken.length) throw new Error(`Only some demo logins exist in ${firm.name}: ${taken.map((u) => u.email).join(", ")}. Nothing was changed.`);
    const admin = await platform.user.findFirst({ where: { firmId: firm.id, role: "admin", status: "active" }, orderBy: { createdAt: "asc" }, select: { id: true, name: true } });
    if (!admin) throw new Error(`${firm.name} has no active admin to record as the creator. Nothing was changed.`);

    const tz = firm.timezone || "Asia/Kolkata";
    const now = todayIn(tz);
    const today = process.env.SEED_TODAY || now.day;
    const hash = await bcrypt.hash(PASSWORD, 10);

    // 2. One transaction as the tenant role, like the app
    const result = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw`WITH s AS (SELECT set_config('role', 'archos_app_role', true) AS r, set_config('app.current_user_id', ${admin.id}, true) AS u, set_config('app.current_firm_id', ${firm.id}, true) AS f) SELECT current_user::text AS role FROM s`;
      if (!rows[0] || rows[0].role !== "archos_app_role") throw new Error("Could not switch to archos_app_role. Nothing was changed.");

      // What the firm already has
      const [profiles, holidays, categories, mTypes, vTypes, projCodes, meetCodes, visitCodes, invSeqs, rcSeqs, settings] = await Promise.all([
        tx.userProfile.findMany({ where: { firmId: firm.id }, select: { employeeId: true } }),
        tx.firmHoliday.findMany({ where: { firmId: firm.id }, select: { date: true } }),
        tx.projectCategory.findMany({ where: { firmId: firm.id }, select: { id: true, name: true } }),
        tx.meetingType.findMany({ where: { firmId: firm.id }, select: { id: true, nameKey: true } }),
        tx.siteVisitType.findMany({ where: { firmId: firm.id }, select: { id: true, nameKey: true } }),
        tx.project.findMany({ where: { firmId: firm.id, code: { not: null } }, select: { code: true } }),
        tx.meeting.findMany({ where: { firmId: firm.id, code: { not: null } }, select: { code: true } }),
        tx.siteVisit.findMany({ where: { firmId: firm.id, code: { not: null } }, select: { code: true } }),
        tx.invoice.groupBy({ by: ["financialYear"], where: { firmId: firm.id, financialYear: { not: null } }, _max: { sequence: true } }),
        tx.receipt.groupBy({ by: ["financialYear"], where: { firmId: firm.id }, _max: { sequence: true } }),
        tx.invoiceSettings.findUnique({ where: { firmId: firm.id } }),
      ]);
      const maxBy = (codes, re) => codes.reduce((m, { code }) => { const x = re.exec(code || ""); if (x) m[+x[1]] = Math.max(m[+x[1]] || 0, +x[2]); return m; }, {});
      const keys = {};
      for (const n of [...MEETING_TYPES, ...VISIT_TYPES]) { const r = await tx.$queryRaw`SELECT fn_site_visit_type_key(${n}) AS k`; keys[n] = r[0].k; }
      const existing = {
        maxEmployeeNo: profiles.reduce((m, p) => { const x = /^EMP-(\d+)$/.exec(p.employeeId || ""); return x ? Math.max(m, +x[1]) : m; }, 100),
        holidayDates: new Set(holidays.map((h) => h.date)),
        categories: Object.fromEntries(categories.map((c) => [c.name, c.id])),
        meetingTypes: Object.fromEntries(mTypes.map((t) => [t.nameKey, t.id])),
        visitTypes: Object.fromEntries(vTypes.map((t) => [t.nameKey, t.id])),
        projectCodeMax: maxBy(projCodes, /^ARC-(\d{4})-(\d+)$/), meetingCodeMax: maxBy(meetCodes, /^MT-(\d{4})-(\d+)$/), visitCodeMax: maxBy(visitCodes, /^SV-(\d{4})-(\d+)$/),
        invoiceSeqMax: Object.fromEntries(invSeqs.map((r) => [r.financialYear, r._max.sequence || 0])),
        receiptSeqMax: Object.fromEntries(rcSeqs.map((r) => [r.financialYear, r._max.sequence || 0])),
      };

      // Company details and invoice settings: fill in only what is empty
      const company = {
        legalName: firm.legalName || firm.name, registeredAddress: firm.registeredAddress || "2nd Floor, Pioneer Towers, MG Road, Ernakulam, Kochi, Kerala 682016",
        stateCode: firm.stateCode || KERALA,
      };
      const features = [...new Set([...(firm.enabledFeatures || []), ...MODULES_NEEDED])];
      await tx.firm.update({ where: { id: firm.id }, data: { ...company, enabledFeatures: features } });
      let prefix = settings && settings.prefix;
      if (!prefix) {
        const words = (company.legalName || "INV").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).filter((w) => w && !["THE", "AND", "OF", "PVT", "LTD", "LLP"].includes(w));
        prefix = (words.length > 1 ? words.map((w) => w[0]).join("") : words[0] || "").slice(0, 4) || "INV";
        if (settings) await tx.invoiceSettings.update({ where: { firmId: firm.id }, data: { prefix } });
        else await tx.invoiceSettings.create({ data: { firmId: firm.id, prefix, sacCode: "", gstRate: 18, dueDays: 15, paymentNote: "Bank transfer or UPI to the firm's account. Please quote the invoice number.", terms: "Payment due within 15 days of the invoice date." } });
      }
      const s = settings || { sacCode: "", gstRate: 18, dueDays: 15, paymentNote: "Bank transfer or UPI to the firm's account. Please quote the invoice number.", terms: "Payment due within 15 days of the invoice date." };
      const seller = {
        legalName: company.legalName, address: company.registeredAddress, stateCode: company.stateCode, gstin: firm.gstin || "", pan: firm.pan || "",
        email: firm.billingEmail || firm.email || "", phone: firm.phone || "", sacCode: s.sacCode || "", paymentNote: s.paymentNote || "", terms: s.terms || "",
      };

      const { P } = buildPlan({
        firm, admin, today, nowMinutes: process.env.SEED_TODAY ? 24 * 60 : now.minutes, typeKey: (n) => keys[n], existing,
        seller, gstRate: Number(s.gstRate), dueDays: s.dueDays || 15, invoicePrefix: prefix,
      });
      const problems = checkPlan(P, today);
      if (problems.length) throw new Error(`The generated data failed its checks: ${[...new Set(problems)].join("; ")}. Nothing was changed.`);

      // People
      await createMany(tx.user, P.users.map((u) => ({ ...u, passwordHash: hash })));
      await createMany(tx.userProfile, P.profiles);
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
      return { P, prefix };
    }, { maxWait: 20000, timeout: 15 * 60 * 1000 });

    const { P, prefix } = result;
    console.log(`Done. Demo data added to ${firm.name} (${SLUG}).`);
    console.log(JSON.stringify(summary(P), null, 2));
    console.log(`Invoice prefix: ${prefix}. Modules on: ${MODULES_NEEDED.join(", ")} (plus what the firm had).`);
    console.log(`Logins (password ${PASSWORD}):`);
    for (const u of P.users) console.log(`  ${u.email.padEnd(16)} ${u.name} (${u.role === "team_lead" ? "Team Lead" : "Staff"})`);
    const plan = await platform.firm.findUnique({ where: { id: firm.id }, select: { projectLimitOverride: true, plan: { select: { name: true, projectLimit: true } } } });
    const limit = plan.projectLimitOverride ?? plan.plan.projectLimit;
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
module.exports = { buildPlan, checkPlan };
