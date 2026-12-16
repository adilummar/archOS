"use client";

import { isReadOnlyProject } from "@/lib/project-usage";
import { canSeeMoney } from "@/lib/payments";
import { useActiveTabInView } from "@/hooks/useActiveTabInView";
import React, { useState, useMemo, Component, type ErrorInfo } from "react";
import dynamic from "next/dynamic";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft, AlertTriangle, FolderOpen, RefreshCw, Plus, Target, Ban, Pencil,
} from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { useProjectStore } from "@/lib/store/project.store";
import { useFirmStore } from "@/lib/store/firm.store";
import { useProjects, useProject, useProjectWorkTime } from "@/hooks/useProjects";
import { useEventCounts } from "@/hooks/useEvents";
import { formatHeldScheduled, describeCounts } from "@/lib/event-counts-format";
import { useStaff } from "@/hooks/useStaff";
import { useTasks } from "@/hooks/useTasks";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { DescriptionTab } from "@/components/project/DescriptionTab";
import type { Project, Task } from "@/lib/store/types";

// Code-split everything except the default (Description) tab: each tab/drawer is downloaded when first
// opened instead of shipping in the page chunk (perf audit F-08).
function TabSkeleton() {
  return (
    <div aria-busy="true" style={{ display: "flex", flexDirection: "column", gap: 12, padding: "8px 0" }}>
      {[1, 2, 3].map((i) => (
        <div key={i} style={{ height: 56, borderRadius: 10, background: "rgba(255,255,255,0.04)" }} />
      ))}
    </div>
  );
}
const OverviewTab = dynamic(() => import("@/components/project/OverviewTab").then((m) => m.OverviewTab), { ssr: false, loading: () => <TabSkeleton /> });
const TasksTab = dynamic(() => import("@/components/project/TasksTab").then((m) => m.TasksTab), { ssr: false, loading: () => <TabSkeleton /> });
const MeetingsTab = dynamic(() => import("@/components/project/MeetingsTab").then((m) => m.MeetingsTab), { ssr: false, loading: () => <TabSkeleton /> });
const SiteVisitsTab = dynamic(() => import("@/components/project/SiteVisitsTab").then((m) => m.SiteVisitsTab), { ssr: false, loading: () => <TabSkeleton /> });
const CalendarTab = dynamic(() => import("@/components/project/CalendarTab").then((m) => m.CalendarTab), { ssr: false, loading: () => <TabSkeleton /> });
const TeamVoCard = dynamic(() => import("@/components/variation-orders/VoListPage").then((m) => m.TeamVoCard), { ssr: false });
const ProjectCostsTab = dynamic(() => import("@/components/expenses/ProjectCostsTab").then((m) => m.ProjectCostsTab), { ssr: false, loading: () => <TabSkeleton /> });
const PaymentsTab = dynamic(() => import("@/components/payments/PaymentsTab").then((m) => m.PaymentsTab), { ssr: false, loading: () => <TabSkeleton /> });
const EditProjectDrawer = dynamic(() => import("@/components/project/EditProjectDrawer").then((m) => m.EditProjectDrawer), { ssr: false });
const NewTaskDrawer = dynamic(() => import("@/components/drawers/NewTaskDrawer").then((m) => m.NewTaskDrawer), { ssr: false });
const NewStageDrawer = dynamic(() => import("@/components/drawers/NewStageDrawer").then((m) => m.NewStageDrawer), { ssr: false });

// ─── Tab Config (Matches arch-os-Project-all-tabs.html reference) ───────────────

const TABS = [
  { id: "description", label: "Description" },
  { id: "overview",    label: "Overview" },
  { id: "tasks",       label: "Task" },
  { id: "meetings",    label: "Meetings" },
  { id: "site-visits", label: "Site Visits" },
  { id: "calendar",    label: "Calendar" },
  { id: "payments",    label: "Payments" },
  { id: "costs",       label: "Costs" },
] as const;

type TabId = (typeof TABS)[number]["id"];

// ─── Tab-Level Error Boundary ──────────────────────────────────────────────────

interface TabErrorBoundaryProps {
  children: React.ReactNode;
  tabName: string;
  onReset?: () => void;
}

interface TabErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class TabErrorBoundary extends Component<TabErrorBoundaryProps, TabErrorBoundaryState> {
  constructor(props: TabErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): TabErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error(`[ProjectDetailPage] Error rendering tab "${this.props.tabName}":`, error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          className="pw-card"
          style={{
            margin: "24px 0",
            padding: "48px 24px",
            textAlign: "center",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 14,
            background: "#121212",
            border: "1px solid #2B2B2B",
            borderRadius: 12,
          }}
        >
          <div
            style={{
              width: 48,
              height: 48,
              borderRadius: 12,
              background: "rgba(255, 107, 94, 0.1)",
              border: "1px solid rgba(255, 107, 94, 0.3)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <AlertTriangle size={22} color="#FF6B5E" />
          </div>

          <h3 style={{ fontSize: 16, fontWeight: 500, color: "#FFFFFF", margin: 0 }}>
            Unable to display {this.props.tabName}
          </h3>

          <p style={{ fontSize: 13, color: "#8C8C8C", maxWidth: 440, margin: 0, lineHeight: 1.5 }}>
            {this.state.error?.message || "An unexpected error occurred while displaying this section."}
          </p>

          <button
            type="button"
            className="pw-fil on"
            onClick={() => {
              this.setState({ hasError: false, error: null });
              this.props.onReset?.();
            }}
            style={{
              marginTop: 6,
              padding: "8px 18px",
              fontSize: 13,
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <RefreshCw size={13} /> Retry Tab
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}

// ─── Project Detail Page ──────────────────────────────────────────────────────

export default function ProjectDetailPage() {
  const params = useParams<{ firmSlug: string; projectId: string }>();
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const clients = useFirmStore((s) => s.clients);
  const firmSlug = params?.firmSlug;
  const projectId = params?.projectId;

  const {
    data: apiProject,
    isLoading: isProjectLoading,
    error: projectError,
    refetch,
  } = useProject(firm?.id || "", projectId || "");

  // The single-project response is authoritative (it includes its own tasks). The firm-wide project and
  // task lists are only a fallback / instant-paint source, so reuse them if already cached (e.g. arriving
  // from the Projects list) but do not fetch them on a direct load unless the single fetch failed (perf audit F-07).
  const { data: apiProjects = [] } = useProjects(firm?.id || "", { enabled: Boolean(projectError) });
  const storeProjects = useProjectStore((s) => s.projects);
  const { data: staffUsers = [] } = useStaff(firm?.id || "");
  const users = useFirmStore((s) => s.users);
  const directoryUsers = staffUsers.length > 0 ? staffUsers : users;

  const { data: tasks = [] } = useTasks(firm?.id || "", { enabled: Boolean(projectError) });

  // Total tracked work time (sum of all task work sessions). Admin / Accounts / Team Lead only; hidden for Staff.
  // Meeting / site visit totals of THIS project (held and scheduled separately; cancelled not counted; a kind whose flag is off is not shown).
  // Role scoping lives in the API: staff only get their own projects, Team Leads theirs, Accounts counts only.
  const { data: counts } = useEventCounts(firm?.id || "", projectId || "");
  const meetingTotals = formatHeldScheduled(counts?.meetings);
  const visitTotals = formatHeldScheduled(counts?.siteVisits);
  const canSeeWorkTime = user?.role === "admin" || user?.role === "accounts" || user?.role === "team_lead";
  const { data: workTime } = useProjectWorkTime(firm?.id || "", projectId || "", canSeeWorkTime);
  const formatWorkTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
  };

  // Default to Description tab as in reference, or user choice
  // Deep link: /projects/<id>?tab=tasks opens that tab (used by the Tasks page project links).
  const tabParam = useSearchParams()?.get("tab");
  const [activeTab, setActiveTab] = useState<TabId>(
    TABS.some((t) => t.id === tabParam) ? (tabParam as TabId) : "description"
  );
  const tabStripRef = useActiveTabInView<HTMLDivElement>(activeTab);
  const [isNewTaskOpen, setIsNewTaskOpen] = useState(false);
  const [isNewMilestoneOpen, setIsNewMilestoneOpen] = useState(false);
  const [isEditDrawerOpen, setIsEditDrawerOpen] = useState(false);

  // Resolve project from single fetch first, then list fetch, then local store
  const project =
    apiProject ||
    apiProjects.find((p) => p.id === projectId) ||
    storeProjects.find((p) => p.id === projectId);

  // Filter tasks belonging to this project (from firm-wide tasks query)
  const projectTasks = useMemo(() => {
    if (!project?.id) return [];
    return tasks.filter((t) => t.projectId === project.id);
  }, [tasks, project?.id]);

  // Payments: Admin, Accounts and the Team Lead of this project (the API checks the same).
  // Payments: Admin and Accounts only (owner, 2026-12-15). Others only see "Waiting for payment" on a held stage.
  const showPayments = !!firm?.enabledFeatures?.includes("FINANCE") && canSeeMoney(user?.role);
  const tabs = TABS.filter((t) => (t.id !== "payments" && t.id !== "costs") || showPayments);

  const client = clients.find((c) => c.id === project?.clientId);

  // Prefer authorized single-project response which contains all non-archived tasks (including unassigned template tasks)
  const projectSpecificTasks = useMemo(() => {
    if (!project) return [];
    const rawTasks = apiProject?.tasks ?? project?.tasks ?? projectTasks;
    return rawTasks
      .filter((t): t is Task => {
        if (!t || t.isArchived) return false;
        if (project && t.projectId !== project.id) return false;
        if (firm?.id && t.firmId && t.firmId !== firm.id) return false;
        return true;
      })
      .sort((a, b) => {
        const orderDiff = (a.order ?? 0) - (b.order ?? 0);
        if (orderDiff !== 0) return orderDiff;
        return (a.createdAt || "").localeCompare(b.createdAt || "");
      });
  }, [apiProject?.tasks, project?.tasks, project?.id, projectTasks, firm?.id]);

  // Loading state (waiting for user/firm auth or project API query)
  const isInitialLoading = !project && (isProjectLoading || !firm || !user);
  if (isInitialLoading) {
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
        <div aria-hidden="true" className="obsidian-glow" />
        <div
          style={{
            position: "relative",
            zIndex: 1,
            padding: "24px 32px 48px",
            maxWidth: 1440,
            margin: "0 auto",
            display: "flex",
            flexDirection: "column",
            gap: 24,
          }}
        >
          {/* Top back button skeleton */}
          <div style={{ width: 140, height: 28, background: "rgba(255, 255, 255, 0.05)", borderRadius: 6 }} />

          {/* Header Card Skeleton */}
          <div
            className="pw-card"
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 16,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ width: 240, height: 32, background: "rgba(255, 255, 255, 0.08)", borderRadius: 6 }} />
                <div style={{ width: 320, height: 16, background: "rgba(255, 255, 255, 0.04)", borderRadius: 4 }} />
              </div>
              <div style={{ width: 90, height: 28, background: "rgba(255, 255, 255, 0.05)", borderRadius: 99 }} />
            </div>
          </div>

          {/* Content Skeleton */}
          <div
            className="pw-card"
            style={{
              padding: 32,
              minHeight: 320,
            }}
          >
            <div style={{ width: 180, height: 24, background: "rgba(255, 255, 255, 0.06)", borderRadius: 4, marginBottom: 20 }} />
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {[1, 2, 3, 4].map((i) => (
                <div key={i} style={{ height: 48, background: "rgba(255, 255, 255, 0.03)", borderRadius: 6 }} />
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Error / Not Found handling
  if (!project) {
    const apiErr = projectError as any;
    const isForbidden = apiErr?.status === 403 || apiErr?.code === "FORBIDDEN";
    const isServerErr = apiErr && apiErr.status >= 500;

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
        <div aria-hidden="true" className="obsidian-glow" />
        <div
          style={{
            position: "relative",
            zIndex: 1,
            padding: "80px 32px",
            maxWidth: 540,
            margin: "0 auto",
            textAlign: "center",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 16,
          }}
        >
          <div
            style={{
              width: 56,
              height: 56,
              borderRadius: 12,
              background: "#141414",
              border: "1px solid rgba(255, 255, 255, 0.08)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {isForbidden ? (
              <AlertTriangle size={24} color="#FFA64D" />
            ) : isServerErr ? (
              <AlertTriangle size={24} color="#FF6B5E" />
            ) : (
              <FolderOpen size={24} color="#8A8580" />
            )}
          </div>

          <h2 style={{ fontSize: 20, fontWeight: 500, color: "#FFFFFF", margin: "8px 0 4px" }}>
            {isForbidden
              ? "Access Restricted"
              : isServerErr
              ? "Unable to Load Project"
              : "Project Not Found"}
          </h2>

          <p style={{ fontSize: 13, color: "#CFCAC4", lineHeight: 1.5, margin: "0 0 16px" }}>
            {isForbidden
              ? "You do not have permission to access this project within this firm. Only assigned team members and firm administrators have access."
              : isServerErr
              ? "A server error occurred while retrieving project details. Please retry or check system logs."
              : "The requested project does not exist in this firm or may have been deleted."}
          </p>

          <div style={{ display: "flex", gap: 12 }}>
            {isServerErr && (
              <button
                type="button"
                onClick={() => refetch()}
                className="pw-add"
                style={{
                  padding: "8px 18px",
                  fontSize: 13,
                }}
              >
                <RefreshCw size={13} /> Retry
              </button>
            )}
            <button
              type="button"
              onClick={() => router.push(`/${firmSlug || "abc"}/projects`)}
              className="pw-fil"
              style={{
                padding: "8px 18px",
                fontSize: 13,
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              <ArrowLeft size={14} /> Back to Projects
            </button>
          </div>
        </div>
      </div>
    );
  }

  const renderTab = () => {
    switch (activeTab) {
      case "description":
        return (
          <div style={{ display: "grid", gap: 16 }}>
            {/* Approved extra work, without money, for everybody on the project (step 6). */}
            <TeamVoCard projectId={project.id} enabled={!!firm?.enabledFeatures?.includes("FINANCE")} />
            <DescriptionTab
              project={project}
              tasks={projectSpecificTasks}
              canEdit={!isReadOnlyProject(project.status) && (user?.role === "admin" || user?.role === "team_lead")}
            />
          </div>
        );
      case "overview":
        return <OverviewTab project={project} tasks={projectSpecificTasks} />;
      case "tasks":
        return (
          <TasksTab
            project={project}
            tasks={projectSpecificTasks}
            onNewTask={() => setIsNewTaskOpen(true)}
            onNewStage={() => setIsNewMilestoneOpen(true)}
          />
        );
      case "meetings":
        return <MeetingsTab project={project} onShowSiteVisits={() => setActiveTab("site-visits")} />;
      case "site-visits":
        return <SiteVisitsTab project={project} />;
      case "calendar":
        return (
          <CalendarTab
            project={project}
            tasks={projectSpecificTasks}
          />
        );
      case "payments":
        if (showPayments) return <PaymentsTab projectId={project.id} />;
      // falls through: somebody without access who opened the link
      case "costs":
        if (showPayments) return <ProjectCostsTab projectId={project.id} projectName={project.name} />;
      // falls through: somebody without access who opened the link
      default:
        return (
          <DescriptionTab
            project={project}
            tasks={projectSpecificTasks}
            canEdit={!isReadOnlyProject(project.status) && (user?.role === "admin" || user?.role === "team_lead")}
          />
        );
    }
  };

  return (
    <div
      style={{
        position: "relative",
        minHeight: "100%",
        background: "#080808",
        color: "#EEEEEE",
        fontFamily: "var(--font-sans), 'Poppins', sans-serif",
        overflowX: "hidden",
      }}
    >
      {/* Obsidian Background Glow */}
      <div aria-hidden="true" className="obsidian-glow" />

      <main className="m-pad"
        style={{
          position: "relative",
          zIndex: 1,
          maxWidth: 1440,
          margin: "0 auto",
          padding: "24px 40px 48px",
          boxSizing: "border-box",
        }}
      >
        {/* Header: Breadcrumb & arch os branding */}
        <header
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <div
            className="pw-sub"
            style={{
              fontSize: 13,
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <button
              type="button"
              onClick={() => router.push(`/${firmSlug || "abc"}/projects`)}
              style={{
                background: "none",
                border: "none",
                color: "#8C8C8C",
                cursor: "pointer",
                padding: 0,
                font: "inherit",
                fontSize: 13,
                transition: "color 0.15s ease",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.color = "#FFFFFF";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.color = "#8C8C8C";
              }}
            >
              Projects
            </button>
            <span style={{ color: "#444444" }}>/</span>
            <span style={{ color: "#EEEEEE" }}>{project.name}</span>
          </div>

          <div
            style={{
              fontSize: 22,
              fontWeight: 500,
              letterSpacing: ".02em",
              color: "#8C8C8C",
            }}
          >
            arch os
          </div>
        </header>

        {/* Project Title, Subtitle, and 5 Navigation Tabs */}
        <section
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-end",
            marginTop: 28,
            flexWrap: "wrap",
            gap: 16,
          }}
        >
          <div>
            <div className="m-wrap" style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <h1
                style={{
                  margin: 0,
                  fontSize: 32,
                  fontWeight: 400,
                  color: "#FFFFFF",
                  letterSpacing: "-0.01em",
                }}
              >
                {project.name}
              </h1>
              {project.status && <StatusBadge status={project.status} size="sm" />}
              {(user?.role === "admin" || (user?.role === "team_lead" && project.teamLeadId === user?.id)) && (
                <button
                  type="button"
                  onClick={() => setIsEditDrawerOpen(true)}
                  title="Edit project details"
                  style={{
                    background: "rgba(255, 255, 255, 0.08)",
                    border: "1px solid rgba(255, 255, 255, 0.15)",
                    color: "#CFCAC4",
                    fontSize: 12,
                    fontWeight: 500,
                    padding: "3px 10px",
                    borderRadius: 6,
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: 5,
                    transition: "all 150ms ease",
                  }}
                >
                  <Pencil size={11} /> Edit Project
                </button>
              )}
              {(() => {
                const catName =
                  typeof project.category === "object" && project.category !== null
                    ? project.category.name
                    : typeof (project as any).category === "string"
                    ? (project as any).category
                    : null;
                if (!catName) return null;
                return (
                  <span
                    style={{
                      padding: "3px 10px",
                      borderRadius: 6,
                      fontSize: 12,
                      fontWeight: 500,
                      background: "rgba(47, 117, 86, 0.2)",
                      border: "1px solid rgba(47, 117, 86, 0.4)",
                      color: "#6FDC95",
                    }}
                  >
                    {catName}
                  </span>
                );
              })()}
            </div>

            <div className="pw-sub" style={{ marginTop: 6, fontSize: 13 }}>
              Client: {project.clientName || client?.name || "—"} &nbsp;·&nbsp;{" "}
              {project.location || "—"}
              {meetingTotals && (
                <>
                  &nbsp;·&nbsp;
                  <span data-testid="project-meeting-counts" title={describeCounts(counts?.meetings)!}>
                    Meetings: <strong style={{ color: "#6FDC95", fontWeight: 600 }}>{meetingTotals}</strong>
                  </span>
                </>
              )}
              {visitTotals && (
                <>
                  &nbsp;·&nbsp;
                  <span data-testid="project-visit-counts" title={describeCounts(counts?.siteVisits)!}>
                    Site visits: <strong style={{ color: "#6FDC95", fontWeight: 600 }}>{visitTotals}</strong>
                  </span>
                </>
              )}
              {workTime && (
                <>
                  &nbsp;·&nbsp;
                  <span
                    data-testid="project-total-work-time"
                    title={`${workTime.byUser?.some((u) => u.seconds > 0) ? workTime.byUser.filter((u) => u.seconds > 0).map((u) => `${u.name} ${formatWorkTime(u.seconds)}`).join(" · ") + " — " : ""}${workTime.taskCount} task${workTime.taskCount === 1 ? "" : "s"} · ${workTime.sessionCount} work session${workTime.sessionCount === 1 ? "" : "s"}${workTime.revisionSeconds > 0 ? ` · incl. ${formatWorkTime(workTime.revisionSeconds)} on client revisions` : ""}${workTime.hasOpenSession ? " · a timer is running" : ""}`}
                  >
                    Total work time: <strong style={{ color: "#6FDC95", fontWeight: 600 }}>{formatWorkTime(workTime.totalSeconds)}</strong>
                  </span>
                </>
              )}
            </div>

            {project.status === "completed" && (
              <div
                data-testid="completed-banner"
                style={{ marginTop: 10, padding: "8px 14px", borderRadius: 6, background: "rgba(111, 220, 149, 0.08)", border: "1px solid rgba(111, 220, 149, 0.25)", color: "#A9E5BF", fontSize: 12 }}
              >
                <strong>Completed project:</strong> everything here is read-only.
                {(user?.role === "admin" || (user?.role === "team_lead" && project.teamLeadId === user?.id)) && " To make changes, open Edit Project and set the status to Active."}
              </div>
            )}

            {project.status === "cancelled" && (
              <div
                style={{
                  marginTop: 10,
                  padding: "8px 14px",
                  borderRadius: 6,
                  background: "rgba(255, 107, 94, 0.1)",
                  border: "1px solid rgba(255, 107, 94, 0.25)",
                  color: "#FF9A8F",
                  fontSize: 12,
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <Ban size={14} style={{ flexShrink: 0 }} />
                <span>
                  <strong>Cancelled Project:</strong> Historical details, tasks, and activity records are preserved in read-only mode.
                  {(project as any).cancellationReason && (
                    <span style={{ marginLeft: 8, color: "#CFCAC4" }}>
                      Reason: <em>&ldquo;{(project as any).cancellationReason}&rdquo;</em>
                    </span>
                  )}
                </span>
              </div>
            )}
          </div>

          {/* Navigation tabs */}
          <div
            ref={tabStripRef}
            className="m-scroll m-scroll-hint"
            style={{
              display: "flex",
              gap: 4,
              borderBottom: "1px solid #232323",
              flexWrap: "wrap",
            }}
          >
            {tabs.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  id={`tab-${tab.id}`}
                  type="button"
                  className={`pw-tab ${isActive ? "on" : ""}`}
                  onClick={() => setActiveTab(tab.id as TabId)}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </section>

        {/* Tab Content Area with Error Boundary */}
        <div style={{ minHeight: 600 }}>
          <TabErrorBoundary
            key={activeTab}
            tabName={TABS.find((t) => t.id === activeTab)?.label || "Tab"}
            onReset={() => refetch()}
          >
            {renderTab()}
          </TabErrorBoundary>
        </div>

        {/* Drawers */}
        {isNewTaskOpen && (
          <NewTaskDrawer
            open={isNewTaskOpen}
            onClose={() => setIsNewTaskOpen(false)}
            projectId={project.id}
          />
        )}

        {isNewMilestoneOpen && (
          <NewStageDrawer
            open={isNewMilestoneOpen}
            onClose={() => setIsNewMilestoneOpen(false)}
            projectId={project.id}
          />
        )}

        {isEditDrawerOpen && (
          <EditProjectDrawer
            open={isEditDrawerOpen}
            project={project}
            onClose={() => setIsEditDrawerOpen(false)}
            onCancelled={() => refetch()}
            onDeleted={() => router.push(`/${firmSlug}/projects`)}
          />
        )}
      </main>
    </div>
  );
}
