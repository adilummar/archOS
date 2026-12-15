/**
 * Post-completion CLIENT REVISIONS: pure, shared (server + client) rules. No I/O.
 *
 * A client revision is requested against an already COMPLETED task. The task itself is never modified by this
 * workflow; the revision has its own lifecycle. This is deliberately separate from the pre-completion rework flow
 * (TaskRevision / `revision_requested`), and is labelled "Client revision" / "CR#" everywhere to avoid mixing the two.
 *
 *   requested ─assign→ assigned ─start→ in_progress ─submit→ submitted ─(begin review)→ reviewing
 *   submitted|reviewing ─return→ rework_required ─start (resume)→ in_progress  (SAME revision, same number)
 *   submitted|reviewing ─approve→ approved + closed (one step)
 *   any open status ─cancel→ cancelled
 */

export const CLIENT_REVISION_STATUSES = [
  "requested", "assigned", "in_progress", "submitted", "reviewing", "rework_required", "approved", "closed", "cancelled",
] as const;
export type ClientRevisionStatus = (typeof CLIENT_REVISION_STATUSES)[number];

/** Terminal statuses: no further action. Everything else is "open" (the task shows "Revision Ongoing"). */
export const CLIENT_REVISION_TERMINAL_STATUSES: readonly ClientRevisionStatus[] = ["approved", "closed", "cancelled"];
export const CLIENT_REVISION_OPEN_STATUSES: readonly ClientRevisionStatus[] = [
  "requested", "assigned", "in_progress", "submitted", "reviewing", "rework_required",
];

export function isClientRevisionOpen(status: string): boolean {
  return (CLIENT_REVISION_OPEN_STATUSES as readonly string[]).includes(status);
}

export const CLIENT_REVISION_SOURCES = ["phone", "email", "meeting", "site_visit", "other"] as const;
export type ClientRevisionSource = (typeof CLIENT_REVISION_SOURCES)[number];
export const CLIENT_REVISION_SOURCE_LABELS: Record<ClientRevisionSource, string> = {
  phone: "Phone call", email: "Email", meeting: "Meeting", site_visit: "Site visit", other: "Other",
};

export type ClientRevisionActionOwner = "assigner" | "staff" | "reviewer" | "none";

export interface ClientRevisionActionState {
  status: ClientRevisionStatus;
  statusLabel: string;
  /** Persisted in TaskClientRevision.actionOwner (and tied to status by a DB CHECK). */
  owner: ClientRevisionActionOwner;
  ownerLabel: string;
  action: string;
}

const STATE_TABLE: Record<ClientRevisionStatus, Omit<ClientRevisionActionState, "status">> = {
  requested:       { statusLabel: "Client Revision Requested", owner: "assigner", ownerLabel: "Admin / Team Lead to assign", action: "Assign the revision to a staff member" },
  assigned:        { statusLabel: "Revision Assigned",         owner: "staff",    ownerLabel: "Staff to start",             action: "Read the client's requested changes and start the revision" },
  in_progress:     { statusLabel: "Revision In Progress",      owner: "staff",    ownerLabel: "Staff working",              action: "Work on the revision, then submit it for TL review" },
  submitted:       { statusLabel: "Submitted for Review",      owner: "reviewer", ownerLabel: "Team Lead to review",        action: "Review the revision: approve or return for corrections" },
  reviewing:       { statusLabel: "TL Reviewing",              owner: "reviewer", ownerLabel: "Team Lead reviewing",        action: "Approve or return for corrections" },
  rework_required: { statusLabel: "Corrections Required",      owner: "staff",    ownerLabel: "Staff to correct",           action: "Read the feedback, resume the revision and resubmit" },
  approved:        { statusLabel: "Revision Approved",         owner: "none",     ownerLabel: "No action required",         action: "None" },
  closed:          { statusLabel: "Revision Closed",           owner: "none",     ownerLabel: "No action required",         action: "None" },
  cancelled:       { statusLabel: "Revision Cancelled",        owner: "none",     ownerLabel: "No action required",         action: "None" },
};

export function getClientRevisionActionState(status: string): ClientRevisionActionState {
  const key = (CLIENT_REVISION_STATUSES as readonly string[]).includes(status) ? (status as ClientRevisionStatus) : "requested";
  return { status: key, ...STATE_TABLE[key] };
}

/** The persisted action owner for a status (the migration's CHECK enforces the same mapping). */
export function actionOwnerForStatus(status: ClientRevisionStatus): ClientRevisionActionOwner {
  return STATE_TABLE[status].owner;
}

/** Admin/TL queue buckets (a revision is in exactly one). */
export type ClientRevisionBucket = "needs_assignment" | "with_staff" | "awaiting_review" | "returned" | "closed";
export const CLIENT_REVISION_BUCKET_LABELS: Record<ClientRevisionBucket, string> = {
  needs_assignment: "Needs assignment",
  with_staff: "With staff",
  awaiting_review: "Awaiting TL review",
  returned: "Returned for corrections",
  closed: "Approved / closed",
};
export function bucketForStatus(status: string): ClientRevisionBucket | null {
  switch (status) {
    case "requested": return "needs_assignment";
    case "assigned":
    case "in_progress": return "with_staff";
    case "submitted":
    case "reviewing": return "awaiting_review";
    case "rework_required": return "returned";
    case "approved":
    case "closed": return "closed";
    default: return null; // cancelled: not in the queue
  }
}

/** "CR2": never collides with the pre-completion rework chip ("R2"). */
export function formatClientRevisionChip(revisionNumber?: number | null): string | null {
  return revisionNumber && revisionNumber > 0 ? `CR${revisionNumber}` : null;
}

// ─── Transitions ─────────────────────────────────────────────────────────────

export type ClientRevisionAction = "assign" | "start" | "submit" | "begin_review" | "return" | "approve" | "cancel";

/** Statuses each action may be taken from. `start` from `in_progress` is only valid when the assignee has no open session (service checks). */
export const ALLOWED_FROM: Record<ClientRevisionAction, readonly ClientRevisionStatus[]> = {
  assign: ["requested", "assigned", "in_progress", "rework_required"],
  start: ["assigned", "rework_required", "in_progress"],
  submit: ["in_progress"],
  begin_review: ["submitted"],
  return: ["submitted", "reviewing"],
  approve: ["submitted", "reviewing"],
  cancel: ["requested", "assigned", "in_progress", "rework_required", "submitted", "reviewing"],
};

export function canTransition(from: string, action: ClientRevisionAction): boolean {
  return (ALLOWED_FROM[action] as readonly string[]).includes(from);
}

/** Status after the action (assign keeps the status except requested → assigned; approve closes in the same step). */
export function statusAfter(from: ClientRevisionStatus, action: ClientRevisionAction): ClientRevisionStatus {
  switch (action) {
    case "assign": return from === "requested" ? "assigned" : from;
    case "start": return "in_progress";
    case "submit": return "submitted";
    case "begin_review": return "reviewing";
    case "return": return "rework_required";
    case "approve": return "closed";
    case "cancel": return "cancelled";
  }
}

// ─── Eligibility of the ORIGINAL task ────────────────────────────────────────

export interface RevisionEligibilityInput {
  status: string;
  isArchived: boolean;
  projectStatus: string;
}

/** Only a canonical COMPLETED task (status 'completed', set by the approval flow) can receive a client revision. */
export function checkTaskEligibleForClientRevision(t: RevisionEligibilityInput): { ok: true } | { ok: false; reason: string } {
  if (t.isArchived) return { ok: false, reason: "Archived tasks cannot receive a client revision" };
  if (t.projectStatus === "cancelled") return { ok: false, reason: "Tasks of a cancelled project cannot receive a client revision" };
  if (t.projectStatus === "completed") return { ok: false, reason: "The project is completed and read-only. Reopen it to add a client revision" };
  if (t.status !== "completed") return { ok: false, reason: "Only a completed (approved) task can receive a client revision" };
  return { ok: true };
}

// ─── Capabilities (single source for server enforcement and UI flags) ────────

export interface RevisionActor {
  userId: string;
  role: string;
}
export interface RevisionCapabilityInput {
  status: string;
  assigneeId: string | null;
  /** Project's team lead (Project.teamLeadId). */
  projectTeamLeadId: string | null;
  /** The staff member has an open work session on this revision. */
  assigneeHasOpenSession: boolean;
}
export interface RevisionCapabilities {
  canAssign: boolean;
  canStart: boolean;
  canSubmit: boolean;
  canBeginReview: boolean;
  canReview: boolean;
  canCancel: boolean;
}

/** Create / assign / cancel / review: admin, super_admin, or the project's OWN team lead. */
export function isRevisionManager(actor: RevisionActor, projectTeamLeadId: string | null): boolean {
  return actor.role === "admin" || actor.role === "super_admin" || (actor.role === "team_lead" && projectTeamLeadId === actor.userId);
}

export function computeRevisionCapabilities(actor: RevisionActor, r: RevisionCapabilityInput): RevisionCapabilities {
  const manager = isRevisionManager(actor, r.projectTeamLeadId);
  // Work actions: the current assignee ONLY (no admin stand-in), and only while they are the assignee.
  const isAssignee = !!r.assigneeId && r.assigneeId === actor.userId;
  const startable =
    r.status === "assigned" || r.status === "rework_required" || (r.status === "in_progress" && !r.assigneeHasOpenSession);
  return {
    canAssign: manager && canTransition(r.status, "assign"),
    canStart: isAssignee && startable,
    canSubmit: isAssignee && r.status === "in_progress" && r.assigneeHasOpenSession,
    canBeginReview: manager && canTransition(r.status, "begin_review") && !isAssignee,
    canReview: manager && canTransition(r.status, "approve") && !isAssignee,
    canCancel: manager && canTransition(r.status, "cancel"),
  };
}

// ─── Work-time split (original vs revision; never merged) ────────────────────

export interface WorkSessionLike {
  clientRevisionId: string | null;
  startedAt: Date;
  endedAt: Date | null;
  durationSeconds: number | null;
}

export interface WorkTimeSplit {
  originalSeconds: number;
  originalSessionCount: number;
  /** Total across every client revision. */
  revisionSeconds: number;
  revisionSessionCount: number;
  byRevision: Record<string, { seconds: number; sessionCount: number; hasOpenSession: boolean }>;
}

function sessionSeconds(s: WorkSessionLike, now: Date): number {
  if (s.endedAt) return s.durationSeconds ?? 0;
  return Math.max(0, Math.round((now.getTime() - s.startedAt.getTime()) / 1000));
}

/** Sums closed sessions by their persisted duration and open sessions up to `now` (server time). */
export function splitWorkTime(sessions: readonly WorkSessionLike[], now: Date): WorkTimeSplit {
  const out: WorkTimeSplit = { originalSeconds: 0, originalSessionCount: 0, revisionSeconds: 0, revisionSessionCount: 0, byRevision: {} };
  for (const s of sessions) {
    const secs = sessionSeconds(s, now);
    if (s.clientRevisionId === null) {
      out.originalSeconds += secs;
      out.originalSessionCount++;
    } else {
      out.revisionSeconds += secs;
      out.revisionSessionCount++;
      const b = (out.byRevision[s.clientRevisionId] ??= { seconds: 0, sessionCount: 0, hasOpenSession: false });
      b.seconds += secs;
      b.sessionCount++;
      if (!s.endedAt) b.hasOpenSession = true;
    }
  }
  return out;
}
