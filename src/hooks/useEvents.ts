import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import { invalidateEventData, invalidateTaskData } from "@/lib/query-invalidation";

/**
 * Meetings and site visits (two separate records with the same lifecycle), over the /api/v1 endpoints.
 * Everything is role-scoped server-side; these hooks only transport. `kind` picks the endpoint family.
 */
export type EventKind = "meeting" | "siteVisit";
export type EventStatus = "scheduled" | "held" | "cancelled";

export const EVENT_PATH: Record<EventKind, string> = { meeting: "meetings", siteVisit: "site-visits" };

export interface EventAttendee { userId: string; name: string; avatarInitials?: string | null; avatarColor?: string | null; attended: boolean | null }
export interface EventScheduleChange {
  id: string; fromDate: string; fromTime: string; fromDuration: number; toDate: string; toTime: string; toDuration: number;
  reason: string | null; changedById: string; changedByName: string | null; changedAt: string;
}
export interface MeetingLink { id: string; code: string | null; title: string; date: string; time: string; status: "scheduled" | "held" | "cancelled" }
export interface EventRecord {
  id: string; firmId: string; projectId: string; projectName: string | null;
  /** meeting: title; site visit: purpose */
  title?: string; purpose?: string;
  date: string; time: string; startsAt: string; durationMinutes: number;
  mode?: "in_person" | "phone" | "google_meet" | "teams"; meetingLink?: string | null;
  location: string | null; clientAttending: boolean; agenda: string | null;
  /** meeting: outcome; site visit: observations */
  outcome?: string | null; observations?: string | null; expenseNote?: string | null;
  status: EventStatus; heldAt: string | null; heldById: string | null;
  cancelledAt: string | null; cancelledById: string | null; cancelReason: string | null;
  createdById: string; createdAt: string;
  attendees: EventAttendee[]; scheduleChanges: EventScheduleChange[];
  overdue: boolean; canManage: boolean;
  /** site visits only (migration 20261210) */
  code?: string | null; visitTypeId?: string | null; visitTypeName?: string | null; assigneeId?: string | null; assigneeName?: string | null; locationLink?: string | null;
  /** meetings only (migration 20261212): code is MT-YYYY-NNN; canCancel = organiser, the project's Team Lead or an Admin */
  meetingTypeId?: string | null; meetingTypeName?: string | null; organiserId?: string | null; organiserName?: string | null; consultants?: string[]; canCancel?: boolean;
  // Step 4: minutes (Discussion = minutesNotes, Decisions = outcome), the timer and who may finalise / correct a held meeting.
  minutesNotes?: string | null; minutesStatus?: "draft" | "final"; minutesFinalisedAt?: string | null; minutesFinalisedByName?: string | null;
  minutesRevisionCount?: number; canFinalise?: boolean; actualStartAt?: string | null; actualEndAt?: string | null;
  // Step 5: the follow-up this meeting created (nextMeeting) and the meeting this one follows (followUpOf).
  nextMeetingDate?: string | null; nextMeetingId?: string | null; nextMeeting?: MeetingLink | null; followUpOf?: MeetingLink | null;
}

export const eventKeys = {
  all: (kind: EventKind) => ["events", kind] as const,
  list: (kind: EventKind, firmId: string, projectId: string | "all") => ["events", kind, firmId, projectId] as const,
  counts: (firmId: string, projectId: string | "all") => ["event-counts", firmId, projectId] as const,
};

export function titleOf(e: EventRecord): string { return (e.title ?? e.purpose ?? "").toString(); }
export function notesOf(e: EventRecord): string | null { return (e.outcome ?? e.observations ?? null) as string | null; }

export function useEvents(kind: EventKind, firmId: string, projectId?: string, enabled = true) {
  const base = EVENT_PATH[kind];
  return useQuery({
    queryKey: eventKeys.list(kind, firmId, projectId ?? "all"),
    queryFn: () => api.get<EventRecord[]>(projectId ? `/api/v1/projects/${projectId}/${base}` : `/api/v1/${base}`),
    enabled: enabled && !!firmId,
    refetchOnWindowFocus: true,
    retry: false,
  });
}

export interface EventCounts { held: number; scheduled: number; overdue: number; cancelled: number }
export interface EventCountsResult { meetings: EventCounts | null; siteVisits: EventCounts | null; siteReports: number | null }

/** Held / scheduled / overdue / cancelled for one project (or everything in the caller's scope). A kind whose feature is off is null. */
export function useEventCounts(firmId: string, projectId?: string, enabled = true) {
  return useQuery({
    queryKey: eventKeys.counts(firmId, projectId ?? "all"),
    queryFn: () => api.get<EventCountsResult>(projectId ? `/api/v1/projects/${projectId}/event-counts` : `/api/v1/event-counts`),
    enabled: enabled && !!firmId,
    retry: false,
  });
}

export function useEventMutations(kind: EventKind) {
  const qc = useQueryClient();
  const base = EVENT_PATH[kind];
  const refresh = () => invalidateEventData(qc);
  const opts = { onSuccess: refresh, onError: refresh }; // on a conflict the list is stale: reload it either way
  return {
    create: useMutation({ mutationFn: (v: { projectId: string; data: Record<string, unknown> }) => api.post<EventRecord>(`/api/v1/projects/${v.projectId}/${base}`, v.data), ...opts }),
    update: useMutation({ mutationFn: (v: { id: string; data: Record<string, unknown> }) => api.patch<EventRecord>(`/api/v1/${base}/${v.id}`, v.data), ...opts }),
    reschedule: useMutation({ mutationFn: (v: { id: string; data: Record<string, unknown> }) => api.post<EventRecord>(`/api/v1/${base}/${v.id}/reschedule`, v.data), ...opts }),
    cancel: useMutation({ mutationFn: (v: { id: string; reason: string }) => api.post<EventRecord>(`/api/v1/${base}/${v.id}/cancel`, { reason: v.reason }), ...opts }),
    held: useMutation({ mutationFn: (v: { id: string; data: Record<string, unknown> }) => api.post<EventRecord>(`/api/v1/${base}/${v.id}/held`, v.data), ...opts }),
    notes: useMutation({ mutationFn: (v: { id: string; data: Record<string, unknown> }) => api.patch<EventRecord>(`/api/v1/${base}/${v.id}/notes`, v.data), ...opts }),
    remove: useMutation({ mutationFn: (id: string) => api.delete<{ success: boolean }>(`/api/v1/${base}/${id}`), ...opts }),
  };
}

// ─── Site reports (a separate record from a site visit; optionally linked to one) ────────────────────────────────────
export interface SiteReportRecord {
  id: string; firmId: string; projectId: string; siteVisitId: string | null; date: string;
  reportedById: string; reportedByName: string | null;
  weather: string | null; workCompleted: string; mistakesOrIssues: string | null; materialsReceived: string | null; workersPresent: number | null;
  arrivedTime?: string | null; leftTime?: string | null; decisions?: string | null; followUpPriority?: "low" | "medium" | "high" | null;
  nextVisitDate?: string | null; nextVisitId?: string | null;
  createdAt: string; canManage: boolean;
}
export const reportKeys = {
  all: ["site-reports"] as const,
  list: (firmId: string, projectId: string | "all") => ["site-reports", firmId, projectId] as const,
};

export function useSiteReports(firmId: string, projectId?: string, enabled = true) {
  return useQuery({
    queryKey: reportKeys.list(firmId, projectId ?? "all"),
    queryFn: () => api.get<SiteReportRecord[]>(projectId ? `/api/v1/projects/${projectId}/site-reports` : `/api/v1/site-reports`),
    enabled: enabled && !!firmId,
    refetchOnWindowFocus: true,
    retry: false,
  });
}

export function useSiteReportMutations() {
  const qc = useQueryClient();
  const refresh = () => invalidateEventData(qc);
  const opts = { onSuccess: refresh, onError: refresh };
  return {
    create: useMutation({ mutationFn: (v: { projectId: string; data: Record<string, unknown> }) => api.post<SiteReportRecord>(`/api/v1/projects/${v.projectId}/site-reports`, v.data), ...opts }),
    update: useMutation({ mutationFn: (v: { id: string; data: Record<string, unknown> }) => api.patch<SiteReportRecord>(`/api/v1/site-reports/${v.id}`, v.data), ...opts }),
    remove: useMutation({ mutationFn: (id: string) => api.delete<{ success: boolean }>(`/api/v1/site-reports/${id}`), ...opts }),
  };
}

// ─── Site visit clash check (warn only) ──────────────────────────────────────────────────────────────────────────────
export interface ClashBooking { kind: "meeting" | "siteVisit"; time: string; durationMinutes: number; title: string | null }
export interface ClashPerson { userId: string; name: string; leave: "approved" | "pending" | null; deadlines: number; bookings: ClashBooking[] }
export interface SiteVisitClashes { date: string; people: ClashPerson[] }

/** Leave, task deadlines and other bookings of the project's members on one day. Admin / the project's Team Lead only. */
export function useSiteVisitClashes(projectId: string, date: string, excludeId?: string, enabled = true) {
  return useEventClashes("siteVisit", projectId, date, excludeId, enabled);
}
/** The same check for scheduling a meeting (staff of the project may run it too). Lists meetings and site visits either way. */
export function useEventClashes(kind: EventKind, projectId: string, date: string, excludeId?: string, enabled = true) {
  const path = kind === "meeting" ? "meeting-clashes" : "site-visit-clashes";
  return useQuery({
    queryKey: [path, projectId, date, excludeId ?? ""] as const,
    queryFn: () => api.get<SiteVisitClashes>(`/api/v1/projects/${projectId}/${path}`, { date, ...(excludeId ? { excludeId } : {}) }),
    enabled: enabled && !!projectId && /^\d{4}-\d{2}-\d{2}$/.test(date),
    staleTime: 30_000,
    retry: false,
  });
}

// ─── Site visit types (firm list) ────────────────────────────────────────────────────────────────────────────────────
export interface VisitType { id: string; name: string; archived: boolean }
const TYPE_PATH: Record<EventKind, string> = { siteVisit: "site-visit-types", meeting: "meeting-types" };
export function useVisitTypes(firmId: string, enabled = true) { return useEventTypes("siteVisit", firmId, enabled); }
export function useCreateVisitType(firmId: string) { return useCreateEventType("siteVisit", firmId); }
/** The firm's own list of site visit types or meeting types (two separate lists). */
export function useEventTypes(kind: EventKind, firmId: string, enabled = true) {
  const path = TYPE_PATH[kind];
  return useQuery({ queryKey: [path, firmId] as const, queryFn: () => api.get<VisitType[]>(`/api/v1/${path}`), enabled: enabled && !!firmId, staleTime: 60_000, retry: false });
}
/** Add a type. A near-duplicate rejects with ApiError status 409 whose data.existing is the type already in the list. */
export function useCreateEventType(kind: EventKind, firmId: string) {
  const qc = useQueryClient();
  const path = TYPE_PATH[kind];
  return useMutation({
    mutationFn: (name: string) => api.post<VisitType>(`/api/v1/${path}`, { name }),
    onSettled: () => qc.invalidateQueries({ queryKey: [path, firmId] }),
  });
}

// ─── Site issues ─────────────────────────────────────────────────────────────────────────────────────────────────────
export type IssuePriority = "low" | "medium" | "high";
export interface SiteIssueRecord {
  id: string; projectId: string; title: string; description: string | null; priority: IssuePriority; status: "open" | "resolved";
  raisedOnVisitId: string | null; raisedOnVisitTitle: string | null; assigneeId: string | null; assigneeName: string | null; dueDate: string | null;
  raisedById: string; raisedByName: string | null; createdAt: string;
  resolvedAt: string | null; resolvedById: string | null; resolvedByName: string | null; resolutionNote: string | null;
  checks: Array<{ siteVisitId: string; checkedById: string; checkedByName: string | null; checkedAt: string }>;
}
export function useSiteIssues(firmId: string, projectId: string, enabled = true) {
  return useQuery({
    queryKey: ["site-issues", firmId, projectId] as const,
    queryFn: () => api.get<SiteIssueRecord[]>(`/api/v1/projects/${projectId}/site-issues`),
    enabled: enabled && !!firmId && !!projectId,
    refetchOnWindowFocus: true,
    retry: false,
  });
}
export function useSiteIssueMutations() {
  const qc = useQueryClient();
  const refresh = () => invalidateEventData(qc);
  const opts = { onSuccess: refresh, onError: refresh };
  return {
    raise: useMutation({ mutationFn: (v: { projectId: string; data: Record<string, unknown> }) => api.post<SiteIssueRecord>(`/api/v1/projects/${v.projectId}/site-issues`, v.data), ...opts }),
    update: useMutation({ mutationFn: (v: { id: string; data: Record<string, unknown> }) => api.patch<SiteIssueRecord>(`/api/v1/site-issues/${v.id}`, v.data), ...opts }),
    resolve: useMutation({ mutationFn: (v: { id: string; note?: string | null }) => api.post<SiteIssueRecord>(`/api/v1/site-issues/${v.id}/resolve`, { note: v.note ?? null }), ...opts }),
    reopen: useMutation({ mutationFn: (id: string) => api.post<SiteIssueRecord>(`/api/v1/site-issues/${id}/reopen`, {}), ...opts }),
    check: useMutation({ mutationFn: (v: { id: string; siteVisitId: string; checked: boolean }) => api.post<SiteIssueRecord>(`/api/v1/site-issues/${v.id}/checks`, { siteVisitId: v.siteVisitId, checked: v.checked }), ...opts }),
  };
}

// ─── Meeting action items (meetings step 3) ─────────────────────────────────────────────────────────────────────────
export interface ActionItemRecord {
  id: string; projectId: string; title: string;
  meetingId: string | null; meetingTitle: string | null; meetingCode: string | null; meetingDate: string | null; meetingStartsAt: string | null;
  ownerKind: "staff" | "client" | "consultant"; ownerId: string | null; ownerName: string | null; ownerLabel: string;
  dueDate: string | null; status: "open" | "done"; doneAt: string | null; doneById: string | null; doneByName: string | null;
  taskId: string | null; taskTitle: string | null; taskStatus: string | null;
  siteIssueId: string | null; siteIssueTitle: string | null; siteIssueStatus: string | null;
  createdById: string; createdByName: string | null; createdAt: string;
  reviews: Array<{ meetingId: string; reviewedById: string; reviewedByName: string | null; reviewedAt: string }>;
  canDelete: boolean;
}
export function useActionItems(firmId: string, projectId: string, enabled = true) {
  return useQuery({
    queryKey: ["meeting-action-items", firmId, projectId] as const,
    queryFn: () => api.get<ActionItemRecord[]>(`/api/v1/projects/${projectId}/meeting-action-items`),
    enabled: enabled && !!firmId && !!projectId,
    refetchOnWindowFocus: true,
    retry: false,
  });
}
export function useActionItemMutations() {
  const qc = useQueryClient();
  const refresh = () => invalidateEventData(qc);
  const opts = { onSuccess: refresh, onError: refresh };
  return {
    add: useMutation({ mutationFn: (v: { projectId: string; data: Record<string, unknown> }) => api.post<ActionItemRecord>(`/api/v1/projects/${v.projectId}/meeting-action-items`, v.data), ...opts }),
    update: useMutation({ mutationFn: (v: { id: string; data: Record<string, unknown> }) => api.patch<ActionItemRecord>(`/api/v1/meeting-action-items/${v.id}`, v.data), ...opts }),
    remove: useMutation({ mutationFn: (id: string) => api.delete<{ id: string; deleted: boolean }>(`/api/v1/meeting-action-items/${id}`), ...opts }),
    review: useMutation({ mutationFn: (v: { id: string; meetingId: string; reviewed: boolean }) => api.post<ActionItemRecord>(`/api/v1/meeting-action-items/${v.id}/review`, { meetingId: v.meetingId, reviewed: v.reviewed }), ...opts }),
    // Converting creates a task or a site issue, so the task screens refresh too.
    convert: useMutation({
      mutationFn: (v: { id: string; data: { to: "task" | "issue"; stageId?: string; priority?: string } }) => api.post<ActionItemRecord>(`/api/v1/meeting-action-items/${v.id}/convert`, v.data),
      onSuccess: () => { refresh(); invalidateTaskData(qc); }, onError: refresh,
    }),
  };
}

// ─── Meeting minutes, timer and attendance (meetings step 4) ────────────────────────────────────────────────────────
export interface MinutesRevision { id: string; notes: string | null; outcome: string | null; reason: string | null; editedById: string; editedByName: string | null; editedAt: string }
export function useMinutesHistory(meetingId: string, enabled = true) {
  return useQuery({
    queryKey: ["meeting-minutes-history", meetingId] as const,
    queryFn: () => api.get<MinutesRevision[]>(`/api/v1/meetings/${meetingId}/minutes/history`),
    enabled: enabled && !!meetingId,
    retry: false,
  });
}
export function useMeetingMinutesMutations() {
  const qc = useQueryClient();
  const refresh = () => invalidateEventData(qc);
  const opts = { onSuccess: refresh, onError: refresh };
  return {
    save: useMutation({ mutationFn: (v: { id: string; data: { notes?: string | null; outcome?: string | null; reason?: string | null } }) => api.patch<EventRecord>(`/api/v1/meetings/${v.id}/minutes`, v.data), ...opts }),
    finalise: useMutation({ mutationFn: (id: string) => api.post<EventRecord>(`/api/v1/meetings/${id}/minutes/finalise`, {}), ...opts }),
    timer: useMutation({ mutationFn: (v: { id: string; data: { action: "start" | "stop" | "set"; actualStartAt?: string | null; actualEndAt?: string | null } }) => api.post<EventRecord>(`/api/v1/meetings/${v.id}/timer`, v.data), ...opts }),
    nextMeeting: useMutation({ mutationFn: (v: { id: string; data: { date: string | null; time?: string; cancelExisting?: boolean } }) => api.put<EventRecord>(`/api/v1/meetings/${v.id}/next-meeting`, v.data), ...opts }),
    attendance: useMutation({ mutationFn: (v: { id: string; userId: string; attended: boolean | null }) => api.post<EventRecord>(`/api/v1/meetings/${v.id}/attendance`, { userId: v.userId, attended: v.attended }), ...opts }),
  };
}
