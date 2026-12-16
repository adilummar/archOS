"use client";
/**
 * Tasks Page — firm-wide task list with list and kanban views.
 * Phase 5.1: list with filters (status, priority, project, assignee).
 * Phase 5.2: kanban view with @dnd-kit.
 * Overdue rows: red date, red left border.
 * Click row/card → TaskDrawer.
 */

import { normalizeTaskPriority } from "@/lib/task-priority";
import { useActiveTabInView } from "@/hooks/useActiveTabInView";
import { useState, useMemo, useCallback, useDeferredValue } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  CheckSquare,
  Search,
  LayoutGrid,
  List,
  Plus,
  Users,
  ClipboardCheck,
} from "lucide-react";
import { getDateInTimezone, getTodayInTimezone } from "@/lib/timezone";
import { useTasks, useUpdateTask, useReviewQueue } from "@/hooks/useTasks";
import { useTaskWorkTimes, useStaffWorkTime } from "@/hooks/useProjects";
import { useProjects } from "@/hooks/useProjects";
import { useStaff } from "@/hooks/useStaff";
import { useProjectStore } from "@/lib/store/project.store";
import { useAuthStore } from "@/lib/store/auth.store";
import { useFirmStore } from "@/lib/store/firm.store";
import { TasksOverview } from "@/components/tasks/TasksOverview";
import { TasksStatsStrip, type StripTarget } from "@/components/tasks/TasksStatsStrip";
import { ReviewQueuePanel } from "@/components/tasks/ReviewQueuePanel";
import { ClientRevisionQueuePanel } from "@/components/tasks/ClientRevisionQueuePanel";
import { MyClientRevisions } from "@/components/tasks/MyClientRevisions";
import { WorkSessionReviewPanel } from "@/components/workspace/WorkSessionReviewPanel";
import { useClientRevisionOverlay } from "@/hooks/useClientRevisions";
import { computeTasksOverview, computeStaffWorkload, isOverviewInProgress, isInReviewStatus } from "@/lib/task-overview";
import { isTaskCompleted } from "@/lib/task-utils";
import { groupTasksByAssignee, groupTasksByProject, UNASSIGNED_GROUP_KEY, NO_PROJECT_GROUP_KEY } from "@/lib/task-grouping";
import { StaffWorkloadSummary } from "@/components/tasks/StaffWorkloadSummary";
import { TaskGroupHeader } from "@/components/tasks/TaskGroupHeader";
import { toast } from "@/lib/store/toast.store";
import { sortTasksByUrgency } from "@/lib/task-sort";
import { TaskListRow } from "@/components/tasks/TaskListRow";
import { WindowedList } from "@/components/shared/WindowedList";
import dynamic from "next/dynamic";
import { useEverTrue } from "@/lib/use-ever-true";
import type { Task, TaskStatus, Priority, Project, User } from "@/lib/store/types";

/** The list API embeds a slim project / assignee on each task; the client Task type does not declare them. */
type TaskWithEmbeds = Task & {
  project?: { id?: string; name: string };
  assignee?: { id?: string; name: string; avatarInitials?: string; avatarColor?: string };
};

// Drawers and dialogs are code-split and mounted on first use (perf audit F-08).
const TaskDrawer = dynamic(() => import("@/components/drawers/TaskDrawer").then((m) => m.TaskDrawer), { ssr: false });
const NewTaskDrawer = dynamic(() => import("@/components/drawers/NewTaskDrawer").then((m) => m.NewTaskDrawer), { ssr: false });
const CancelTaskDialog = dynamic(() => import("@/components/tasks/CancelTaskDialog").then((m) => m.CancelTaskDialog), { ssr: false });
const DeleteTaskDialog = dynamic(() => import("@/components/tasks/DeleteTaskDialog").then((m) => m.DeleteTaskDialog), { ssr: false });
const ArchiveTaskDialog = dynamic(() => import("@/components/tasks/ArchiveTaskDialog").then((m) => m.ArchiveTaskDialog), { ssr: false });

// Kanban (and dnd-kit) only load when the Kanban view is actually opened (perf audit F-08).
const KanbanBoard = dynamic(() => import("@/components/tasks/KanbanBoard").then((m) => m.KanbanBoard), {
  ssr: false,
  loading: () => (
    <div style={{ display: "flex", gap: 14, paddingBottom: 16 }}>
      {[1, 2, 3, 4].map((i) => (
        <div key={i} style={{ width: 260, height: 200, borderRadius: 10, background: "rgba(255,255,255,0.04)", border: "1px solid #2B2B2B" }} />
      ))}
    </div>
  ),
});





// ─── Tasks Page ───────────────────────────────────────────────────────────────

type Section = "workload" | "tasks" | "approvals";

type ListItem =
  | { kind: "header"; key: string; groupKey: string; name: string; count: number; collapsed: boolean; avatarInitials?: string; avatarColor?: string; unassigned: boolean; projectId?: string }
  | { kind: "row"; key: string; task: Task };

export default function TasksPage() {
  const params = useParams<{ firmSlug: string }>();
  const firmSlug = params?.firmSlug;
  const router = useRouter();
  const searchParams = useSearchParams();
  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const projects = useProjectStore((s) => s.projects);
  const { data: tasks = [], isLoading } = useTasks(firm?.id || "");
  // Tracked work time per task (Admin / Accounts / Team Lead only).
  const { data: taskTimes } = useTaskWorkTimes(firm?.id || "", undefined, !!user && user.role !== "staff");
  // "Working now" per person for the Team Workload table: the same Team Lead-scoped source as the Staff page (a Team Lead
  // only sees work on projects they lead or belong to; staff never call it).
  const { data: staffWorkTime } = useStaffWorkTime(firm?.id || "", !!user && user.role !== "staff");
  const { data: apiProjects = [] } = useProjects(firm?.id || "");
  const { data: staffUsers = [] } = useStaff(firm?.id || "");
  const updateTaskMut = useUpdateTask(firm?.id || "", user?.id || "");
  const users = useFirmStore((s) => s.users);
  const directoryUsers = staffUsers.length > 0 ? staffUsers : users;

  // View & Filter States
  const [view, setView] = useState<"list" | "kanban">("list");
  const [taskFilter, setTaskFilter] = useState<"all" | "in_progress" | "in_review" | "overdue" | "done">("all");
  const [priorityFilter, setPriorityFilter] = useState<"all" | Priority>("all");
  const [projectFilter, setProjectFilter] = useState("all");
  const [showMyTasksOnly, setShowMyTasksOnly] = useState(false);
  const [staffFilter, setStaffFilter] = useState("all");
  const [groupBy, setGroupBy] = useState<"none" | "assignee" | "project">("none");
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  // Typing stays responsive: the (large) list re-filters at low priority behind the input (perf audit F-09).
  const deferredSearch = useDeferredValue(search);

  // Deep link: /tasks?task=<id> opens that task's drawer. The id is read once on load; later opens/closes only mirror the
  // selection into the URL (history.replaceState, which Next keeps in sync with useSearchParams) so the address bar is
  // always a shareable link to what is open. Nothing here runs from an effect.
  const [selectedTaskId, setSelectedTaskIdState] = useState<string | null>(() => searchParams?.get("task") || null);
  const setSelectedTaskId = (id: string | null) => {
    setSelectedTaskIdState(id);
    const p = new URLSearchParams(window.location.search);
    if (id) p.set("task", id);
    else p.delete("task");
    const qs = p.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
  };
  const [taskToCancel, setTaskToCancel] = useState<Task | null>(null);
  const [taskToDelete, setTaskToDelete] = useState<Task | null>(null);
  const [taskToArchive, setTaskToArchive] = useState<Task | null>(null);
  // Task creation is for Admin / Team Lead only (the server returns 403 for Staff). Staff never get the button, the drawer
  // or the ?new=1 deep link; the drawer state is only ever set when the role may create tasks.
  const canCreateTask = user?.role === "admin" || user?.role === "team_lead";
  // Page sections: Team Workload / Tasks / Approvals. Staff only have their own task list.
  const canSeeWorkload = !!user && user.role !== "staff";
  const canSeeApprovals = user?.role === "admin" || user?.role === "team_lead";
  const sectionParam = searchParams?.get("section");
  const requestedSection: Section = sectionParam === "workload" || sectionParam === "approvals" ? sectionParam : "tasks";
  const section: Section =
    (requestedSection === "workload" && !canSeeWorkload) || (requestedSection === "approvals" && !canSeeApprovals)
      ? "tasks"
      : requestedSection;
  const tabStripRef = useActiveTabInView<HTMLDivElement>(section);
  // URL edits only ever happen in response to a click (never from an effect), so there is no replace → re-render loop.
  const replaceParams = (edit: (p: URLSearchParams) => void) => {
    const nextParams = new URLSearchParams(searchParams?.toString() || "");
    edit(nextParams);
    const qs = nextParams.toString();
    router.replace(`/${firmSlug || "abc"}/tasks${qs ? `?${qs}` : ""}`, { scroll: false });
  };
  const setSection = (next: Section) =>
    replaceParams((p) => {
      if (next === "tasks") p.delete("section");
      else p.set("section", next);
    });
  // Statistics strip card click: pill cards apply the matching pill on the Tasks section and scroll to the list; In review opens Approvals.
  const handleStripSelect = (target: StripTarget) => {
    if (target === "review") {
      if (canSeeApprovals) setSection("approvals");
      return;
    }
    setTaskFilter(target);
    // Only touch the URL when the section really changes: a router.replace on the Tasks section resets the scroll position.
    const switching = section !== "tasks";
    if (switching) setSection("tasks");
    setTimeout(() => document.getElementById("tasks-list-anchor")?.scrollIntoView({ block: "start" }), switching ? 350 : 60);
  };
  // Shares its query key with the panel inside the Approvals section, so this costs no extra request there.
  const { data: reviewQueue } = useReviewQueue(firm?.id || "", { enabled: canSeeApprovals });
  const pendingApprovals = reviewQueue?.items?.length ?? 0;
  const [isNewTaskOpen, setIsNewTaskOpen] = useState(false);
  const newTaskEverOpen = useEverTrue(isNewTaskOpen) && canCreateTask;
  const cancelDialogEverOpen = useEverTrue(!!taskToCancel);
  const deleteDialogEverOpen = useEverTrue(!!taskToDelete);
  const archiveDialogEverOpen = useEverTrue(!!taskToArchive);

  // Sync with searchParams. Keyed on the param VALUES, not the searchParams object: section tabs router.replace the
  // URL, and re-running on every URL change would reset a pill the user picked back to the ?filter= deep link.
  const filterParam = searchParams?.get("filter") ?? null;
  const newParam = searchParams?.get("new") ?? null;
  const isInboxView = searchParams?.get("view") === "inbox";
  // "Adjust state when a value changes" during render (react.dev/learn/you-might-not-need-an-effect) instead of an
  // effect: no extra cascading render, and it only fires when the param value itself changes.
  const [syncedFilterParam, setSyncedFilterParam] = useState<string | null>(null);
  if (filterParam !== syncedFilterParam) {
    setSyncedFilterParam(filterParam);
    if (filterParam === "overdue" || filterParam === "in_progress" || filterParam === "in_review" || filterParam === "done") setTaskFilter(filterParam);
  }
  const wantsNewTask = (newParam === "1" || newParam === "true") && canCreateTask;
  const [syncedWantsNewTask, setSyncedWantsNewTask] = useState(false);
  if (wantsNewTask !== syncedWantsNewTask) {
    setSyncedWantsNewTask(wantsNewTask);
    if (wantsNewTask) setIsNewTaskOpen(true);
  }

  const handleCloseNewTask = () => {
    setIsNewTaskOpen(false);
    if (searchParams?.get("new") === "1" || searchParams?.get("new") === "true") {
      const nextParams = new URLSearchParams(searchParams.toString());
      nextParams.delete("new");
      const qs = nextParams.toString();
      router.replace(`/${firmSlug || "abc"}/tasks${qs ? `?${qs}` : ""}`, { scroll: false });
    }
  };


  const firmProjects = useMemo(() => {
    const source = apiProjects.length > 0 ? apiProjects : projects;
    return source.filter((p) => (!p.firmId || p.firmId === firm?.id) && p.status === "active");
  }, [apiProjects, projects, firm]);
  // ALL firm projects (any status) for resolving a task's project name/lead. firmProjects above is active-only
  // (it feeds the filter dropdown). The slim list view (perf audit C7) no longer embeds `project` on each task,
  // so rows for on-hold / completed / cancelled projects must resolve from this complete list.
  const allProjectById = useMemo(() => {
    const source = apiProjects.length > 0 ? apiProjects : projects;
    return new Map(source.filter((p) => !p.firmId || p.firmId === firm?.id).map((p) => [p.id, p]));
  }, [apiProjects, projects, firm]);
  // Kanban cards resolve (and link) the project name from this; active-only firmProjects left on-hold/completed cards blank.
  const allProjects = useMemo(() => [...allProjectById.values()], [allProjectById]);

  const firmTimezone = firm?.timezone || "Asia/Kolkata";
  const todayLocalStr = useMemo(() => getTodayInTimezone(firmTimezone), [firmTimezone]);

  // 1. Authorized tasks based on role, tenant isolation, and VALID ASSIGNMENT ONLY
  const authorizedTasks = useMemo(() => {
    if (!firm || !user) return [];

    let result = tasks.filter((t) => {
      // Must belong to current firm
      if (t.firmId !== firm.id) return false;
      // Must have an actual, valid assignment
      if (!t.assigneeId) return false;
      // Archived tasks are hidden everywhere (the overview strip and the dashboard already leave them out).
      if (t.isArchived) return false;
      return true;
    });

    if (isInboxView || showMyTasksOnly || user.role === "staff") {
      result = result.filter((t) => t.assigneeId === user.id);
    }
    // Team Lead: the server already returns exactly their scope (assigneeId = me OR project in leadProjectScope(me), every status), so there is
    // no client-side project filter any more (it used to drop tasks of non-active projects).
    // Admin / super_admin / accounts see all assigned tasks across the firm

    return result;
  }, [tasks, firm, user, isInboxView, showMyTasksOnly]);

  // 2. Live Counts for Pill Filters using firm-local timezone

  // 2a. Team Member options. Source: already-fetched staff directory (role-scoped by the
  // API for team leads) plus assignees present in authorizedTasks. Never from client input.
  const staffOptions = useMemo(() => {
    if (!firm || !user || user.role === "staff") return [];
    const map = new Map<string, { id: string; name: string; avatarInitials?: string; avatarColor?: string }>();
    for (const u of directoryUsers as Partial<User>[]) {
      if (!u?.id || (u.firmId && u.firmId !== firm.id)) continue;
      if (u.role !== "staff" && u.role !== "team_lead") continue;
      if (u.status && u.status !== "active") continue;
      map.set(u.id, { id: u.id, name: u.name ?? "", avatarInitials: u.avatarInitials, avatarColor: u.avatarColor });
    }
    for (const t of authorizedTasks as TaskWithEmbeds[]) {
      if (t.assigneeId && !map.has(t.assigneeId) && t.assignee) {
        map.set(t.assigneeId, { id: t.assigneeId, name: t.assignee.name, avatarInitials: t.assignee.avatarInitials, avatarColor: t.assignee.avatarColor });
      }
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [directoryUsers, authorizedTasks, firm, user]);

  const staffById = useMemo(() => new Map(staffOptions.map((s) => [s.id, s])), [staffOptions]);

  // A selected id that is not in the validated option list (stale, forged, role change) is ignored.
  const effectiveStaff = staffFilter !== "all" && staffById.has(staffFilter) ? staffFilter : "all";
  const selectedStaff = effectiveStaff === "all" ? null : staffById.get(effectiveStaff) || null;

  // The pill counts follow the same scope as the overview / strip (role scope + Project + Team Member), so a card and its pill
  // always show the same number. They still ignore search and priority.
  const counts = useMemo(() => {
    const scoped = (projectFilter === "all" ? authorizedTasks : authorizedTasks.filter((t) => t.projectId === projectFilter)).filter(
      (t) => effectiveStaff === "all" || t.assigneeId === effectiveStaff
    );
    return {
      // "All" is the working list: finished tasks have their own "Done" pill, tasks waiting for review their own "In review" pill
      // (owner 2026-12-13). A task returned for changes is a working status again, so it is back in All.
      all: scoped.filter((t) => !isTaskCompleted(t.status) && !isInReviewStatus(t.status)).length,
      in_review: scoped.filter((t) => isInReviewStatus(t.status)).length,
      done: scoped.filter((t) => isTaskCompleted(t.status)).length,
      in_progress: scoped.filter((t) => isOverviewInProgress(t)).length,
      overdue: scoped.filter((t) => {
        const isDone = ["completed", "done", "approved"].includes(t.status);
        if (isDone || t.status === "cancelled" || isInReviewStatus(t.status) || !t.dueDate) return false;
        const dueStr = getDateInTimezone(t.dueDate, firmTimezone);
        return dueStr ? dueStr < todayLocalStr : false;
      }).length,
    };
  }, [authorizedTasks, projectFilter, effectiveStaff, firmTimezone, todayLocalStr]);

  // Explicit Team Member selection wins over My Tasks Only (and vice versa), so they never conflict.
  const handleStaffChange = (id: string) => {
    setStaffFilter(id);
    if (id !== "all") setShowMyTasksOnly(false);
  };
  const handleMyTasksChange = (checked: boolean) => {
    setShowMyTasksOnly(checked);
    if (checked) setStaffFilter("all");
  };

  // 2b. Tasks Overview metrics: role-scoped (authorizedTasks) + Project + Team Member only.
  // Intentionally ignores search, priority and the All / In progress / Overdue pills.
  const projectScopedTasks = useMemo(
    () => (projectFilter === "all" ? authorizedTasks : authorizedTasks.filter((t) => t.projectId === projectFilter)),
    [authorizedTasks, projectFilter]
  );
  const { data: clientRevisionOverlay } = useClientRevisionOverlay(firm?.id || "", { enabled: user?.role !== "staff" });
  const overview = useMemo(() => {
    const scoped =
      effectiveStaff === "all"
        ? projectScopedTasks
        : projectScopedTasks.filter((t) => t.assigneeId === effectiveStaff);
    // Completed tasks with an open client revision stay completed; they are only flagged for the separate overlay count.
    const flagged = clientRevisionOverlay ? scoped.map((t) => (clientRevisionOverlay.has(t.id) ? { ...t, hasOpenClientRevision: true } : t)) : scoped;
    return computeTasksOverview(flagged, firmTimezone, todayLocalStr);
  }, [projectScopedTasks, effectiveStaff, firmTimezone, todayLocalStr, clientRevisionOverlay]);

  // 2c. Staff workload (All Team only): counts per assignee from the same scoped tasks.
  const showWorkload =
    user?.role !== "staff" && effectiveStaff === "all" && !showMyTasksOnly && !isInboxView;
  const workloadRows = useMemo(() => {
    if (!showWorkload) return [];
    return computeStaffWorkload(projectScopedTasks, firmTimezone, todayLocalStr)
      .filter((r) => r.assigneeId && staffById.has(r.assigneeId))
      .map((r) => {
        const s = staffById.get(r.assigneeId as string)!;
        const cur = staffWorkTime?.users?.[s.id]?.current ?? null;
        return {
          id: s.id, name: s.name, avatarInitials: s.avatarInitials, avatarColor: s.avatarColor, total: r.total, completed: r.completed, inProgress: r.inProgress, overdue: r.overdue,
          workingOn: cur ? { projectName: cur.projectName, taskTitle: cur.taskTitle } : null,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [showWorkload, projectScopedTasks, staffById, firmTimezone, todayLocalStr, staffWorkTime]);

  // 3. Filtered Tasks with deterministic urgency sorting
  const filteredTasks = useMemo(() => {
    let result = authorizedTasks;

    if (effectiveStaff !== "all") {
      result = result.filter((t) => t.assigneeId === effectiveStaff);
    }

    if (taskFilter === "all") {
      // The Kanban board keeps its review column: there "All" is every open task, review included.
      result = result.filter((t) => !isTaskCompleted(t.status) && (view === "kanban" || !isInReviewStatus(t.status)));
    } else if (taskFilter === "in_review") {
      result = result.filter((t) => isInReviewStatus(t.status));
    } else if (taskFilter === "done") {
      result = result.filter((t) => isTaskCompleted(t.status));
    } else if (taskFilter === "in_progress") {
      result = result.filter((t) => isOverviewInProgress(t));
    } else if (taskFilter === "overdue") {
      result = result.filter((t) => {
        const isDone = ["completed", "done", "approved"].includes(t.status);
        if (isDone || t.status === "cancelled" || isInReviewStatus(t.status) || !t.dueDate) return false;
        const dueStr = getDateInTimezone(t.dueDate, firmTimezone);
        return dueStr ? dueStr < todayLocalStr : false;
      });
    }

    if (priorityFilter !== "all") {
      result = result.filter((t) => normalizeTaskPriority(t.priority) === priorityFilter);
    }

    if (projectFilter !== "all") {
      result = result.filter((t) => t.projectId === projectFilter);
    }

    if (deferredSearch.trim()) {
      const q = deferredSearch.toLowerCase();
      result = result.filter((t) => {
        const proj = allProjectById.get(t.projectId) || (t as TaskWithEmbeds).project;
        return t.title.toLowerCase().includes(q) || (proj?.name || "").toLowerCase().includes(q);
      });
    }

    // Deterministic urgency order (overdue, due today, upcoming, no date, completed; then priority, then title).
    // Pure, pre-keyed sorter shared with its equivalence test (perf audit B2.1).
    return sortTasksByUrgency(result, firmTimezone, todayLocalStr);
  }, [authorizedTasks, effectiveStaff, taskFilter, priorityFilter, projectFilter, deferredSearch, allProjectById, firmTimezone, todayLocalStr, view]);

  // Group By Assignee / Project: view-only partition of filteredTasks (list view). Each task appears once.
  const projectNameOf = useCallback(
    (id: string): string =>
      allProjectById.get(id)?.name || (filteredTasks.find((t) => t.projectId === id) as TaskWithEmbeds | undefined)?.project?.name || "General Project",
    [allProjectById, filteredTasks]
  );
  const taskGroups = useMemo(
    () =>
      groupBy === "assignee" && view === "list"
        ? groupTasksByAssignee(filteredTasks, (id) => staffById.get(id)?.name || (filteredTasks.find((t) => t.assigneeId === id) as TaskWithEmbeds | undefined)?.assignee?.name || id)
        : groupBy === "project" && view === "list"
        ? groupTasksByProject(filteredTasks, projectNameOf)
        : [{ key: "__all__", tasks: filteredTasks }],
    [groupBy, view, filteredTasks, staffById, projectNameOf]
  );
  // Flat list for the windowed renderer: group headers (when grouped) followed by that group's rows unless collapsed.
  const listItems = useMemo<ListItem[]>(() => {
    const out: ListItem[] = [];
    for (const group of taskGroups) {
      const grouped = group.key !== "__all__";
      const isUnassigned = group.key === UNASSIGNED_GROUP_KEY;
      const collapsed = grouped && collapsedGroups.has(group.key);
      if (grouped && groupBy === "project") {
        const hasProject = group.key !== NO_PROJECT_GROUP_KEY;
        out.push({
          kind: "header",
          key: "h:" + group.key,
          groupKey: group.key,
          name: hasProject ? projectNameOf(group.key) : "General Project",
          count: group.tasks.length,
          collapsed,
          unassigned: false,
          projectId: hasProject ? group.key : undefined,
        });
      } else if (grouped) {
        const gStaff = !isUnassigned ? staffById.get(group.key) : undefined;
        const gAssignee = !isUnassigned ? (group.tasks[0] as TaskWithEmbeds | undefined)?.assignee : undefined;
        out.push({
          kind: "header",
          key: "h:" + group.key,
          groupKey: group.key,
          name: isUnassigned ? "Unassigned" : gStaff?.name || gAssignee?.name || "Unknown",
          count: group.tasks.length,
          collapsed,
          avatarInitials: gStaff?.avatarInitials || gAssignee?.avatarInitials,
          avatarColor: gStaff?.avatarColor || gAssignee?.avatarColor,
          unassigned: isUnassigned,
        });
      }
      if (!collapsed) for (const task of group.tasks) out.push({ kind: "row", key: task.id, task });
    }
    return out;
  }, [taskGroups, collapsedGroups, staffById, groupBy, projectNameOf]);

  const toggleGroup = (key: string) =>
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });


  // Kanban move: the card moves instantly (optimistic update in useUpdateTask); the toast reports the
  // real outcome instead of announcing success before the server answered (perf audit F-04).
  const handleKanbanMove = (taskId: string, status: TaskStatus, label: string) => {
    // Review outcomes are only reachable through the review actions (submit / approve / request rework), which
    // record the reviewer, feedback and revision history. A drag cannot do that, so it is not offered.
    if (["submitted_for_review", "review", "revision_requested", "approved", "done", "completed"].includes(status)) {
      toast("Use the task's Submit, Approve or Request Rework actions to change review status", "error");
      return;
    }
    updateTaskMut
      .mutateAsync({ taskId, data: { status } })
      .then(() => toast(`Moved to ${label}`, "success"))
      .catch((err: unknown) =>
        toast(err instanceof Error && err.message ? err.message : "Could not move task", "error")
      );
  };

  const selectStyle: React.CSSProperties = {
    background: "#0D0D0D",
    border: "1px solid #2B2B2B",
    borderRadius: 8,
    color: "#FFFFFF",
    fontSize: 13,
    padding: "8px 12px",
    outline: "none",
    cursor: "pointer",
    height: 38,
    fontFamily: "var(--font-sans)",
  };

  if (isLoading) {
    return (
      <div style={{ position: "relative", minHeight: "100%", background: "#080808", color: "#FFFFFF", fontFamily: "var(--font-sans)", overflow: "hidden" }}>
        <div aria-hidden="true" className="obsidian-glow" />
        <div style={{ position: "relative", zIndex: 1, padding: "24px 32px 48px", maxWidth: 1400, margin: "0 auto", display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ width: 180, height: 36, background: "rgba(255,255,255,0.04)", borderRadius: 8 }} />
          <div style={{ background: "#141414", border: "1px solid rgba(255,255,255,0.06)", borderRadius: 10, overflow: "hidden" }}>
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} style={{ height: 52, borderBottom: "1px solid rgba(255,255,255,0.04)" }} />
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        position: "relative",
        minHeight: "100%",
        background: "#080808",
        color: "#FFFFFF",
        fontFamily: "var(--font-sans)",
        overflow: "hidden",
      }}
    >
      {/* Ambient Green Background Glow */}
      <div aria-hidden="true" className="obsidian-glow" />

      <div className="m-pad"
        style={{
          position: "relative",
          zIndex: 1,
          padding: "24px 32px 48px 32px",
          maxWidth: 1400,
          margin: "0 auto",
          display: "flex",
          flexDirection: "column",
          gap: 20,
        }}
      >
        {/* Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 16 }}>
          <div>
            <h1 style={{ fontSize: 26, fontWeight: 500, color: "#FFFFFF", margin: "0 0 4px", letterSpacing: "-0.01em" }}>
              {user?.role === "staff" ? "My Tasks" : "Tasks"}
            </h1>
            <p style={{ margin: 0, color: "#CFCAC4", fontSize: 13, fontWeight: 400 }}>
              {user?.role === "staff"
                ? "Personal assignments · active deliverables · time allocation"
                : "Firm execution · milestones · review queue"}
            </p>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span
              style={{
                fontSize: 12,
                color: "#CFCAC4",
                background: "rgba(255, 255, 255, 0.08)",
                border: "1px solid rgba(255, 255, 255, 0.1)",
                borderRadius: 99,
                padding: "6px 14px",
                fontFamily: "var(--font-mono)",
                fontWeight: 500,
              }}
            >
              {filteredTasks.length} {filteredTasks.length === 1 ? "task" : "tasks"}
            </span>

            {canCreateTask && (
              <button
                type="button"
                onClick={() => setIsNewTaskOpen(true)}
                className="b"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  background: "#2F7556",
                  color: "#FFFFFF",
                  border: "none",
                  minHeight: 40,
                  padding: "0 20px",
                  fontSize: 13,
                  fontWeight: 500,
                  whiteSpace: "nowrap",
                }}
              >
                <Plus size={16} strokeWidth={2} /> New Task
              </button>
            )}
          </div>
        </div>

        {/* Statistics strip: same numbers for every section (role scope + Project + Team Member; never search / priority / pills) */}
        <TasksStatsStrip
          metrics={overview}
          isStaff={user?.role === "staff"}
          canOpenApprovals={canSeeApprovals}
          onSelect={handleStripSelect}
          scopeLabel={`${
            projectFilter === "all" ? "All projects" : firmProjects.find((p) => p.id === projectFilter)?.name || "Selected project"
          }${selectedStaff ? ` · ${selectedStaff.name}` : " · All team"}${showMyTasksOnly ? " · My tasks only" : ""}`}
        />

        {/* Section tabs: Team Workload · Tasks · Approvals (staff only have their own task list) */}
        {(canSeeWorkload || canSeeApprovals) && (
          <div ref={tabStripRef} className="m-scroll" role="tablist" aria-label="Tasks sections" style={{ display: "flex", gap: 4, flexWrap: "wrap", borderBottom: "1px solid #232323" }}>
            {([
              { id: "workload" as const, label: "Team Workload", Icon: Users, show: canSeeWorkload, badge: 0 },
              { id: "tasks" as const, label: "Tasks", Icon: CheckSquare, show: true, badge: counts.all },
              { id: "approvals" as const, label: "Approvals", Icon: ClipboardCheck, show: canSeeApprovals, badge: pendingApprovals },
            ])
              .filter((t) => t.show)
              .map(({ id, label, Icon, badge }) => {
                const on = section === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    id={`tasks-tab-${id}`}
                    aria-selected={on}
                    onClick={() => setSection(id)}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      padding: "10px 16px",
                      cursor: "pointer",
                      fontSize: 14,
                      fontWeight: on ? 500 : 400,
                      whiteSpace: "nowrap",
                      color: on ? "#FFFFFF" : "#8c8c8c",
                      background: "none",
                      border: 0,
                      borderBottom: `2px solid ${on ? "#4f9a72" : "transparent"}`,
                      transition: "all 0.15s ease",
                    }}
                  >
                    <Icon size={14} strokeWidth={1.5} />
                    {label}
                    {badge > 0 && (
                      <span
                        className="staff-mono"
                        style={{
                          fontSize: 11,
                          padding: "1px 7px",
                          borderRadius: 99,
                          color: id === "approvals" ? "#FFC38A" : "#CFCAC4",
                          background: id === "approvals" ? "rgba(255, 195, 138, 0.14)" : "rgba(255,255,255,0.08)",
                        }}
                      >
                        {badge}
                      </span>
                    )}
                  </button>
                );
              })}
          </div>
        )}

        {/* ─── TEAM WORKLOAD ──────────────────────────────────────────────────── */}
        {section === "workload" && (
          <>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
              <select
                value={projectFilter}
                onChange={(e) => setProjectFilter(e.target.value)}
                aria-label="Project"
                style={{ ...selectStyle, maxWidth: 240 }}
              >
                <option value="all">All Projects</option>
                {firmProjects.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
              {projectFilter !== "all" && firmSlug && (
                <Link
                  href={`/${firmSlug}/projects/${projectFilter}?tab=tasks`}
                  className="staff-pill"
                  style={{ textDecoration: "none", cursor: "pointer" }}
                >
                  Open project tasks
                </Link>
              )}
            </div>
            <TasksOverview
              metrics={overview}
              scopeLabel={`${
                projectFilter === "all"
                  ? "All projects"
                  : firmProjects.find((p) => p.id === projectFilter)?.name || "Selected project"
              }${selectedStaff ? ` · ${selectedStaff.name}` : ""}${showMyTasksOnly ? " · My tasks only" : ""}`}
            />
            {showWorkload && workloadRows.length > 0 ? (
              <StaffWorkloadSummary
                rows={workloadRows}
                onSelect={(id) => {
                  handleStaffChange(id);
                  setSection("tasks");
                }}
              />
            ) : (
              <div className="staff-card" style={{ padding: "20px 18px", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", color: "#8C877D", fontSize: 13 }}>
                {showWorkload ? "No assigned work for this scope yet." : "Workload is shown for the whole team."}
                {!showWorkload && (
                  <button
                    type="button"
                    className="staff-pill"
                    style={{ cursor: "pointer" }}
                    onClick={() => {
                      setStaffFilter("all");
                      setShowMyTasksOnly(false);
                      // ?view=inbox (own tasks only) also hides the team view; drop it, otherwise this button does nothing.
                      if (isInboxView) replaceParams((p) => p.delete("view"));
                    }}
                  >
                    Show whole team
                  </button>
                )}
              </div>
            )}
          </>
        )}

        {/* ─── APPROVALS ──────────────────────────────────────────────────────── */}
        {section === "approvals" && canSeeApprovals && firm?.id && (
          <>
            {/* Review queue: Admin (firm-wide) and Team Lead (own projects); the server enforces who may decide */}
            <ReviewQueuePanel firmId={firm.id} onOpen={setSelectedTaskId} />
            {/* Post-completion client revisions (separate from rework) */}
            <ClientRevisionQueuePanel firmId={firm.id} onOpen={setSelectedTaskId} />
            {/* Stale / ambiguous work sessions + No-Attendance declarations. Lives here (not Attendance) because declarations only exist in firms WITHOUT the Attendance feature. */}
            <WorkSessionReviewPanel firmId={firm.id} />
          </>
        )}

        {section === "tasks" && (
          <>
        {user?.role === "staff" && firm?.id && (
          <MyClientRevisions firmId={firm.id} onOpenTask={setSelectedTaskId} />
        )}

        {/* Filter Controls — Team Profile Pill Design + Secondary Filters */}
        <div id="tasks-list-anchor" style={{ display: "flex", flexDirection: "column", gap: 14, scrollMarginTop: 12 }}>
          {/* 1. Primary Pill Filters */}
          <div className="staff-flex-row" style={{ gap: 10, flexWrap: "wrap" }}>
            <button
              type="button"
              className="staff-pill"
              onClick={() => setTaskFilter("all")}
              style={{
                color: taskFilter === "all" ? "#6FDC95" : "#CFCAC4",
                borderColor: taskFilter === "all" ? "#6FDC95" : "#2B2B2B",
                background: taskFilter === "all" ? "rgba(111, 220, 149, 0.12)" : "transparent",
                cursor: "pointer",
                minHeight: 38,
                padding: "6px 16px",
              }}
            >
              All {counts.all}
            </button>

            <button
              type="button"
              className="staff-pill"
              onClick={() => setTaskFilter("in_progress")}
              style={{
                color: taskFilter === "in_progress" ? "#7DD3FC" : "#8C877D",
                borderColor: taskFilter === "in_progress" ? "#7DD3FC" : "#2B2B2B",
                background: taskFilter === "in_progress" ? "rgba(125, 211, 252, 0.15)" : "transparent",
                cursor: "pointer",
                minHeight: 38,
                padding: "6px 16px",
              }}
            >
              In progress {counts.in_progress}
            </button>

            <button
              type="button"
              className="staff-pill"
              data-testid="pill-in-review"
              onClick={() => setTaskFilter("in_review")}
              title="Submitted and waiting for review. Approved tasks move to Done; tasks returned for changes come back to All."
              style={{
                color: taskFilter === "in_review" ? "#C4B5FD" : "#8C877D",
                borderColor: taskFilter === "in_review" ? "#C4B5FD" : "#2B2B2B",
                background: taskFilter === "in_review" ? "rgba(196, 181, 253, 0.15)" : "transparent",
                cursor: "pointer",
                minHeight: 38,
                padding: "6px 16px",
              }}
            >
              In review {counts.in_review}
            </button>

            <button
              type="button"
              className="staff-pill"
              onClick={() => setTaskFilter("overdue")}
              style={{
                color: taskFilter === "overdue" ? "#FF9A8F" : "#8C877D",
                borderColor: taskFilter === "overdue" ? "#FF9A8F" : "#2B2B2B",
                background: taskFilter === "overdue" ? "rgba(255, 154, 143, 0.15)" : "transparent",
                cursor: "pointer",
                minHeight: 38,
                padding: "6px 16px",
              }}
            >
              Overdue {counts.overdue}
            </button>

            <button
              type="button"
              className="staff-pill"
              onClick={() => setTaskFilter("done")}
              style={{
                color: taskFilter === "done" ? "#6FDC95" : "#8C877D",
                borderColor: taskFilter === "done" ? "#6FDC95" : "#2B2B2B",
                background: taskFilter === "done" ? "rgba(111, 220, 149, 0.12)" : "transparent",
                cursor: "pointer",
                minHeight: 38,
                padding: "6px 16px",
              }}
            >
              Done {counts.done}
            </button>

            {/* View toggle (List / Kanban) */}
            <div style={{ marginLeft: "auto", display: "flex", background: "#0D0D0D", border: "1px solid #2B2B2B", borderRadius: 8, padding: 3, height: 38, boxSizing: "border-box", alignItems: "center" }}>
              {([
                { id: "list" as const, Icon: List },
                { id: "kanban" as const, Icon: LayoutGrid },
              ]).map(({ id, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setView(id)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "6px 12px",
                    background: view === id ? "rgba(255, 255, 255, 0.12)" : "transparent",
                    border: "none",
                    color: view === id ? "#FFFFFF" : "#8A8580",
                    fontSize: 13,
                    cursor: "pointer",
                    borderRadius: 6,
                    transition: "all 150ms ease",
                  }}
                >
                  <Icon size={14} strokeWidth={1.5} />
                  {id.charAt(0).toUpperCase() + id.slice(1)}
                </button>
              ))}
            </div>

          </div>

          {/* 2. Secondary Filter Toolbar */}
          <div className="m-filters" style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
            {/* Search */}
            <div style={{ position: "relative" }}>
              <Search
                size={14}
                style={{
                  position: "absolute",
                  left: 12,
                  top: "50%",
                  transform: "translateY(-50%)",
                  color: "#8A8580",
                }}
              />
              <input
                type="text"
                placeholder="Search tasks…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={{ ...selectStyle, paddingLeft: 34, width: 220, boxSizing: "border-box" }}
              />
            </div>

            {/* Priority */}
            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value as typeof priorityFilter)}
              style={selectStyle}
            >
              <option value="all">All Priority</option>
              {(["high", "normal", "low"] as Priority[]).map((p) => (
                <option key={p} value={p}>
                  {p.charAt(0).toUpperCase() + p.slice(1)}
                </option>
              ))}
            </select>

            {/* Project */}
            <select
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              style={{ ...selectStyle, maxWidth: 220 }}
            >
              <option value="all">All Projects</option>
              {firmProjects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>

            {/* Team Member */}
            {user?.role !== "staff" && staffOptions.length > 0 && (
              <select
                value={effectiveStaff}
                onChange={(e) => handleStaffChange(e.target.value)}
                aria-label="Team member"
                style={{ ...selectStyle, maxWidth: 200 }}
              >
                <option value="all">All Team</option>
                {staffOptions.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            )}

            {/* Group By */}
            {(
              <select
                value={groupBy}
                onChange={(e) => setGroupBy(e.target.value as "none" | "assignee" | "project")}
                disabled={view !== "list"}
                aria-label="Group by"
                title={view !== "list" ? "Grouping applies to the list view" : undefined}
                style={{ ...selectStyle, maxWidth: 170 }}
              >
                <option value="none">Group: None</option>
                {user?.role !== "staff" && <option value="assignee">Group: Assignee</option>}
                <option value="project">Group: Project</option>
              </select>
            )}

            {/* My tasks toggle */}
            {user?.role !== "staff" && (
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  fontSize: 13,
                  color: showMyTasksOnly ? "#9FE8B5" : "#8A8580",
                  cursor: "pointer",
                  padding: "0 16px",
                  minHeight: 38,
                  background: showMyTasksOnly ? "rgba(111, 220, 149, 0.14)" : "#0D0D0D",
                  border: `1px solid ${showMyTasksOnly ? "rgba(111, 220, 149, 0.3)" : "#2B2B2B"}`,
                  borderRadius: 99,
                  fontWeight: showMyTasksOnly ? 500 : 400,
                  transition: "all 150ms ease",
                }}
              >
                <input
                  type="checkbox"
                  checked={showMyTasksOnly}
                  onChange={(e) => handleMyTasksChange(e.target.checked)}
                  style={{ display: "none" }}
                />
                My tasks only
              </label>
            )}
          </div>
        </div>

        {/* ─── LIST VIEW (Unified Tasks List) ─────────────────────────────────── */}
        {view === "list" && (
          filteredTasks.length === 0 ? (
            <div
              className="staff-card"
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                padding: "64px 24px",
                gap: 12,
                textAlign: "center",
                color: "#8C877D",
              }}
            >
              <CheckSquare size={40} strokeWidth={1} opacity={0.4} />
              <p style={{ margin: 0, fontWeight: 500, color: "#FFFFFF", fontSize: 15 }}>No tasks match your filters</p>
              <p style={{ margin: 0, fontSize: 13, color: "#8C877D" }}>Clear your filters or select a different project.</p>
            </div>
          ) : (
            <div className="staff-card" style={{ overflow: "hidden" }}>
              {/* Horizontal Scroll Wrapper for Responsive Tables */}
              <div style={{ overflowX: "auto" }}>
                {/* Table Header */}
                <div
                  className="staff-grid m-hide"
                  style={{
                    gridTemplateColumns: "1fr 180px 140px 100px 130px 150px 36px",
                    padding: "10px 20px",
                    fontSize: 11,
                    fontWeight: 600,
                    textTransform: "uppercase",
                    letterSpacing: "0.06em",
                    color: "#8C877D",
                    background: "rgba(0, 0, 0, 0.2)",
                    borderBottom: "1px solid #2B2B2B",
                    minWidth: 800,
                  }}
                >
                  <div>Task</div>
                  <div>Project</div>
                  <div>Due Date</div>
                  <div>Priority</div>
                  <div>Status</div>
                  <div>Progress</div>
                  <div />
                </div>

                {/* Unified task rows (optionally grouped by assignee), windowed: only rows near the viewport are
                    rendered, so 5 000 tasks cost the same as 50 (perf audit B2.2). */}
                <WindowedList
                  items={listItems}
                  getKey={(item) => item.key}
                  estimateSize={(item) => (item.kind === "header" ? 44 : 64)}
                  renderItem={(item) =>
                    item.kind === "header" ? (
                      <TaskGroupHeader
                        name={item.name}
                        count={item.count}
                        collapsed={item.collapsed}
                        onToggle={() => toggleGroup(item.groupKey)}
                        avatarInitials={item.avatarInitials}
                        avatarColor={item.avatarColor}
                        unassigned={item.unassigned}
                        project={!!item.projectId || groupBy === "project"}
                        href={item.projectId && firmSlug ? `/${firmSlug}/projects/${item.projectId}?tab=tasks` : undefined}
                      />
                    ) : (
                      <TaskListRow
                        task={item.task}
                        // Embedded slim project is a fallback for projects missing from the list (name is all the row reads directly).
                        project={allProjectById.get(item.task.projectId) || ((item.task as TaskWithEmbeds).project as Project | undefined)}
                        firmTimezone={firmTimezone}
                        todayLocalStr={todayLocalStr}
                        onOpen={setSelectedTaskId}
                        onCancel={setTaskToCancel}
                        onDelete={setTaskToDelete}
                        onArchive={setTaskToArchive}
                        workSeconds={taskTimes?.byTask?.[item.task.id]}
                      />
                    )
                  }
                />
              </div>
            </div>
          )
        )}

        {/* ─── KANBAN VIEW ───────────────────────────────────────────────────── */}
        {view === "kanban" && (
          <KanbanBoard
            tasks={filteredTasks}
            users={directoryUsers}
            projects={allProjects}
            firmSlug={firmSlug}
            onTaskClick={setSelectedTaskId}
            onMove={handleKanbanMove}
          />
        )}
          </>
        )}
      </div>

      {/* NewTaskDrawer */}
      {newTaskEverOpen && (
        <NewTaskDrawer
          open={isNewTaskOpen}
          onClose={handleCloseNewTask}
          projects={firmProjects}
        />
      )}

      {/* TaskDrawer */}
      {selectedTaskId && (
        <TaskDrawer
          taskId={selectedTaskId}
          onClose={() => setSelectedTaskId(null)}
          readonly={user?.role === "staff"}
        />
      )}

      {/* Task Lifecycle Dialogs */}
      {cancelDialogEverOpen && (
      <CancelTaskDialog
        task={taskToCancel}
        open={!!taskToCancel}
        onClose={() => setTaskToCancel(null)}
      />
      )}

      {deleteDialogEverOpen && (
      <DeleteTaskDialog
        task={taskToDelete}
        open={!!taskToDelete}
        onClose={() => setTaskToDelete(null)}
        onSwitchToCancel={() => {
          const t = taskToDelete;
          setTaskToDelete(null);
          setTaskToCancel(t);
        }}
        onSwitchToArchive={() => {
          const t = taskToDelete;
          setTaskToDelete(null);
          setTaskToArchive(t);
        }}
      />
      )}

      {archiveDialogEverOpen && (
      <ArchiveTaskDialog
        task={taskToArchive}
        open={!!taskToArchive}
        onClose={() => setTaskToArchive(null)}
      />
      )}
    </div>
  );
}
