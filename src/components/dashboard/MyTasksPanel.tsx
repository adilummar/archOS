"use client";

/**
 * MyTasksPanel: the Staff dashboard's single "My Tasks" section. One panel, five tabs, so a person finds all of their own work in one place:
 *  - Today:     open tasks due today or overdue, plus whatever is running now;
 *  - To do:     tasks they can start / resume / rework (the old assigned-work queue, same start/pause/submit actions);
 *  - In review: tasks they submitted that wait for a reviewer;
 *  - Revisions: client revisions assigned to them;
 *  - Done:      their most recently completed tasks;
 *  - To review: Team Lead only: other people's submitted tasks they can decide (GET /api/v1/tasks/review-queue, the Tasks → Approvals list).
 * Data: GET /api/v1/staff-workspace (startable tasks, revisions, the active session, actions) + GET /api/v1/tasks (every status, for
 * review / done / due dates). Both queries are already used elsewhere on the dashboard, so nothing new is fetched twice. Clicking a task opens
 * it in the Tasks drawer (/tasks?task=<id>).
 */
import { useMemo, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { differenceInCalendarDays, format, parseISO } from "date-fns";
import { ArrowRight, Pause, Play, CheckSquare } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { useTasks, useReviewQueue } from "@/hooks/useTasks";
import { useProjects } from "@/hooks/useProjects";
import { useStaffWorkspace, useStaffWorkspaceMutations, type AssignedTaskItem } from "@/hooks/useStaffWorkspace";
import { OVERVIEW_COMPLETED_STATUSES, OVERVIEW_IN_REVIEW_STATUSES } from "@/lib/task-overview";
import { getTodayInTimezone } from "@/lib/timezone";
import type { Task } from "@/lib/store/types";

type TabId = "today" | "todo" | "review" | "revisions" | "toReview" | "done";

const isDone = (s: string) => (OVERVIEW_COMPLETED_STATUSES as readonly string[]).includes(s);
const isInReview = (s: string) => (OVERVIEW_IN_REVIEW_STATUSES as readonly string[]).includes(s);
const isOpen = (s: string) => !isDone(s) && s !== "cancelled";

const PRIORITY_COLOR: Record<string, string> = { urgent: "#FF6B5E", high: "#FFA64D", medium: "#F3DA8E", normal: "#8A8580", low: "#5E5A56" };

const STATUS_LABEL: Record<string, string> = {
  todo: "To do", assigned: "Assigned", active: "Ready", in_progress: "In progress", revision_requested: "Rework",
  review: "In review", submitted_for_review: "In review", completed: "Done", done: "Done", approved: "Approved", blocked: "Blocked", future: "Upcoming",
};

/** One row of the panel, whatever the source (workspace item, task, revision). */
interface Row {
  key: string;
  taskId: string;
  title: string;
  context: string;
  status: string;
  priority?: string;
  dueDate?: string | null;
  note?: string;
  /** Workspace item when the task can be started / paused / submitted from here. */
  startable?: AssignedTaskItem;
  revisionId?: string;
  /** Someone else's submission waiting for this Team Lead's decision. */
  toReview?: boolean;
}

function waited(seconds: number | null) {
  if (seconds == null) return null;
  const h = Math.floor(seconds / 3600);
  return h >= 24 ? `waiting ${Math.floor(h / 24)}d` : h >= 1 ? `waiting ${h}h` : `waiting ${Math.max(1, Math.floor(seconds / 60))}m`;
}

function dueChip(dueDate: string | null | undefined, today: string, open: boolean) {
  if (!dueDate) return null;
  const days = differenceInCalendarDays(parseISO(dueDate.slice(0, 10)), parseISO(today));
  if (open && days < 0) return { text: `${-days}d overdue`, color: "#FF9A8F", bg: "rgba(255, 107, 94, 0.12)" };
  if (open && days === 0) return { text: "Due today", color: "#FFC38A", bg: "rgba(255, 166, 77, 0.12)" };
  if (open && days === 1) return { text: "Due tomorrow", color: "#CFCAC4", bg: "rgba(255, 255, 255, 0.05)" };
  return { text: format(parseISO(dueDate.slice(0, 10)), "d MMM"), color: "#8A8580", bg: "rgba(255, 255, 255, 0.04)" };
}

export function MyTasksPanel({ firmSlug }: { firmSlug: string }) {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const today = useMemo(() => getTodayInTimezone(firm?.timezone || "Asia/Kolkata"), [firm?.timezone]);
  const { data: ws } = useStaffWorkspace();
  const m = useStaffWorkspaceMutations();
  const { data: allTasks = [] } = useTasks(firm?.id || "");
  const { data: projects = [] } = useProjects(firm?.id || "");
  const isLead = user?.role === "team_lead";
  const { data: reviewQueue } = useReviewQueue(firm?.id || "", { enabled: isLead });
  const [tab, setTab] = useState<TabId>("today");

  const active = ws?.activeTaskSession && !ws.activeTaskSession.isStale ? ws.activeTaskSession : null;

  const tabs = useMemo(() => {
    const projectName = (id: string) => projects.find((p) => p.id === id)?.name ?? "";
    const stageName = (t: Task) => projects.find((p) => p.id === t.projectId)?.stages?.find((s) => s.id === t.stageId)?.name;
    const mine = allTasks.filter((t) => t.assigneeId === user?.id && !t.isArchived);
    const startableById = new Map((ws?.assignedTasks ?? []).map((a) => [a.id, a]));

    const fromTask = (t: Task, note?: string): Row => ({
      key: t.id, taskId: t.id, title: t.title, context: [projectName(t.projectId), stageName(t)].filter(Boolean).join(" · "),
      status: t.status, priority: t.priority, dueDate: t.dueDate ?? null, note, startable: startableById.get(t.id),
    });
    const fromItem = (a: AssignedTaskItem): Row => ({
      key: a.id, taskId: a.id, title: a.title, context: [a.projectName, a.stageName].filter(Boolean).join(" · "),
      status: a.status, priority: a.priority, dueDate: a.dueDate, startable: a,
    });
    const byDue = (a: Row, b: Row) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999");

    // To do: the workspace list is the source of truth for what can be started (server rules), falling back to nothing while it loads.
    const todo = (ws?.assignedTasks ?? []).map(fromItem).sort(byDue);

    // Today: open tasks due today or earlier, plus the running task even if it has no due date.
    const todayRows = mine
      .filter((t) => isOpen(t.status) && ((t.dueDate && t.dueDate.slice(0, 10) <= today) || t.id === active?.taskId))
      .map((t) => fromTask(t))
      .sort((a, b) => (a.taskId === active?.taskId ? -1 : b.taskId === active?.taskId ? 1 : byDue(a, b)));

    const review = mine
      .filter((t) => isInReview(t.status))
      .map((t) => fromTask(t, t.lastSubmittedAt ? `Submitted ${format(parseISO(t.lastSubmittedAt), "d MMM, h:mm a")}` : undefined))
      .sort((a, b) => (b.note || "").localeCompare(a.note || ""));

    const revisions: Row[] = (ws?.clientRevisions ?? []).map((r) => ({
      key: `rev-${r.id}`, taskId: r.taskId, title: r.taskTitle || "Client revision", context: [r.projectName, `Revision #${r.revisionNumber}`].filter(Boolean).join(" · "),
      status: r.status, dueDate: r.dueDate, note: r.requestDescription, revisionId: r.id,
    }));

    const done = mine
      .filter((t) => isDone(t.status))
      .sort((a, b) => (b.completedAt || b.approvedAt || b.updatedAt || "").localeCompare(a.completedAt || a.approvedAt || a.updatedAt || ""))
      .slice(0, 8)
      .map((t) => {
        const when = t.completedAt || t.approvedAt;
        return fromTask(t, when ? `Completed ${format(parseISO(when), "d MMM")}` : undefined);
      });

    const toReview: Row[] = (reviewQueue?.items ?? [])
      .filter((r) => r.canDecide && r.assignee?.id !== user?.id)
      .map((r) => ({
        key: `review-${r.id}`, taskId: r.id, title: r.title, context: [r.project.name, r.stage?.name].filter(Boolean).join(" · "),
        status: r.status, priority: r.priority, dueDate: r.dueDate, toReview: true,
        note: [r.assignee ? `From ${r.assignee.name}` : null, waited(r.waitingSeconds), r.revisionCount > 0 ? `revision ${r.revisionCount}` : null].filter(Boolean).join(" · "),
      }));

    return [
      { id: "today" as const, label: "Today", rows: todayRows, empty: "Nothing due today. Pick something from To do." },
      { id: "todo" as const, label: "To do", rows: todo, empty: "No tasks waiting to be started." },
      { id: "review" as const, label: "In review", rows: review, empty: "Nothing of yours is waiting for review." },
      { id: "revisions" as const, label: "Revisions", rows: revisions, empty: "No client revisions assigned to you." },
      ...(isLead ? [{ id: "toReview" as const, label: "To review", rows: toReview, empty: "No submissions waiting for your review." }] : []),
      { id: "done" as const, label: "Done", rows: done, empty: "No completed tasks yet." },
    ];
  }, [allTasks, projects, ws, user?.id, today, active?.taskId, reviewQueue, isLead]);

  const current = tabs.find((t) => t.id === tab) ?? tabs[0];

  const openTask = (taskId: string) => router.push(`/${firmSlug}/tasks?task=${taskId}`);
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const next = tabs[(idx + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
    setTab(next.id);
    document.getElementById(`my-tasks-tab-${next.id}`)?.focus();
  };

  const btn = (variant: "primary" | "ghost" | "start", color = "#6FDC95") => ({
    display: "inline-flex", alignItems: "center", gap: 6, minHeight: 32, padding: "0 12px", borderRadius: 6, fontSize: 12,
    fontWeight: variant === "primary" ? 600 : 500, cursor: "pointer", whiteSpace: "nowrap" as const,
    ...(variant === "primary"
      ? { background: color, color: "#0B0B0B", border: 0 }
      : variant === "start"
      ? { background: `${color}1F`, color, border: `1px solid ${color}40` }
      : { background: "rgba(255, 255, 255, 0.06)", color: "#F3F1EE", border: "1px solid rgba(255, 255, 255, 0.12)" }),
  });

  const actions = (row: Row) => {
    if (row.toReview) {
      return (
        <button type="button" style={btn("start", "#8FB8FF")} onClick={() => openTask(row.taskId)} aria-label={`Review ${row.title}`}>
          <CheckSquare size={12} aria-hidden /> Review
        </button>
      );
    }
    if (row.revisionId) {
      const running = active?.clientRevisionId === row.revisionId;
      return running ? (
        <button type="button" style={btn("ghost")} disabled={m.isPausingRevision} onClick={() => m.pauseRevision(row.revisionId!)}>
          <Pause size={12} aria-hidden /> Pause
        </button>
      ) : (
        <button type="button" style={btn("start", "#FFA64D")} disabled={m.isStartingRevision} onClick={() => m.startRevision(row.revisionId!)}>
          <Play size={12} aria-hidden /> Start
        </button>
      );
    }
    const s = row.startable;
    if (!s) return null;
    const running = active?.taskId === s.id && !active?.clientRevisionId;
    if (running) {
      return (
        <>
          <button type="button" style={btn("ghost")} disabled={m.isPausingTask} onClick={() => m.pauseTask(s.id)}>
            <Pause size={12} aria-hidden /> Pause
          </button>
          <button type="button" style={btn("primary")} disabled={m.isSubmittingTask} onClick={() => m.submitTask(s.id)}>
            <CheckSquare size={12} aria-hidden /> Submit
          </button>
        </>
      );
    }
    const stale = !!ws?.activeTaskSession?.isStale && ws.activeTaskSession.taskId === s.id && !ws.activeTaskSession.clientRevisionId;
    return (
      <button
        type="button"
        style={btn("start")}
        disabled={m.isStartingTask || stale}
        title={stale ? "An earlier session on this task needs review before it can be started again." : undefined}
        onClick={() => m.startTask(s.id)}
      >
        <Play size={12} aria-hidden />
        {stale ? "Needs review" : s.status === "in_progress" ? "Resume" : s.status === "revision_requested" ? "Rework" : "Start"}
      </button>
    );
  };

  return (
    <section
      aria-labelledby="my-tasks-heading"
      data-testid="my-tasks-panel"
      style={{ marginTop: 14, background: "#141414", border: "1px solid rgba(255, 255, 255, 0.06)", borderRadius: 14, overflow: "hidden" }}
    >
      <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "14px 18px 0" }}>
        <h2 id="my-tasks-heading" style={{ margin: 0, fontSize: 15, fontWeight: 500, color: "#F3F1EE" }}>My Tasks</h2>
        <Link
          href={`/${firmSlug}/tasks`}
          style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, color: "#8A8580", textDecoration: "none", minHeight: 32 }}
        >
          View all <ArrowRight size={12} aria-hidden />
        </Link>
      </header>

      <div role="tablist" aria-label="My tasks" style={{ display: "flex", gap: 2, padding: "6px 12px 0", borderBottom: "1px solid rgba(255, 255, 255, 0.06)", overflowX: "auto" }}>
        {tabs.map((t, idx) => {
          const selected = t.id === current.id;
          return (
            <button
              key={t.id}
              id={`my-tasks-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls="my-tasks-tabpanel"
              tabIndex={selected ? 0 : -1}
              onClick={() => setTab(t.id)}
              onKeyDown={(e) => onTabKey(e, idx)}
              style={{
                display: "inline-flex", alignItems: "center", gap: 7, padding: "10px 10px", minHeight: 40, background: "transparent", border: 0,
                borderBottom: `2px solid ${selected ? "#6FDC95" : "transparent"}`, color: selected ? "#FFFFFF" : "#8A8580",
                fontSize: 13, fontWeight: 500, cursor: "pointer", whiteSpace: "nowrap",
              }}
            >
              {t.label}
              <span
                style={{
                  fontSize: 11, minWidth: 18, padding: "1px 6px", borderRadius: 10, textAlign: "center", fontFamily: "var(--font-mono)",
                  background: selected ? "rgba(111, 220, 149, 0.18)" : "rgba(255, 255, 255, 0.07)", color: selected ? "#6FDC95" : "#8A8580",
                }}
              >
                {t.rows.length}
              </span>
            </button>
          );
        })}
      </div>

      <div id="my-tasks-tabpanel" role="tabpanel" aria-labelledby={`my-tasks-tab-${current.id}`} style={{ padding: 8 }}>
        {!ws ? (
          <div style={{ padding: "24px 12px", fontSize: 13, color: "#8A8580" }}>Loading your tasks…</div>
        ) : current.rows.length === 0 ? (
          <div style={{ padding: "24px 12px", fontSize: 13, color: "#8A8580", textAlign: "center" }}>{current.empty}</div>
        ) : (
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 2 }}>
            {current.rows.map((row) => {
              const running = row.revisionId ? active?.clientRevisionId === row.revisionId : active?.taskId === row.taskId && !active?.clientRevisionId;
              const due = dueChip(row.dueDate, today, isOpen(row.status));
              return (
                <li
                  key={row.key}
                  data-testid="my-tasks-row"
                  style={{
                    display: "flex", alignItems: "center", gap: 12, padding: "10px 10px", borderRadius: 8, flexWrap: "wrap",
                    background: running ? "rgba(111, 220, 149, 0.06)" : "transparent",
                    border: `1px solid ${running ? "rgba(111, 220, 149, 0.25)" : "transparent"}`,
                  }}
                >
                  <span
                    aria-hidden
                    title={row.priority ? `${row.priority} priority` : undefined}
                    style={{ width: 8, height: 8, borderRadius: 99, flexShrink: 0, background: PRIORITY_COLOR[row.priority?.toLowerCase() ?? ""] ?? "#3A3734" }}
                  />
                  <button
                    type="button"
                    onClick={() => openTask(row.taskId)}
                    style={{ flex: "1 1 220px", minWidth: 0, textAlign: "left", background: "transparent", border: 0, padding: 0, cursor: "pointer", color: "inherit" }}
                  >
                    <span style={{ display: "block", fontSize: 14, color: "#F3F1EE", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {row.title}
                    </span>
                    <span style={{ display: "block", fontSize: 12, color: "#8A8580", marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {[row.context, row.note].filter(Boolean).join(" — ") || "—"}
                    </span>
                  </button>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                    {running && <span style={{ fontSize: 11, fontWeight: 600, color: "#6FDC95" }}>Running</span>}
                    {!running && !row.revisionId && !row.toReview && (
                      <span style={{ fontSize: 11, color: row.status === "revision_requested" ? "#FFA64D" : "#8A8580" }}>{STATUS_LABEL[row.status] ?? row.status}</span>
                    )}
                    {due && (
                      <span style={{ fontSize: 11, padding: "2px 8px", borderRadius: 6, color: due.color, background: due.bg, fontFamily: "var(--font-mono)" }}>{due.text}</span>
                    )}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>{actions(row)}</div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
