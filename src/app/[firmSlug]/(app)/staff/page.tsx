"use client";

import { useState, useMemo, useEffect } from "react";
import { activateProps } from "@/lib/a11y";
import { downloadCsv } from "@/lib/csv";
import { useParams, useRouter } from "next/navigation";
import { useAuthStore } from "@/lib/store/auth.store";
import { useStaff, useAddStaff, useUpdateStaff } from "@/hooks/useStaff";
import { useProjects, useStaffWorkTime, formatWorkSeconds } from "@/hooks/useProjects";
import { useTasks } from "@/hooks/useTasks";
import { format, parseISO } from "date-fns";
import { toast } from "@/lib/store/toast.store";
import { getTimeInTimezone, getTodayInTimezone } from "@/lib/timezone";
import { X, Eye, EyeOff, Search, Download, UserPlus, RotateCcw } from "lucide-react";
import { StaffDetailFields, EMPTY_DETAILS } from "@/components/staff/StaffDetailFields";

export default function StaffPage() {
  const params = useParams<{ firmSlug: string }>();
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const firmId = firm?.id || "";

  // Queries
  const { data: staffList = [], isLoading: staffLoading } = useStaff(firmId);
  const { data: projects = [] } = useProjects(firmId);
  const { data: tasks = [] } = useTasks(firmId);
  // Tracked work time per team member and project (Admin / Accounts / Team Lead only; Staff have no Team section).
  const { data: workTimeData } = useStaffWorkTime(firmId, !!user && user.role !== "staff");
  const workTimeByUser = workTimeData?.users ?? {};

  // Team members do not have a Team section: send them back to their dashboard.
  useEffect(() => {
    if (user?.role === "staff") router.replace(`/${params.firmSlug}/dashboard`);
  }, [user?.role, router, params.firmSlug]);

  // Mutations
  const addStaffMut = useAddStaff(firmId);
  const updateStaffMut = useUpdateStaff(firmId);

  // Search & Filter
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "present" | "late" | "absent" | "inactive">("all");

  // Admin Add Staff modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [addForm, setAddForm] = useState({
    name: "",
    email: "",
    password: "",
    role: "staff",
    designation: "",
    phone: "",
    // optional personal / employment details (collected here, completed later by the Admin or the person)
    employeeId: "",
    department: "",
    employmentType: "",
    joinedAt: "",
    dateOfBirth: "",
    emergencyContactName: "",
    emergencyContactPhone: "",
  });
  const [showAddPwd, setShowAddPwd] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);

  const isAdmin = user?.role === "admin";
  const isTeamLead = user?.role === "team_lead";

  // Date and Timezone
  const firmPolicy = staffList[0]?.firmPolicy || (firm as any);
  const firmTimezone = firmPolicy?.timezone || (firm as any)?.timezone || "Asia/Kolkata";
  const todayStr = useMemo(() => getTodayInTimezone(firmTimezone), [firmTimezone]);
  const todayDisplay = useMemo(() => format(parseISO(todayStr), "EEE d MMM"), [todayStr]);
  const firmOfficeStartTime = firmPolicy?.officeStartTime || (firm as any)?.officeStartTime || "09:15";

  // Derive status and task info for each team member
  const processedStaff = useMemo(() => {
    return staffList.map((s: any) => {
      const session = s.attendanceSessions?.[0];
      const hasApprovedLeave = Boolean(
        s.todayApprovedLeave ||
        (s.leaveRequests &&
          s.leaveRequests.some(
            (l: any) => l.status === "approved" && l.startDate <= todayStr && l.endDate >= todayStr
          ))
      );

      let status: "present" | "late" | "absent" | "inactive" = "absent";
      let statusLabel = "Absent";
      let statusPillColor = "#FF9A8F"; // Obsidian Danger/Absent
      let checkInTimeFormatted = "—";

      if (s.status !== "active") {
        status = "inactive";
        statusLabel = "Inactive";
        statusPillColor = "#8C877D"; // Obsidian Muted Inactive
      } else if (hasApprovedLeave) {
        status = "absent";
        const leave = s.todayApprovedLeave || s.leaveRequests?.find((l: any) => l.status === "approved");
        statusLabel = "Absent · Leave";
        statusPillColor = "#FF9A8F";
      } else if (session && session.checkInTime) {
        const timeInfo = getTimeInTimezone(session.checkInTime, firmTimezone);
        checkInTimeFormatted = timeInfo.formatted;

        // Stored at the first check-in of the day; rows from before that existed carry none (no flag).
        const late = session.lateStatus === "late";
        if (late) {
          status = "late";
          statusLabel = `Late ${timeInfo.formatted}`;
          statusPillColor = "#FFC38A"; // Obsidian Warning/Late
        } else {
          status = "present";
          statusLabel = "Present";
          statusPillColor = "#9FE8B5"; // Obsidian Good/Present
        }
      }

      // Current task and project
      let currentTaskTitle = "—";
      let currentProjectName = "—";
      if (s.status !== "active") {
        currentTaskTitle = "—";
        currentProjectName = "Account inactive";
      } else if (session && (session.status === "working" || session.status === "on_break")) {
        // Only a live working session names a task (STAFF-02); the project comes from that same task when known.
        const t = tasks.find((item: any) => item.id === session.currentTaskId);
        const p = projects.find((item: any) => item.id === (t?.projectId || session.currentProjectId));
        currentTaskTitle = t?.title || session.currentTaskId || "Active Task";
        currentProjectName = p?.name || session.currentProjectId || "Project";
      } else if (hasApprovedLeave) {
        currentTaskTitle = "—";
        const leave = s.todayApprovedLeave || s.leaveRequests?.find((l: any) => l.status === "approved");
        currentProjectName = leave?.endDate ? `Back ${format(new Date(leave.endDate), "MMM d")}` : "On Approved Leave";
      } else {
        currentTaskTitle = "—";
        currentProjectName = "Not checked in";
      }

      // Open tasks: the shared definition (not completed, not cancelled, not archived) in the firm timezone. There is no capacity model, so
      // no percentage is shown: just the real counts.
      // server counts (ALL of the person's open tasks, role-scoped); null = this role may not see them (shown as a dash)
      const openTasks: number | null = s.taskCounts ? s.taskCounts.open : null;
      const overdueTasks: number = s.taskCounts ? s.taskCounts.overdue : 0;

      return {
        ...s,
        derivedStatus: status,
        statusLabel,
        statusPillColor,
        checkInTimeFormatted,
        currentTaskTitle,
        currentProjectName,
        openTasks,
        overdueTasks,
      };
    });
  }, [staffList, tasks, projects, todayStr, firmTimezone, firmOfficeStartTime]);

  // Counts
  const totalCount = processedStaff.length;
  const presentCount = processedStaff.filter((s) => s.derivedStatus === "present").length;
  const lateCount = processedStaff.filter((s) => s.derivedStatus === "late").length;
  const absentCount = processedStaff.filter((s) => s.derivedStatus === "absent").length;
  const onLeaveCount = processedStaff.filter((s) => s.statusLabel.includes("Leave")).length;
  const inactiveCount = processedStaff.filter((s) => s.derivedStatus === "inactive").length;
  // "Active team" = members who can be present / late / absent (inactive people are listed under their own filter, not in this total).
  const activeCount = totalCount - inactiveCount;
  const maxOpenTasks = Math.max(1, ...processedStaff.map((s: any) => (s.openTasks ?? 0) as number));

  // Filtered rows
  const filteredStaff = useMemo(() => {
    return processedStaff.filter((s) => {
      const matchSearch =
        s.name.toLowerCase().includes(search.toLowerCase()) ||
        (s.designation ?? "").toLowerCase().includes(search.toLowerCase()) ||
        (s.role ?? "").toLowerCase().includes(search.toLowerCase());
      const matchStatus = statusFilter === "all" || s.derivedStatus === statusFilter;
      return matchSearch && matchStatus;
    });
  }, [processedStaff, search, statusFilter]);

  // Grouped by Role: ADMIN -> TEAM LEADS -> STAFF
  const groupedStaff = useMemo(() => {
    const ROLE_GROUPS = [
      { key: "admin", label: "ADMIN", match: (role: string) => role === "admin" || role === "super_admin" },
      { key: "team_leads", label: "TEAM LEADS", match: (role: string) => role === "team_lead" },
      { key: "staff", label: "TEAM", match: (role: string) => role !== "admin" && role !== "super_admin" && role !== "team_lead" },
    ];

    return ROLE_GROUPS.map((group) => ({
      key: group.key,
      label: group.label,
      staff: filteredStaff.filter((s) => group.match(s.role || "staff")),
    })).filter((group) => group.staff.length > 0);
  }, [filteredStaff]);

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addForm.name || !addForm.email || !addForm.password) {
      toast("Name, email and password are required", "error");
      return;
    }
    setActionLoading(true);
    try {
      await addStaffMut.mutateAsync(addForm);
      toast(`${addForm.name} added successfully`, "success");
      setShowAddModal(false);
      setAddForm({ name: "", email: "", password: "", role: "staff", designation: "", phone: "", employeeId: "", department: "", employmentType: "", joinedAt: "", dateOfBirth: "", emergencyContactName: "", emergencyContactPhone: "" });
    } catch (err: any) {
      toast(err.message || "Failed to add team member", "error");
    } finally {
      setActionLoading(false);
    }
  };

  const handleReactivateStaff = async (staffId: string, name: string) => {
    try {
      await updateStaffMut.mutateAsync({ staffId, data: { action: "reactivate" } });
      toast(`${name} reactivated successfully`, "success");
    } catch (err: any) {
      toast(err.message || "Failed to reactivate team member", "error");
    }
  };

  const handleExportCSV = () => {
    if (filteredStaff.length === 0) {
      toast("No team records to export", "warning");
      return;
    }
    const headers = ["Name", "Email", "Role", "Designation", "Status", "Working On", "Open tasks", "Overdue", "Check-in"];
    const rows = filteredStaff.map((s) => [
      s.name,
      s.email,
      s.role,
      s.designation || "",
      s.statusLabel,
      `${s.currentTaskTitle} (${s.currentProjectName})`,
      String(s.openTasks ?? ""),
      String(s.overdueTasks),
      s.checkInTimeFormatted,
    ]);
    // Escaped cells and a Blob download, so a name like =HYPERLINK(...) stays text and # does not cut the file (STAFF-04).
    downloadCsv(`arch_os_staff_${todayStr}.csv`, [headers, ...rows]);
    toast("Staff list exported to CSV", "success");
  };

  if (user?.role === "staff") return null;

  return (
    <div className="staff-root relative min-h-screen bg-[#080808]">
      {/* Top green radial ambiance glow */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-96 opacity-40 z-0"
        style={{
          background: "radial-gradient(ellipse 80% 50% at 50% -20%, rgba(111, 220, 149, 0.15), transparent 70%)",
        }}
      />

      <div className="relative z-1">
        {/* Header */}
        <div className="staff-flex-row m-wrap" style={{ justifyContent: "space-between", marginBottom: 24 }}>
          <div>
            <div className="staff-label-caps" style={{ color: "#8C877D" }}>Arch OS · Team</div>
            <h1 style={{ margin: "4px 0 0", fontSize: 26, fontWeight: 700, letterSpacing: "-0.03em", color: "#F5F2EB" }}>
              Team Directory
            </h1>
          </div>
          <div className="staff-flex-row" style={{ gap: 12 }}>
            <button className="staff-btn-secondary" onClick={handleExportCSV}>
              <Download size={15} />
              Export
            </button>
            {isAdmin && (
              <button className="staff-btn-primary" onClick={() => setShowAddModal(true)}>
                <UserPlus size={15} />
                + Add staff
              </button>
            )}
          </div>
        </div>

        {/* 4 KPI Charcoal Gradient Tiles */}
        <div className="staff-grid m-cols2" style={{ gridTemplateColumns: "repeat(4, 1fr)", gap: 16, marginBottom: 24 }}>
          {/* Total Staff Tile */}
          <div className="staff-tile">
            <div className="staff-label-caps" style={{ color: "#CFCAC4" }}>Active team</div>
            <div className="staff-flex-row" style={{ gap: 10, marginTop: 8, alignItems: "baseline" }}>
              <span className="staff-mono" style={{ fontSize: 32, fontWeight: 700, color: "#FFFFFF", lineHeight: 1 }}>
                {staffLoading ? <TileSkeleton /> : activeCount}
              </span>
              <span style={{ fontSize: 12, color: "#CFCAC4" }}>
                {todayDisplay}
              </span>
            </div>
          </div>

          {/* Present Tile */}
          <div className="staff-tile">
            <div className="staff-label-caps" style={{ color: "#CFCAC4" }}>Present</div>
            <div className="staff-flex-row" style={{ gap: 10, marginTop: 8, alignItems: "baseline" }}>
              <span className="staff-mono" style={{ fontSize: 32, fontWeight: 700, color: "#9FE8B5", lineHeight: 1 }}>
                {staffLoading ? <TileSkeleton /> : presentCount}
              </span>
              <span style={{ fontSize: 12, color: "#CFCAC4" }}>
                checked in
              </span>
            </div>
          </div>

          {/* Late Tile */}
          <div className="staff-tile">
            <div className="staff-label-caps" style={{ color: "#CFCAC4" }}>Late</div>
            <div className="staff-flex-row" style={{ gap: 10, marginTop: 8, alignItems: "baseline" }}>
              <span className="staff-mono" style={{ fontSize: 32, fontWeight: 700, color: "#FFC38A", lineHeight: 1 }}>
                {staffLoading ? <TileSkeleton /> : lateCount}
              </span>
              <span style={{ fontSize: 12, color: "#CFCAC4" }}>
                after {firmOfficeStartTime}
              </span>
            </div>
          </div>

          {/* Absent Tile */}
          <div className="staff-tile">
            <div className="staff-label-caps" style={{ color: "#CFCAC4" }}>Absent</div>
            <div className="staff-flex-row" style={{ gap: 10, marginTop: 8, alignItems: "baseline" }}>
              <span className="staff-mono" style={{ fontSize: 32, fontWeight: 700, color: "#FF9A8F", lineHeight: 1 }}>
                {staffLoading ? <TileSkeleton /> : absentCount}
              </span>
              <span style={{ fontSize: 12, color: "#CFCAC4" }}>
                {onLeaveCount > 0 ? `${onLeaveCount} approved leave` : "no check-in"}
              </span>
            </div>
          </div>
        </div>

        {/* Search, Filter Pills, and Open-tasks Legend */}
        <div className="staff-flex-row" style={{ gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
          {/* Search Box */}
          <div className="m-full"
            style={{
              width: 320,
              display: "flex",
              alignItems: "center",
              gap: 10,
              background: "#0D0D0D",
              border: "1px solid #2B2B2B",
              borderRadius: 8,
              padding: "0 12px",
              height: 40,
            }}
          >
            <Search size={15} style={{ color: "#8C877D", flexShrink: 0 }} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, designation or role..."
              style={{
                width: "100%",
                background: "transparent",
                border: "none",
                color: "#F5F2EB",
                fontSize: 13,
                outline: "none",
              }}
            />
          </div>

          {/* Filter Pills */}
          <button
            onClick={() => setStatusFilter("all")}
            className="staff-pill"
            style={{
              color: statusFilter === "all" ? "#6FDC95" : "#CFCAC4",
              borderColor: statusFilter === "all" ? "#6FDC95" : "#2B2B2B",
              background: statusFilter === "all" ? "rgba(111, 220, 149, 0.12)" : "transparent",
              cursor: "pointer",
            }}
          >
            All {staffLoading ? "…" : totalCount}
          </button>

          <button
            onClick={() => setStatusFilter("present")}
            className="staff-pill"
            style={{
              color: statusFilter === "present" ? "#9FE8B5" : "#8C877D",
              borderColor: statusFilter === "present" ? "#9FE8B5" : "#2B2B2B",
              background: statusFilter === "present" ? "rgba(159, 232, 181, 0.15)" : "transparent",
              cursor: "pointer",
            }}
          >
            ● Present {staffLoading ? "…" : presentCount}
          </button>

          <button
            onClick={() => setStatusFilter("late")}
            className="staff-pill"
            style={{
              color: statusFilter === "late" ? "#FFC38A" : "#8C877D",
              borderColor: statusFilter === "late" ? "#FFC38A" : "#2B2B2B",
              background: statusFilter === "late" ? "rgba(255, 195, 138, 0.15)" : "transparent",
              cursor: "pointer",
            }}
          >
            ● Late {staffLoading ? "…" : lateCount}
          </button>

          <button
            onClick={() => setStatusFilter("absent")}
            className="staff-pill"
            style={{
              color: statusFilter === "absent" ? "#FF9A8F" : "#8C877D",
              borderColor: statusFilter === "absent" ? "#FF9A8F" : "#2B2B2B",
              background: statusFilter === "absent" ? "rgba(255, 154, 143, 0.15)" : "transparent",
              cursor: "pointer",
            }}
          >
            ● Absent {staffLoading ? "…" : absentCount}
          </button>

          {inactiveCount > 0 && (
            <button
              onClick={() => setStatusFilter("inactive")}
              className="staff-pill"
              style={{
                color: statusFilter === "inactive" ? "#F5F2EB" : "#8C877D",
                borderColor: statusFilter === "inactive" ? "#8C877D" : "#2B2B2B",
                background: statusFilter === "inactive" ? "rgba(140, 135, 125, 0.2)" : "transparent",
                cursor: "pointer",
              }}
            >
              ● Inactive {staffLoading ? "…" : inactiveCount}
            </button>
          )}

          <span style={{ flex: 1 }} />

          {/* Open tasks legend: real counts, no percentage */}
          <div className="staff-flex-row" style={{ gap: 8, fontSize: 12, color: "#8C877D" }}>
            <span>Open tasks: not completed or cancelled · late = past due</span>
          </div>
        </div>

        {/* Staff Table Card */}
        <div className="staff-card" style={{ overflow: "hidden" }}>
          {/* Table Column Headers */}
          <div
            className="staff-table-row staff-label-caps m-hide"
            style={{
              borderTop: 0,
              background: "rgba(0, 0, 0, 0.25)",
              paddingTop: 12,
              paddingBottom: 12,
              color: "#8C877D",
            }}
          >
            <div>Team Member</div>
            <div>Status</div>
            <div>Working on now</div>
            <div>Open tasks</div>
            <div style={{ textAlign: "right" }}>Check-in</div>
          </div>

          {staffLoading ? (
            <div style={{ padding: 48, textAlign: "center", color: "#8C877D" }}>
              Loading staff records...
            </div>
          ) : filteredStaff.length === 0 ? (
            <div style={{ padding: 56, textAlign: "center", color: "#8C877D" }}>
              No team records found matching your filters.
            </div>
          ) : (
            groupedStaff.map((group, groupIdx) => (
              <div key={group.key} style={{ marginTop: groupIdx > 0 ? 16 : 4 }}>
                {/* Subtle horizontal divider between groups */}
                {groupIdx > 0 && (
                  <div
                    style={{
                      height: 1,
                      background: "#2B2B2B",
                      margin: "0 0 12px",
                    }}
                  />
                )}

                {/* Small uppercase group heading */}
                <div
                  className="staff-label-caps"
                  style={{
                    padding: "4px 20px 8px",
                    color: "#8C877D",
                    fontSize: 11,
                    fontWeight: 600,
                    letterSpacing: "0.08em",
                  }}
                >
                  {group.label}
                </div>

                {/* Staff rows for this group */}
                {group.staff.map((s) => (
                  <div
                    key={s.id}
                    className="staff-table-row m-person"
                    {...activateProps(() => router.push(`/${params.firmSlug}/staff/${s.id}`))}
                    style={{ cursor: "pointer" }}
                  >
                    {/* Staff Info */}
                    <div className="staff-flex-row" style={{ gap: 12 }}>
                      <div
                        className="staff-avatar"
                        style={{
                          width: 38,
                          height: 38,
                          fontSize: 13,
                          background: s.avatarColor || "#242424",
                          border: "1px solid #333333",
                        }}
                      >
                        {s.avatarInitials || s.name.slice(0, 2).toUpperCase()}
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, color: "#F5F2EB", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {s.name}
                        </div>
                        <div style={{ fontSize: 12, color: "#8C877D", textTransform: "capitalize" }}>
                          {s.designation || s.role.replace("_", " ")}
                        </div>
                      </div>
                    </div>

                    {/* Status Pill */}
                    <div>
                      <span
                        className="staff-pill"
                        style={{
                          color: s.statusPillColor,
                          borderColor: `${s.statusPillColor}44`,
                          background: `${s.statusPillColor}15`,
                          fontSize: 11,
                          fontWeight: 500,
                        }}
                      >
                        ● {s.statusLabel}
                      </span>
                    </div>

                    {/* Working on now */}
                    <div>
                      <div style={{ fontWeight: 500, color: "#F5F2EB", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {s.currentTaskTitle}
                      </div>
                      <div style={{ fontSize: 12, color: "#8C877D", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {workTimeByUser[s.id]?.current
                          ? `${workTimeByUser[s.id].current!.projectName} · working now`
                          : s.currentProjectName}
                      </div>
                      {workTimeByUser[s.id] && workTimeByUser[s.id].projects.length > 0 && (
                        <div
                          title={workTimeByUser[s.id].projects.map((p) => `${p.projectName} ${formatWorkSeconds(p.seconds)}`).join(" · ")}
                          style={{ fontSize: 11, color: "#6FDC95", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", marginTop: 2 }}
                        >
                          {formatWorkSeconds(workTimeByUser[s.id].totalSeconds)} tracked · {workTimeByUser[s.id].projects.slice(0, 2).map((p) => `${p.projectName} ${formatWorkSeconds(p.seconds)}`).join(", ")}{workTimeByUser[s.id].projects.length > 2 ? ` +${workTimeByUser[s.id].projects.length - 2}` : ""}
                        </div>
                      )}
                    </div>

                    {/* Open tasks (real counts) */}
                    <div data-label="Open tasks" className="staff-flex-row" style={{ gap: 10 }}>
                      <div className="staff-bar-track" style={{ background: "#242424" }}>
                        <i style={{ width: `${!s.openTasks ? 0 : Math.max(6, Math.round((s.openTasks / maxOpenTasks) * 100))}%`, background: s.overdueTasks > 0 ? "#FFC38A" : "#9FE8B5" }} />
                      </div>
                      <span className="staff-mono" style={{ fontSize: 12, minWidth: 64, textAlign: "right", color: s.overdueTasks > 0 ? "#FFC38A" : "#9FE8B5" }}>
                        {s.openTasks === null ? "—" : s.openTasks}{s.overdueTasks > 0 ? ` · ${s.overdueTasks} late` : ""}
                      </span>
                    </div>

                    {/* Check-in / Actions */}
                    {s.derivedStatus === "inactive" ? (
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "flex-end",
                          gap: 8,
                        }}
                      >
                        <span className="staff-mono" style={{ fontSize: 12, color: "#8C877D" }}>
                          Inactive
                        </span>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleReactivateStaff(s.id, s.name);
                            }}
                            style={{
                              padding: "3px 8px",
                              background: "rgba(111, 220, 149, 0.12)",
                              border: "1px solid rgba(111, 220, 149, 0.3)",
                              borderRadius: 4,
                              color: "#6FDC95",
                              fontSize: 11,
                              cursor: "pointer",
                              fontWeight: 500,
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 4,
                            }}
                          >
                            <RotateCcw size={11} />
                            Reactivate
                          </button>
                        )}
                      </div>
                    ) : (
                      <div data-label="Check-in" className="staff-mono" style={{ fontSize: 12, textAlign: "right", color: "#CFCAC4" }}>
                        {s.checkInTimeFormatted}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ))
          )}
        </div>
      </div>

      {/* ── ADD STAFF MODAL ── */}
      {showAddModal && (
        <div
          className="m-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-staff-title"
          onKeyDown={(e) => { if (e.key === "Escape") setShowAddModal(false); }}
          style={{ position: "fixed", inset: 0, zIndex: 100, display: "flex", alignItems: "center", justifyContent: "center" }}
        >
          <div
            style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.75)", backdropFilter: "blur(6px)" }}
            onClick={() => setShowAddModal(false)}
          />
          <div
            className="staff-card"
            style={{
              position: "relative",
              width: 520,
              maxWidth: "100%",
              maxHeight: "92vh",
              overflowY: "auto",
              padding: 28,
              zIndex: 1,
              background: "#161616",
              borderColor: "#2B2B2B",
              boxShadow: "0 20px 40px rgba(0,0,0,0.6)",
            }}
          >
            <div className="staff-flex-row" style={{ justifyContent: "space-between", marginBottom: 20 }}>
              <div>
                <h2 id="add-staff-title" style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "#F5F2EB" }}>Add New Staff</h2>
                <p style={{ margin: "4px 0 0", fontSize: 12, color: "#8C877D" }}>Invite or provision a team member</p>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setShowAddModal(false)}
                style={{
                  background: "none",
                  border: "none",
                  cursor: "pointer",
                  color: "#8C877D",
                  padding: 4,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 6,
                }}
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleAddStaff}>
              <div>
                <label className="staff-label" htmlFor="add-staff-name">Full Name *</label>
                <input
                  required
                  className="staff-input"
                  id="add-staff-name"
                  placeholder="e.g. Aarav Mehta"
                  value={addForm.name}
                  onChange={(e) => setAddForm((f) => ({ ...f, name: e.target.value }))}
                />
              </div>

              <div>
                <label className="staff-label" htmlFor="add-staff-email">Email Address *</label>
                <input
                  type="email"
                  required
                  className="staff-input"
                  id="add-staff-email"
                  placeholder="aarav@firm.com"
                  value={addForm.email}
                  onChange={(e) => setAddForm((f) => ({ ...f, email: e.target.value }))}
                />
              </div>

              <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div>
                  <label className="staff-label" htmlFor="add-staff-designation">Designation</label>
                  <input
                    className="staff-input"
                    id="add-staff-designation"
                  placeholder="e.g. Senior Architect"
                    value={addForm.designation}
                    onChange={(e) => setAddForm((f) => ({ ...f, designation: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="staff-label" htmlFor="add-staff-phone">Phone</label>
                  <input
                    className="staff-input"
                    id="add-staff-phone"
                  placeholder="+91 9876543210"
                    value={addForm.phone}
                    onChange={(e) => setAddForm((f) => ({ ...f, phone: e.target.value }))}
                  />
                </div>
              </div>

              <div>
                <label className="staff-label" htmlFor="add-staff-role">Role *</label>
                <select
                  id="add-staff-role"
                  className="staff-input"
                  value={addForm.role}
                  onChange={(e) => setAddForm((f) => ({ ...f, role: e.target.value }))}
                >
                  <option value="staff">Team</option>
                  <option value="team_lead">Team Lead</option>
                  <option value="accounts">Accounts</option>
                  <option value="admin">Admin</option>
                </select>
              </div>

              <div>
                <label className="staff-label" htmlFor="add-staff-password">Password *</label>
                <div style={{ position: "relative" }}>
                  <input
                    type={showAddPwd ? "text" : "password"}
                    required
                    className="staff-input"
                    id="add-staff-password"
                  placeholder="Min. 8 characters (temporary)"
                    value={addForm.password}
                    onChange={(e) => setAddForm((f) => ({ ...f, password: e.target.value }))}
                    style={{ paddingRight: 38 }}
                  />
                  <button
                    type="button"
                    aria-label={showAddPwd ? "Hide password" : "Show password"}
                    onClick={() => setShowAddPwd((v) => !v)}
                    style={{
                      position: "absolute",
                      right: 12,
                      top: "50%",
                      transform: "translateY(-50%)",
                      background: "none",
                      border: "none",
                      cursor: "pointer",
                      color: "#8C877D",
                      display: "flex",
                      alignItems: "center",
                    }}
                  >
                    {showAddPwd ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <details style={{ marginTop: 14 }} data-testid="add-staff-more-details">
                <summary style={{ cursor: "pointer", fontSize: 13, color: "#6FDC95" }}>More details (optional): employee ID, department, employment type, date of birth, emergency contact</summary>
                <div style={{ marginTop: 12 }}>
                  <StaffDetailFields
                    idPrefix="add"
                    values={{ ...EMPTY_DETAILS, ...addForm, onNotice: false }}
                    onChange={(patch) => setAddForm((f) => ({ ...f, ...patch } as typeof f))}
                    show={["employeeId", "department", "employmentType", "joinedAt", "dateOfBirth", "emergencyContactName", "emergencyContactPhone"]}
                  />
                </div>
              </details>

              <div className="staff-flex-row" style={{ gap: 12, marginTop: 24 }}>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="staff-btn-primary"
                  style={{ flex: 1 }}
                >
                  {actionLoading ? "Adding..." : "+ Create Team Member"}
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="staff-btn-secondary"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

/** Placeholder for a tile number while the team loads, so the tiles never read 0 first (STAFF-05). */
function TileSkeleton() {
  return (
    <span
      role="status"
      aria-label="Loading"
      className="animate-pulse"
      style={{ display: "inline-block", width: 36, height: 30, borderRadius: 6, background: "rgba(255,255,255,0.08)", verticalAlign: "bottom" }}
    />
  );
}
