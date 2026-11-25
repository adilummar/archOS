/**
 * Pure logic of the meetings / site visits backfill (scripts/backfill_events_from_activitylog.ts): turns a legacy ActivityLog entry
 * into a planned Meeting / SiteVisit, or into a named skip reason, and matches attendee names to users. No database access here.
 *
 * Legacy shape (what the demo seed wrote, one log entry per event, random entityId):
 *   entity "meeting",    action "completed", metadata { kind:"meeting", title, location, attendees:[names], durationMinutes, outcome }
 *   entity "meeting",    action "scheduled", metadata { kind:"meeting", title, date, time, location }
 *   entity "site_visit", action "completed", metadata { kind:"site_visit", purpose, location, visitedBy, durationMinutes, observations }
 * Mapping: meeting/completed -> HELD meeting, meeting/scheduled -> SCHEDULED meeting, site_visit/completed -> HELD site visit.
 * Everything else (other actions, entries written by the new services, which carry no metadata.kind) is skipped with a reason.
 */
import { getDateInTimezone, getTimeInTimezone, localTimeToUtc } from "./timezone";

export const MEETING_MODES = ["in_person", "phone", "google_meet", "teams"] as const;
export const DEFAULT_MEETING_MINUTES = 60;
export const DEFAULT_VISIT_MINUTES = 120;

export interface LegacyLog {
  id: string;
  userId: string | null;
  projectId: string | null;
  entity: string;
  entityId: string;
  action: string;
  description: string;
  metadata: unknown;
  createdAt: Date;
}

export interface PlanContext {
  timezone: string;
  /** project id -> status, for the firm being imported */
  projects: Map<string, string>;
  userIds: Set<string>;
  /** sourceRef values already imported (idempotency) */
  existingSourceRefs: Set<string>;
  /** ids of Meeting / SiteVisit rows that already exist: their own activity entries are not legacy data */
  nativeEntityIds: Set<string>;
  /** entityIds that also have a "completed" legacy entry: a "scheduled" entry for the same entity is superseded */
  completedEntityIds: Set<string>;
}

export type SkipReason =
  | "already_imported"
  | "native_record"
  | "not_legacy_shape"
  | "action_not_mapped"
  | "superseded_by_completed"
  | "no_project"
  | "project_cancelled"
  | "no_organiser"
  | "no_title"
  | "bad_date_or_time";

export interface EventPlan {
  kind: "meeting" | "siteVisit";
  status: "held" | "scheduled";
  sourceRef: string;
  logId: string;
  projectId: string;
  createdById: string;
  title: string; // meeting title / site visit purpose
  date: string;
  time: string;
  startsAt: Date;
  durationMinutes: number;
  location: string | null;
  mode: string | null; // meetings only
  modeDefaulted: boolean;
  notes: string | null; // meeting outcome / site visit observations
  attendeeNames: string[];
  heldAt: Date | null;
  createdAt: Date;
}

export type PlanResult = { plan: EventPlan } | { skip: SkipReason };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const validDate = (s: unknown): s is string => typeof s === "string" && DATE_RE.test(s) && !isNaN(Date.parse(s + "T00:00:00Z")) && new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s;
const text = (v: unknown, max = 4000): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export const sourceRefOf = (logId: string) => `activitylog:${logId}`;

function minutes(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isInteger(v) && v >= 5 && v <= 1440 ? v : fallback;
}

export function planFromLog(log: LegacyLog, ctx: PlanContext): PlanResult {
  const isMeeting = log.entity === "meeting";
  const isVisit = log.entity === "site_visit";
  if (!isMeeting && !isVisit) return { skip: "not_legacy_shape" };

  const ref = sourceRefOf(log.id);
  if (ctx.existingSourceRefs.has(ref)) return { skip: "already_imported" };
  if (ctx.nativeEntityIds.has(log.entityId)) return { skip: "native_record" };

  const meta = obj(log.metadata);
  if (meta.kind !== log.entity) return { skip: "not_legacy_shape" };

  const mapped = (isMeeting && (log.action === "completed" || log.action === "scheduled")) || (isVisit && log.action === "completed");
  if (!mapped) return { skip: "action_not_mapped" };
  if (isMeeting && log.action === "scheduled" && ctx.completedEntityIds.has(log.entityId)) return { skip: "superseded_by_completed" };

  if (!log.projectId || !ctx.projects.has(log.projectId)) return { skip: "no_project" };
  if (log.action === "scheduled" && ctx.projects.get(log.projectId) === "cancelled") return { skip: "project_cancelled" };
  if (!log.userId || !ctx.userIds.has(log.userId)) return { skip: "no_organiser" };

  const title = text(isMeeting ? meta.title : meta.purpose, 300);
  if (!title) return { skip: "no_title" };

  let date: string, time: string, status: "held" | "scheduled";
  if (log.action === "scheduled") {
    if (!validDate(meta.date) || typeof meta.time !== "string" || !TIME_RE.test(meta.time)) return { skip: "bad_date_or_time" };
    date = meta.date; time = meta.time; status = "scheduled";
  } else {
    // a completed entry has no date of its own: it happened when it was recorded, in the firm's local time
    date = getDateInTimezone(log.createdAt, ctx.timezone);
    time = getTimeInTimezone(log.createdAt, ctx.timezone).formatted;
    if (!validDate(date) || !TIME_RE.test(time)) return { skip: "bad_date_or_time" };
    status = "held";
  }

  let attendeeNames: string[] = [];
  if (isMeeting && Array.isArray(meta.attendees) && log.action === "completed") {
    attendeeNames = (meta.attendees as unknown[]).map((n) => text(n, 200)).filter((n): n is string => !!n);
  } else if (isVisit) {
    const v = text(meta.visitedBy, 200);
    if (v) attendeeNames = [v];
  }
  attendeeNames = Array.from(new Set(attendeeNames));

  const requestedMode = typeof meta.mode === "string" && (MEETING_MODES as readonly string[]).includes(meta.mode) ? meta.mode : null;
  return {
    plan: {
      kind: isMeeting ? "meeting" : "siteVisit",
      status,
      sourceRef: ref,
      logId: log.id,
      projectId: log.projectId,
      createdById: log.userId,
      title,
      date,
      time,
      startsAt: localTimeToUtc(date, time, ctx.timezone),
      durationMinutes: minutes(meta.durationMinutes, isMeeting ? DEFAULT_MEETING_MINUTES : DEFAULT_VISIT_MINUTES),
      location: text(meta.location, 500),
      // legacy entries do not record a mode: in_person unless the entry says otherwise (reported in the summary)
      mode: isMeeting ? requestedMode ?? "in_person" : null,
      modeDefaulted: isMeeting && !requestedMode,
      notes: status === "held" ? text(isMeeting ? meta.outcome : meta.observations) : null,
      attendeeNames,
      heldAt: status === "held" ? log.createdAt : null,
      createdAt: log.createdAt,
    },
  };
}

// ─── Names ───────────────────────────────────────────────────────────────────────────────────────────────────────────
export type NameIndex = Map<string, string[]>; // exact trimmed name -> user ids

/** Index of every user of the firm by exact (trimmed, case-sensitive) name. More than one id under a name = ambiguous. */
export function buildNameIndex(users: Array<{ id: string; name: string | null }>): NameIndex {
  const idx: NameIndex = new Map();
  for (const u of users) {
    const n = (u.name ?? "").trim();
    if (!n) continue;
    const list = idx.get(n);
    if (list) list.push(u.id); else idx.set(n, [u.id]);
  }
  return idx;
}

export interface NameMatch { userIds: string[]; unmatched: string[]; ambiguous: string[] }

/** Matches names exactly and uniquely. Unmatched / ambiguous names are returned (never guessed) so the caller can report and skip them. */
export function matchNames(names: string[], idx: NameIndex): NameMatch {
  const userIds: string[] = [], unmatched: string[] = [], ambiguous: string[] = [];
  for (const raw of names) {
    const n = raw.trim();
    const hit = idx.get(n);
    if (!hit) unmatched.push(n);
    else if (hit.length > 1) ambiguous.push(n);
    else if (!userIds.includes(hit[0])) userIds.push(hit[0]);
  }
  return { userIds, unmatched, ambiguous };
}

// ─── Database safety (the script refuses to run unless this passes) ──────────────────────────────────────────────────
export const ALLOWED_DATABASE = "archos_cr_test";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export interface TargetCheck { ok: boolean; reason?: string }

/** Checks a connection string WITHOUT ever returning or logging it: only the verdict and a reason that names no credentials. */
export function checkTarget(connectionString: string | undefined, nodeEnv: string | undefined): TargetCheck {
  if (nodeEnv === "production") return { ok: false, reason: "NODE_ENV is production" };
  if (!connectionString) return { ok: false, reason: "no database connection configured" };
  let u: URL;
  try { u = new URL(connectionString); } catch { return { ok: false, reason: "the connection string is not a valid URL" }; }
  if (!/^postgres(ql)?:$/.test(u.protocol)) return { ok: false, reason: "not a postgres connection" };
  const db = decodeURIComponent(u.pathname.replace(/^\//, ""));
  if (db !== ALLOWED_DATABASE) return { ok: false, reason: `database name is not ${ALLOWED_DATABASE}` };
  if (!LOCAL_HOSTS.has(u.hostname.toLowerCase())) return { ok: false, reason: "database host is not this machine" };
  return { ok: true };
}
