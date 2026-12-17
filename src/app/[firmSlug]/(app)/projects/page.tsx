"use client";

import React, { useState, useMemo, useEffect } from "react";
import { useRouter, useParams, useSearchParams } from "next/navigation";
import { format, differenceInDays, parseISO } from "date-fns";
import {
  Ban,
  LayoutGrid,
  List,
  Search,
  Plus,
  ArrowUpDown,
  FolderOpen,
  Pencil,
  Trash2,
  AlertTriangle,
  CalendarRange,
  X,
} from "lucide-react";
import { useProjects, useDeleteProject } from "@/hooks/useProjects";
import { useTaskStore } from "@/lib/store/task.store";
import { useFirmStore } from "@/lib/store/firm.store";
import { useAuthStore } from "@/lib/store/auth.store";
import { useCategories } from "@/hooks/useCategories";
import { useStaff } from "@/hooks/useStaff";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { AvatarGroup, getInitials, type AvatarItem } from "@/components/shared/Avatar";
import dynamic from "next/dynamic";
import { useEverTrue } from "@/lib/use-ever-true";
import { isTaskCompleted } from "@/lib/task-utils";
import { activateProps } from "@/lib/a11y";
import type { Project } from "@/lib/store/types";
import { canViewProjectFinance } from "@/lib/project-finance";
import { getTodayInTimezone } from "@/lib/timezone";
import {
  filterProjectsByTime,
  resolvePeriod,
  TIME_FIELD_LABEL,
  TIME_FIELD_NOUN,
  TIME_PERIOD_LABEL,
  type ProjectTimeField,
  type ProjectTimePeriod,
} from "@/lib/project-time-filter";


// Drawers are code-split and mounted on first use (perf audit F-08).
const NewProjectDrawer = dynamic(() => import("@/components/project/NewProjectDrawer").then((m) => m.NewProjectDrawer), { ssr: false });
const EditProjectDrawer = dynamic(() => import("@/components/project/EditProjectDrawer").then((m) => m.EditProjectDrawer), { ssr: false });

export type SortOption =
  | "new_to_old"
  | "old_to_new"
  | "name"
  | "deadline_asc"
  | "deadline_desc"
  | "value_asc"
  | "value_desc"
  | "progress";

export type StatusFilter = "all" | "active" | "on_hold" | "completed" | "cancelled";


function formatLakhs(value?: number) {
  if (value == null || isNaN(value)) return "₹0.0 L";
  return `₹${(value / 100000).toFixed(1)} L`;
}

function useDebounce<T>(value: T, delay: number): T {
  const [debouncedValue, setDebouncedValue] = useState(value);
  useEffect(() => {
    const handler = setTimeout(() => setDebouncedValue(value), delay);
    return () => clearTimeout(handler);
  }, [value, delay]);
  return debouncedValue;
}

export default function ProjectsPage() {
  const router = useRouter();
  const params = useParams<{ firmSlug: string }>();
  const firmSlug = params?.firmSlug ?? "demo";

  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const { data: projects = [], isLoading, error } = useProjects(firm?.id || "");
  const { data: categories = [] } = useCategories(firm?.id || "", { includeInactive: true, hasProjects: true });
  const { data: staffList = [] } = useStaff(firm?.id || "");
  const deleteProjectMut = useDeleteProject(firm?.id || "");
  const deleteProject = (id: string) => deleteProjectMut.mutateAsync(id);
  const users = useFirmStore((s) => s.users);
  
  const isAdmin = user?.role === "admin" || user?.role === "team_lead";
  // Project money (value / agreed fee) is Admin-only; the server also removes it from every other role's payload.
  const canSeeFinance = canViewProjectFinance(user?.role);

  // Skeleton only while the projects query is genuinely loading (perf audit F-01: removed fixed 1s delay).
  const loading = isLoading;
  const [view, setView] = useState<"grid" | "list">("grid");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 300);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [sortOption, setSortOption] = useState<SortOption>("new_to_old");
  // Time filter (Admin and Team Lead; a Team Lead only filters the projects they already see): which date of the project to look at,
  // and the period. "all" = no time filtering. Staff do not get it.
  const canTimeFilter = user?.role === "admin" || user?.role === "team_lead";
  const [timePeriod, setTimePeriod] = useState<ProjectTimePeriod>("all");
  const [timeField, setTimeField] = useState<ProjectTimeField>("created");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const firmTimezone = firm?.timezone || "Asia/Kolkata";
  const timeRange = useMemo(
    () => (canTimeFilter ? resolvePeriod(timePeriod, getTodayInTimezone(firmTimezone), { from: customFrom, to: customTo }) : null),
    [canTimeFilter, timePeriod, customFrom, customTo, firmTimezone],
  );
  const clearTimeFilter = () => {
    setTimePeriod("all");
    setCustomFrom("");
    setCustomTo("");
  };
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const canCreateProject = user?.role === "admin" || user?.role === "team_lead";
  const searchParams = useSearchParams();

  useEffect(() => {
    // Direct URL (?new=1) must not open project creation for roles that cannot create projects (the server returns 403 as well).
    if (canCreateProject && (searchParams?.get("new") === "1" || searchParams?.get("new") === "true")) {
      setNewProjectOpen(true);
    }
  }, [searchParams, canCreateProject]);

  // Edit project state
  const [editProject, setEditProject] = useState<Project | null>(null);
  const newProjectEverOpen = useEverTrue(newProjectOpen);
  const editProjectEverOpen = useEverTrue(editProject !== null);

  // Eligible projects for the current user and firm
  const eligibleProjects = useMemo(() => {
    if (!firm || !user) return [];
    let base = projects.filter((p) => p.firmId === firm.id);
    if (user.role === "staff") {
      base = base.filter((p) => p.staffIds.includes(user.id) || p.teamLeadId === user.id);
    }
    return base;
  }, [projects, firm, user]);

  // Dynamic category filter options: only categories with >= 1 project in eligible dataset
  const availableCategories = useMemo(() => {
    const usedIds = new Set<string>();
    const usedNames = new Set<string>();

    for (const p of eligibleProjects) {
      if (p.categoryId) usedIds.add(p.categoryId);
      if (p.category?.id) usedIds.add(p.category.id);
      if (p.category?.name) usedNames.add(p.category.name.toLowerCase());
    }

    if (usedIds.size === 0 && usedNames.size === 0) {
      return [];
    }

    const map = new Map<string, { id: string; name: string }>();

    for (const c of categories) {
      if (usedIds.has(c.id) || usedNames.has(c.name.toLowerCase())) {
        map.set(c.id, { id: c.id, name: c.name });
      }
    }

    for (const p of eligibleProjects) {
      if (p.category && !map.has(p.category.id)) {
        map.set(p.category.id, { id: p.category.id, name: p.category.name });
      }
    }

    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [eligibleProjects, categories]);

  // Gracefully reset categoryFilter to 'all' if selected category is no longer used by any eligible projects
  useEffect(() => {
    if (categoryFilter !== "all") {
      const isStillAvailable = availableCategories.some(
        (c) => c.id === categoryFilter || c.name === categoryFilter
      );
      if (!isStillAvailable) {
        setCategoryFilter("all");
      }
    }
  }, [categoryFilter, availableCategories]);

  // Progress comes from the server (GET /api/v1/projects -> taskStats): ONE definition shared with the project Overview and the staff profile.
  const statsOf = (p: { taskStats?: { done: number; total: number; pct: number | null } }) => p.taskStats ?? { done: 0, total: 0, pct: null };

  // 1. Filter eligible projects by non-status filters (Category / Project Type, Search Query)
  const baseFilteredProjects = useMemo(() => {
    if (!firm || !user) return [];

    let result = eligibleProjects;

    // Time filter first, so the status-tab counts below also reflect it.
    if (timeRange) result = filterProjectsByTime(result, timeField, timeRange, firmTimezone);

    if (categoryFilter !== "all") {
      result = result.filter(
        (p) =>
          p.categoryId === categoryFilter ||
          p.category?.id === categoryFilter ||
          p.category?.name === categoryFilter
      );
    }

    if (debouncedSearch) {
      const q = debouncedSearch.toLowerCase().trim();
      if (q) {
        result = result.filter(
          (p) =>
            (p.name ?? "").toLowerCase().includes(q) ||
            (p.clientName ?? "").toLowerCase().includes(q)
        );
      }
    }

    return result;
  }, [eligibleProjects, categoryFilter, debouncedSearch, firm, user, timeRange, timeField, firmTimezone]);

  // 2. Dynamically calculate status-tab counts from the non-status filtered dataset
  const counts = useMemo(() => {
    if (!firm || !user) return { all: 0, active: 0, on_hold: 0, completed: 0, cancelled: 0 };
    return {
      all: baseFilteredProjects.length,
      active: baseFilteredProjects.filter((p) => p.status === "active").length,
      on_hold: baseFilteredProjects.filter((p) => p.status === "on_hold").length,
      completed: baseFilteredProjects.filter((p) => p.status === "completed").length,
      cancelled: baseFilteredProjects.filter((p) => p.status === "cancelled").length,
    };
  }, [baseFilteredProjects, firm, user]);

  // 3. Apply the selected status tab filter and sorting to determine visible projects
  const visibleProjects = useMemo(() => {
    if (!firm || !user) return [];

    let filtered = baseFilteredProjects;

    if (statusFilter !== "all") {
      filtered = filtered.filter((p) => p.status === statusFilter);
    }

    const sorted = [...filtered];
    sorted.sort((a, b) => {
      switch (sortOption) {
        case "new_to_old": {
          const timeA = a.createdAt ? new Date(a.createdAt).getTime() : (a.startDate ? new Date(a.startDate).getTime() : 0);
          const timeB = b.createdAt ? new Date(b.createdAt).getTime() : (b.startDate ? new Date(b.startDate).getTime() : 0);
          const safeTimeA = isNaN(timeA) ? 0 : timeA;
          const safeTimeB = isNaN(timeB) ? 0 : timeB;
          return safeTimeB - safeTimeA || b.id.localeCompare(a.id);
        }
        case "old_to_new": {
          const timeA = a.createdAt ? new Date(a.createdAt).getTime() : (a.startDate ? new Date(a.startDate).getTime() : 0);
          const timeB = b.createdAt ? new Date(b.createdAt).getTime() : (b.startDate ? new Date(b.startDate).getTime() : 0);
          const safeTimeA = isNaN(timeA) ? 0 : timeA;
          const safeTimeB = isNaN(timeB) ? 0 : timeB;
          return safeTimeA - safeTimeB || a.id.localeCompare(b.id);
        }
        case "name":
          return a.name.localeCompare(b.name);
        case "deadline_asc":
          if (!a.expectedEndDate) return 1;
          if (!b.expectedEndDate) return -1;
          return new Date(a.expectedEndDate).getTime() - new Date(b.expectedEndDate).getTime();
        case "deadline_desc":
          if (!a.expectedEndDate) return 1;
          if (!b.expectedEndDate) return -1;
          return new Date(b.expectedEndDate).getTime() - new Date(a.expectedEndDate).getTime();
        case "value_asc":
          return (a.feeAgreed || 0) - (b.feeAgreed || 0);
        case "value_desc":
          return (b.feeAgreed || 0) - (a.feeAgreed || 0);
        case "progress": {
          const progA = statsOf(a).pct ?? -1;
          const progB = statsOf(b).pct ?? -1;
          return progB - progA;
        }
        default:
          return 0;
      }
    });

    return sorted;
  }, [baseFilteredProjects, statusFilter, sortOption, firm, user]);

  // O(1) lookups for the per-card helpers below (previously a linear staff/user scan per card, per member).
  const staffById = useMemo(() => new Map<string, any>(staffList.map((x: any) => [x.id, x])), [staffList]);
  const usersById = useMemo(() => new Map<string, any>(users.map((x) => [x.id, x])), [users]);

    // Resolve Team Lead name for a project
  const getProjectTeamLeadName = (p: Project): string | null => {
    if (p.teamLead?.name && p.teamLead.name.trim()) {
      return p.teamLead.name.trim();
    }
    if (p.teamLeadId) {
      const match = staffById.get(p.teamLeadId) || usersById.get(p.teamLeadId);
      if (match?.name && match.name.trim()) {
        return match.name.trim();
      }
    }
    return null;
  };

  // Resolve assigned active team members for a project
  const getProjectAssignedStaff = (p: Project): AvatarItem[] => {
    const staffItems: AvatarItem[] = [];
    const seenIds = new Set<string>();

    if (Array.isArray(p.staffMembers) && p.staffMembers.length > 0) {
      for (const sm of p.staffMembers) {
        if (sm.status && sm.status !== "active") continue;
        const u = sm.user || staffById.get(sm.userId) || usersById.get(sm.userId);
        const uid = u?.id || sm.userId;
        if (u && u.name && typeof u.name === "string" && u.name.trim() && !seenIds.has(uid)) {
          seenIds.add(uid);
          staffItems.push({
            id: uid,
            name: u.name.trim(),
            color: u.avatarColor,
            initials: getInitials(u.name.trim()),
          });
        }
      }
    }

    if (Array.isArray(p.staffIds)) {
      for (const sId of p.staffIds) {
        if (!seenIds.has(sId)) {
          if (Array.isArray(p.inactiveStaffIds) && p.inactiveStaffIds.includes(sId)) continue;
          const u = staffById.get(sId) || usersById.get(sId);
          if (u && u.name && typeof u.name === "string" && u.name.trim()) {
            seenIds.add(sId);
            staffItems.push({
              id: sId,
              name: u.name.trim(),
              color: u.avatarColor,
              initials: getInitials(u.name.trim()),
            });
          }
        }
      }
    }

    return staffItems;
  };

  if (loading) {
    return (
      <div style={{ position: "relative", minHeight: "100%", background: "#080808", color: "#FFFFFF", fontFamily: "var(--font-sans)", overflow: "hidden" }}>
        <div aria-hidden="true" className="obsidian-glow" />
        <div className="m-pad" style={{ position: "relative", zIndex: 1, padding: "24px 32px 48px 32px", maxWidth: 1400, margin: "0 auto", display: "flex", flexDirection: "column", gap: "24px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div style={{ width: "180px", height: "36px", background: "rgba(255,255,255,0.04)", borderRadius: "8px" }} />
            <div style={{ width: "130px", height: "44px", background: "rgba(255,255,255,0.04)", borderRadius: "99px" }} />
          </div>
          <div className="m-auto1" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: "20px" }}>
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="t" style={{ height: "230px", borderRadius: "10px" }} />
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

      <div
        style={{
          position: "relative",
          zIndex: 1,
          padding: "24px 32px 48px 32px",
          maxWidth: 1400,
          margin: "0 auto",
          display: "flex",
          flexDirection: "column",
          gap: "24px",
        }}
      >
        {/* Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 16 }}>
          <div>
            <h2 style={{ fontSize: 26, fontWeight: 500, color: "#FFFFFF", margin: "0 0 4px", letterSpacing: "-0.01em" }}>
              Projects
            </h2>
            <p style={{ margin: 0, color: "#CFCAC4", fontSize: 13, fontWeight: 400 }}>
              Active contracts · client milestones · progress tracking
            </p>
          </div>
          {canCreateProject && <button
            type="button"
            onClick={() => setNewProjectOpen(true)}
            className="b"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              minHeight: 44,
              padding: "0 22px",
              background: "#2F7556",
              color: "#FFFFFF",
              border: "none",
              fontSize: 13,
              fontWeight: 500,
            }}
          >
            <Plus size={16} /> New Project
          </button>}
        </div>

        {/* Toolbar */}
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: "16px", alignItems: "center" }}>
          {/* Status Tabs */}
          {/* min-width: max-content keeps every tab visible; the controls wrap onto their own line instead of squeezing the tabs. */}
          <div className="m-scroll" style={{ display: "flex", gap: "8px", borderBottom: "1px solid #2B2B2B", flex: 1, minWidth: "max-content" }}>
            {(["all", "active", "on_hold", "completed", "cancelled"] as const).map((status) => {
              const isSelected = statusFilter === status;
              const isCancelledTab = status === "cancelled";
              return (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(status)}
                  style={{
                    background: "transparent",
                    border: "none",
                    borderBottom: isSelected
                      ? isCancelledTab
                        ? "2px solid #FF9A8F"
                        : "2px solid #6FDC95"
                      : "2px solid transparent",
                    color: isSelected
                      ? isCancelledTab
                        ? "#FF9A8F"
                        : "#FFFFFF"
                      : "#8A8580",
                    padding: "10px 14px",
                    minHeight: 44,
                    fontSize: 13,
                    fontWeight: 500,
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    whiteSpace: "nowrap",
                    marginBottom: "-1px",
                    transition: "all 150ms ease",
                  }}
                >
                  {status === "all"
                    ? "All"
                    : status === "active"
                    ? "Active"
                    : status === "on_hold"
                    ? "On Hold"
                    : status === "completed"
                    ? "Completed"
                    : "Cancelled"}
                  <span
                    style={{
                      background: isSelected
                        ? isCancelledTab
                          ? "rgba(255, 107, 94, 0.16)"
                          : "rgba(111, 220, 149, 0.14)"
                        : "rgba(255, 255, 255, 0.08)",
                      color: isSelected
                        ? isCancelledTab
                          ? "#FF9A8F"
                          : "#9FE8B5"
                        : "#8A8580",
                      padding: "2px 8px",
                      borderRadius: 99,
                      fontSize: 11,
                      fontWeight: 500,
                    }}
                  >
                    {counts[status]}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Controls: Search, Sort, View Toggle */}
          <div className="m-filters" style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap", marginLeft: "auto" }}>
            <div style={{ position: "relative" }}>
              <Search size={15} style={{ position: "absolute", left: "12px", top: "50%", transform: "translateY(-50%)", color: "#8A8580" }} />
              <input
                type="text"
                placeholder="Search projects..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={{
                  background: "#0D0D0D",
                  border: "1px solid #2B2B2B",
                  color: "#FFFFFF",
                  padding: "8px 12px 8px 36px",
                  borderRadius: 8,
                  fontSize: 13,
                  outline: "none",
                  width: "220px",
                  height: 40,
                  fontFamily: "var(--font-sans)",
                  boxSizing: "border-box",
                }}
              />
            </div>

            <div style={{ position: "relative" }}>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                style={{
                  background: "#0D0D0D",
                  border: "1px solid #2B2B2B",
                  color: "#FFFFFF",
                  padding: "8px 32px 8px 12px",
                  borderRadius: 8,
                  fontSize: 13,
                  appearance: "none",
                  outline: "none",
                  cursor: "pointer",
                  height: 40,
                  fontFamily: "var(--font-sans)",
                }}
              >
                <option value="all">All Categories</option>
                {availableCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <ArrowUpDown size={13} style={{ position: "absolute", right: "12px", top: "50%", transform: "translateY(-50%)", color: "#8A8580", pointerEvents: "none" }} />
            </div>

            {canTimeFilter && (
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }} data-testid="projects-time-filter">
                <div style={{ position: "relative" }}>
                  <CalendarRange size={14} style={{ position: "absolute", left: "11px", top: "50%", transform: "translateY(-50%)", color: timeRange ? "#6FDC95" : "#8A8580", pointerEvents: "none" }} />
                  <select
                    value={timePeriod}
                    onChange={(e) => setTimePeriod(e.target.value as ProjectTimePeriod)}
                    aria-label="Time period"
                    style={{
                      background: "#0D0D0D",
                      border: `1px solid ${timeRange ? "#6FDC95" : "#2B2B2B"}`,
                      color: "#FFFFFF",
                      padding: "8px 12px 8px 32px",
                      borderRadius: 8,
                      fontSize: 13,
                      outline: "none",
                      cursor: "pointer",
                      height: 40,
                      fontFamily: "var(--font-sans)",
                    }}
                  >
                    {(Object.keys(TIME_PERIOD_LABEL) as ProjectTimePeriod[]).map((k) => (
                      <option key={k} value={k}>{TIME_PERIOD_LABEL[k]}</option>
                    ))}
                  </select>
                </div>

                {timePeriod !== "all" && (
                  <>
                    <select
                      value={timeField}
                      onChange={(e) => setTimeField(e.target.value as ProjectTimeField)}
                      aria-label="Date to filter by"
                      title="Which project date the period applies to"
                      style={{
                        background: "#0D0D0D",
                        border: "1px solid #2B2B2B",
                        color: "#FFFFFF",
                        padding: "8px 12px",
                        borderRadius: 8,
                        fontSize: 13,
                        outline: "none",
                        cursor: "pointer",
                        height: 40,
                        fontFamily: "var(--font-sans)",
                      }}
                    >
                      {(Object.keys(TIME_FIELD_LABEL) as ProjectTimeField[]).map((k) => (
                        <option key={k} value={k}>{TIME_FIELD_LABEL[k]}</option>
                      ))}
                    </select>

                    {timePeriod === "custom" && (
                      <>
                        {([["From", customFrom, setCustomFrom], ["To", customTo, setCustomTo]] as const).map(([label, value, set]) => (
                          <label key={label} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "#8A8580" }}>
                            {label}
                            <input
                              type="date"
                              value={value}
                              onChange={(e) => set(e.target.value)}
                              aria-label={`${label} date`}
                              style={{
                                background: "#0D0D0D",
                                border: "1px solid #2B2B2B",
                                color: "#FFFFFF",
                                padding: "8px 10px",
                                borderRadius: 8,
                                fontSize: 13,
                                outline: "none",
                                height: 40,
                                fontFamily: "var(--font-sans)",
                                colorScheme: "dark",
                                boxSizing: "border-box",
                              }}
                            />
                          </label>
                        ))}
                      </>
                    )}

                    <button
                      type="button"
                      onClick={clearTimeFilter}
                      title="Clear the time filter"
                      aria-label="Clear time filter"
                      style={{ display: "inline-flex", alignItems: "center", gap: 4, height: 40, padding: "0 10px", borderRadius: 8, background: "transparent", border: "1px solid #2B2B2B", color: "#CFCAC4", fontSize: 12, cursor: "pointer" }}
                    >
                      <X size={13} /> Clear
                    </button>
                  </>
                )}
              </div>
            )}

            <div style={{ position: "relative" }}>
              <select
                value={sortOption}
                onChange={(e) => setSortOption(e.target.value as SortOption)}
                aria-label="Sort projects"
                style={{
                  background: "#0D0D0D",
                  border: "1px solid #2B2B2B",
                  color: "#FFFFFF",
                  padding: "8px 32px 8px 12px",
                  borderRadius: 8,
                  fontSize: 13,
                  appearance: "none",
                  outline: "none",
                  cursor: "pointer",
                  height: 40,
                  fontFamily: "var(--font-sans)",
                }}
              >
                <option value="new_to_old">New to Old</option>
                <option value="old_to_new">Old to New</option>
                <option value="name">Name (A–Z)</option>
                <option value="deadline_asc">Deadline: Old to New</option>
                <option value="deadline_desc">Deadline: New to Old</option>
                {canSeeFinance && <option value="value_desc">Highest Value</option>}
                {canSeeFinance && <option value="value_asc">Lowest Value</option>}
                <option value="progress">% Progress</option>
              </select>
              <ArrowUpDown size={13} style={{ position: "absolute", right: "12px", top: "50%", transform: "translateY(-50%)", color: "#8A8580", pointerEvents: "none" }} />
            </div>

            <div style={{ display: "flex", background: "#0D0D0D", borderRadius: 8, border: "1px solid #2B2B2B", padding: "3px", height: 40, boxSizing: "border-box", alignItems: "center" }}>
              <button
                type="button"
                onClick={() => setView("grid")}
                title="Grid view"
                style={{
                  background: view === "grid" ? "rgba(255, 255, 255, 0.12)" : "transparent",
                  border: "none",
                  color: view === "grid" ? "#FFFFFF" : "#8A8580",
                  padding: "6px 8px",
                  borderRadius: 6,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  transition: "all 150ms ease",
                }}
              >
                <LayoutGrid size={15} />
              </button>
              <button
                type="button"
                onClick={() => setView("list")}
                title="List view"
                style={{
                  background: view === "list" ? "rgba(255, 255, 255, 0.12)" : "transparent",
                  border: "none",
                  color: view === "list" ? "#FFFFFF" : "#8A8580",
                  padding: "6px 8px",
                  borderRadius: 6,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  transition: "all 150ms ease",
                }}
              >
                <List size={15} />
              </button>
            </div>
          </div>
        </div>

        {/* Content */}
        {visibleProjects.length === 0 ? (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              padding: "64px 24px",
              background: "#141414",
              borderRadius: 10,
              border: "1px solid rgba(255, 255, 255, 0.06)",
              gap: "14px",
            }}
          >
            <FolderOpen size={44} color="#8A8580" opacity={0.6} />
            <div style={{ textAlign: "center" }}>
              <h3 style={{ margin: 0, color: "#FFFFFF", fontSize: 16, fontWeight: 500 }}>No projects found</h3>
              <p style={{ margin: "6px 0 0", color: "#8A8580", fontSize: 13 }}>
                {timeRange
                  ? `Try adjusting your search or filters. Projects with no ${TIME_FIELD_NOUN[timeField]} are left out while a time period is set.`
                  : "Try adjusting your search or filters."}
              </p>
              {timeRange && (
                <button type="button" onClick={clearTimeFilter} style={{ marginTop: 4, padding: "6px 14px", borderRadius: 8, background: "transparent", border: "1px solid #2B2B2B", color: "#FFFFFF", fontSize: 12, cursor: "pointer" }}>
                  Clear time filter
                </button>
              )}
            </div>
          </div>
        ) : view === "grid" ? (
          <div className="m-auto1" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: "20px" }}>
            {visibleProjects.map((p) => {
              const { pct: progressPct, total: totalTasks, done: closedTasks } = statsOf(p);
              const progress = progressPct ?? 0;
              const stage = p.stages.find((s) => s.id === p.currentStageId);
              const daysLeft = p.expectedEndDate ? differenceInDays(parseISO(p.expectedEndDate), new Date()) : null;
              const isPast = daysLeft !== null && daysLeft < 0;
              const priorityDays = firm?.priorityPeriodDays ?? 7;
              const isWarning = !isPast && daysLeft !== null && daysLeft <= priorityDays;
              const teamLeadName = getProjectTeamLeadName(p);
              const assignedStaff = getProjectAssignedStaff(p);

              return (
                <div
                  key={p.id}
                  {...activateProps(() => router.push(`/${firmSlug}/projects/${p.id}`), `Open project ${p.name}`)}
                  className="t cursor-pointer flex flex-col justify-between transition-all duration-200"
                  style={{
                    padding: "20px",
                    borderRadius: 10,
                    gap: 16,
                    minHeight: 230,
                    border: p.status === "cancelled" ? "1px solid rgba(255, 107, 94, 0.28)" : undefined,
                    background: p.status === "cancelled" ? "rgba(22, 16, 16, 0.65)" : undefined,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px" }}>
                    <div style={{ overflow: "hidden" }}>
                      <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: "#F3F1EE", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {p.name}
                      </h3>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4, flexWrap: "wrap" }}>
                        <p style={{ margin: 0, fontSize: 12, color: "#CFCAC4", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {p.clientName}
                        </p>
                        {p.category?.name && (
                          <span
                            style={{
                              display: "inline-block",
                              padding: "1px 7px",
                              borderRadius: 4,
                              fontSize: 10,
                              fontWeight: 500,
                              background: "rgba(47, 117, 86, 0.2)",
                              border: "1px solid rgba(47, 117, 86, 0.4)",
                              color: "#6FDC95",
                            }}
                          >
                            {p.category.name}
                          </span>
                        )}
                      </div>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 5,
                          marginTop: 6,
                          fontSize: 11,
                          lineHeight: 1.2,
                        }}
                      >
                        <span style={{ color: "#8A8580" }}>Team Lead:</span>
                        <span
                          style={{
                            color: teamLeadName ? "#F3F1EE" : "#6E6A65",
                            fontWeight: teamLeadName ? 500 : 400,
                            fontStyle: teamLeadName ? "normal" : "italic",
                          }}
                        >
                          {teamLeadName || "Unassigned"}
                        </span>
                      </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                      <StatusBadge status={p.status} />
                      {isAdmin && (
                        <>
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setEditProject(p); }}
                            title="Edit project"
                            className="b"
                            style={{
                              background: "rgba(255, 255, 255, 0.08)",
                              border: "1px solid rgba(255, 255, 255, 0.1)",
                              padding: "4px 8px",
                              minHeight: 28,
                              color: "#CFCAC4",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <Pencil size={12} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "8px" }}>
                      <span style={{ width: "6px", height: "6px", borderRadius: "50%", background: "#6FDC95", display: "inline-block" }} />
                      <span style={{ fontSize: 12, color: "#CFCAC4", fontWeight: 500 }}>
                        {stage?.name || "No active stage"}
                      </span>
                    </div>
                    <div style={{ height: "5px", background: "rgba(0, 0, 0, 0.35)", borderRadius: 99, overflow: "hidden", marginBottom: "6px" }}>
                      <div style={{ height: "100%", background: "#6FDC95", width: `${progress}%`, transition: "width 300ms ease" }} />
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span style={{ fontSize: 11, color: "#8A8580" }}>Progress</span>
                      <span style={{ fontSize: 11, color: "#CFCAC4", fontWeight: 500 }}>{totalTasks === 0 ? "No tasks yet" : `${closedTasks}/${totalTasks} tasks (${progress}%)`}</span>
                    </div>
                  </div>

                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "auto", paddingTop: "12px", borderTop: "1px solid rgba(255, 255, 255, 0.08)" }}>
                    {assignedStaff.length > 0 ? (
                      <AvatarGroup items={assignedStaff} max={4} />
                    ) : (
                      <span style={{ fontSize: 11, color: "#6E6A65", fontStyle: "italic" }}>
                        No team assigned
                      </span>
                    )}
                    
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "2px" }}>
                      {canSeeFinance && (
                        <span style={{ fontSize: 13, fontWeight: 500, color: "#F3F1EE", fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums" }}>
                          {formatLakhs(p.feeAgreed)}
                        </span>
                      )}
                      <span
                        style={{
                          fontSize: 11,
                          color: isPast ? "#FF9A8F" : isWarning ? "#FFC38A" : "#8A8580",
                          fontWeight: isPast || isWarning ? 500 : 400,
                        }}
                      >
                        {(p.expectedEndDate ? format(parseISO(p.expectedEndDate), "d MMM yyyy") : "")}
                        {isPast && p.status !== "completed" && p.status !== "cancelled" ? " · Overdue" : ""}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div style={{ background: "#141414", borderRadius: 10, border: "1px solid rgba(255, 255, 255, 0.06)", overflow: "hidden", overflowX: "auto" }}>
            <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse", textAlign: "left" }}>
              <thead>
                <tr style={{ borderBottom: "1px solid rgba(255, 255, 255, 0.06)", background: "rgba(0, 0, 0, 0.22)" }}>
                  <th style={{ padding: "12px 16px", fontSize: 12, fontWeight: 500, color: "#8A8580" }}>Project Name</th>
                  <th style={{ padding: "12px 16px", fontSize: 12, fontWeight: 500, color: "#8A8580" }}>Client</th>
                  <th style={{ padding: "12px 16px", fontSize: 12, fontWeight: 500, color: "#8A8580" }}>Category</th>
                  <th style={{ padding: "12px 16px", fontSize: 12, fontWeight: 500, color: "#8A8580" }}>Status</th>
                  <th style={{ padding: "12px 16px", fontSize: 12, fontWeight: 500, color: "#8A8580" }}>Stage</th>
                  <th style={{ padding: "12px 16px", fontSize: 12, fontWeight: 500, color: "#8A8580" }}>Progress</th>
                  <th style={{ padding: "12px 16px", fontSize: 12, fontWeight: 500, color: "#8A8580" }}>Team</th>
                  <th style={{ padding: "12px 16px", fontSize: 12, fontWeight: 500, color: "#8A8580" }}>Deadline</th>
                  {canSeeFinance && <th style={{ padding: "12px 16px", fontSize: 12, fontWeight: 500, color: "#8A8580", textAlign: "right" }}>Value</th>}
                  {isAdmin && (
                    <th style={{ padding: "12px 16px", fontSize: 12, fontWeight: 500, color: "#8A8580", textAlign: "center" }}>Actions</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {visibleProjects.map((p) => {
                  const progressPct = statsOf(p).pct;
                  const progress = progressPct ?? 0;
                  const stage = p.stages.find((s) => s.id === p.currentStageId);
                  const daysLeft = p.expectedEndDate ? differenceInDays(parseISO(p.expectedEndDate), new Date()) : null;
                  const isPast = daysLeft !== null && daysLeft < 0;
                  const priorityDays = firm?.priorityPeriodDays ?? 7;
                  const isWarning = !isPast && daysLeft !== null && daysLeft <= priorityDays;
                  const teamLeadName = getProjectTeamLeadName(p);
                  const assignedStaff = getProjectAssignedStaff(p);

                  return (
                    <tr
                      key={p.id}
                      {...activateProps(() => router.push(`/${firmSlug}/projects/${p.id}`), `Open project ${p.name}`)}
                      style={{ borderBottom: "1px solid rgba(255, 255, 255, 0.04)", cursor: "pointer", transition: "background 150ms ease" }}
                      className="hover:bg-white/[0.03]"
                    >
                      <td style={{ padding: "14px 16px", fontSize: 13, fontWeight: 500, color: "#FFFFFF" }}>{p.name}</td>
                      <td data-label="Client" style={{ padding: "14px 16px", fontSize: 13, color: "#CFCAC4" }}>{p.clientName}</td>
                      <td data-label="Category" style={{ padding: "14px 16px", fontSize: 12 }}>
                        {p.category?.name ? (
                          <span
                            style={{
                              padding: "2px 8px",
                              borderRadius: 4,
                              fontSize: 11,
                              fontWeight: 500,
                              background: "rgba(47, 117, 86, 0.18)",
                              border: "1px solid rgba(47, 117, 86, 0.35)",
                              color: "#6FDC95",
                              display: "inline-block",
                            }}
                          >
                            {p.category.name}
                          </span>
                        ) : (
                          <span style={{ color: "#666" }}>—</span>
                        )}
                      </td>
                      <td data-label="Status" style={{ padding: "14px 16px" }}><StatusBadge status={p.status} size="sm" /></td>
                      <td data-label="Stage" style={{ padding: "14px 16px", fontSize: 13, color: "#CFCAC4" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                          <span style={{ width: "6px", height: "6px", borderRadius: "50%", background: "#6FDC95", display: "inline-block" }} />
                          {stage?.name || "—"}
                        </div>
                      </td>
                      <td data-label="Progress" style={{ padding: "14px 16px" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                          <div style={{ width: "54px", height: "5px", background: "rgba(0, 0, 0, 0.35)", borderRadius: 99, overflow: "hidden" }}>
                            <div style={{ height: "100%", background: "#6FDC95", width: `${progress}%` }} />
                          </div>
                          <span style={{ fontSize: 11, color: "#8A8580", fontFamily: "var(--font-mono)" }}>{progressPct === null ? "—" : `${progress}%`}</span>
                        </div>
                      </td>
                      <td data-label="Team" style={{ padding: "14px 16px" }}>
                        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                          {assignedStaff.length > 0 ? (
                            <AvatarGroup items={assignedStaff} max={4} />
                          ) : (
                            <span style={{ fontSize: 11, color: "#6E6A65", fontStyle: "italic" }}>
                              No team
                            </span>
                          )}
                          <span style={{ fontSize: 10, color: "#8A8580" }}>
                            Lead: <span style={{ color: teamLeadName ? "#CFCAC4" : "#6E6A65" }}>{teamLeadName || "Unassigned"}</span>
                          </span>
                        </div>
                      </td>
                      <td data-label="Deadline" style={{ padding: "14px 16px", fontSize: 12, color: isPast ? "#FF9A8F" : isWarning ? "#FFC38A" : "#8A8580", fontWeight: isPast || isWarning ? 500 : 400 }}>
                        {(p.expectedEndDate ? format(parseISO(p.expectedEndDate), "d MMM yyyy") : "")}
                        {isPast && p.status !== "completed" && p.status !== "cancelled" ? " · Overdue" : ""}
                      </td>
                      {canSeeFinance && (
                        <td data-label="Value" style={{ padding: "14px 16px", fontSize: 13, fontWeight: 500, color: "#FFFFFF", textAlign: "right", fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums" }}>
                          {formatLakhs(p.feeAgreed)}
                        </td>
                      )}
                      {isAdmin && (
                        <td data-label="Actions" style={{ padding: "14px 16px", textAlign: "center" }}>
                          <div style={{ display: "flex", gap: 6, justifyContent: "center" }}>
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); setEditProject(p); }}
                              title="Edit project"
                              className="b"
                              style={{
                                background: "rgba(255, 255, 255, 0.08)",
                                border: "1px solid rgba(255, 255, 255, 0.1)",
                                padding: "4px 8px",
                                minHeight: 28,
                                color: "#CFCAC4",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                              }}
                            >
                              <Pencil size={13} />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Drawers & dialogs */}
      {canCreateProject && newProjectEverOpen && <NewProjectDrawer open={newProjectOpen} onClose={() => setNewProjectOpen(false)} />}
      {editProjectEverOpen && (
        <EditProjectDrawer
          open={editProject !== null}
          project={editProject}
          onClose={() => setEditProject(null)}
        />
      )}
    </div>
  );
}




