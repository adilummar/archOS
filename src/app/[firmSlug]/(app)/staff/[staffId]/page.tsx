"use client";
import { taskPriorityLabel } from "@/lib/task-priority";
import { statusLabel } from "@/lib/status-label";

import { useActiveTabInView } from "@/hooks/useActiveTabInView";
import { useState, useMemo, useEffect } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { projectTasksHref } from "@/lib/project-links";
import { formatHeldScheduled } from "@/lib/event-counts-format";
import { useAuthStore } from "@/lib/store/auth.store";
import { useStaffProfile, useUpdateStaff } from "@/hooks/useStaff";
import { useLeaveMutations } from "@/hooks/useLeave";
import { useTasks } from "@/hooks/useTasks";
import { useStaffWorkTime, useStaffProjectStats, formatWorkSeconds } from "@/hooks/useProjects";
import { toast } from "@/lib/store/toast.store";
import {
  format,
  parseISO,
  startOfMonth,
  endOfMonth,
  eachDayOfInterval,
  isSameDay,
  isWithinInterval,
  subMonths,
  addMonths,
} from "date-fns";
import { getTimeInTimezone, getDateInTimezone, getTodayInTimezone } from "@/lib/timezone";
import { isTaskCompleted } from "@/lib/task-utils";
import { MIN_PASSWORD_LENGTH } from "@/lib/password-policy";
import { StaffProfileDetails } from "@/components/staff/StaffProfileDetails";
import { useEvents, type EventRecord } from "@/hooks/useEvents";
import { projectProgress, openAndOverdue } from "@/lib/dashboard-stats";
import { matchesProfileTaskFilter, profileTaskCounts } from "@/lib/staff-task-filters";
import {
  ChevronLeft,
  ChevronRight,
  Calendar,
  Clock,
  CheckCircle2,
  AlertCircle,
  Briefcase,
  FileText,
  KeyRound,
  Eye,
  EyeOff,
  Shield,
  X,
  Lock,
  RotateCcw,
} from "lucide-react";

type ProfileTab = "overview" | "calendar" | "tasks" | "projects" | "attendance" | "credentials";

function formatMinutes(mins: number) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export default function StaffDetailPage() {
  const params = useParams<{ firmSlug: string; staffId: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const currentUser = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const firmId = firm?.id || "";
  const staffId = params.staffId;

  // Active Tab synchronized with ?tab= query param
  const rawTab = searchParams.get("tab") as ProfileTab | null;
  const initialTab: ProfileTab =
    rawTab === "calendar" || rawTab === "tasks" || rawTab === "projects" || rawTab === "attendance" || rawTab === "credentials"
      ? rawTab
      : "overview";

  const [activeTab, setActiveTab] = useState<ProfileTab>(initialTab);
  const tabStripRef = useActiveTabInView<HTMLDivElement>(activeTab);

  const switchTab = (tab: ProfileTab) => {
    setActiveTab(tab);
    router.replace(`/${params.firmSlug}/staff/${staffId}?tab=${tab}`, { scroll: false });
  };

  // Queries
  const { data: profile, isLoading, error } = useStaffProfile(firmId, staffId);
  const { data: firmTasks = [] } = useTasks(firmId);
  // Tracked work time of this team member, per project (Admin / Accounts / Team Lead only).
  const { data: workTimeData } = useStaffWorkTime(firmId, !!currentUser && currentUser.role !== "staff");
  const staffWorkTime = workTimeData?.users?.[staffId] ?? null;
  // Per-project numbers of this person (tasks theirs / project, their time, working now). Role-scoped server-side: Admin / Accounts
  // anyone, Team Lead their own projects only, Staff only their own profile.
  const { data: projectStatsData } = useStaffProjectStats(firmId, staffId);
  const projectStatsById = useMemo(() => new Map((projectStatsData?.projects ?? []).map((ps) => [ps.projectId, ps])), [projectStatsData]);
  const leaveMutations = useLeaveMutations(firmId);
  // Meetings and site visits this person is invited to (cancelled ones are not shown); the server already limits what the viewer may see.
  const firmFlags: string[] = firm?.enabledFeatures ?? [];
  const { data: meetingsAll } = useEvents("meeting", firmId, undefined, firmFlags.includes("MEETINGS"));
  const { data: visitsAll } = useEvents("siteVisit", firmId, undefined, firmFlags.includes("SITE_REPORTS"));
  const forPerson = (list: EventRecord[] | undefined) =>
    (list ?? []).filter((e) => e.status !== "cancelled" && e.attendees.some((a) => a.userId === staffId)).sort((a, b) => b.startsAt.localeCompare(a.startsAt));
  const meetingLog = forPerson(meetingsAll);
  const siteVisitLog = forPerson(visitsAll);
  const updateStaffMutation = useUpdateStaff(firmId);
  const isAdmin = currentUser?.role === "admin";

  // Tab 2 (Tasks) Filter
  const [taskFilter, setTaskFilter] = useState<"all" | "in_progress" | "in_review" | "overdue" | "done">("all");

  // Tab 3 (Projects) Filter
  const [projectFilter, setProjectFilter] = useState<"all" | "active" | "on_hold">("all");

  // Tab 4 (Attendance & Leave Request) Form State
  const [leaveType, setLeaveType] = useState("Casual leave");
  const [leaveFrom, setLeaveFrom] = useState(format(new Date(), "yyyy-MM-dd"));
  const [leaveTo, setLeaveTo] = useState(format(new Date(), "yyyy-MM-dd"));
  const [leaveReason, setLeaveReason] = useState("");
  const [submittingLeave, setSubmittingLeave] = useState(false);

  // Tab 5 & Modal: Credentials Form State (Admin only)
  const [showEditModal, setShowEditModal] = useState(false);
  const [credName, setCredName] = useState("");
  const [credEmail, setCredEmail] = useState("");
  const [credRole, setCredRole] = useState("staff");
  const [credDesignation, setCredDesignation] = useState("");
  const [credPhone, setCredPhone] = useState("");
  const [credCostRate, setCredCostRate] = useState<number | string>("");
  const [credPassword, setCredPassword] = useState("");
  const [credStatus, setCredStatus] = useState("active");
  const [showPassword, setShowPassword] = useState(false);
  const [savingCredentials, setSavingCredentials] = useState(false);

  // Month navigation and day-click filter for Overview Calendar & Activity Log
  const [calendarMonth, setCalendarMonth] = useState<Date>(new Date());
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string | null>(null);

  // Derived user details
  const staffUser = profile?.user;
  const attendanceSessions = profile?.attendance || [];
  const todaySession = profile?.todaySession;
  const profileTasks = profile?.tasks || [];
  const recentLogs = profile?.recentLogs || [];
  const approvedLeaves = profile?.approvedLeaves || [];
  const allLeaveRequests = profile?.allLeaveRequests || [];
  const stats = profile?.stats || {
    presentDays: 0,
    totalWorkMinutes: 0,
    avgDailyMinutes: 0,
    totalDone: 0,
    totalPending: 0,
    totalLeaveDaysThisYear: 0,
    annualQuota: 21,
    leaveBalance: 21,
  };

  const firmPolicy = profile?.firmPolicy || (firm as any);
  const firmTimezone = firmPolicy?.timezone || (firm as any)?.timezone || "Asia/Kolkata";
  // "today" is the FIRM's date, not the browser's
  const todayStr = useMemo(() => getTodayInTimezone(firmTimezone), [firmTimezone]);
  const firmOfficeStartTime = firmPolicy?.officeStartTime || (firm as any)?.officeStartTime || "09:15";

  const isInactive = staffUser?.status !== "active";

  const handleQuickReactivate = async () => {
    try {
      await updateStaffMutation.mutateAsync({ staffId, data: { action: "reactivate" } });
      toast(`${staffUser?.name || "Team member"} reactivated successfully`, "success");
    } catch (err: any) {
      toast(err.message || "Failed to reactivate account", "error");
    }
  };

  // Two deliberate steps: "Deactivate account…" in the Danger zone, then the explicit confirm button below it.
  const [confirmingDeactivate, setConfirmingDeactivate] = useState(false);
  const handleQuickDeactivate = async () => {
    try {
      await updateStaffMutation.mutateAsync({ staffId, data: { action: "deactivate" } });
      toast(`${staffUser?.name || "Team member"} deactivated`, "success");
    } catch (err: any) {
      toast(err.message || "Failed to deactivate account", "error");
    } finally {
      setConfirmingDeactivate(false);
    }
  };

  // Attendance status calculation
  const statusInfo = useMemo(() => {
    if (isInactive) {
      return { label: "Inactive", color: "#8C877D" };
    }
    const hasApprovedLeave = approvedLeaves.some(
      (l: any) => l.startDate <= todayStr && l.endDate >= todayStr
    );
    if (hasApprovedLeave) {
      return { label: "Absent · Leave", color: "#FF9A8F" };
    }
    if (todaySession && todaySession.checkInTime) {
      const isLate = todaySession.lateStatus === "late"; // stored at the first check-in; legacy rows carry none
      if (isLate) {
        return { label: "Late", color: "#FFC38A" };
      }
      return { label: "Present", color: "#9FE8B5" };
    }
    return { label: "Absent", color: "#FF9A8F" };
  }, [isInactive, approvedLeaves, todaySession, todayStr, firmOfficeStartTime, firmTimezone]);

  // Populate credentials state when staffUser changes
  useEffect(() => {
    if (staffUser) {
      setCredName(staffUser.name || "");
      setCredEmail(staffUser.email || "");
      setCredRole(staffUser.role || "staff");
      setCredDesignation(staffUser.designation || "");
      setCredPhone(staffUser.phone || "");
      setCredCostRate(staffUser.costRatePerHour !== undefined && staffUser.costRatePerHour !== null ? staffUser.costRatePerHour : "");
      setCredStatus(staffUser.status || "active");
      setCredPassword("");
    }
  }, [staffUser]);

  const handleSaveCredentials = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!isAdmin) {
      toast("Only administrators can edit staff credentials", "error");
      return;
    }
    if (!credName.trim()) {
      toast("Name cannot be empty", "error");
      return;
    }
    if (!credEmail.trim() || !credEmail.includes("@")) {
      toast("Please enter a valid email address", "error");
      return;
    }
    if (credPassword && credPassword.trim().length < MIN_PASSWORD_LENGTH) {
      toast(`New password must be at least ${MIN_PASSWORD_LENGTH} characters`, "error");
      return;
    }

    try {
      setSavingCredentials(true);
      const payload: any = {
        action: "credentials",
        name: credName.trim(),
        email: credEmail.toLowerCase().trim(),
        role: credRole,
        designation: credDesignation.trim(),
        phone: credPhone.trim(),
        costRatePerHour: credCostRate !== "" ? Number(credCostRate) : null,
        status: credStatus,
      };
      if (credPassword.trim()) {
        payload.password = credPassword.trim();
      }

      await updateStaffMutation.mutateAsync({ staffId, data: payload });
      toast("Staff credentials updated successfully", "success");
      setCredPassword("");
      setShowEditModal(false);
    } catch (err: any) {
      toast(err?.message || "Failed to update team member credentials", "error");
    } finally {
      setSavingCredentials(false);
    }
  };

  // Working on now
  const workingOnNow = useMemo(() => {
    // Only a live working session names a task (STAFF-02). The project is taken from that same task when known.
    if (todaySession && todaySession.currentTaskId && (todaySession.status === "working" || todaySession.status === "on_break")) {
      const t = firmTasks.find((item: any) => item.id === todaySession.currentTaskId);
      const projectId = t?.projectId || todaySession.currentProjectId;
      const p = staffUser?.projectStaff?.find((ps: any) => ps.project.id === projectId)?.project;
      return {
        task: t?.title || "Active task",
        project: p?.name || "Project",
      };
    }
    return null;
  }, [todaySession, firmTasks, staffUser]);

  // Projects list
  const staffProjects = useMemo(() => {
    if (!staffUser?.projectStaff) return [];
    return staffUser.projectStaff.map((ps: any) => {
      const p = ps.project;
      const pTasks = p.tasks || [];
      const prog = projectProgress(pTasks.map((t: any) => ({ status: t.status })));
      const progress = prog.pct;
      const stages = p.stages || [];
      // current stage = the one in progress (same rule as the projects API), else the first; null when the project has no stages
      const currentStage = (stages.find((st: any) => st.status === "in_progress") ?? stages[0])?.name ?? null;
      // the next deadline of THIS person (not of a colleague): their open tasks, earliest due date first (the query orders by due date)
      const nextTask = pTasks.find((t: any) => t.assigneeId === staffUser.id && !isTaskCompleted(t.status) && t.status !== "cancelled" && t.dueDate);

      return {
        id: p.id,
        name: p.name,
        status: p.status || "active",
        role: staffUser.designation || staffUser.role.replace("_", " "),
        progress,
        currentStage,
        totalTasks: prog.total,
        nextDeadline: nextTask?.dueDate ? format(parseISO(nextTask.dueDate), "MMM d") : null,
        nextTaskTitle: nextTask?.title ?? null,
      };
    });
  }, [staffUser]);

  // Filtered projects
  const filteredProjects = useMemo(() => {
    if (projectFilter === "all") return staffProjects;
    return staffProjects.filter((p: any) => p.status === projectFilter);
  }, [staffProjects, projectFilter]);

  // Tasks with milestone grouping
  const filteredTasks = useMemo(() => {
    // "All" is the working list; finished tasks live under "Done" (same convention as the firm Tasks page).
    const now = new Date();
    return profileTasks.filter((t: any) => matchesProfileTaskFilter(t, taskFilter, now));
  }, [profileTasks, taskFilter]);

  // Pill counts (same rules as the filter above, computed once).
  const taskCounts = useMemo(() => profileTaskCounts(profileTasks, new Date()), [profileTasks]);

  // Milestone groups for Tasks tab
  const milestoneGroups = useMemo(() => {
    const groups: Record<string, { name: string; project: string; dueDate?: string; tasks: any[] }> = {};
    for (const t of filteredTasks) {
      const key = `${t.project?.name || "Project"} - ${t.stage?.name || "Tasks"}`;
      if (!groups[key]) {
        groups[key] = {
          name: t.stage?.name || "General Tasks",
          project: t.project?.name || "Project",
          dueDate: t.dueDate,
          tasks: [],
        };
      }
      groups[key].tasks.push(t);
    }
    return Object.values(groups);
  }, [filteredTasks]);

  // Calendar month matrix for Overview tab
  const calendarData = useMemo(() => {
    const start = startOfMonth(calendarMonth);
    const end = endOfMonth(calendarMonth);
    const days = eachDayOfInterval({ start, end });
    const dayOfWeek = start.getDay();
    const emptyCount = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
    const today = new Date();

    return {
      monthLabel: format(calendarMonth, "MMMM yyyy"),
      emptyCount,
      days: days.map((d) => {
        const dateStr = format(d, "yyyy-MM-dd");
        const isTodayCell = isSameDay(d, today);
        // Find tasks due or active on this day (truthfully scoped, excluding cancelled and archived)
        const dayTasks = profileTasks.filter((t: any) => {
          if (!t.dueDate || t.isArchived || t.status === "cancelled") return false;
          const taskDueStr = getDateInTimezone(t.dueDate, firmTimezone);
          return taskDueStr === dateStr;
        });
        const dayLeave = approvedLeaves.some((l: any) => l.startDate <= dateStr && l.endDate >= dateStr);
        const dayAttendance = attendanceSessions.find((a: any) => a.date === dateStr);

        return {
          dayNum: format(d, "d"),
          dateStr,
          isTodayCell,
          tasks: dayTasks,
          hasLeave: dayLeave,
          hasAttendance: Boolean(dayAttendance),
        };
      }),
    };
  }, [calendarMonth, profileTasks, approvedLeaves, attendanceSessions, firmTimezone]);

  // Tasks due on the selected calendar date
  const selectedDateTasks = useMemo(() => {
    if (!selectedCalendarDate) return [];
    return profileTasks.filter((t: any) => {
      if (!t.dueDate || t.isArchived || t.status === "cancelled") return false;
      const taskDueStr = getDateInTimezone(t.dueDate, firmTimezone);
      return taskDueStr === selectedCalendarDate;
    });
  }, [profileTasks, selectedCalendarDate, firmTimezone]);

  // Filtered activity logs based on selected calendar date
  const filteredLogs = useMemo(() => {
    if (!selectedCalendarDate) return recentLogs;
    return recentLogs.filter((log: any) => {
      const logDate = log.createdAt ? log.createdAt.slice(0, 10) : "";
      return logDate === selectedCalendarDate;
    });
  }, [recentLogs, selectedCalendarDate]);

  // Clash check for Leave Request form
  const clashesFound = useMemo(() => {
    if (!leaveFrom || !leaveTo) return [];
    try {
      const start = parseISO(leaveFrom);
      const end = parseISO(leaveTo);
      if (isNaN(start.getTime()) || isNaN(end.getTime()) || start > end) return [];
      return profileTasks.filter((t: any) => {
        if (!t.dueDate || isTaskCompleted(t.status) || t.status === "cancelled") return false;
        try {
          const taskDate = parseISO(t.dueDate);
          return isWithinInterval(taskDate, { start, end }) || isSameDay(taskDate, start) || isSameDay(taskDate, end);
        } catch {
          return false;
        }
      });
    } catch {
      return [];
    }
  }, [leaveFrom, leaveTo, profileTasks]);

  const handleLeaveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leaveFrom || !leaveTo) {
      toast("Please specify leave dates", "error");
      return;
    }
    setSubmittingLeave(true);
    try {
      await leaveMutations.createLeave.mutateAsync({
        type: leaveType.toLowerCase().replace(" leave", ""),
        startDate: leaveFrom,
        endDate: leaveTo,
        reason: leaveReason || "Personal leave request",
      });
      toast("Leave request submitted successfully", "success");
      setLeaveReason("");
    } catch (err: any) {
      toast(err.message || "Failed to submit leave request", "error");
    } finally {
      setSubmittingLeave(false);
    }
  };

  if (isLoading) {
    return (
      <div className="staff-root relative min-h-screen bg-[#080808]">
        <div className="staff-card" style={{ padding: 48, textAlign: "center", color: "#8C877D" }}>
          Loading staff profile...
        </div>
      </div>
    );
  }

  if (error || !staffUser) {
    return (
      <div className="staff-root relative min-h-screen bg-[#080808]">
        <div className="staff-card" style={{ padding: 48, textAlign: "center" }}>
          <div style={{ color: "#FF9A8F", fontSize: 16, fontWeight: 600 }}>Team member not found</div>
          <p style={{ margin: "8px 0 20px", color: "#8C877D" }}>
            The requested staff profile does not exist or you do not have permission to view it.
          </p>
          <button className="staff-btn-secondary" onClick={() => router.push(`/${params.firmSlug}/staff`)}>
            Back to Staff list
          </button>
        </div>
      </div>
    );
  }

  const overdueCount = openAndOverdue(profileTasks.map((t: any) => ({ status: t.status, dueDate: t.dueDate, isBlocked: t.isBlocked, isArchived: t.isArchived })), firmTimezone, todayStr).overdue;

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
        {/* Breadcrumb */}
        <div
          style={{
            fontSize: 13,
            marginBottom: 16,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            color: "#8C877D",
            transition: "color 0.15s ease",
          }}
          onClick={() => { if (currentUser?.role !== "staff") router.push(`/${params.firmSlug}/staff`); }}
          onMouseEnter={(e) => { if (currentUser?.role !== "staff") e.currentTarget.style.color = "#F5F2EB"; }}
          onMouseLeave={(e) => (e.currentTarget.style.color = "#8C877D")}
        >
          {/* Staff only ever see their own profile: no "Team Directory" (they have no access to it) */}
          {currentUser?.role === "staff" ? (
            <span style={{ color: "#F5F2EB", fontWeight: 500 }} data-testid="staff-own-crumb">My profile</span>
          ) : (
            <>
              <ChevronLeft size={14} />
              <span>Team Directory</span>
              <span>/</span>
              <span style={{ color: "#F5F2EB", fontWeight: 500 }}>{staffUser.name}</span>
            </>
          )}
        </div>

        {/* Inactive Account Alert Banner */}
        {isInactive && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 16,
              padding: "14px 18px",
              marginBottom: 16,
              background: "rgba(140, 135, 125, 0.12)",
              border: "1px solid rgba(140, 135, 125, 0.35)",
              borderRadius: 8,
              flexWrap: "wrap",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <AlertCircle size={20} color="#FF9A8F" strokeWidth={2} style={{ flexShrink: 0 }} />
              <div>
                <span style={{ fontSize: 13, fontWeight: 600, color: "#F5F2EB" }}>
                  Staff Account Deactivated
                </span>
                <p style={{ margin: "2px 0 0", fontSize: 12, color: "#8C877D" }}>
                  This team member is currently inactive. Login access and new task assignments are disabled. Historical attendance, tasks, and project contributions remain preserved.
                </p>
              </div>
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={handleQuickReactivate}
                style={{
                  padding: "6px 16px",
                  background: "#6FDC95",
                  border: "none",
                  borderRadius: 6,
                  color: "#080808",
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  flexShrink: 0,
                }}
              >
                <RotateCcw size={13} />
                <span>Reactivate Account</span>
              </button>
            )}
          </div>
        )}

        {/* Profile Header Card */}
        <div
          className="staff-card staff-flex-row"
          style={{ padding: "20px 24px", gap: 20, marginBottom: 16, flexWrap: "wrap" }}
        >
          {/* Avatar */}
          <div
            className="staff-avatar"
            style={{
              width: 64,
              height: 64,
              fontSize: 20,
              background: staffUser.avatarColor || "#242424",
              border: "1px solid #333333",
            }}
          >
            {profile?.profile?.photo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={profile.profile.photo} alt="" style={{ width: "100%", height: "100%", borderRadius: "50%", objectFit: "cover" }} />
            ) : (
              staffUser.avatarInitials || staffUser.name.slice(0, 2).toUpperCase()
            )}
          </div>

          {/* Name and Current Task */}
          <div style={{ flex: 1, minWidth: 260 }}>
            <div className="staff-flex-row" style={{ gap: 12, flexWrap: "wrap", alignItems: "center" }}>
              <span style={{ fontSize: 22, fontWeight: 700, color: "#F5F2EB", letterSpacing: "-0.02em" }}>
                {staffUser.name}
              </span>
              <span
                className="staff-pill"
                style={{
                  color: statusInfo.color,
                  borderColor: `${statusInfo.color}44`,
                  background: `${statusInfo.color}15`,
                  fontSize: 11,
                  fontWeight: 500,
                }}
              >
                ● {statusInfo.label}
              </span>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setShowEditModal(true)}
                  className="staff-btn-secondary"
                  style={{
                    padding: "4px 14px",
                    minHeight: 32,
                    fontSize: 12,
                    borderRadius: 99,
                    borderColor: "#3D3D3D",
                    color: "#6FDC95",
                    background: "rgba(111, 220, 149, 0.08)",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    cursor: "pointer",
                    transition: "all 150ms ease",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = "rgba(111, 220, 149, 0.16)";
                    e.currentTarget.style.borderColor = "#6FDC95";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = "rgba(111, 220, 149, 0.08)";
                    e.currentTarget.style.borderColor = "#3D3D3D";
                  }}
                >
                  <KeyRound size={13} />
                  <span>Edit Credentials</span>
                </button>
              )}
              {isAdmin && isInactive && (
                <button
                  type="button"
                  onClick={handleQuickReactivate}
                  className="staff-btn-secondary"
                  style={{
                    padding: "4px 14px",
                    minHeight: 32,
                    fontSize: 12,
                    borderRadius: 99,
                    borderColor: "#6FDC95",
                    color: "#6FDC95",
                    background: "rgba(111, 220, 149, 0.12)",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    cursor: "pointer",
                  }}
                >
                  <RotateCcw size={13} />
                  <span>Reactivate</span>
                </button>
              )}
              {/* Deactivate lives in Credentials & Access → Danger zone (not here: too easy to click by accident). */}
            </div>
            <div style={{ marginTop: 4, fontSize: 13, color: "#8C877D" }}>
              <span style={{ textTransform: "capitalize", color: "#CFCAC4" }}>
                {staffUser.designation || staffUser.role.replace("_", " ")}
              </span>
              {workingOnNow && (
                <>
                  {" "}· Working on <span style={{ color: "#F5F2EB", fontWeight: 500 }}>{workingOnNow.task}</span> · {workingOnNow.project}
                </>
              )}
            </div>
          </div>

          {/* 4 Stats Grid */}
          <div className="staff-grid m-cols3 m-left" style={{ gridTemplateColumns: "repeat(5, 110px)", gap: 14, textAlign: "right" }}>
            <div>
              <div className="staff-mono" style={{ fontSize: 22, fontWeight: 700, color: overdueCount > 0 ? "#FFC38A" : "#6FDC95" }}>{overdueCount}</div>
              <div className="staff-label-caps" style={{ color: "#8C877D" }}>Overdue</div>
            </div>
            <div>
              <div className="staff-mono" style={{ fontSize: 22, fontWeight: 700, color: "#F5F2EB" }}>{stats.totalPending}</div>
              <div className="staff-label-caps" style={{ color: "#8C877D" }} title="Every task not done yet, including tasks waiting for review">Open tasks</div>
            </div>
            <div>
              <div className="staff-mono" style={{ fontSize: 22, fontWeight: 700, color: "#F5F2EB" }}>{staffProjects.length}</div>
              <div className="staff-label-caps" style={{ color: "#8C877D" }}>Projects</div>
            </div>
            <div>
              <div className="staff-mono" style={{ fontSize: 22, fontWeight: 700, color: "#6FDC95" }}>{formatWorkSeconds(staffWorkTime?.totalSeconds ?? 0)}</div>
              <div className="staff-label-caps" style={{ color: "#8C877D" }}>Time tracked</div>
            </div>
            <div>
              <div className="staff-mono" style={{ fontSize: 22, fontWeight: 700, color: "#9FE8B5" }}>{stats.presentDays}</div>
              <div className="staff-label-caps" style={{ color: "#8C877D" }}>Days present</div>
            </div>
          </div>
        </div>

        {/* Profile Primary Tabs Row */}
        <div
          ref={tabStripRef}
          className="staff-flex-row m-scroll"
          style={{
            gap: 8,
            borderBottom: "1px solid #2B2B2B",
            marginBottom: 24,
            overflowX: "auto",
            whiteSpace: "nowrap",
          }}
        >
          <button
            type="button"
            className={`staff-tab-item ${activeTab === "overview" ? "staff-tab-active" : ""}`}
            onClick={() => switchTab("overview")}
            style={{ background: "transparent", border: "none" }}
          >
            Profile
          </button>
          <button
            type="button"
            className={`staff-tab-item ${activeTab === "calendar" ? "staff-tab-active" : ""}`}
            onClick={() => switchTab("calendar")}
            style={{ background: "transparent", border: "none" }}
          >
            Calendar &amp; Log
          </button>
          <button
            type="button"
            className={`staff-tab-item ${activeTab === "tasks" ? "staff-tab-active" : ""}`}
            onClick={() => switchTab("tasks")}
            style={{ background: "transparent", border: "none" }}
          >
            Tasks ({profileTasks.length})
          </button>
          <button
            type="button"
            className={`staff-tab-item ${activeTab === "projects" ? "staff-tab-active" : ""}`}
            onClick={() => switchTab("projects")}
            style={{ background: "transparent", border: "none" }}
          >
            Projects ({staffProjects.length})
          </button>
          <button
            type="button"
            className={`staff-tab-item ${activeTab === "attendance" ? "staff-tab-active" : ""}`}
            onClick={() => switchTab("attendance")}
            style={{ background: "transparent", border: "none" }}
          >
            Attendance &amp; Leave
          </button>
          {isAdmin && (
            <button
              type="button"
              className={`staff-tab-item ${activeTab === "credentials" ? "staff-tab-active" : ""}`}
              onClick={() => switchTab("credentials")}
              style={{ background: "transparent", border: "none", display: "inline-flex", alignItems: "center", gap: 6 }}
            >
              <KeyRound size={14} />
              Credentials &amp; Access
            </button>
          )}
        </div>

        {/* ========================================================================= */}
        {/* SCREEN 2 · TAB: PROFILE (details) and CALENDAR & LOG (the old Overview)  */}
        {/* ========================================================================= */}
        {activeTab === "overview" && profile && (
          <StaffProfileDetails
            firmId={firmId}
            firmSlug={params.firmSlug}
            staffId={staffId}
            user={staffUser}
            profile={profile.profile}
            isAdmin={isAdmin}
            isSelf={currentUser?.id === staffId}
          />
        )}

        {activeTab === "calendar" && (
          <div className="staff-grid m-stack" style={{ gridTemplateColumns: "1fr 1fr", gap: 20, alignItems: "start" }}>
            {/* Left Column: Logs */}
            <div className="staff-grid" style={{ gap: 20, alignContent: "start" }}>
              {/* Activity Log */}
              <div className="staff-card" style={{ padding: "20px 22px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                  <div className="staff-label-caps" style={{ color: "#8C877D" }}>
                    Activity log ({filteredLogs.length}{selectedCalendarDate ? ` on ${format(parseISO(selectedCalendarDate), "dd MMM")}` : ""})
                  </div>
                  {selectedCalendarDate && (
                    <button
                      type="button"
                      onClick={() => setSelectedCalendarDate(null)}
                      style={{
                        background: "rgba(125, 211, 252, 0.1)",
                        border: "1px solid rgba(125, 211, 252, 0.3)",
                        color: "#7DD3FC",
                        borderRadius: 4,
                        padding: "3px 8px",
                        fontSize: 11,
                        cursor: "pointer",
                      }}
                    >
                      Clear date filter ✕
                    </button>
                  )}
                </div>

                {selectedCalendarDate && (
                  <div
                    style={{
                      padding: "8px 12px",
                      marginBottom: 12,
                      borderRadius: 6,
                      background: "rgba(125, 211, 252, 0.08)",
                      border: "1px solid rgba(125, 211, 252, 0.2)",
                      fontSize: 12,
                      color: "#7DD3FC",
                    }}
                  >
                    Showing activities for <b>{format(parseISO(selectedCalendarDate), "EEEE, dd MMMM yyyy")}</b>
                  </div>
                )}

                <div style={{ maxHeight: 460, overflowY: "auto", paddingRight: 4 }}>
                  {filteredLogs.length === 0 ? (
                    <div style={{ padding: "14px 0", fontSize: 13, color: "#8C877D" }}>
                      {selectedCalendarDate
                        ? `No activity recorded on ${format(parseISO(selectedCalendarDate), "dd MMM yyyy")}.`
                        : "No activity recorded."}
                    </div>
                  ) : (
                    filteredLogs.map((log: any) => {
                      const logDate = new Date(log.createdAt);
                      return (
                        <div
                          key={log.id}
                          className="staff-log-item"
                          style={{
                            display: "flex",
                            gap: 12,
                            alignItems: "flex-start",
                            padding: "10px 0",
                            borderTop: "1px solid #242424",
                          }}
                        >
                          <div style={{ flex: "none", display: "flex", flexDirection: "column", gap: 2, minWidth: 88 }}>
                            <span style={{ fontSize: 11, fontWeight: 600, color: "#7DD3FC" }}>
                              {format(logDate, "dd MMM yyyy")}
                            </span>
                            <span className="staff-mono" style={{ fontSize: 11, color: "#8C877D" }}>
                              {format(logDate, "HH:mm")}
                            </span>
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <b style={{ color: "#F5F2EB", fontSize: 13 }}>{log.description || log.action}</b>
                            <div style={{ fontSize: 12, color: "#8C877D", marginTop: 2 }}>
                              {log.project?.name || "Arch OS"} · <span style={{ textTransform: "capitalize" }}>{log.entity}</span>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Site visit log and Meetings log: the real records this person is invited to (scoped by the server to what the viewer may see) */}
              {([["Site visit log", siteVisitLog, firmFlags.includes("SITE_REPORTS"), "No site visits recorded for this team member."], ["Meetings log", meetingLog, firmFlags.includes("MEETINGS"), "No meetings recorded for this team member."]] as const).map(([title, rows, on, empty]) => (
                <div key={title} className="staff-card" style={{ padding: "20px 22px" }} data-testid={title === "Meetings log" ? "profile-meetings-log" : "profile-visits-log"}>
                  <div className="staff-label-caps" style={{ marginBottom: 10, color: "#8C877D" }}>{title}{on ? ` (${rows.length})` : ""}</div>
                  {!on ? (
                    <div style={{ padding: "14px 0", fontSize: 13, color: "#8C877D" }}>Not enabled for this firm.</div>
                  ) : rows.length === 0 ? (
                    <div style={{ padding: "14px 0", fontSize: 13, color: "#8C877D" }}>{empty}</div>
                  ) : (
                    <div style={{ maxHeight: 260, overflowY: "auto" }}>
                      {rows.map((e) => (
                        <div key={e.id} style={{ display: "flex", gap: 12, padding: "9px 0", borderTop: "1px solid #242424" }}>
                          <div style={{ flex: "none", minWidth: 88 }}>
                            <div style={{ fontSize: 11, fontWeight: 600, color: "#7DD3FC" }}>{format(parseISO(e.date), "dd MMM yyyy")}</div>
                            <div className="staff-mono" style={{ fontSize: 11, color: "#8C877D" }}>{e.time}</div>
                          </div>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <b style={{ color: "#F5F2EB", fontSize: 13 }}>{(e.title ?? e.purpose ?? "").toString() || (title === "Meetings log" ? "Meeting" : "Site visit")}</b>
                            <div style={{ fontSize: 12, color: "#8C877D", marginTop: 2 }}>{e.projectName ?? "Project"} · <span style={{ textTransform: "capitalize" }}>{e.status === "scheduled" && e.overdue ? "needs closing out" : e.status}</span></div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Right Column: Monthly Work Calendar */}
            <div className="staff-card" style={{ padding: "20px 22px", alignSelf: "start" }}>
              <div
                className="staff-flex-row"
                style={{ justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}
              >
                <div className="staff-label-caps" style={{ color: "#8C877D" }}>
                  Monthly work calendar · <span style={{ color: "#F5F2EB", fontWeight: 600 }}>{calendarData.monthLabel}</span>
                </div>
                <div className="staff-flex-row" style={{ gap: 4 }}>
                  <button
                    type="button"
                    onClick={() => setCalendarMonth((prev) => subMonths(prev, 1))}
                    style={{
                      background: "#1F1F1F",
                      border: "1px solid #2B2B2B",
                      color: "#CFCAC4",
                      borderRadius: 4,
                      width: 26,
                      height: 26,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: "pointer",
                    }}
                    title="Previous month"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCalendarMonth(new Date());
                      setSelectedCalendarDate(null);
                    }}
                    style={{
                      background: "#1F1F1F",
                      border: "1px solid #2B2B2B",
                      color: "#CFCAC4",
                      borderRadius: 4,
                      padding: "0 8px",
                      height: 26,
                      fontSize: 11,
                      cursor: "pointer",
                    }}
                    title="Reset to current month"
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => setCalendarMonth((prev) => addMonths(prev, 1))}
                    style={{
                      background: "#1F1F1F",
                      border: "1px solid #2B2B2B",
                      color: "#CFCAC4",
                      borderRadius: 4,
                      width: 26,
                      height: 26,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: "pointer",
                    }}
                    title="Next month"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>

              {/* Legend */}
              <div className="staff-flex-row" style={{ gap: 14, fontSize: 12, margin: "6px 0 16px", flexWrap: "wrap", color: "#8C877D" }}>
                <span className="staff-flex-row" style={{ gap: 6 }}>
                  <i style={{ width: 10, height: 10, borderRadius: 2, background: "#7DD3FC" }} /> Attendance
                </span>
                <span className="staff-flex-row" style={{ gap: 6 }}>
                  <i style={{ width: 10, height: 10, borderRadius: 2, background: "#FFC38A" }} /> Task Due
                </span>
                <span className="staff-flex-row" style={{ gap: 6 }}>
                  <i style={{ width: 10, height: 10, borderRadius: 2, background: "#FF9A8F" }} /> Leave
                </span>
              </div>

              {/* Calendar Grid */}
              <div className="staff-grid" style={{ gridTemplateColumns: "repeat(7, 1fr)", gap: 6 }}>
                {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => (
                  <div key={i} className="staff-label-caps" style={{ textAlign: "center", color: "#8C877D" }}>{d}</div>
                ))}

                {Array.from({ length: calendarData.emptyCount }).map((_, i) => (
                  <div key={`empty-${i}`} />
                ))}

                {calendarData.days.map((cd, i) => {
                  const isSelected = selectedCalendarDate === cd.dateStr;
                  const taskCount = cd.tasks.length;
                  const tooltipText = taskCount > 0
                    ? `${taskCount} task${taskCount > 1 ? "s" : ""} due on ${cd.dateStr}: ${cd.tasks.map((t: any) => t.title).join(", ")}`
                    : `Click to view details for ${cd.dateStr}`;

                  return (
                    <div
                      key={i}
                      onClick={() => {
                        setSelectedCalendarDate(isSelected ? null : cd.dateStr);
                      }}
                      className={`staff-cal-cell ${cd.isTodayCell ? "staff-cal-today" : ""} ${isSelected ? "staff-cal-selected" : ""}`}
                      style={{ cursor: "pointer" }}
                      title={tooltipText}
                    >
                      <span style={{ fontWeight: cd.isTodayCell || isSelected ? 700 : 400 }}>{cd.dayNum}</span>
                      {cd.hasAttendance && <i style={{ background: "#7DD3FC" }} />}
                      {cd.tasks.length > 0 && <i style={{ background: "#FFC38A" }} />}
                      {cd.hasLeave && <i style={{ background: "#FF9A8F" }} />}
                    </div>
                  );
                })}
              </div>

              {/* Selected Calendar Date Tasks Panel */}
              {selectedCalendarDate && (
                <div
                  style={{
                    marginTop: 18,
                    paddingTop: 16,
                    borderTop: "1px solid #2B2B2B",
                  }}
                >
                  <div
                    className="staff-flex-row"
                    style={{
                      justifyContent: "space-between",
                      alignItems: "center",
                      marginBottom: 10,
                    }}
                  >
                    <div className="staff-label-caps" style={{ color: "#FFC38A", fontSize: 11 }}>
                      Tasks Due · {format(parseISO(selectedCalendarDate), "dd MMM yyyy")} ({selectedDateTasks.length})
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedCalendarDate(null)}
                      style={{
                        background: "transparent",
                        border: "none",
                        color: "#8C877D",
                        fontSize: 11,
                        cursor: "pointer",
                      }}
                    >
                      Close ✕
                    </button>
                  </div>

                  {selectedDateTasks.length === 0 ? (
                    <div style={{ fontSize: 12, color: "#8C877D", padding: "6px 0" }}>
                      No tasks due on this date.
                    </div>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 260, overflowY: "auto" }}>
                      {selectedDateTasks.map((t: any) => {
                        const statusColors: Record<string, { bg: string; text: string; border: string }> = {
                          done: { bg: "rgba(111, 220, 149, 0.12)", text: "#6FDC95", border: "rgba(111, 220, 149, 0.3)" },
                          completed: { bg: "rgba(111, 220, 149, 0.12)", text: "#6FDC95", border: "rgba(111, 220, 149, 0.3)" },
                          approved: { bg: "rgba(111, 220, 149, 0.12)", text: "#6FDC95", border: "rgba(111, 220, 149, 0.3)" },
                          in_progress: { bg: "rgba(125, 211, 252, 0.12)", text: "#7DD3FC", border: "rgba(125, 211, 252, 0.3)" },
                          active: { bg: "rgba(125, 211, 252, 0.12)", text: "#7DD3FC", border: "rgba(125, 211, 252, 0.3)" },
                          review: { bg: "rgba(255, 195, 138, 0.12)", text: "#FFC38A", border: "rgba(255, 195, 138, 0.3)" },
                          revision_requested: { bg: "rgba(255, 154, 143, 0.12)", text: "#FF9A8F", border: "rgba(255, 154, 143, 0.3)" },
                          todo: { bg: "rgba(140, 135, 125, 0.12)", text: "#CFCAC4", border: "rgba(140, 135, 125, 0.3)" },
                          assigned: { bg: "rgba(140, 135, 125, 0.12)", text: "#CFCAC4", border: "rgba(140, 135, 125, 0.3)" },
                          future: { bg: "rgba(140, 135, 125, 0.12)", text: "#8C877D", border: "rgba(140, 135, 125, 0.2)" },
                        };
                        const sc = statusColors[t.status] || { bg: "rgba(140, 135, 125, 0.12)", text: "#CFCAC4", border: "rgba(140, 135, 125, 0.3)" };
                        const dueFormatted = t.dueDate ? format(parseISO(t.dueDate), "dd MMM yyyy") : "No due date";

                        return (
                          <div
                            key={t.id}
                            style={{
                              background: "#1A1A1A",
                              border: "1px solid #2B2B2B",
                              borderRadius: 6,
                              padding: "10px 12px",
                              display: "flex",
                              flexDirection: "column",
                              gap: 6,
                            }}
                          >
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                              <span style={{ fontSize: 13, fontWeight: 600, color: "#F5F2EB", lineHeight: 1.3 }}>
                                {t.title}
                              </span>
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 600,
                                  textTransform: "uppercase",
                                  padding: "2px 8px",
                                  borderRadius: 99,
                                  background: sc.bg,
                                  color: sc.text,
                                  border: `1px solid ${sc.border}`,
                                  whiteSpace: "nowrap",
                                  flexShrink: 0,
                                }}
                              >
                                {t.status.replace("_", " ")}
                              </span>
                            </div>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11, color: "#8C877D" }}>
                              <span style={{ color: "#CFCAC4" }}>
                                {t.project?.name || "Project"}
                                {t.stage?.name ? ` · ${t.stage.name}` : ""}
                              </span>
                              <span>Due: {dueFormatted}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* SCREEN 3 · TAB: TASKS                                                     */}
        {/* ========================================================================= */}
        {activeTab === "tasks" && (
          <div>
            {/* Filter Chips */}
            <div className="staff-flex-row m-wrap" style={{ gap: 10, marginBottom: 16 }}>
              <button
                type="button"
                className="staff-pill"
                onClick={() => setTaskFilter("all")}
                style={{
                  color: taskFilter === "all" ? "#6FDC95" : "#CFCAC4",
                  borderColor: taskFilter === "all" ? "#6FDC95" : "#2B2B2B",
                  background: taskFilter === "all" ? "rgba(111, 220, 149, 0.12)" : "transparent",
                  cursor: "pointer",
                }}
              >
                All {taskCounts.all}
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
                }}
              >
                In progress {taskCounts.in_progress}
              </button>

              <button
                type="button"
                className="staff-pill"
                onClick={() => setTaskFilter("in_review")}
                title="Submitted and waiting for review"
                style={{
                  color: taskFilter === "in_review" ? "#C4B5FD" : "#8C877D",
                  borderColor: taskFilter === "in_review" ? "#C4B5FD" : "#2B2B2B",
                  background: taskFilter === "in_review" ? "rgba(196, 181, 253, 0.15)" : "transparent",
                  cursor: "pointer",
                }}
              >
                In review {taskCounts.in_review}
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
                }}
              >
                Overdue {taskCounts.overdue}
              </button>

              <button
                type="button"
                className="staff-pill"
                onClick={() => setTaskFilter("done")}
                style={{
                  color: taskFilter === "done" ? "#9FE8B5" : "#8C877D",
                  borderColor: taskFilter === "done" ? "#9FE8B5" : "#2B2B2B",
                  background: taskFilter === "done" ? "rgba(159, 232, 181, 0.15)" : "transparent",
                  cursor: "pointer",
                }}
              >
                Done {taskCounts.done}
              </button>
            </div>

            {/* Grouped Milestone Cards */}
            {milestoneGroups.length === 0 ? (
              <div className="staff-card" style={{ padding: 48, textAlign: "center", color: "#8C877D" }}>
                No tasks found matching this filter.
              </div>
            ) : (
              milestoneGroups.map((group, idx) => (
                <div key={idx} className="staff-card" style={{ marginBottom: 16, overflow: "hidden" }}>
                  {/* Milestone Card Header */}
                  <div
                    className="staff-flex-row"
                    style={{
                      justifyContent: "space-between",
                      padding: "14px 20px",
                      background: "rgba(0,0,0,0.25)",
                    }}
                  >
                    <b style={{ color: "#F5F2EB" }}>{group.project} · {group.name}</b>
                    <span style={{ fontSize: 12, color: "#8C877D" }}>
                      {group.tasks.length} task{group.tasks.length !== 1 ? "s" : ""}{group.dueDate ? ` · due ${format(parseISO(group.dueDate), "MMM d")}` : ""}
                    </span>
                  </div>

                  {/* Task Rows */}
                  {group.tasks.map((task: any) => {
                    const isDone = isTaskCompleted(task.status);
                    const isOverdue = !isDone && task.dueDate && parseISO(task.dueDate) < new Date();
                    const priorityColor =
                      task.priority === "high" ? "#FF9A8F"
                      : task.priority === "medium" ? "#FFC38A"
                      : "#8C877D";
                    const statusColor =
                      isDone ? "#9FE8B5"
                      : isOverdue ? "#FF9A8F"
                      : "#7DD3FC";
                    const statusLabel =
                      isDone ? "Done"
                      : isOverdue ? "Overdue"
                      : task.status === "in_progress" ? "In progress"
                      : "Assigned";
                    const pct = isDone ? 100 : task.status === "in_progress" ? 60 : 30;

                    return (
                      <div
                        key={task.id}
                        className="staff-grid m-task"
                        style={{
                          gridTemplateColumns: "1fr 160px 100px 100px 130px 150px",
                          padding: "12px 20px",
                          borderTop: "1px solid #2B2B2B",
                          alignItems: "center",
                          transition: "background 0.15s ease",
                        }}
                      >
                        <div style={{ fontWeight: 500, color: "#F5F2EB" }}>{task.title}</div>
                        <div style={{ fontSize: 12, color: "#8C877D", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {(() => {
                            const href = projectTasksHref(params.firmSlug, task.project?.id ?? task.projectId);
                            const name = task.project?.name || "Project";
                            return href ? (
                              <Link
                                href={href}
                                onClick={(e) => e.stopPropagation()}
                                title={`Open ${name} tasks`}
                                className="hover:underline"
                                style={{ color: "#9FE8B5", textDecoration: "none" }}
                              >
                                {name}
                              </Link>
                            ) : (
                              name
                            );
                          })()}
                        </div>
                        <div className="staff-mono" style={{ fontSize: 12, color: "#8C877D" }}>
                          {task.dueDate ? format(parseISO(task.dueDate), "MMM d") : "—"}
                        </div>
                        <div>
                          <span
                            className="staff-pill"
                            style={{
                              color: priorityColor,
                              borderColor: `${priorityColor}44`,
                              background: `${priorityColor}15`,
                              textTransform: "capitalize",
                              fontSize: 11,
                            }}
                          >
                            {taskPriorityLabel(task.priority)}
                          </span>
                        </div>
                        <div>
                          <span
                            className="staff-pill"
                            style={{
                              color: statusColor,
                              borderColor: `${statusColor}44`,
                              background: `${statusColor}15`,
                              fontSize: 11,
                            }}
                          >
                            {statusLabel}
                          </span>
                        </div>
                        <div className="staff-flex-row" style={{ gap: 8 }}>
                          <div className="staff-bar-track" style={{ background: "#242424" }}>
                            <i style={{ width: `${pct}%`, background: statusColor }} />
                          </div>
                          <span className="staff-mono" style={{ fontSize: 12, color: "#CFCAC4" }}>
                            {pct}%
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        )}

        {/* ========================================================================= */}
        {/* SCREEN 4 · TAB: PROJECTS                                                  */}
        {/* ========================================================================= */}
        {activeTab === "projects" && (
          <div>
            {/* Filter Chips */}
            <div className="staff-flex-row m-wrap" style={{ gap: 10, marginBottom: 16 }}>
              <button
                type="button"
                className="staff-pill"
                onClick={() => setProjectFilter("all")}
                style={{
                  color: projectFilter === "all" ? "#6FDC95" : "#CFCAC4",
                  borderColor: projectFilter === "all" ? "#6FDC95" : "#2B2B2B",
                  background: projectFilter === "all" ? "rgba(111, 220, 149, 0.12)" : "transparent",
                  cursor: "pointer",
                }}
              >
                All {staffProjects.length}
              </button>

              <button
                type="button"
                className="staff-pill"
                onClick={() => setProjectFilter("active")}
                style={{
                  color: projectFilter === "active" ? "#9FE8B5" : "#8C877D",
                  borderColor: projectFilter === "active" ? "#9FE8B5" : "#2B2B2B",
                  background: projectFilter === "active" ? "rgba(159, 232, 181, 0.15)" : "transparent",
                  cursor: "pointer",
                }}
              >
                Active {staffProjects.filter((p: any) => p.status === "active").length}
              </button>

              <button
                type="button"
                className="staff-pill"
                onClick={() => setProjectFilter("on_hold")}
                style={{
                  color: projectFilter === "on_hold" ? "#CFCAC4" : "#8C877D",
                  borderColor: projectFilter === "on_hold" ? "#CFCAC4" : "#2B2B2B",
                  background: projectFilter === "on_hold" ? "rgba(207, 202, 196, 0.12)" : "transparent",
                  cursor: "pointer",
                }}
              >
                On hold {staffProjects.filter((p: any) => p.status === "on_hold").length}
              </button>
            </div>

            {/* Projects Cards Grid */}
            {filteredProjects.length === 0 ? (
              <div className="staff-card" style={{ padding: 48, textAlign: "center", color: "#8C877D" }}>
                No projects found for this team member.
              </div>
            ) : (
              <div className="staff-grid m-auto1" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: 20 }}>
                {filteredProjects.map((p: any) => (
                  <div key={p.id} className="staff-card" style={{ padding: "20px 22px" }}>
                    <div style={{ fontSize: 16, fontWeight: 700, color: "#F5F2EB", marginBottom: 4, display: "flex", alignItems: "center", gap: 8 }}>
                      {(() => {
                        const href = projectTasksHref(params.firmSlug, p.id);
                        return href ? (
                          <Link href={href} title={`Open ${p.name} tasks`} className="hover:underline" style={{ color: "#F5F2EB", textDecoration: "none" }}>
                            {p.name}
                          </Link>
                        ) : (
                          p.name
                        );
                      })()}
                      {projectStatsById.get(p.id)?.working && (
                        <span className="staff-pill" style={{ color: "#6FDC95", borderColor: "rgba(111,220,149,0.33)", background: "rgba(111,220,149,0.12)", padding: "2px 8px", fontSize: 10, minHeight: 22 }}>● Working now</span>
                      )}
                    </div>
                    <div style={{ fontSize: 12, color: "#8C877D", marginBottom: 16, textTransform: "capitalize" }}>
                      {p.role}
                    </div>

                    {/* Progress */}
                    <div className="staff-flex-row" style={{ gap: 10, marginBottom: 6 }}>
                      <div className="staff-bar-track" style={{ background: "#242424" }}>
                        <i style={{ width: `${p.progress ?? 0}%`, background: "#6FDC95" }} />
                      </div>
                      <span className="staff-mono" style={{ fontSize: 12, color: "#6FDC95" }}>{p.progress === null ? "—" : `${p.progress}%`}</span>
                    </div>

                    <div style={{ fontSize: 12, color: "#8C877D", marginBottom: 16 }}>
                      Stage: <span style={{ color: "#CFCAC4" }}>{p.currentStage ?? "—"}</span>
                    </div>

                    {/* Stats: tasks, time, and the meetings / site visits this person attended (held) or is invited to (scheduled). A kind whose
                        feature flag is off is not shown at all. */}
                    {(() => {
                      const st = projectStatsById.get(p.id);
                      const cell = (label: string, value: React.ReactNode, testId: string, title?: string) => (
                        <div data-testid={testId} title={title} style={{ minWidth: 0 }}>
                          <div className="staff-mono" style={{ fontSize: 15, fontWeight: 700, color: "#F5F2EB" }}>{value}</div>
                          <div className="staff-label-caps" style={{ color: "#8C877D" }}>{label}</div>
                        </div>
                      );
                      return (
                        <div className="staff-grid" style={{ gridTemplateColumns: "1fr 1fr", gap: 12, borderTop: "1px solid #2B2B2B", paddingTop: 14 }}>
                          {cell("Tasks (theirs / project)", st ? `${st.myTasks} / ${st.projectTasks}` : "—", "project-task-counts", "This person's tasks / all tasks on the project (cancelled and archived excluded)")}
                          {cell("Time on project", <span style={{ color: "#9FE8B5" }}>{st ? formatWorkSeconds(st.mySeconds) : "—"}</span>, "project-time")}
                          {st?.meetings && cell("Meetings", formatHeldScheduled(st.meetings), "project-meeting-counts", "Meetings this person attended (held) or is invited to (scheduled; overdue included). Cancelled are not counted.")}
                          {st?.siteVisits && cell("Site visits", formatHeldScheduled(st.siteVisits), "project-visit-counts", "Site visits this person attended (held) or is invited to (scheduled; overdue included). Cancelled are not counted.")}
                        </div>
                      );
                    })()}

                    {/* Next Deadline */}
                    {p.nextDeadline && (
                      <div style={{ marginTop: 14, fontSize: 12, display: "flex", alignItems: "center", gap: 8 }}>
                        <span
                          className="staff-pill"
                          style={{
                            color: "#FFC38A",
                            borderColor: "rgba(255,195,138,0.33)",
                            background: "rgba(255,195,138,0.12)",
                            padding: "2px 8px",
                            fontSize: 10,
                            minHeight: 24,
                          }}
                        >
                          Next
                        </span>
                        <span style={{ color: "#8C877D" }}>
                          {p.nextTaskTitle} · <span style={{ color: "#F5F2EB" }}>{p.nextDeadline}</span>
                        </span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ========================================================================= */}
        {/* SCREEN 5 · TAB: ATTENDANCE + LEAVE REQUEST                                */}
        {/* ========================================================================= */}
        {activeTab === "attendance" && (
          <div className="staff-grid m-stack" style={{ gridTemplateColumns: "1fr 380px", gap: 20, alignItems: "start" }}>
            {/* Left Column: Summary Tiles and Daily Records */}
            <div className="staff-grid" style={{ gap: 20, alignContent: "start" }}>
              {/* 4 Charcoal Gradient Summary Tiles */}
              <div className="staff-grid m-cols2" style={{ gridTemplateColumns: "repeat(4, 1fr)", gap: 14 }}>
                <div className="staff-tile">
                  <div className="staff-label-caps" style={{ color: "#CFCAC4" }}>Present</div>
                  <div className="staff-mono" style={{ fontSize: 26, fontWeight: 700, color: "#9FE8B5", marginTop: 6, lineHeight: 1 }}>
                    {stats.presentDays}
                  </div>
                </div>

                <div className="staff-tile">
                  <div className="staff-label-caps" style={{ color: "#CFCAC4" }}>Late</div>
                  <div className="staff-mono" style={{ fontSize: 26, fontWeight: 700, color: "#FFC38A", marginTop: 6, lineHeight: 1 }}>
                    {attendanceSessions.filter((a: any) => a.lateStatus === "late").length}
                  </div>
                </div>

                <div className="staff-tile">
                  <div className="staff-label-caps" style={{ color: "#CFCAC4" }}>Absent</div>
                  <div className="staff-mono" style={{ fontSize: 26, fontWeight: 700, color: "#FF9A8F", marginTop: 6, lineHeight: 1 }}>
                    {stats.totalLeaveDaysThisYear > 0 ? stats.totalLeaveDaysThisYear : 0}
                  </div>
                </div>

                <div className="staff-tile">
                  <div className="staff-label-caps" style={{ color: "#CFCAC4" }}>Leave balance</div>
                  <div className="staff-mono" style={{ fontSize: 26, fontWeight: 700, color: "#FFFFFF", marginTop: 6, lineHeight: 1 }}>
                    {stats.leaveBalance} <span style={{ fontSize: 13, fontWeight: 400, color: "#CFCAC4" }}>days</span>
                  </div>
                </div>
              </div>

              {/* Daily Attendance Records Table */}
              <div className="staff-card" style={{ overflow: "hidden" }}>
                <div
                  className="staff-attendance-scroll"
                  style={{
                    maxHeight: 480,
                    overflowY: "auto",
                    overflowX: "auto",
                  }}
                >
                  <div style={{ minWidth: 540 }}>
                    <div
                      className="staff-table-row staff-label-caps staff-attendance-header"
                      style={{
                        display: "grid",
                        gridTemplateColumns: "120px 130px 90px 90px 1fr",
                        borderTop: 0,
                        padding: "12px 20px",
                        color: "#8C877D",
                      }}
                    >
                      <div>Date</div>
                      <div>Status</div>
                      <div>In</div>
                      <div>Out</div>
                      <div style={{ textAlign: "right" }}>Hours</div>
                    </div>

                    {attendanceSessions.length === 0 ? (
                      <div style={{ padding: 40, textAlign: "center", color: "#8C877D" }}>
                        No attendance records recorded for this team member.
                      </div>
                    ) : (
                      attendanceSessions.map((s: any) => {
                        const inTime = s.checkInTime ? getTimeInTimezone(s.checkInTime, firmTimezone).formatted : "—";
                        const outTime = s.checkOutTime ? getTimeInTimezone(s.checkOutTime, firmTimezone).formatted : "—";
                        const isLate = s.lateStatus === "late";
                        const isWorking = s.status === "working";

                        const pillColor = isWorking || s.status === "checked_out"
                          ? (isLate ? "#FFC38A" : "#9FE8B5")
                          : "#FF9A8F";
                        const pillLabel = isWorking ? "Present" : isLate ? "Late" : "Present";

                        return (
                          <div
                            key={s.id}
                            className="staff-table-row"
                            style={{
                              display: "grid",
                              gridTemplateColumns: "120px 130px 90px 90px 1fr",
                              padding: "12px 20px",
                              borderTop: "1px solid #2B2B2B",
                            }}
                          >
                            <div className="staff-mono" style={{ fontSize: 12, color: "#F5F2EB" }}>
                              {format(parseISO(s.date), "EEE, MMM d")}
                            </div>
                            <div>
                              <span
                                className="staff-pill"
                                style={{
                                  color: pillColor,
                                  borderColor: `${pillColor}44`,
                                  background: `${pillColor}15`,
                                  fontSize: 11,
                                }}
                              >
                                ● {pillLabel}
                              </span>
                            </div>
                            <div className="staff-mono" style={{ fontSize: 12, color: "#CFCAC4" }}>
                              {inTime}
                            </div>
                            <div className="staff-mono" style={{ fontSize: 12, color: "#CFCAC4" }}>
                              {outTime}
                            </div>
                            <div className="staff-mono" style={{ fontSize: 12, textAlign: "right", color: isWorking && !s.checkOutTime ? "#6FDC95" : "#CFCAC4" }}>
                              {isWorking && !s.checkOutTime ? "in progress" : formatMinutes((s.effectiveWorkMinutes ?? s.totalWorkMinutes) || 0)}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Right Column: Request Leave and Leave History */}
            <div className="staff-grid" style={{ gap: 20, alignContent: "start" }}>
              {/* Request Leave Card (not for Admin: they decide leave, they do not request it) */}
              {!isAdmin && (
              <div className="staff-card" style={{ padding: "22px 24px" }}>
                <div className="staff-label-caps" style={{ marginBottom: 12, color: "#8C877D" }}>Request leave</div>
                <form onSubmit={handleLeaveSubmit}>
                  <div>
                    <label className="staff-label">Leave type</label>
                    <select
                      className="staff-input"
                      value={leaveType}
                      onChange={(e) => setLeaveType(e.target.value)}
                    >
                      <option value="Casual leave">Casual leave</option>
                      <option value="Annual leave">Annual leave</option>
                      <option value="Sick leave">Sick leave</option>
                      <option value="Unpaid leave">Unpaid leave</option>
                    </select>
                  </div>

                  <div className="staff-grid m-stack" style={{ gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                    <div>
                      <label className="staff-label">From</label>
                      <input
                        type="date"
                        required
                        className="staff-input"
                        value={leaveFrom}
                        onChange={(e) => setLeaveFrom(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="staff-label">To</label>
                      <input
                        type="date"
                        required
                        className="staff-input"
                        value={leaveTo}
                        onChange={(e) => setLeaveTo(e.target.value)}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="staff-label">Reason</label>
                    <input
                      className="staff-input"
                      placeholder="e.g. Family function or appointment"
                      value={leaveReason}
                      onChange={(e) => setLeaveReason(e.target.value)}
                    />
                  </div>

                  {/* Real-time Clash Check Alert */}
                  {clashesFound.length > 0 && (
                    <div
                      style={{
                        margin: "16px 0",
                        padding: "12px 14px",
                        borderRadius: 8,
                        background: "rgba(255, 195, 138, 0.12)",
                        border: "1px solid rgba(255, 195, 138, 0.33)",
                      }}
                    >
                      <div style={{ color: "#FFC38A", fontWeight: 600, fontSize: 13, display: "flex", alignItems: "center", gap: 6 }}>
                        <AlertCircle size={14} />
                        {clashesFound.length} schedule clash{clashesFound.length !== 1 ? "es" : ""} found
                      </div>
                      <div style={{ fontSize: 12, marginTop: 6, color: "#CFCAC4" }}>
                        {clashesFound.slice(0, 3).map((c: any) => (
                          <div key={c.id} style={{ marginTop: 2 }}>
                            {format(parseISO(c.dueDate), "MMM d")} · Task due: {c.title} ({c.project?.name || "Project"})
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="staff-flex-row" style={{ gap: 12, marginTop: 20 }}>
                    <button
                      type="submit"
                      disabled={submittingLeave}
                      className="staff-btn-primary"
                      style={{ flex: 1 }}
                    >
                      {submittingLeave ? "Submitting..." : "Submit request"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLeaveReason("");
                        setLeaveFrom(format(new Date(), "yyyy-MM-dd"));
                        setLeaveTo(format(new Date(), "yyyy-MM-dd"));
                      }}
                      className="staff-btn-secondary"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              </div>
              )}

              {/* Leave History Card */}
              <div className="staff-card" style={{ padding: "22px 24px" }}>
                <div className="staff-label-caps" style={{ marginBottom: 12, color: "#8C877D" }}>Leave history</div>
                {allLeaveRequests.length === 0 ? (
                  <div style={{ padding: "12px 0", fontSize: 13, color: "#8C877D" }}>
                    No leave requests recorded.
                  </div>
                ) : (
                  allLeaveRequests.map((l: any) => {
                    const statusPillColor =
                      l.status === "approved" ? "#9FE8B5"
                      : l.status === "pending" ? "#FFC38A"
                      : "#FF9A8F";

                    return (
                      <div key={l.id} className="staff-log-item" style={{ borderTop: "1px solid #2B2B2B" }}>
                        <span className="staff-mono" style={{ width: 92, fontSize: 12, color: "#8C877D" }}>
                          {format(parseISO(l.startDate), "MMM d")}–{format(parseISO(l.endDate), "d")}
                        </span>
                        <b style={{ flex: 1, textTransform: "capitalize", color: "#F5F2EB" }}>{l.type} leave</b>
                        <span
                          className="staff-pill"
                          style={{
                            color: statusPillColor,
                            borderColor: `${statusPillColor}44`,
                            background: `${statusPillColor}15`,
                            textTransform: "capitalize",
                            fontSize: 11,
                            minHeight: 28,
                            padding: "2px 10px",
                          }}
                        >
                          {statusLabel(l.status)}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 5: CREDENTIALS & ACCESS CONTROL (Admin only)                           */}
        {/* ========================================================================= */}
        {activeTab === "credentials" && isAdmin && (
          <div className="staff-grid m-stack" style={{ gridTemplateColumns: "1.4fr 1fr", gap: 20 }}>
            {/* Credentials Editor Form */}
            <div className="staff-card" style={{ padding: "26px 28px" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20, flexWrap: "wrap", gap: 12 }}>
                <div>
                  <h3 style={{ fontSize: 18, fontWeight: 600, color: "#F5F2EB", margin: "0 0 4px" }}>
                    Staff Credentials &amp; Access Control
                  </h3>
                  <p style={{ margin: 0, fontSize: 13, color: "#8C877D" }}>
                    Manage login email, password, system role, and access permissions.
                  </p>
                </div>
                <span
                  className="staff-pill"
                  style={{
                    color: credStatus === "active" ? "#6FDC95" : "#FF6B5E",
                    borderColor: credStatus === "active" ? "#2F7556" : "#5A2A14",
                    background: credStatus === "active" ? "#16241C" : "#241410",
                    fontSize: 11,
                  }}
                >
                  ● {credStatus === "active" ? "Active Account" : "Deactivated"}
                </span>
              </div>

              <form onSubmit={handleSaveCredentials}>
                {/* Section: Basic Profile */}
                <div style={{ marginBottom: 24 }}>
                  <div className="staff-label-caps" style={{ color: "#6FDC95", marginBottom: 12 }}>
                    Profile Information
                  </div>
                  <div className="staff-grid m-stack" style={{ gridTemplateColumns: "1fr 1fr", gap: 14 }}>
                    <div>
                      <label className="staff-label">Full Name *</label>
                      <input
                        type="text"
                        required
                        className="staff-input"
                        value={credName}
                        onChange={(e) => setCredName(e.target.value)}
                        placeholder="e.g. Aziz Khan"
                      />
                    </div>
                    <div>
                      <label className="staff-label">Job Title / Designation</label>
                      <input
                        type="text"
                        className="staff-input"
                        value={credDesignation}
                        onChange={(e) => setCredDesignation(e.target.value)}
                        placeholder="e.g. Senior Architect"
                      />
                    </div>
                  </div>

                  <div className="staff-grid m-stack" style={{ gridTemplateColumns: "1fr 1fr", gap: 14, marginTop: 8 }}>
                    <div>
                      <label className="staff-label">Phone Number</label>
                      <input
                        type="tel"
                        className="staff-input"
                        value={credPhone}
                        onChange={(e) => setCredPhone(e.target.value)}
                        placeholder="e.g. +91 9876543210"
                      />
                    </div>
                    <div>
                      <label className="staff-label">Hourly Cost Rate (₹/hr)</label>
                      <input
                        type="number"
                        min="0"
                        step="50"
                        className="staff-input staff-mono"
                        value={credCostRate}
                        onChange={(e) => setCredCostRate(e.target.value)}
                        placeholder="e.g. 500"
                      />
                    </div>
                  </div>
                </div>

                {/* Section: Login Credentials */}
                <div style={{ marginBottom: 24, paddingTop: 18, borderTop: "1px solid #232323" }}>
                  <div className="staff-label-caps" style={{ color: "#6FDC95", marginBottom: 12 }}>
                    Authentication &amp; Credentials
                  </div>
                  <div>
                    <label className="staff-label">Portal Login Email *</label>
                    <input
                      type="email"
                      required
                      className="staff-input"
                      value={credEmail}
                      onChange={(e) => setCredEmail(e.target.value)}
                      placeholder="e.g. staff@firm.com"
                    />
                    <span style={{ fontSize: 11, color: "#8C877D", display: "block", marginTop: 4 }}>
                      Used as the username to log into ARCH OS.
                    </span>
                  </div>

                  <div style={{ marginTop: 14 }}>
                    <label className="staff-label">
                      Reset Password
                      <span style={{ fontWeight: 400, color: "#8C877D", marginLeft: 6 }}>
                        (Leave blank to keep existing password)
                      </span>
                    </label>
                    <div style={{ position: "relative" }}>
                      <input
                        type={showPassword ? "text" : "password"}
                        className="staff-input staff-mono"
                        value={credPassword}
                        onChange={(e) => setCredPassword(e.target.value)}
                        placeholder={`Enter at least ${MIN_PASSWORD_LENGTH} characters`}
                        style={{ paddingRight: 40 }}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        style={{
                          position: "absolute",
                          right: 10,
                          top: "50%",
                          transform: "translateY(-50%)",
                          background: "none",
                          border: 0,
                          color: "#8C877D",
                          cursor: "pointer",
                          display: "grid",
                          placeItems: "center",
                        }}
                      >
                        {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Section: Role & Permissions */}
                <div style={{ marginBottom: 24, paddingTop: 18, borderTop: "1px solid #232323" }}>
                  <div className="staff-label-caps" style={{ color: "#6FDC95", marginBottom: 12 }}>
                    Role &amp; Permissions
                  </div>
                  <div>
                    <label className="staff-label">System Role *</label>
                    <select
                      className="staff-input"
                      value={credRole}
                      onChange={(e) => setCredRole(e.target.value)}
                    >
                      <option value="staff">Staff — Tasks, attendance timers, site logs</option>
                      <option value="team_lead">Team Lead — Project stages, task approvals, team supervision</option>
                      <option value="accounts">Accounts — Financial defaults, billing, contractor payouts</option>
                      <option value="admin">Admin — Full firm-wide configuration &amp; access control</option>
                    </select>
                  </div>

                  <div style={{ marginTop: 16 }}>
                    <label className="staff-label">Account Status</label>
                    <select
                      className="staff-input"
                      value={credStatus}
                      onChange={(e) => setCredStatus(e.target.value)}
                    >
                      <option value="active">Active — Permitted to log in and track time</option>
                      <option value="discontinued">Deactivated / Suspended — Revoke portal login access</option>
                    </select>
                  </div>
                </div>

                {/* Submit actions */}
                <div className="staff-flex-row" style={{ gap: 12, marginTop: 28, paddingTop: 20, borderTop: "1px solid #232323" }}>
                  <button
                    type="submit"
                    disabled={savingCredentials}
                    className="staff-btn-primary"
                    style={{ minWidth: 160 }}
                  >
                    {savingCredentials ? "Saving..." : "Save Credentials"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (staffUser) {
                        setCredName(staffUser.name || "");
                        setCredEmail(staffUser.email || "");
                        setCredRole(staffUser.role || "staff");
                        setCredDesignation(staffUser.designation || "");
                        setCredPhone(staffUser.phone || "");
                        setCredCostRate(staffUser.costRatePerHour ?? "");
                        setCredStatus(staffUser.status || "active");
                        setCredPassword("");
                      }
                    }}
                    className="staff-btn-secondary"
                  >
                    Reset
                  </button>
                </div>
              </form>
            </div>

            {/* Right Helper Guide */}
            <div className="staff-grid" style={{ gap: 20, alignContent: "start" }}>
              <div className="staff-card" style={{ padding: "22px 24px" }}>
                <div className="staff-label-caps" style={{ color: "#8C877D", marginBottom: 14 }}>
                  Security &amp; Audit Notice
                </div>
                <div style={{ fontSize: 13, color: "#CFCAC4", lineHeight: 1.6 }}>
                  <p style={{ margin: "0 0 12px" }}>
                    • <b>Email updates:</b> Changes take effect immediately. The team member will use the updated email address for their next login.
                  </p>
                  <p style={{ margin: "0 0 12px" }}>
                    • <b>Password changes:</b> Password updates are securely hashed with bcrypt. ARCH OS never stores plain-text passwords.
                  </p>
                  <p style={{ margin: "0 0 12px" }}>
                    • <b>Account deactivation:</b> Suspending an account prevents login without erasing historical attendance records, timesheets, or project audits.
                  </p>
                  <p style={{ margin: 0 }}>
                    • <b>Audit Trail:</b> All credential edits are recorded with administrative timestamps.
                  </p>
                </div>
              </div>

              {/* Danger zone — deliberately tucked away here and two clicks deep */}
              {!isInactive && (
                <div
                  className="staff-card"
                  style={{ padding: "22px 24px", borderColor: "rgba(255, 107, 94, 0.25)", background: "rgba(255, 107, 94, 0.03)" }}
                >
                  <div className="staff-label-caps" style={{ color: "#FF9A8F", marginBottom: 10 }}>
                    Danger zone
                  </div>
                  <p style={{ margin: "0 0 14px", fontSize: 13, color: "#CFCAC4", lineHeight: 1.6 }}>
                    Deactivating {staffUser?.name || "this team member"} signs them out immediately and stops new project
                    assignments. Attendance, timesheets and project history are kept, and you can reactivate the account later.
                  </p>
                  {staffId === currentUser?.id ? (
                    <p style={{ margin: 0, fontSize: 12, color: "#8C877D" }}>You can&apos;t deactivate your own account.</p>
                  ) : !confirmingDeactivate ? (
                    <button
                      type="button"
                      onClick={() => setConfirmingDeactivate(true)}
                      className="staff-btn-secondary"
                      style={{ borderColor: "rgba(255, 154, 143, 0.35)", color: "#FF9A8F", background: "rgba(255, 154, 143, 0.08)" }}
                    >
                      Deactivate account…
                    </button>
                  ) : (
                    <div role="alertdialog" aria-label="Confirm deactivation" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                      <span style={{ fontSize: 13, color: "#F5F2EB", fontWeight: 600 }}>
                        Deactivate {staffUser?.name}?
                      </span>
                      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                        <button
                          type="button"
                          autoFocus
                          onClick={() => setConfirmingDeactivate(false)}
                          className="staff-btn-secondary"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={handleQuickDeactivate}
                          disabled={updateStaffMutation.isPending}
                          className="staff-btn-secondary"
                          style={{ borderColor: "rgba(255, 107, 94, 0.5)", color: "#FF9A8F", background: "rgba(255, 107, 94, 0.14)", fontWeight: 600 }}
                        >
                          {updateStaffMutation.isPending ? "Deactivating…" : "Yes, deactivate"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Modal: Edit Credentials Dialog */}
        {showEditModal && isAdmin && (
          <div className="m-dialog"
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(0, 0, 0, 0.8)",
              backdropFilter: "blur(4px)",
              zIndex: 100,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 16,
            }}
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowEditModal(false);
            }}
          >
            <div
              className="staff-card"
              style={{
                width: "100%",
                maxWidth: 580,
                maxHeight: "90vh",
                overflowY: "auto",
                padding: "24px 28px",
                background: "#141414",
                border: "1px solid #2B2B2B",
                boxShadow: "0 24px 48px rgba(0,0,0,0.8)",
                position: "relative",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <div
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 8,
                      background: "rgba(111, 220, 149, 0.12)",
                      color: "#6FDC95",
                      display: "grid",
                      placeItems: "center",
                    }}
                  >
                    <KeyRound size={18} />
                  </div>
                  <div>
                    <h3 style={{ margin: 0, fontSize: 18, fontWeight: 600, color: "#FFFFFF" }}>
                      Edit Staff Credentials
                    </h3>
                    <p style={{ margin: "2px 0 0", fontSize: 12, color: "#8C877D" }}>
                      {staffUser.name} · {staffUser.email}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowEditModal(false)}
                  style={{
                    background: "transparent",
                    border: 0,
                    color: "#8C877D",
                    cursor: "pointer",
                    padding: 4,
                    display: "grid",
                    placeItems: "center",
                  }}
                >
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={handleSaveCredentials}>
                {/* Profile fields */}
                <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                  <div>
                    <label className="staff-label">Full Name *</label>
                    <input
                      type="text"
                      required
                      className="staff-input"
                      value={credName}
                      onChange={(e) => setCredName(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="staff-label">Designation</label>
                    <input
                      type="text"
                      className="staff-input"
                      value={credDesignation}
                      onChange={(e) => setCredDesignation(e.target.value)}
                      placeholder="e.g. Senior Architect"
                    />
                  </div>
                </div>

                {/* Login Email */}
                <div style={{ marginTop: 12 }}>
                  <label className="staff-label">Login Email *</label>
                  <input
                    type="email"
                    required
                    className="staff-input"
                    value={credEmail}
                    onChange={(e) => setCredEmail(e.target.value)}
                  />
                </div>

                {/* New Password */}
                <div style={{ marginTop: 12 }}>
                  <label className="staff-label">
                    Reset Password
                    <span style={{ fontWeight: 400, color: "#8C877D", marginLeft: 6 }}>
                      (Leave blank to keep existing password)
                    </span>
                  </label>
                  <div style={{ position: "relative" }}>
                    <input
                      type={showPassword ? "text" : "password"}
                      className="staff-input staff-mono"
                      value={credPassword}
                      onChange={(e) => setCredPassword(e.target.value)}
                      placeholder={`Enter at least ${MIN_PASSWORD_LENGTH} characters`}
                      style={{ paddingRight: 40 }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      style={{
                        position: "absolute",
                        right: 10,
                        top: "50%",
                        transform: "translateY(-50%)",
                        background: "none",
                        border: 0,
                        color: "#8C877D",
                        cursor: "pointer",
                        display: "grid",
                        placeItems: "center",
                      }}
                    >
                      {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>

                {/* Role & Status */}
                <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginTop: 12 }}>
                  <div>
                    <label className="staff-label">System Role *</label>
                    <select
                      className="staff-input"
                      value={credRole}
                      onChange={(e) => setCredRole(e.target.value)}
                    >
                      <option value="staff">Team</option>
                      <option value="team_lead">Team Lead</option>
                      <option value="accounts">Accounts</option>
                      <option value="admin">Admin</option>
                    </select>
                  </div>
                  <div>
                    <label className="staff-label">Account Status</label>
                    <select
                      className="staff-input"
                      value={credStatus}
                      onChange={(e) => setCredStatus(e.target.value)}
                    >
                      <option value="active">Active</option>
                      <option value="discontinued">Deactivated</option>
                    </select>
                  </div>
                </div>

                {/* Phone & Hourly Rate */}
                <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginTop: 12 }}>
                  <div>
                    <label className="staff-label">Phone Number</label>
                    <input
                      type="tel"
                      className="staff-input"
                      value={credPhone}
                      onChange={(e) => setCredPhone(e.target.value)}
                      placeholder="+91 ..."
                    />
                  </div>
                  <div>
                    <label className="staff-label">Cost Rate (₹/hr)</label>
                    <input
                      type="number"
                      min="0"
                      step="50"
                      className="staff-input staff-mono"
                      value={credCostRate}
                      onChange={(e) => setCredCostRate(e.target.value)}
                      placeholder="e.g. 500"
                    />
                  </div>
                </div>

                {/* Modal Buttons */}
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 24, paddingTop: 16, borderTop: "1px solid #232323" }}>
                  <button
                    type="button"
                    onClick={() => setShowEditModal(false)}
                    className="staff-btn-secondary"
                    style={{ minHeight: 40 }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingCredentials}
                    className="staff-btn-primary"
                    style={{ minHeight: 40, minWidth: 140 }}
                  >
                    {savingCredentials ? "Saving..." : "Save Changes"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
