"use client";
import { statusLabel } from "@/lib/status-label";

import { useActiveTabInView } from "@/hooks/useActiveTabInView";
import { useState, useMemo, useEffect } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useAuthStore } from "@/lib/store/auth.store";
import { useStaff, useStaffProfile } from "@/hooks/useStaff";
import { AttendanceCorrectionReviewPanel } from "@/components/attendance/AttendanceCorrectionReviewPanel";
import { AttendanceCorrectionRequestPanel } from "@/components/attendance/AttendanceCorrectionRequestPanel";
import {
  useWeeklyAttendance,
  useMyAttendance,
  useAttendanceHistory,
  useTaskTimeBreakdown,
  useCheckoutPreview,
  useMissedCheckouts,
  useSweepMissedCheckouts,
  useAttendanceMutations,
} from "@/hooks/useAttendance";
import { useLeaveRequests, useLeaveMutations } from "@/hooks/useLeave";
import { useProjects, useStaffWorkTime } from "@/hooks/useProjects";
import { useTasks } from "@/hooks/useTasks";
import { toast } from "@/lib/store/toast.store";
import {
  format,
  parseISO,
  startOfMonth,
  endOfMonth,
  eachDayOfInterval,
  isSameDay,
} from "date-fns";
import {
  LogIn,
  Coffee,
  Play,
  LogOut,
  ArrowRightLeft,
  Clock,
  CheckCircle2,
  Calendar,
  AlertCircle,
  Plus,
  X,
  Search,
  Filter,
} from "lucide-react";
import { getTimeInTimezone } from "@/lib/timezone";
import { describeLate } from "@/hooks/useStaffWorkspace";
import { formatSeconds } from "@/lib/attendance-timer";
import { ElapsedTimer, ActiveWorkTimer } from "@/components/attendance/AttendanceTimers";

type TabKey = "daily" | "weekly" | "leave" | "my" | "missed";

function formatMinutes(mins: number) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export default function AttendancePage() {
  const router = useRouter();
  const params = useParams<{ firmSlug: string }>();
  const searchParams = useSearchParams();
  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const firmId = firm?.id || "";
  const userId = user?.id || "";

  const isAdmin = user?.role === "admin";
  const isTeamLead = user?.role === "team_lead";
  const isPrivileged = isAdmin || isTeamLead;

  // Tab state
  const rawTab = searchParams.get("tab");
  const initialTab: TabKey =
    rawTab === "leave"
      ? "leave"
      : rawTab === "weekly"
      ? "weekly"
      : rawTab === "my"
      ? "my"
      : rawTab === "attendance" || rawTab === "daily"
      ? "daily"
      : isPrivileged
      ? "daily"
      : "my";

  const [activeTab, setActiveTab] = useState<TabKey>(initialTab);
  const tabStripRef = useActiveTabInView<HTMLDivElement>(activeTab);

  const switchTab = (tab: TabKey) => {
    setActiveTab(tab);
    router.replace(`/${params.firmSlug}/attendance?tab=${tab}`, { scroll: false });
  };

  // ── Queries ──
  const { data: staffList = [], isLoading: staffLoading } = useStaff(firmId);
  // "Working on" (project derived from the running task timer). Team Lead-scoped server-side: a Team Lead only sees work on
  // projects they lead or belong to, so this is NOT read from the firm-wide attendance row's currentTaskId.
  const { data: workTimeData } = useStaffWorkTime(firmId, isPrivileged);
  // Weekly roster and personal history are only rendered in their own tabs, so fetch them when that tab
  // opens rather than on every attendance page load (perf audit F-07).
  const { data: weeklyData = [], isLoading: weeklyLoading } = useWeeklyAttendance(firmId, { enabled: activeTab === "weekly" && isPrivileged });
  const { data: leaveRequests = [], isLoading: leaveLoading } = useLeaveRequests(firmId);
  const { data: session, isLoading: sessionLoading } = useMyAttendance(firmId, userId);
  const { data: history = [], isLoading: historyLoading } = useAttendanceHistory(firmId, userId, { enabled: activeTab === "my" });
  const { data: taskBreakdown = [] } = useTaskTimeBreakdown(session?.id || "");
  const { data: projects = [] } = useProjects(firmId);
  const { data: tasks = [] } = useTasks(firmId);

  // ── Mutations ──
  const leaveMutations = useLeaveMutations(firmId);
  const attMuts = useAttendanceMutations(firmId, userId);

  // ── Daily Tab State ──
  const [attendanceFilter, setAttendanceFilter] = useState<"all" | "late" | "on_leave" | "absent">("all");
  const [staffSearch, setStaffSearch] = useState("");

  // ── Personal Clock-In State ──
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [selectedTaskId, setSelectedTaskId] = useState<string>("");
  const [switching, setSwitching] = useState(false);
  const [switchProjectId, setSwitchProjectId] = useState<string>("");
  const [switchTaskId, setSwitchTaskId] = useState<string>("");
  const [submittingAtt, setSubmittingAtt] = useState(false);

  // ── Modals & Multi-Interval State ──
  const [showReplacementModal, setShowReplacementModal] = useState(false);
  const [replacementProjectId, setReplacementProjectId] = useState<string>("");
  const [replacementTaskId, setReplacementTaskId] = useState<string>("");

  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [checkoutNote, setCheckoutNote] = useState("");
  const [checkoutType, setCheckoutType] = useState<"interim" | "final">("final");

  // Admin Missed Checkout state
  const { data: missedCheckouts = [] } = useMissedCheckouts(firmId, isPrivileged);
  useSweepMissedCheckouts(firmId, isPrivileged);
  const [selectedMissedSession, setSelectedMissedSession] = useState<any>(null);
  const [resolutionType, setResolutionType] = useState<"OFFICE_HOURS" | "LAST_ACTIVITY" | "CUSTOM">("OFFICE_HOURS");
  const [customCheckoutTime, setCustomCheckoutTime] = useState("");
  const [resolutionNote, setResolutionNote] = useState("");

  const { data: previewData, isLoading: previewLoading } = useCheckoutPreview(
    session?.id || "",
    showCheckoutModal
  );
  const [leaveFilter, setLeaveFilter] = useState<"pending" | "approved" | "rejected" | "all">("pending");
  const [selectedLeaveId, setSelectedLeaveId] = useState<string | null>(null);
  const [showRejectModal, setShowRejectModal] = useState<{ id: string; name: string } | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [showCreateLeaveModal, setShowCreateLeaveModal] = useState(false);
  const [createLeaveForm, setCreateLeaveForm] = useState({
    type: "annual",
    startDate: format(new Date(), "yyyy-MM-dd"),
    endDate: format(new Date(), "yyyy-MM-dd"),
    reason: "",
  });
  const [actionLoading, setActionLoading] = useState(false);

  // ── Dates and Times ──
  const todayStr = useMemo(() => format(new Date(), "yyyy-MM-dd"), []);
  const todayDateFormatted = useMemo(() => format(new Date(), "EEEE, d MMMM yyyy"), []);

  // Firm attendance policy defaults
  const firmPolicy = staffList[0]?.firmPolicy || (firm as any);
  const firmTimezone = firmPolicy?.timezone || (firm as any)?.timezone || "Asia/Kolkata";
  const firmOfficeStartTime = firmPolicy?.officeStartTime || (firm as any)?.officeStartTime || "09:15";
  const firmWorkweekDays: number[] = firmPolicy?.workweekDays || (firm as any)?.workweekDays || [1, 2, 3, 4, 5];

  // Classify each team member's attendance today
  const classifiedStaff = useMemo(() => {
    return staffList.map((s: any) => {
      const sess = s.attendanceSessions?.[0];
      const hasApprovedLeave = Boolean(
        s.todayApprovedLeave ||
        (s.leaveRequests &&
          s.leaveRequests.some(
            (l: any) => l.status === "approved" && l.startDate <= todayStr && l.endDate >= todayStr
          ))
      );

      let status: "present" | "late" | "on_leave" | "absent" = "absent";
      let inTime = "—";
      let outTime = "—";
      let hoursWorked = "—";

      if (hasApprovedLeave) {
        status = "on_leave";
      } else if (sess && sess.checkInTime) {
        const checkInInfo = getTimeInTimezone(sess.checkInTime, firmTimezone);
        inTime = checkInInfo.formatted;

        // Lateness is the value stored at the first check-in of the day (start time + grace + working-day / leave rules
        // applied then). Rows recorded before that existed carry none: no late flag, never guessed.
        status = sess.lateStatus === "late" ? "late" : "present";

        if (sess.checkOutTime) {
          outTime = getTimeInTimezone(sess.checkOutTime, firmTimezone).formatted;
          const mins = (sess.effectiveWorkMinutes ?? sess.totalWorkMinutes) || 0;
          hoursWorked = formatMinutes(mins);
        } else {
          hoursWorked = "Active";
        }
      }

      return {
        ...s,
        derivedStatus: status,
        inTime,
        outTime,
        hoursWorked,
        session: sess,
        lateNote: describeLate(sess?.lateStatus ? { status: sess.lateStatus, minutes: sess.lateMinutes ?? 0, reason: sess.lateReason ?? null } : null),
      };
    });
  }, [staffList, todayStr, firmTimezone]);

  // Derived counts
  const totalStaffCount = staffList.length;
  const presentCount = classifiedStaff.filter((s: any) => s.derivedStatus === "present").length;
  const lateCount = classifiedStaff.filter((s: any) => s.derivedStatus === "late").length;
  const onLeaveCount = classifiedStaff.filter((s: any) => s.derivedStatus === "on_leave").length;
  const absentCount = classifiedStaff.filter((s: any) => s.derivedStatus === "absent").length;

  const filteredAttendanceStaff = useMemo(() => {
    return classifiedStaff.filter((s: any) => {
      const matchFilter = attendanceFilter === "all" || s.derivedStatus === attendanceFilter;
      const matchSearch =
        s.name.toLowerCase().includes(staffSearch.toLowerCase()) ||
        (s.designation ?? "").toLowerCase().includes(staffSearch.toLowerCase());
      return matchFilter && matchSearch;
    });
  }, [classifiedStaff, attendanceFilter, staffSearch]);

  // Leave derivations
  const pendingLeaveRequests = useMemo(() => {
    return leaveRequests.filter((r: any) => r.status === "pending");
  }, [leaveRequests]);

  const filteredLeaves = useMemo(() => {
    if (leaveFilter === "all") return leaveRequests;
    return leaveRequests.filter((r: any) => r.status === leaveFilter);
  }, [leaveRequests, leaveFilter]);

  const activeSelectedLeave = useMemo(() => {
    if (selectedLeaveId) {
      const found = leaveRequests.find((r: any) => r.id === selectedLeaveId);
      if (found) return found;
    }
    return pendingLeaveRequests[0] || leaveRequests[0] || null;
  }, [leaveRequests, pendingLeaveRequests, selectedLeaveId]);

  // Clash Strip Days
  const clashStripDays = useMemo(() => {
    if (!activeSelectedLeave?.startDate || !activeSelectedLeave?.endDate) return [];
    try {
      const start = parseISO(activeSelectedLeave.startDate);
      const end = parseISO(activeSelectedLeave.endDate);
      if (isNaN(start.getTime()) || isNaN(end.getTime()) || start > end) return [];
      const interval = eachDayOfInterval({ start, end });
      return interval.map((d) => {
        const dateStr = format(d, "yyyy-MM-dd");
        const weekday = format(d, "EEE");
        const dayNum = format(d, "dd");
        const dayClashes = (activeSelectedLeave.submissionClashes || []).filter((c: any) => {
          if (!c.dueDate) return false;
          return c.dueDate.startsWith(dateStr) || isSameDay(parseISO(c.dueDate), d);
        });
        return {
          dateStr,
          weekday,
          dayNum,
          hasSubmissionClash: dayClashes.length > 0,
          clashes: dayClashes,
        };
      });
    } catch {
      return [];
    }
  }, [activeSelectedLeave]);

  // Tasks assigned to logged in user for project
  const tasksForProject = (pid: string) =>
    tasks.filter(
      (t: any) =>
        t.projectId === pid &&
        // Own tasks only, for admins too: check-in / switch start the caller's OWN timer (no start-on-behalf, server-enforced).
        t.assigneeId === userId &&
        ["assigned", "active", "revision_requested", "todo", "in_progress"].includes(t.status)
    );

  // ── Actions ──
  const handleCheckIn = async () => {
    if (!selectedProjectId || !selectedTaskId) {
      toast("Please select a project and task to check in", "error");
      return;
    }
    setSubmittingAtt(true);
    try {
      await attMuts.checkIn.mutateAsync({
        projectId: selectedProjectId,
        taskId: selectedTaskId,
      });
      toast("Checked in! Have a productive session", "success");
    } catch (e: any) {
      toast(e.message || "Failed to check in", "error");
    } finally {
      setSubmittingAtt(false);
    }
  };

  const handleSwitchTask = async () => {
    if (!switchProjectId || !switchTaskId) {
      toast("Please select a project and task to switch to", "error");
      return;
    }
    setSubmittingAtt(true);
    try {
      await attMuts.switchTask.mutateAsync({
        projectId: switchProjectId,
        taskId: switchTaskId,
      });
      toast("Task switched successfully", "success");
      setSwitching(false);
      setSwitchProjectId("");
      setSwitchTaskId("");
    } catch (e: any) {
      toast(e.message || "Failed to switch task", "error");
    } finally {
      setSubmittingAtt(false);
    }
  };

  const handleTakeBreak = async () => {
    if (!session?.id) return;
    try {
      await attMuts.startBreak.mutateAsync({ sessionId: session.id, type: "short" });
      toast("Break started", "warning");
    } catch (e: any) {
      toast(e.message || "Failed to start break", "error");
    }
  };

  const handleResumeWork = async () => {
    if (!session?.id) return;
    try {
      await attMuts.endBreak.mutateAsync({ sessionId: session.id });
      toast("Resumed work", "success");
    } catch (e: any) {
      if (e.code === "TASK_NO_LONGER_ELIGIBLE" || e.message?.includes("TASK_NO_LONGER_ELIGIBLE") || e.message?.includes("no longer eligible")) {
        toast("Previous task is no longer eligible. Please select a replacement task.", "warning");
        setShowReplacementModal(true);
      } else {
        toast(e.message || "Failed to resume work", "error");
      }
    }
  };

  const handleConfirmReplacementResume = async () => {
    if (!session?.id || !replacementTaskId || !replacementProjectId) {
      toast("Please select an authorized replacement project and task", "error");
      return;
    }
    setSubmittingAtt(true);
    try {
      await attMuts.endBreak.mutateAsync({
        sessionId: session.id,
        replacementTaskId,
        replacementProjectId,
      });
      toast("Resumed work with replacement task!", "success");
      setShowReplacementModal(false);
      setReplacementProjectId("");
      setReplacementTaskId("");
    } catch (e: any) {
      toast(e.message || "Failed to resume work with replacement task", "error");
    } finally {
      setSubmittingAtt(false);
    }
  };

  const handleInterimDeparture = async () => {
    if (!session?.id) return;
    setSubmittingAtt(true);
    try {
      await attMuts.interimDeparture.mutateAsync({
        sessionId: session.id,
        note: checkoutNote.trim() || "Interim shift departure",
      });
      toast("Interim departure recorded. Day remains open for return.", "default");
      setShowCheckoutModal(false);
      setCheckoutNote("");
    } catch (e: any) {
      toast(e.message || "Failed to record interim departure", "error");
    } finally {
      setSubmittingAtt(false);
    }
  };

  const handleConfirmFinalCheckout = async () => {
    if (!session?.id) return;
    setSubmittingAtt(true);
    try {
      await attMuts.checkOut.mutateAsync({
        sessionId: session.id,
        note: checkoutNote.trim() || undefined,
      });
      toast("Daily checkout confirmed! Great job today.", "success");
      setShowCheckoutModal(false);
      setCheckoutNote("");
    } catch (e: any) {
      toast(e.message || "Failed to complete checkout", "error");
    } finally {
      setSubmittingAtt(false);
    }
  };

  const handleResolveMissedCheckout = async () => {
    if (!selectedMissedSession) return;
    if (resolutionNote.replace(/\s/g, "").length < 10) {
      toast("Resolution note must contain at least 10 non-whitespace characters", "error");
      return;
    }
    if (resolutionType === "CUSTOM" && !customCheckoutTime) {
      toast("Please provide custom checkout timestamp", "error");
      return;
    }

    setSubmittingAtt(true);
    try {
      await attMuts.resolveMissedCheckout.mutateAsync({
        sessionId: selectedMissedSession.id,
        resolutionType,
        customCheckoutTime: customCheckoutTime || undefined,
        resolutionNote: resolutionNote.trim(),
      });
      toast("Missed checkout resolved successfully", "success");
      setSelectedMissedSession(null);
      setResolutionNote("");
      setCustomCheckoutTime("");
    } catch (e: any) {
      toast(e.message || "Failed to resolve missed checkout", "error");
    } finally {
      setSubmittingAtt(false);
    }
  };

  const handleApproveLeave = async (id: string) => {
    try {
      await leaveMutations.approveLeave.mutateAsync({ id });
      toast("Leave request approved", "success");
    } catch (err: any) {
      toast(err.message || "Failed to approve leave", "error");
    }
  };

  const handleConfirmReject = async () => {
    if (!showRejectModal) return;
    if (!rejectReason.trim()) {
      toast("Rejection reason is required", "error");
      return;
    }
    try {
      await leaveMutations.rejectLeave.mutateAsync({
        id: showRejectModal.id,
        note: rejectReason.trim(),
      });
      toast("Leave request rejected", "warning");
      setShowRejectModal(null);
      setRejectReason("");
    } catch (err: any) {
      toast(err.message || "Failed to reject leave", "error");
    }
  };

  const handleCreateLeaveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createLeaveForm.startDate || !createLeaveForm.endDate) {
      toast("Please specify start and end dates", "error");
      return;
    }
    setActionLoading(true);
    try {
      await leaveMutations.createLeave.mutateAsync(createLeaveForm);
      toast("Leave request submitted successfully", "success");
      setShowCreateLeaveModal(false);
      setCreateLeaveForm({
        type: "annual",
        startDate: format(new Date(), "yyyy-MM-dd"),
        endDate: format(new Date(), "yyyy-MM-dd"),
        reason: "",
      });
    } catch (err: any) {
      toast(err.message || "Failed to submit leave request", "error");
    } finally {
      setActionLoading(false);
    }
  };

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
        }}
      >
        {/* Page Header */}
        <div style={{ marginBottom: 24 }}>
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", flexWrap: "wrap", gap: 16 }}>
            <div>
              <h1 style={{ fontSize: 26, fontWeight: 500, color: "#FFFFFF", margin: "0 0 4px", letterSpacing: "-0.01em" }}>
                Attendance
              </h1>
              <p style={{ margin: 0, color: "#CFCAC4", fontSize: 13, fontWeight: 400 }}>
                Firm presence · daily timekeeping · leave management · {todayDateFormatted}
              </p>
            </div>

            {/* Admin does not request leave (they decide it: firm-wide approval authority), so no Request Leave button for them. */}
            {!isAdmin && (
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <button
                  type="button"
                  onClick={() => setShowCreateLeaveModal(true)}
                  className="b"
                  style={{
                    gap: 8,
                    background: "#2F7556",
                    color: "#FFFFFF",
                    fontWeight: 600,
                    minHeight: 44,
                    padding: "0 20px",
                  }}
                >
                  <Plus size={16} /> Request Leave
                </button>
              </div>
            )}
          </div>

          {/* Tab Navigation */}
          <div
            ref={tabStripRef}
            className="m-scroll"
            style={{
              display: "flex",
              gap: 20,
              borderBottom: "1px solid rgba(255, 255, 255, 0.08)",
              marginTop: 20,
              overflowX: "auto",
            }}
          >
            {isPrivileged && (
              <button
                type="button"
                data-active={activeTab === "daily"}
              onClick={() => switchTab("daily")}
                style={{
                  border: "none",
                  background: "none",
                  color: activeTab === "daily" ? "#FFFFFF" : "#8A8580",
                  fontSize: 14,
                  fontWeight: 500,
                  minHeight: 44,
                  padding: "0 4px",
                  borderBottom: `2px solid ${activeTab === "daily" ? "#6FDC95" : "transparent"}`,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  whiteSpace: "nowrap",
                  transition: "color 150ms ease, border-color 150ms ease",
                }}
              >
                Today's Attendance
              </button>
            )}

            {isPrivileged && (
              <button
                type="button"
                data-active={activeTab === "weekly"}
              onClick={() => switchTab("weekly")}
                style={{
                  border: "none",
                  background: "none",
                  color: activeTab === "weekly" ? "#FFFFFF" : "#8A8580",
                  fontSize: 14,
                  fontWeight: 500,
                  minHeight: 44,
                  padding: "0 4px",
                  borderBottom: `2px solid ${activeTab === "weekly" ? "#6FDC95" : "transparent"}`,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  whiteSpace: "nowrap",
                  transition: "color 150ms ease, border-color 150ms ease",
                }}
              >
                Weekly Analytics
              </button>
            )}

            <button
              type="button"
              data-active={activeTab === "leave"}
              onClick={() => switchTab("leave")}
              style={{
                border: "none",
                background: "none",
                color: activeTab === "leave" ? "#FFFFFF" : "#8A8580",
                fontSize: 14,
                fontWeight: 500,
                minHeight: 44,
                padding: "0 4px",
                borderBottom: `2px solid ${activeTab === "leave" ? "#6FDC95" : "transparent"}`,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                whiteSpace: "nowrap",
                transition: "color 150ms ease, border-color 150ms ease",
              }}
            >
              Leave Requests
              {pendingLeaveRequests.length > 0 && (
                <span
                  style={{
                    background: "#FFA64D",
                    color: "#080808",
                    borderRadius: "99px",
                    width: 20,
                    height: 20,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: 11,
                    fontWeight: 700,
                  }}
                >
                  {pendingLeaveRequests.length}
                </span>
              )}
            </button>

            <button
              type="button"
              data-active={activeTab === "my"}
              onClick={() => switchTab("my")}
              style={{
                border: "none",
                background: "none",
                color: activeTab === "my" ? "#FFFFFF" : "#8A8580",
                fontSize: 14,
                fontWeight: 500,
                minHeight: 44,
                padding: "0 4px",
                borderBottom: `2px solid ${activeTab === "my" ? "#6FDC95" : "transparent"}`,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                whiteSpace: "nowrap",
                transition: "color 150ms ease, border-color 150ms ease",
              }}
            >
              My Clock-In & History
            </button>

            {isPrivileged && (
              <button
                type="button"
                data-active={activeTab === "missed"}
              onClick={() => switchTab("missed")}
                style={{
                  border: "none",
                  background: "none",
                  color: activeTab === "missed" ? "#FFFFFF" : "#8A8580",
                  fontSize: 14,
                  fontWeight: 500,
                  minHeight: 44,
                  padding: "0 4px",
                  borderBottom: `2px solid ${activeTab === "missed" ? "#6FDC95" : "transparent"}`,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                  whiteSpace: "nowrap",
                  transition: "color 150ms ease, border-color 150ms ease",
                }}
              >
                Missed Checkouts
                {missedCheckouts.length > 0 && (
                  <span
                    style={{
                      background: "#FF6B5E",
                      color: "#FFFFFF",
                      borderRadius: "99px",
                      width: 20,
                      height: 20,
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 11,
                      fontWeight: 700,
                    }}
                  >
                    {missedCheckouts.length}
                  </span>
                )}
              </button>
            )}
          </div>
        </div>

        {/* ========================================================================= */}
        {/* TAB 1: DAILY ATTENDANCE (Firm Wide + Personal Clock-in)                   */}
        {/* ========================================================================= */}
        {/* Own corrections for every role that checks in (Staff used to find this panel only on the Team Workspace page, which is gone).
            A Team Lead's own request is reviewed by an Admin; an Admin's own is a flagged self-review. */}
        {(isPrivileged || user?.role === "staff") && user && firmId && <AttendanceCorrectionRequestPanel firmId={firmId} userId={user.id} />}
        {isPrivileged && <AttendanceCorrectionReviewPanel />}

      {activeTab === "daily" && isPrivileged && (
          <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            {/* Top 5 Metric Cards — Obsidian Gradient Tiles */}
            <div className="m-cols2" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 12 }}>
              <div className="t">
                <div className="s" style={{ textTransform: "uppercase", letterSpacing: ".06em", fontSize: 11 }}>
                  Present today
                </div>
                <div className="n" style={{ fontSize: 26, marginTop: 8 }}>
                  {presentCount + lateCount}<span style={{ color: "#8A8580", fontSize: 18, fontWeight: 300 }}>/{totalStaffCount}</span>
                </div>
                <div className="s" style={{ marginTop: 6, fontSize: 12 }}>
                  Checked in
                </div>
              </div>

              <div className="t">
                <div style={{ textTransform: "uppercase", letterSpacing: ".06em", fontSize: 11, color: "#FFA64D" }}>
                  Late
                </div>
                <div className="n" style={{ fontSize: 26, marginTop: 8, color: "#FFA64D" }}>
                  {lateCount}
                </div>
                <div className="s" style={{ marginTop: 6, fontSize: 12 }}>
                  After {firmOfficeStartTime}
                </div>
              </div>

              <div className="t">
                <div className="s" style={{ textTransform: "uppercase", letterSpacing: ".06em", fontSize: 11 }}>
                  On leave
                </div>
                <div className="n" style={{ fontSize: 26, marginTop: 8 }}>
                  {onLeaveCount}
                </div>
                <div className="s" style={{ marginTop: 6, fontSize: 12 }}>
                  Approved leave
                </div>
              </div>

              <div className="t">
                <div style={{ textTransform: "uppercase", letterSpacing: ".06em", fontSize: 11, color: "#FF6B5E" }}>
                  Absent
                </div>
                <div className="n" style={{ fontSize: 26, marginTop: 8, color: "#FF6B5E" }}>
                  {absentCount}
                </div>
                <div className="s" style={{ marginTop: 6, fontSize: 12 }}>
                  No check-in
                </div>
              </div>

              <div className="t">
                <div style={{ textTransform: "uppercase", letterSpacing: ".06em", fontSize: 11, color: "#FFA64D" }}>
                  Pending requests
                </div>
                <div className="n" style={{ fontSize: 26, marginTop: 8, color: "#FFA64D" }}>
                  {pendingLeaveRequests.length}
                </div>
                <div className="s" style={{ marginTop: 6, fontSize: 12 }}>
                  Need approval
                </div>
              </div>
            </div>

            {/* Main Grid: Left Table (1.6fr), Right Clock-In Widget (1fr) */}
            <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1.6fr 1fr", gap: 16, alignItems: "start" }}>
              {/* Left: Today's Attendance Table Card */}
              <div
                style={{
                  background: "#141414",
                  border: "1px solid rgba(255, 255, 255, 0.06)",
                  borderRadius: 10,
                  overflow: "hidden",
                }}
              >
                <div
                  className="m-wrap"
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    padding: "16px 18px",
                    gap: 12,
                    borderBottom: "1px solid rgba(255, 255, 255, 0.06)",
                  }}
                >
                  <div>
                    <div style={{ fontSize: 16, fontWeight: 500, color: "#FFFFFF" }}>Today's attendance</div>
                    <div style={{ fontSize: 12, color: "#CFCAC4" }}>Check-in and check-out per team member</div>
                  </div>

                  {/* Filter Pills */}
                  <div className="m-scroll" style={{ display: "flex", gap: 6 }}>
                    {(["all", "late", "on_leave", "absent"] as const).map((filterKey) => (
                      <button
                        key={filterKey}
                        type="button"
                        onClick={() => setAttendanceFilter(filterKey)}
                        className="b"
                        style={{
                          minHeight: 34,
                          padding: "0 12px",
                          fontSize: 12,
                          fontWeight: 500,
                          borderRadius: 99,
                          border: attendanceFilter === filterKey ? "1px solid rgba(255, 255, 255, 0.2)" : "1px solid rgba(255, 255, 255, 0.08)",
                          background: attendanceFilter === filterKey ? "rgba(255, 255, 255, 0.12)" : "transparent",
                          color: attendanceFilter === filterKey ? "#FFFFFF" : "#8A8580",
                          textTransform: "capitalize",
                        }}
                      >
                        {filterKey.replace("_", " ")}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Search Bar */}
                <div
                  style={{
                    padding: "10px 18px",
                    borderBottom: "1px solid rgba(255, 255, 255, 0.06)",
                    background: "rgba(0, 0, 0, 0.25)",
                  }}
                >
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
                      value={staffSearch}
                      onChange={(e) => setStaffSearch(e.target.value)}
                      placeholder="Search team by name or role..."
                      style={{
                        width: "100%",
                        paddingLeft: 34,
                        paddingRight: 10,
                        paddingTop: 8,
                        paddingBottom: 8,
                        background: "transparent",
                        border: "none",
                        color: "#FFFFFF",
                        fontSize: 13,
                        outline: "none",
                        fontFamily: "var(--font-sans)",
                      }}
                    />
                  </div>
                </div>

                {/* Table */}
                <div style={{ overflowX: "auto" }}>
                  <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                    <thead>
                      <tr
                        style={{
                          color: "#8A8580",
                          borderBottom: "1px solid rgba(255, 255, 255, 0.06)",
                          background: "rgba(0, 0, 0, 0.22)",
                          textAlign: "left",
                        }}
                      >
                        <th style={{ padding: "10px 16px", fontWeight: 500, fontSize: 12 }}>Team member</th>
                        <th style={{ padding: "10px 12px", fontWeight: 500, fontSize: 12 }}>In-time</th>
                        <th style={{ padding: "10px 12px", fontWeight: 500, fontSize: 12 }}>Out-time</th>
                        <th style={{ padding: "10px 12px", fontWeight: 500, fontSize: 12 }}>Total hours</th>
                        <th style={{ padding: "10px 12px", fontWeight: 500, fontSize: 12 }}>Working on</th>
                        <th style={{ padding: "10px 16px", fontWeight: 500, fontSize: 12, textAlign: "right" }}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredAttendanceStaff.length === 0 ? (
                        <tr>
                          <td colSpan={6} style={{ padding: 32, textAlign: "center", color: "#8A8580" }}>
                            No team records found for this filter.
                          </td>
                        </tr>
                      ) : (
                        filteredAttendanceStaff.map((staff: any) => {
                          const isWorkingNow = staff.session?.status === "working";
                          return (
                            <tr
                              key={staff.id}
                              style={{
                                borderBottom: "1px solid rgba(255, 255, 255, 0.04)",
                                cursor: "pointer",
                                transition: "background 150ms ease",
                              }}
                              className="hover:bg-white/[0.03]"
                              onClick={() => router.push(`/${params.firmSlug}/staff/${staff.id}`)}
                            >
                              <td style={{ padding: "12px 16px" }}>
                                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                  <div
                                    style={{
                                      width: 32,
                                      height: 32,
                                      borderRadius: "50%",
                                      background: staff.avatarColor || "#2F7556",
                                      display: "flex",
                                      alignItems: "center",
                                      justifyContent: "center",
                                      fontWeight: 600,
                                      fontSize: 12,
                                      color: "#FFFFFF",
                                      flexShrink: 0,
                                    }}
                                  >
                                    {staff.avatarInitials || staff.name.slice(0, 2).toUpperCase()}
                                  </div>
                                  <div>
                                    <div style={{ fontWeight: 500, color: "#FFFFFF" }}>{staff.name}</div>
                                    <div style={{ fontSize: 11, color: "#8A8580" }}>{staff.designation || staff.role}</div>
                                  </div>
                                </div>
                              </td>
                              <td data-label="In-time" style={{ padding: "12px 12px", color: staff.derivedStatus === "late" ? "#FFC38A" : "#FFFFFF" }}>
                                {staff.inTime}
                                {staff.lateNote && (
                                  <div style={{ fontSize: 11, color: staff.session?.lateStatus === "late" ? "#FFC38A" : "#8A8580" }}>{staff.lateNote}</div>
                                )}
                              </td>
                              <td data-label="Out-time" style={{ padding: "12px 12px", color: "#CFCAC4" }}>
                                {staff.outTime}
                              </td>
                              <td data-label="Total hours" style={{ padding: "12px 12px", color: "#FFFFFF", fontVariantNumeric: "tabular-nums" }}>
                                {isWorkingNow && staff.session?.checkInTime ? (
                                  <span style={{ color: "#9FE8B5", fontWeight: 600 }}>
                                    <ElapsedTimer startTime={staff.session.checkInTime} />
                                  </span>
                                ) : (
                                  staff.hoursWorked
                                )}
                              </td>
                              <td data-label="Working on" style={{ padding: "12px 12px", maxWidth: 240 }}>
                                {(() => {
                                  const cur = workTimeData?.users?.[staff.id]?.current;
                                  return cur ? (
                                    <span
                                      title={`${cur.taskTitle} · ${cur.projectName}`}
                                      style={{ display: "inline-flex", alignItems: "center", gap: 6, maxWidth: "100%", padding: "2px 8px", borderRadius: 99, fontSize: 11, background: "rgba(111, 220, 149, 0.12)", color: "#9FE8B5" }}
                                    >
                                      <span aria-hidden style={{ width: 6, height: 6, borderRadius: "50%", background: "#6FDC95", flexShrink: 0 }} />
                                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cur.projectName} · {cur.taskTitle}</span>
                                    </span>
                                  ) : (
                                    <span style={{ color: "#8A8580", fontSize: 12 }}>{isWorkingNow ? "No task running" : "—"}</span>
                                  );
                                })()}
                              </td>
                              <td data-label="Status" style={{ padding: "12px 16px", textAlign: "right" }}>
                                <span
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    padding: "3px 10px",
                                    borderRadius: 99,
                                    fontSize: 11,
                                    fontWeight: 500,
                                    background:
                                      staff.derivedStatus === "present"
                                        ? "rgba(111, 220, 149, 0.14)"
                                        : staff.derivedStatus === "late"
                                        ? "rgba(255, 166, 77, 0.14)"
                                        : staff.derivedStatus === "on_leave"
                                        ? "rgba(111, 168, 255, 0.14)"
                                        : "rgba(255, 107, 94, 0.14)",
                                    color:
                                      staff.derivedStatus === "present"
                                        ? "#9FE8B5"
                                        : staff.derivedStatus === "late"
                                        ? "#FFC38A"
                                        : staff.derivedStatus === "on_leave"
                                        ? "#8FC0FF"
                                        : "#FF9A8F",
                                    border: "1px solid rgba(255, 255, 255, 0.06)",
                                    textTransform: "capitalize",
                                  }}
                                >
                                  {staff.derivedStatus.replace("_", " ")}
                                </span>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

            {/* Right: Personal Clock-In Widget */}
            <div
              style={{
                background: "#141414",
                border: "1px solid rgba(255, 255, 255, 0.06)",
                borderRadius: 10,
                padding: "20px 22px",
              }}
            >
              <div style={{ fontSize: 16, fontWeight: 500, color: "#FFFFFF", marginBottom: 4 }}>
                Your Timekeeping
              </div>
              <div style={{ fontSize: 12, color: "#CFCAC4", marginBottom: 16 }}>
                Clock in, switch active task, or manage your personal session
              </div>

              {session?.status === "checked_out" ? (
                <div
                  style={{
                    padding: 18,
                    borderRadius: 10,
                    background: "rgba(47, 117, 86, 0.15)",
                    border: "1px solid rgba(111, 220, 149, 0.3)",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8, color: "#9FE8B5", fontWeight: 600, fontSize: 13, marginBottom: 8 }}>
                    <CheckCircle2 size={16} /> Daily Attendance Finalized
                  </div>
                  <div style={{ fontSize: 12, color: "#CFCAC4", marginBottom: 14 }}>
                    Your attendance session for today is closed and finalized.
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, fontSize: 12 }}>
                    <div style={{ background: "rgba(0, 0, 0, 0.3)", padding: "10px 12px", borderRadius: 8 }}>
                      <div style={{ color: "#8A8580", fontSize: 10, textTransform: "uppercase", letterSpacing: ".05em" }}>Total Work</div>
                      <div style={{ fontWeight: 600, fontSize: 15, color: "#FFFFFF", marginTop: 2 }}>{formatMinutes(session.effectiveWorkMinutes ?? session.totalWorkMinutes)}</div>
                    </div>
                    <div style={{ background: "rgba(0, 0, 0, 0.3)", padding: "10px 12px", borderRadius: 8 }}>
                      <div style={{ color: "#8A8580", fontSize: 10, textTransform: "uppercase", letterSpacing: ".05em" }}>Total Elapsed</div>
                      <div style={{ fontWeight: 600, fontSize: 15, color: "#FFFFFF", marginTop: 2 }}>{formatMinutes(session.totalElapsedMinutes)}</div>
                    </div>
                  </div>
                  <div style={{ fontSize: 11, color: "#8A8580", marginTop: 12 }}>
                    Finalized records cannot be reopened. For corrections, please contact your administrator.
                  </div>
                </div>
              ) : session?.status === "idle" ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  <div
                    style={{
                      padding: 16,
                      borderRadius: 10,
                      background: "rgba(111, 168, 255, 0.1)",
                      border: "1px solid rgba(111, 168, 255, 0.25)",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 8 }}>
                      <div>
                        <span style={{ fontSize: 11, fontWeight: 600, color: "#8FC0FF", textTransform: "uppercase", letterSpacing: ".05em" }}>
                          ● Stepped Out (Interim Departure)
                        </span>
                        <div style={{ fontSize: 11, color: "#CFCAC4", marginTop: 3 }}>
                          Shift #{(session.workIntervals || []).length} completed · Daily Session Open
                        </div>
                      </div>
                      <div style={{ textAlign: "right" }}>
                        <div className="s" style={{ textTransform: "uppercase", letterSpacing: "0.05em", fontSize: 10 }}>Work Logged</div>
                        <div style={{ fontSize: 16, fontWeight: 600, color: "#8FC0FF" }}>
                          {formatMinutes(session.effectiveWorkMinutes ?? session.totalWorkMinutes)}
                        </div>
                        <div style={{ fontSize: 11, color: "#8A8580", marginTop: 2 }}>
                          Total Elapsed: <ElapsedTimer startTime={session.checkInTime} />
                        </div>
                      </div>
                    </div>
                  </div>

                  <div>
                    <div style={{ fontSize: 13, fontWeight: 500, color: "#FFFFFF", marginBottom: 8 }}>
                      Return to Work (Start Shift #{(session.workIntervals || []).length + 1})
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                      <select
                        value={selectedProjectId}
                        onChange={(e) => {
                          setSelectedProjectId(e.target.value);
                          setSelectedTaskId("");
                        }}
                        style={{
                          width: "100%",
                          padding: "10px 14px",
                          background: "#0D0D0D",
                          border: "1px solid #2B2B2B",
                          borderRadius: 8,
                          color: "#FFFFFF",
                          fontSize: 13,
                          fontFamily: "var(--font-sans)",
                        }}
                      >
                        <option value="">— Select project —</option>
                        {projects.map((p: any) => (
                          <option key={p.id} value={p.id}>{p.name}</option>
                        ))}
                      </select>

                      <select
                        value={selectedTaskId}
                        onChange={(e) => setSelectedTaskId(e.target.value)}
                        disabled={!selectedProjectId}
                        style={{
                          width: "100%",
                          padding: "10px 14px",
                          background: "#0D0D0D",
                          border: "1px solid #2B2B2B",
                          borderRadius: 8,
                          color: "#FFFFFF",
                          fontSize: 13,
                          fontFamily: "var(--font-sans)",
                          opacity: selectedProjectId ? 1 : 0.5,
                        }}
                      >
                        <option value="">— Select task —</option>
                        {selectedProjectId && tasksForProject(selectedProjectId).map((t: any) => (
                          <option key={t.id} value={t.id}>{t.title}</option>
                        ))}
                      </select>

                      <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
                        <button
                          type="button"
                          onClick={handleCheckIn}
                          disabled={submittingAtt || !selectedProjectId || !selectedTaskId}
                          className="b"
                          style={{
                            flex: 1,
                            gap: 8,
                            minHeight: 44,
                            background: "#2F7556",
                            color: "#FFFFFF",
                            fontWeight: 600,
                            opacity: submittingAtt || !selectedProjectId || !selectedTaskId ? 0.6 : 1,
                          }}
                        >
                          <LogIn size={15} /> {submittingAtt ? "Resuming..." : "Return to Work"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCheckoutType("final");
                            setShowCheckoutModal(true);
                          }}
                          className="b"
                          style={{
                            minHeight: 44,
                            background: "rgba(255, 107, 94, 0.15)",
                            border: "1px solid rgba(255, 107, 94, 0.3)",
                            color: "#FF9A8F",
                            fontWeight: 600,
                            gap: 6,
                          }}
                        >
                          <LogOut size={14} /> Final Checkout
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ) : !session ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <div>
                    <label style={{ display: "block", fontSize: 11, fontWeight: 500, color: "#CFCAC4", marginBottom: 6 }}>
                      Select Project
                    </label>
                    <select
                      value={selectedProjectId}
                      onChange={(e) => {
                        setSelectedProjectId(e.target.value);
                        setSelectedTaskId("");
                      }}
                      style={{
                        width: "100%",
                        padding: "10px 14px",
                        background: "#0D0D0D",
                        border: "1px solid #2B2B2B",
                        borderRadius: 8,
                        color: "#FFFFFF",
                        fontSize: 13,
                        fontFamily: "var(--font-sans)",
                      }}
                    >
                      <option value="">— Select project —</option>
                      {projects.map((p: any) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label style={{ display: "block", fontSize: 11, fontWeight: 500, color: "#CFCAC4", marginBottom: 6 }}>
                      Select Task
                    </label>
                    <select
                      value={selectedTaskId}
                      onChange={(e) => setSelectedTaskId(e.target.value)}
                      disabled={!selectedProjectId}
                      style={{
                        width: "100%",
                        padding: "10px 14px",
                        background: "#0D0D0D",
                        border: "1px solid #2B2B2B",
                        borderRadius: 8,
                        color: "#FFFFFF",
                        fontSize: 13,
                        fontFamily: "var(--font-sans)",
                        opacity: selectedProjectId ? 1 : 0.5,
                      }}
                    >
                      <option value="">— Select task —</option>
                      {selectedProjectId && tasksForProject(selectedProjectId).map((t: any) => (
                        <option key={t.id} value={t.id}>{t.title}</option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={handleCheckIn}
                    disabled={submittingAtt || !selectedProjectId || !selectedTaskId}
                    className="b"
                    style={{
                      marginTop: 6,
                      gap: 8,
                      minHeight: 44,
                      background: "#2F7556",
                      color: "#FFFFFF",
                      fontWeight: 600,
                      opacity: submittingAtt || !selectedProjectId || !selectedTaskId ? 0.6 : 1,
                    }}
                  >
                    <LogIn size={15} /> {submittingAtt ? "Checking in..." : "Check In & Start Working"}
                  </button>
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  {/* Status Banner — Live Accent or Pause Tile */}
                  <div
                    className={session.status === "working" ? "t-accent" : "t"}
                    style={{
                      padding: 16,
                      borderRadius: 10,
                      border: session.status === "working" ? "1px solid rgba(255, 255, 255, 0.1)" : "1px solid rgba(255, 166, 77, 0.3)",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 8 }}>
                      <div>
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 600,
                            color: session.status === "working" ? "#B8FFD2" : "#FFC38A",
                            textTransform: "uppercase",
                            letterSpacing: ".05em",
                          }}
                        >
                          {session.status === "working" ? "● Working Now" : "● On Break"}
                        </span>
                        <div style={{ fontSize: 11, color: "rgba(255, 255, 255, 0.7)", marginTop: 2 }}>
                          Shift #{(session.workIntervals || []).length || 1}
                        </div>
                      </div>

                      <div style={{ textAlign: "right" }}>
                        <div style={{ fontSize: 10, color: "rgba(255, 255, 255, 0.7)", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                          Active Work
                        </div>
                        <div
                          style={{
                            fontSize: 20,
                            fontWeight: 400,
                            color: "#FFFFFF",
                            fontFamily: "var(--font-sans)",
                          }}
                        >
                          <ActiveWorkTimer session={session} isWorking={session.status === "working"} />
                        </div>
                        <div style={{ fontSize: 11, color: "rgba(255, 255, 255, 0.65)", marginTop: 2 }}>
                          Total Elapsed: <ElapsedTimer startTime={session.checkInTime} />
                        </div>
                      </div>
                    </div>

                    <div style={{ marginTop: 10, paddingTop: 10, borderTop: "1px solid rgba(255, 255, 255, 0.1)" }}>
                      <div style={{ fontSize: 14, fontWeight: 500, color: "#FFFFFF" }}>
                        {tasks.find((t: any) => t.id === session.currentTaskId)?.title || session.currentTaskId || "Task"}
                      </div>
                      <div style={{ fontSize: 12, color: "rgba(255, 255, 255, 0.7)" }}>
                        {projects.find((p: any) => p.id === session.currentProjectId)?.name || "Project"}
                      </div>
                    </div>
                  </div>

                  {/* Actions — 44px Pill Buttons */}
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    {session.status === "working" ? (
                      <button
                        type="button"
                        onClick={handleTakeBreak}
                        className="b"
                        style={{
                          minHeight: 44,
                          background: "rgba(255, 255, 255, 0.08)",
                          border: "1px solid rgba(255, 255, 255, 0.12)",
                          color: "#FFFFFF",
                          fontSize: 12,
                          fontWeight: 500,
                          gap: 6,
                        }}
                      >
                        <Coffee size={14} color="#FFA64D" /> Take Break
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleResumeWork}
                        className="b"
                        style={{
                          minHeight: 44,
                          background: "#2F7556",
                          color: "#FFFFFF",
                          fontSize: 12,
                          fontWeight: 600,
                          gap: 6,
                        }}
                      >
                        <Play size={14} /> Resume Work
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setSwitching((v) => !v)}
                      className="b"
                      style={{
                        minHeight: 44,
                        background: "rgba(255, 255, 255, 0.08)",
                        border: "1px solid rgba(255, 255, 255, 0.12)",
                        color: "#FFFFFF",
                        fontSize: 12,
                        fontWeight: 500,
                        gap: 6,
                      }}
                    >
                      <ArrowRightLeft size={14} /> Switch Task
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setCheckoutType("interim");
                        setShowCheckoutModal(true);
                      }}
                      className="b"
                      style={{
                        minHeight: 44,
                        background: "rgba(255, 255, 255, 0.08)",
                        border: "1px solid rgba(255, 255, 255, 0.12)",
                        color: "#FFFFFF",
                        fontSize: 12,
                        fontWeight: 500,
                        gap: 6,
                      }}
                    >
                      <Clock size={14} /> Interim Departure
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setCheckoutType("final");
                        setShowCheckoutModal(true);
                      }}
                      className="b"
                      style={{
                        minHeight: 44,
                        background: "rgba(255, 107, 94, 0.15)",
                        border: "1px solid rgba(255, 107, 94, 0.3)",
                        color: "#FF9A8F",
                        fontSize: 12,
                        fontWeight: 600,
                        gap: 6,
                      }}
                    >
                      <LogOut size={14} /> Final Checkout
                    </button>
                  </div>

                  {/* Task Switch Dropdown Form */}
                  {switching && (
                    <div
                      style={{
                        padding: 14,
                        background: "rgba(0, 0, 0, 0.3)",
                        borderRadius: 8,
                        border: "1px solid rgba(255, 255, 255, 0.08)",
                        display: "flex",
                        flexDirection: "column",
                        gap: 10,
                      }}
                    >
                      <select
                        value={switchProjectId}
                        onChange={(e) => {
                          setSwitchProjectId(e.target.value);
                          setSwitchTaskId("");
                        }}
                        style={{
                          width: "100%",
                          padding: "8px 12px",
                          background: "#0D0D0D",
                          border: "1px solid #2B2B2B",
                          borderRadius: 8,
                          color: "#FFFFFF",
                          fontSize: 13,
                          fontFamily: "var(--font-sans)",
                        }}
                      >
                        <option value="">— Select new project —</option>
                        {projects.map((p: any) => (
                          <option key={p.id} value={p.id}>{p.name}</option>
                        ))}
                      </select>

                      <select
                        value={switchTaskId}
                        onChange={(e) => setSwitchTaskId(e.target.value)}
                        disabled={!switchProjectId}
                        style={{
                          width: "100%",
                          padding: "8px 12px",
                          background: "#0D0D0D",
                          border: "1px solid #2B2B2B",
                          borderRadius: 8,
                          color: "#FFFFFF",
                          fontSize: 13,
                          fontFamily: "var(--font-sans)",
                          opacity: switchProjectId ? 1 : 0.5,
                        }}
                      >
                        <option value="">— Select new task —</option>
                        {switchProjectId && tasksForProject(switchProjectId).map((t: any) => (
                          <option key={t.id} value={t.id}>{t.title}</option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={handleSwitchTask}
                        disabled={submittingAtt || !switchProjectId || !switchTaskId}
                        className="b"
                        style={{
                          minHeight: 40,
                          background: "#2F7556",
                          color: "#FFFFFF",
                          fontSize: 12,
                          fontWeight: 600,
                        }}
                      >
                        {submittingAtt ? "Switching..." : "Confirm Switch"}
                      </button>
                    </div>
                  )}

                  {/* Breakdown bars */}
                  {taskBreakdown.length > 0 && (
                    <div style={{ marginTop: 8 }}>
                      <div className="s" style={{ textTransform: "uppercase", letterSpacing: ".05em", fontSize: 10, marginBottom: 8 }}>
                        Time per task today
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        {taskBreakdown.map((b: any) => {
                          const t = tasks.find((item: any) => item.id === b.taskId);
                          const total = taskBreakdown.reduce((sum: number, x: any) => sum + x.totalMinutes, 0) || 1;
                          const pct = Math.round((b.totalMinutes / total) * 100);
                          return (
                            <div key={b.taskId}>
                              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                                <span style={{ color: "#FFFFFF", fontWeight: 400 }}>{t?.title || b.taskId}</span>
                                <span style={{ color: "#CFCAC4" }}>{formatMinutes(b.totalMinutes)}</span>
                              </div>
                              <div className="bar" style={{ marginTop: 4 }}>
                                <div style={{ height: "100%", width: `${pct}%`, background: "#6FDC95", borderRadius: 99 }} />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: WEEKLY ANALYTICS                                                   */}
      {/* ========================================================================= */}
      {activeTab === "weekly" && isPrivileged && (
        <div
          style={{
            background: "#141414",
            border: "1px solid rgba(255, 255, 255, 0.06)",
            borderRadius: 10,
            padding: "22px 24px",
          }}
        >
          <div style={{ fontSize: 16, fontWeight: 500, color: "#FFFFFF", marginBottom: 4 }}>
            Weekly Attendance Matrix
          </div>
          <div style={{ fontSize: 12, color: "#CFCAC4", marginBottom: 20 }}>
            Monday through Friday presence for active firm team
          </div>

          <div style={{ overflowX: "auto" }}>
            <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr
                  style={{
                    color: "#8A8580",
                    borderBottom: "1px solid rgba(255, 255, 255, 0.06)",
                    background: "rgba(0, 0, 0, 0.22)",
                    textAlign: "left",
                  }}
                >
                  <th style={{ padding: "10px 16px", fontWeight: 500, fontSize: 12 }}>Team member</th>
                  <th style={{ padding: "10px 12px", fontWeight: 500, fontSize: 12, textAlign: "center" }}>Mon</th>
                  <th style={{ padding: "10px 12px", fontWeight: 500, fontSize: 12, textAlign: "center" }}>Tue</th>
                  <th style={{ padding: "10px 12px", fontWeight: 500, fontSize: 12, textAlign: "center" }}>Wed</th>
                  <th style={{ padding: "10px 12px", fontWeight: 500, fontSize: 12, textAlign: "center" }}>Thu</th>
                  <th style={{ padding: "10px 12px", fontWeight: 500, fontSize: 12, textAlign: "center" }}>Fri</th>
                  <th style={{ padding: "10px 16px", fontWeight: 500, fontSize: 12, textAlign: "right" }}>Weekly Hours</th>
                </tr>
              </thead>
              <tbody>
                {weeklyData.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ padding: 32, textAlign: "center", color: "#8A8580" }}>
                      {weeklyLoading ? "Loading weekly records…" : "No weekly records found for this period."}
                    </td>
                  </tr>
                ) : (
                  weeklyData.map((w) => (
                    <tr
                      key={w.userId}
                      style={{
                        borderBottom: "1px solid rgba(255, 255, 255, 0.04)",
                        transition: "background 150ms ease",
                      }}
                      className="hover:bg-white/[0.03]"
                    >
                      <td style={{ padding: "12px 16px" }}>
                        <div style={{ fontWeight: 500, color: "#FFFFFF" }}>{w.userName}</div>
                        <div style={{ fontSize: 11, color: "#8A8580" }}>{w.role}</div>
                      </td>
                      {w.days.map((day, i) => {
                        // A check-in without a total: still working today, or a past day that was never checked out.
                        const worked = day.hours !== null ? `${day.hours}h` : day.date === todayStr ? "Working" : "No check-out";
                        const bg =
                          day.status === "present"
                            ? "rgba(111, 220, 149, 0.14)"
                            : day.status === "late"
                            ? "rgba(255, 166, 77, 0.14)"
                            : day.status === "on_leave"
                            ? "rgba(111, 168, 255, 0.14)"
                            : "rgba(255, 255, 255, 0.04)";
                        const fg =
                          day.status === "present"
                            ? "#9FE8B5"
                            : day.status === "late"
                            ? "#FFC38A"
                            : day.status === "on_leave"
                            ? "#8FC0FF"
                            : "#8A8580";
                        return (
                          <td key={day.date} data-label={["Mon", "Tue", "Wed", "Thu", "Fri"][i]} style={{ padding: "12px 12px", textAlign: "center" }}>
                            <span
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                justifyContent: "center",
                                padding: "3px 10px",
                                borderRadius: 99,
                                fontSize: 11,
                                fontWeight: 500,
                                background: bg,
                                color: fg,
                                border: "1px solid rgba(255, 255, 255, 0.06)",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {day.status === "present" ? worked : day.status === "late" ? `Late ${worked}` : day.status === "on_leave" ? "Leave" : "—"}
                            </span>
                          </td>
                        );
                      })}
                      <td data-label="Weekly hours" style={{ padding: "12px 16px", textAlign: "right", fontWeight: 500, color: "#FFFFFF", fontVariantNumeric: "tabular-nums" }}>
                        {w.totalHours} hrs
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 3: LEAVE MANAGEMENT                                                   */}
      {/* ========================================================================= */}
      {activeTab === "leave" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          {/* Pending Leave Approvals for Leads / Admin */}
          {isPrivileged && (
            <div
              style={{
                background: "#141414",
                border: "1px solid rgba(255, 255, 255, 0.06)",
                borderRadius: 10,
                padding: "20px 22px",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
                <div>
                  <div style={{ fontSize: 16, fontWeight: 500, color: "#FFFFFF" }}>
                    Pending Leave Requests ({pendingLeaveRequests.length})
                  </div>
                  <div style={{ fontSize: 12, color: "#CFCAC4" }}>
                    Requests requiring management review and clash resolution
                  </div>
                </div>
              </div>

              {pendingLeaveRequests.length === 0 ? (
                <div style={{ padding: 24, textAlign: "center", color: "#8A8580" }}>
                  No pending leave requests at this time.
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {pendingLeaveRequests.map((req: any) => (
                    <div
                      key={req.id}
                      onClick={() => setSelectedLeaveId(req.id)}
                      style={{
                        padding: 16,
                        borderRadius: 8,
                        background: activeSelectedLeave?.id === req.id ? "rgba(47, 117, 86, 0.15)" : "rgba(0, 0, 0, 0.25)",
                        border: `1px solid ${activeSelectedLeave?.id === req.id ? "#2F7556" : "rgba(255, 255, 255, 0.06)"}`,
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: 12,
                        cursor: "pointer",
                        transition: "border-color 150ms ease, background 150ms ease",
                      }}
                    >
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <span style={{ fontWeight: 500, color: "#FFFFFF", fontSize: 14 }}>
                            {req.user?.name || "Team Member"}
                          </span>
                          <span
                            style={{
                              padding: "2px 10px",
                              borderRadius: 99,
                              fontSize: 11,
                              fontWeight: 500,
                              background: "rgba(111, 168, 255, 0.14)",
                              color: "#8FC0FF",
                              border: "1px solid rgba(255, 255, 255, 0.06)",
                              textTransform: "capitalize",
                            }}
                          >
                            {req.type}
                          </span>
                          <span style={{ fontSize: 12, color: "#8A8580" }}>
                            {req.days} day{req.days !== 1 ? "s" : ""}
                          </span>
                        </div>
                        <div style={{ fontSize: 12, color: "#CFCAC4", marginTop: 4 }}>
                          {format(parseISO(req.startDate), "MMM d, yyyy")} → {format(parseISO(req.endDate), "MMM d, yyyy")}
                          {req.reason && ` · "${req.reason}"`}
                        </div>
                      </div>

                      <div style={{ display: "flex", gap: 8 }} onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => handleApproveLeave(req.id)}
                          className="b"
                          style={{
                            minHeight: 38,
                            padding: "0 18px",
                            background: "#2F7556",
                            color: "#FFFFFF",
                            fontSize: 12,
                            fontWeight: 600,
                          }}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowRejectModal({ id: req.id, name: req.user?.name || "Team member" })}
                          className="b"
                          style={{
                            minHeight: 38,
                            padding: "0 18px",
                            background: "rgba(255, 107, 94, 0.15)",
                            border: "1px solid rgba(255, 107, 94, 0.3)",
                            color: "#FF9A8F",
                            fontSize: 12,
                            fontWeight: 600,
                          }}
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Clash Analysis Strip for Selected Leave */}
              {activeSelectedLeave && clashStripDays.length > 0 && (
                <div style={{ marginTop: 16, paddingTop: 16, borderTop: "1px solid rgba(255, 255, 255, 0.06)" }}>
                  <div style={{ fontSize: 12, fontWeight: 500, color: "#CFCAC4", marginBottom: 8 }}>
                    Task Deadline Clash Strip: {activeSelectedLeave.user?.name}
                  </div>
                  <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 4 }}>
                    {clashStripDays.map((cd: any) => (
                      <div
                        key={cd.dateStr}
                        style={{
                          padding: "8px 12px",
                          borderRadius: 8,
                          background: cd.hasSubmissionClash ? "rgba(255, 107, 94, 0.15)" : "rgba(0, 0, 0, 0.3)",
                          border: `1px solid ${cd.hasSubmissionClash ? "#FF6B5E" : "rgba(255, 255, 255, 0.06)"}`,
                          minWidth: 70,
                          textAlign: "center",
                        }}
                      >
                        <div style={{ fontSize: 11, color: "#8A8580" }}>{cd.weekday}</div>
                        <div style={{ fontSize: 14, fontWeight: 600, color: cd.hasSubmissionClash ? "#FF9A8F" : "#FFFFFF" }}>{cd.dayNum}</div>
                        {cd.hasSubmissionClash && (
                          <div style={{ fontSize: 9, color: "#FF9A8F", fontWeight: 600, marginTop: 2 }}>
                            {cd.clashes.length} clash{cd.clashes.length !== 1 ? "es" : ""}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Leave History Table */}
          <div
            style={{
              background: "#141414",
              border: "1px solid rgba(255, 255, 255, 0.06)",
              borderRadius: 10,
              padding: "20px 22px",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 12 }}>
              <div>
                <div style={{ fontSize: 16, fontWeight: 500, color: "#FFFFFF" }}>Leave History</div>
                <div style={{ fontSize: 12, color: "#CFCAC4" }}>Records of past and upcoming leave requests</div>
              </div>

              {/* Status Filters */}
              <div className="m-scroll" style={{ display: "flex", gap: 6 }}>
                {(["pending", "approved", "rejected", "all"] as const).map((filterKey) => (
                  <button
                    key={filterKey}
                    type="button"
                    onClick={() => setLeaveFilter(filterKey)}
                    className="b"
                    style={{
                      minHeight: 34,
                      padding: "0 14px",
                      fontSize: 12,
                      fontWeight: 500,
                      borderRadius: 99,
                      border: leaveFilter === filterKey ? "1px solid rgba(255, 255, 255, 0.2)" : "1px solid rgba(255, 255, 255, 0.08)",
                      background: leaveFilter === filterKey ? "rgba(255, 255, 255, 0.12)" : "transparent",
                      color: leaveFilter === filterKey ? "#FFFFFF" : "#8A8580",
                      textTransform: "capitalize",
                    }}
                  >
                    {filterKey}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ overflowX: "auto" }}>
              <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead>
                  <tr
                    style={{
                      color: "#8A8580",
                      borderBottom: "1px solid rgba(255, 255, 255, 0.06)",
                      background: "rgba(0, 0, 0, 0.22)",
                      textAlign: "left",
                    }}
                  >
                    <th style={{ padding: "10px 16px", fontWeight: 500, fontSize: 12 }}>Team member</th>
                    <th style={{ padding: "10px 12px", fontWeight: 500, fontSize: 12 }}>Type</th>
                    <th style={{ padding: "10px 12px", fontWeight: 500, fontSize: 12 }}>Period</th>
                    <th style={{ padding: "10px 12px", fontWeight: 500, fontSize: 12 }}>Days</th>
                    <th style={{ padding: "10px 12px", fontWeight: 500, fontSize: 12 }}>Reason</th>
                    <th style={{ padding: "10px 16px", fontWeight: 500, fontSize: 12, textAlign: "right" }}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredLeaves.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ padding: 28, textAlign: "center", color: "#8A8580" }}>
                        No leave records found matching this filter.
                      </td>
                    </tr>
                  ) : (
                    filteredLeaves.map((lr: any) => (
                      <tr
                        key={lr.id}
                        style={{
                          borderBottom: "1px solid rgba(255, 255, 255, 0.04)",
                          transition: "background 150ms ease",
                        }}
                        className="hover:bg-white/[0.03]"
                      >
                        <td style={{ padding: "12px 16px", fontWeight: 500, color: "#FFFFFF" }}>
                          {lr.user?.name || "Team Member"}
                        </td>
                        <td data-label="Type" style={{ padding: "12px 12px", textTransform: "capitalize", color: "#CFCAC4" }}>
                          {lr.type}
                        </td>
                        <td data-label="Period" style={{ padding: "12px 12px", color: "#CFCAC4" }}>
                          {format(parseISO(lr.startDate), "MMM d")} → {format(parseISO(lr.endDate), "MMM d, yyyy")}
                        </td>
                        <td data-label="Days" style={{ padding: "12px 12px", fontVariantNumeric: "tabular-nums", color: "#FFFFFF" }}>
                          {lr.days}
                        </td>
                        <td data-label="Reason" style={{ padding: "12px 12px", color: "#8A8580", maxWidth: 200, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {lr.reason || "—"}
                        </td>
                        <td data-label="Status" style={{ padding: "12px 16px", textAlign: "right" }}>
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              padding: "3px 10px",
                              borderRadius: 99,
                              fontSize: 11,
                              fontWeight: 500,
                              background:
                                lr.status === "approved"
                                  ? "rgba(111, 220, 149, 0.14)"
                                  : lr.status === "pending"
                                  ? "rgba(255, 166, 77, 0.14)"
                                  : "rgba(255, 107, 94, 0.14)",
                              color:
                                lr.status === "approved"
                                  ? "#9FE8B5"
                                  : lr.status === "pending"
                                  ? "#FFC38A"
                                  : "#FF9A8F",
                              border: "1px solid rgba(255, 255, 255, 0.06)",
                              textTransform: "capitalize",
                            }}
                          >
                            {statusLabel(lr.status)}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 4: MY CLOCK-IN & HISTORY                                              */}
      {/* ========================================================================= */}
      {activeTab === "my" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          {/* Main Clock-In Action Card */}
          <div
            style={{
              background: "#141414",
              border: "1px solid rgba(255, 255, 255, 0.06)",
              borderRadius: 10,
              padding: "24px 26px",
            }}
          >
            <div style={{ fontSize: 16, fontWeight: 500, color: "#FFFFFF", marginBottom: 4 }}>
              Active Work Session
            </div>
            <div style={{ fontSize: 12, color: "#CFCAC4", marginBottom: 18 }}>
              Track your working time against assigned project tasks
            </div>

            {session?.status === "checked_out" ? (
              <div
                style={{
                  padding: 20,
                  borderRadius: 10,
                  background: "rgba(47, 117, 86, 0.15)",
                  border: "1px solid rgba(111, 220, 149, 0.3)",
                  maxWidth: 700,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, color: "#9FE8B5", fontWeight: 600, fontSize: 14, marginBottom: 8 }}>
                  <CheckCircle2 size={18} /> Daily Attendance Finalized
                </div>
                <div style={{ fontSize: 13, color: "#CFCAC4", marginBottom: 16 }}>
                  Your daily attendance session is completed and finalized.
                </div>
                <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10, fontSize: 13 }}>
                  <div style={{ background: "rgba(0, 0, 0, 0.3)", padding: "12px 14px", borderRadius: 8 }}>
                    <div style={{ color: "#8A8580", fontSize: 11, textTransform: "uppercase", letterSpacing: ".05em" }}>Total Work</div>
                    <div style={{ fontWeight: 600, fontSize: 16, color: "#FFFFFF", marginTop: 4 }}>{formatMinutes(session.effectiveWorkMinutes ?? session.totalWorkMinutes)}</div>
                  </div>
                  <div style={{ background: "rgba(0, 0, 0, 0.3)", padding: "12px 14px", borderRadius: 8 }}>
                    <div style={{ color: "#8A8580", fontSize: 11, textTransform: "uppercase", letterSpacing: ".05em" }}>Total Break</div>
                    <div style={{ fontWeight: 600, fontSize: 16, color: "#FFFFFF", marginTop: 4 }}>{formatMinutes(session.totalBreakMinutes)}</div>
                  </div>
                  <div style={{ background: "rgba(0, 0, 0, 0.3)", padding: "12px 14px", borderRadius: 8 }}>
                    <div style={{ color: "#8A8580", fontSize: 11, textTransform: "uppercase", letterSpacing: ".05em" }}>Total Elapsed</div>
                    <div style={{ fontWeight: 600, fontSize: 16, color: "#FFFFFF", marginTop: 4 }}>{formatMinutes(session.totalElapsedMinutes)}</div>
                  </div>
                </div>
                <div style={{ fontSize: 11, color: "#8A8580", marginTop: 14 }}>
                  Finalized daily attendance cannot be reopened. If you require adjustments, please speak with an administrator.
                </div>
              </div>
            ) : session?.status === "idle" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 700 }}>
                <div
                  style={{
                    padding: 18,
                    borderRadius: 10,
                    background: "rgba(111, 168, 255, 0.1)",
                    border: "1px solid rgba(111, 168, 255, 0.25)",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: 16,
                  }}
                >
                  <div>
                    <span style={{ fontSize: 11, fontWeight: 600, color: "#8FC0FF", textTransform: "uppercase", letterSpacing: ".05em" }}>
                      ● Stepped Out (Interim Departure)
                    </span>
                    <div style={{ fontSize: 18, fontWeight: 500, color: "#FFFFFF", marginTop: 6 }}>
                      Shift #{(session.workIntervals || []).length} Completed
                    </div>
                    <div style={{ fontSize: 13, color: "#CFCAC4" }}>
                      Daily session remains open. Return to work whenever ready.
                    </div>
                  </div>

                  <div style={{ textAlign: "right" }}>
                    <div className="s" style={{ textTransform: "uppercase", letterSpacing: "0.05em", fontSize: 10 }}>Work Logged</div>
                    <div style={{ fontSize: 24, fontWeight: 400, color: "#8FC0FF", fontFamily: "var(--font-sans)" }}>
                      {formatMinutes(session.effectiveWorkMinutes ?? session.totalWorkMinutes)}
                    </div>
                    <div style={{ fontSize: 12, color: "#8A8580", marginTop: 4 }}>
                      Total Elapsed: <ElapsedTimer startTime={session.checkInTime} />
                    </div>
                  </div>
                </div>

                <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto auto", gap: 10, alignItems: "end" }}>
                  <div>
                    <label style={{ display: "block", fontSize: 11, fontWeight: 500, color: "#CFCAC4", marginBottom: 6 }}>
                      Return Project
                    </label>
                    <select
                      value={selectedProjectId}
                      onChange={(e) => {
                        setSelectedProjectId(e.target.value);
                        setSelectedTaskId("");
                      }}
                      style={{
                        width: "100%",
                        padding: "10px 14px",
                        background: "#0D0D0D",
                        border: "1px solid #2B2B2B",
                        borderRadius: 8,
                        color: "#FFFFFF",
                        fontSize: 13,
                        fontFamily: "var(--font-sans)",
                      }}
                    >
                      <option value="">— Select project —</option>
                      {projects.map((p: any) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label style={{ display: "block", fontSize: 11, fontWeight: 500, color: "#CFCAC4", marginBottom: 6 }}>
                      Return Task
                    </label>
                    <select
                      value={selectedTaskId}
                      onChange={(e) => setSelectedTaskId(e.target.value)}
                      disabled={!selectedProjectId}
                      style={{
                        width: "100%",
                        padding: "10px 14px",
                        background: "#0D0D0D",
                        border: "1px solid #2B2B2B",
                        borderRadius: 8,
                        color: "#FFFFFF",
                        fontSize: 13,
                        fontFamily: "var(--font-sans)",
                        opacity: selectedProjectId ? 1 : 0.5,
                      }}
                    >
                      <option value="">— Select task —</option>
                      {selectedProjectId && tasksForProject(selectedProjectId).map((t: any) => (
                        <option key={t.id} value={t.id}>{t.title}</option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={handleCheckIn}
                    disabled={submittingAtt || !selectedProjectId || !selectedTaskId}
                    className="b"
                    style={{
                      gap: 6,
                      minHeight: 44,
                      background: "#2F7556",
                      color: "#FFFFFF",
                      fontWeight: 600,
                      opacity: submittingAtt || !selectedProjectId || !selectedTaskId ? 0.6 : 1,
                    }}
                  >
                    <LogIn size={15} /> Return to Work
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setCheckoutType("final");
                      setShowCheckoutModal(true);
                    }}
                    className="b"
                    style={{
                      gap: 6,
                      minHeight: 44,
                      background: "rgba(255, 107, 94, 0.15)",
                      border: "1px solid rgba(255, 107, 94, 0.3)",
                      color: "#FF9A8F",
                      fontWeight: 600,
                    }}
                  >
                    <LogOut size={15} /> Final Checkout
                  </button>
                </div>
              </div>
            ) : !session ? (
              <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: 12, alignItems: "end", maxWidth: 700 }}>
                <div>
                  <label style={{ display: "block", fontSize: 11, fontWeight: 500, color: "#CFCAC4", marginBottom: 6 }}>
                    Select Project
                  </label>
                  <select
                    value={selectedProjectId}
                    onChange={(e) => {
                      setSelectedProjectId(e.target.value);
                      setSelectedTaskId("");
                    }}
                    style={{
                      width: "100%",
                      padding: "10px 14px",
                      background: "#0D0D0D",
                      border: "1px solid #2B2B2B",
                      borderRadius: 8,
                      color: "#FFFFFF",
                      fontSize: 13,
                      fontFamily: "var(--font-sans)",
                    }}
                  >
                    <option value="">— Select project —</option>
                    {projects.map((p: any) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label style={{ display: "block", fontSize: 11, fontWeight: 500, color: "#CFCAC4", marginBottom: 6 }}>
                    Select Task
                  </label>
                  <select
                    value={selectedTaskId}
                    onChange={(e) => setSelectedTaskId(e.target.value)}
                    disabled={!selectedProjectId}
                    style={{
                      width: "100%",
                      padding: "10px 14px",
                      background: "#0D0D0D",
                      border: "1px solid #2B2B2B",
                      borderRadius: 8,
                      color: "#FFFFFF",
                      fontSize: 13,
                      fontFamily: "var(--font-sans)",
                      opacity: selectedProjectId ? 1 : 0.5,
                    }}
                  >
                    <option value="">— Select task —</option>
                    {selectedProjectId && tasksForProject(selectedProjectId).map((t: any) => (
                      <option key={t.id} value={t.id}>{t.title}</option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={handleCheckIn}
                  disabled={submittingAtt || !selectedProjectId || !selectedTaskId}
                  className="b"
                  style={{
                    gap: 8,
                    minHeight: 44,
                    background: "#2F7556",
                    color: "#FFFFFF",
                    fontWeight: 600,
                    opacity: submittingAtt || !selectedProjectId || !selectedTaskId ? 0.6 : 1,
                  }}
                >
                  <LogIn size={15} /> Check In
                </button>
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                <div
                  className={session.status === "working" ? "t-accent" : "t"}
                  style={{
                    padding: 20,
                    borderRadius: 10,
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: 16,
                  }}
                >
                  <div>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 600,
                        color: session.status === "working" ? "#B8FFD2" : "#FFC38A",
                        textTransform: "uppercase",
                        letterSpacing: ".05em",
                      }}
                    >
                      {session.status === "working" ? "● Working Session Active" : "● On Break"}
                    </span>
                    <div style={{ fontSize: 18, fontWeight: 500, color: "#FFFFFF", marginTop: 6 }}>
                      {tasks.find((t: any) => t.id === session.currentTaskId)?.title || session.currentTaskId || "Current Task"}
                    </div>
                    <div style={{ fontSize: 13, color: "rgba(255, 255, 255, 0.7)" }}>
                      {projects.find((p: any) => p.id === session.currentProjectId)?.name || "Project"}
                    </div>
                  </div>

                  <div style={{ textAlign: "right" }}>
                    <div style={{ fontSize: 10, color: "rgba(255, 255, 255, 0.7)", textTransform: "uppercase", letterSpacing: "0.05em" }}>Active Work Time</div>
                    <div
                      style={{
                        fontSize: 28,
                        fontWeight: 300,
                        color: "#FFFFFF",
                        fontFamily: "var(--font-sans)",
                      }}
                    >
                      <ActiveWorkTimer session={session} isWorking={session.status === "working"} />
                    </div>
                    <div style={{ fontSize: 12, color: "rgba(255, 255, 255, 0.65)", marginTop: 4 }}>
                      Total Elapsed: <ElapsedTimer startTime={session.checkInTime} />
                    </div>
                  </div>
                </div>

                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  {session.status === "working" ? (
                    <button
                      type="button"
                      onClick={handleTakeBreak}
                      className="b"
                      style={{
                        minHeight: 44,
                        padding: "0 18px",
                        background: "rgba(255, 255, 255, 0.08)",
                        border: "1px solid rgba(255, 255, 255, 0.12)",
                        color: "#FFFFFF",
                        fontSize: 13,
                        fontWeight: 500,
                        gap: 6,
                      }}
                    >
                      <Coffee size={14} color="#FFA64D" /> Take Break
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleResumeWork}
                      className="b"
                      style={{
                        minHeight: 44,
                        padding: "0 18px",
                        background: "#2F7556",
                        color: "#FFFFFF",
                        fontSize: 13,
                        fontWeight: 600,
                        gap: 6,
                      }}
                    >
                      <Play size={14} /> Resume Work
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setSwitching((v) => !v)}
                    className="b"
                    style={{
                      minHeight: 44,
                      padding: "0 18px",
                      background: "rgba(255, 255, 255, 0.08)",
                      border: "1px solid rgba(255, 255, 255, 0.12)",
                      color: "#FFFFFF",
                      fontSize: 13,
                      fontWeight: 500,
                      gap: 6,
                    }}
                  >
                    <ArrowRightLeft size={14} /> Switch Task
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setCheckoutType("interim");
                      setShowCheckoutModal(true);
                    }}
                    className="b"
                    style={{
                      minHeight: 44,
                      padding: "0 18px",
                      background: "rgba(255, 255, 255, 0.08)",
                      border: "1px solid rgba(255, 255, 255, 0.12)",
                      color: "#FFFFFF",
                      fontSize: 13,
                      fontWeight: 500,
                      gap: 6,
                    }}
                  >
                    <Clock size={14} /> Interim Departure
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setCheckoutType("final");
                      setShowCheckoutModal(true);
                    }}
                    className="b"
                    style={{
                      minHeight: 44,
                      padding: "0 18px",
                      background: "rgba(255, 107, 94, 0.15)",
                      border: "1px solid rgba(255, 107, 94, 0.3)",
                      color: "#FF9A8F",
                      fontSize: 13,
                      fontWeight: 600,
                      gap: 6,
                    }}
                  >
                    <LogOut size={14} /> Final Checkout
                  </button>
                </div>

                {/* Switch task dropdown form */}
                {switching && (
                  <div
                    style={{
                      padding: 16,
                      background: "rgba(0, 0, 0, 0.3)",
                      borderRadius: 10,
                      border: "1px solid rgba(255, 255, 255, 0.08)",
                      display: "flex",
                      gap: 12,
                      alignItems: "end",
                      flexWrap: "wrap",
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 200 }}>
                      <label style={{ display: "block", fontSize: 11, fontWeight: 500, color: "#CFCAC4", marginBottom: 6 }}>New Project</label>
                      <select
                        value={switchProjectId}
                        onChange={(e) => {
                          setSwitchProjectId(e.target.value);
                          setSwitchTaskId("");
                        }}
                        style={{
                          width: "100%",
                          padding: "10px 14px",
                          background: "#0D0D0D",
                          border: "1px solid #2B2B2B",
                          borderRadius: 8,
                          color: "#FFFFFF",
                          fontSize: 13,
                          fontFamily: "var(--font-sans)",
                        }}
                      >
                        <option value="">— Select new project —</option>
                        {projects.map((p: any) => (
                          <option key={p.id} value={p.id}>{p.name}</option>
                        ))}
                      </select>
                    </div>

                    <div style={{ flex: 1, minWidth: 200 }}>
                      <label style={{ display: "block", fontSize: 11, fontWeight: 500, color: "#CFCAC4", marginBottom: 6 }}>New Task</label>
                      <select
                        value={switchTaskId}
                        onChange={(e) => setSwitchTaskId(e.target.value)}
                        disabled={!switchProjectId}
                        style={{
                          width: "100%",
                          padding: "10px 14px",
                          background: "#0D0D0D",
                          border: "1px solid #2B2B2B",
                          borderRadius: 8,
                          color: "#FFFFFF",
                          fontSize: 13,
                          fontFamily: "var(--font-sans)",
                          opacity: switchProjectId ? 1 : 0.5,
                        }}
                      >
                        <option value="">— Select new task —</option>
                        {switchProjectId && tasksForProject(switchProjectId).map((t: any) => (
                          <option key={t.id} value={t.id}>{t.title}</option>
                        ))}
                      </select>
                    </div>

                    <button
                      type="button"
                      onClick={handleSwitchTask}
                      disabled={submittingAtt || !switchProjectId || !switchTaskId}
                      className="b"
                      style={{
                        minHeight: 44,
                        padding: "0 22px",
                        background: "#2F7556",
                        color: "#FFFFFF",
                        fontSize: 13,
                        fontWeight: 600,
                      }}
                    >
                      {submittingAtt ? "Switching..." : "Switch"}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Personal History */}
          <div
            style={{
              background: "#141414",
              border: "1px solid rgba(255, 255, 255, 0.06)",
              borderRadius: 10,
              padding: "20px 22px",
            }}
          >
            <div style={{ fontSize: 16, fontWeight: 500, color: "#FFFFFF", marginBottom: 4 }}>
              Your Recent Attendance History
            </div>
            <div style={{ fontSize: 12, color: "#CFCAC4", marginBottom: 16 }}>
              Past check-in records and hours logged
            </div>

            {history.length === 0 ? (
              <div style={{ padding: 24, textAlign: "center", color: "#8A8580" }}>
                {historyLoading ? "Loading attendance history…" : "No past attendance records found."}
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 0 }}>
                {history.map((h: any) => (
                  <div
                    key={h.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "14px 0",
                      borderBottom: "1px solid rgba(255, 255, 255, 0.04)",
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 500, color: "#FFFFFF", fontSize: 13 }}>
                        {format(parseISO(h.date), "EEEE, MMMM d, yyyy")}
                      </div>
                      <div style={{ fontSize: 11, color: "#8A8580", marginTop: 2 }}>
                        {format(new Date(h.checkInTime), "hh:mm a")}
                        {h.checkOutTime && ` → ${format(new Date(h.checkOutTime), "hh:mm a")}`}
                      </div>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
                      <span style={{ fontSize: 13, color: "#FFFFFF", fontVariantNumeric: "tabular-nums" }}>
                        Work: <strong style={{ color: "#9FE8B5" }}>{formatMinutes((h.effectiveWorkMinutes ?? h.totalWorkMinutes) || 0)}</strong>
                      </span>
                      {h.totalBreakMinutes > 0 && (
                        <span style={{ fontSize: 12, color: "#8A8580", fontVariantNumeric: "tabular-nums" }}>
                          Break: {formatMinutes(h.totalBreakMinutes)}
                        </span>
                      )}
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          padding: "3px 10px",
                          borderRadius: 99,
                          fontSize: 11,
                          fontWeight: 500,
                          background: h.status === "checked_out" ? "rgba(255,255,255,0.06)" : "rgba(111,220,149,0.14)",
                          color: h.status === "checked_out" ? "#8A8580" : "#9FE8B5",
                          border: "1px solid rgba(255, 255, 255, 0.06)",
                          textTransform: "capitalize",
                        }}
                      >
                        {h.status === "checked_out" ? "Completed" : "Active"}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── CREATE LEAVE REQUEST MODAL ── */}
      {showCreateLeaveModal && (
        <div className="m-dialog"
          role="dialog"
          aria-modal="true"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 9999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "rgba(0, 0, 0, 0.75)",
            backdropFilter: "blur(4px)",
            padding: 20,
          }}
        >
          <div
            style={{
              background: "#161616",
              border: "1px solid #2B2B2B",
              borderRadius: 12,
              padding: "24px 28px",
              width: "100%",
              maxWidth: 440,
              boxShadow: "0 20px 40px rgba(0,0,0,0.6)",
              color: "#FFFFFF",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 500, color: "#FFFFFF" }}>Request Leave</h2>
              <button
                type="button"
                onClick={() => setShowCreateLeaveModal(false)}
                className="ib"
                style={{ width: 32, height: 32, minWidth: 32, minHeight: 32 }}
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleCreateLeaveSubmit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div>
                <label style={{ display: "block", fontSize: 11, fontWeight: 500, marginBottom: 6, color: "#CFCAC4" }}>Leave Type *</label>
                <select
                  value={createLeaveForm.type}
                  onChange={(e) => setCreateLeaveForm((f) => ({ ...f, type: e.target.value }))}
                  style={{
                    width: "100%",
                    padding: "10px 14px",
                    borderRadius: 8,
                    border: "1px solid #2B2B2B",
                    background: "#0D0D0D",
                    color: "#FFFFFF",
                    fontSize: 13,
                    fontFamily: "var(--font-sans)",
                  }}
                >
                  <option value="annual">Annual Leave</option>
                  <option value="sick">Sick Leave</option>
                  <option value="casual">Casual Leave</option>
                  <option value="unpaid">Unpaid Leave</option>
                </select>
              </div>

              <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <div>
                  <label style={{ display: "block", fontSize: 11, fontWeight: 500, marginBottom: 6, color: "#CFCAC4" }}>Start Date *</label>
                  <input
                    type="date"
                    required
                    value={createLeaveForm.startDate}
                    onChange={(e) => setCreateLeaveForm((f) => ({ ...f, startDate: e.target.value }))}
                    style={{
                      width: "100%",
                      padding: "10px 14px",
                      borderRadius: 8,
                      border: "1px solid #2B2B2B",
                      background: "#0D0D0D",
                      color: "#FFFFFF",
                      fontSize: 13,
                      fontFamily: "var(--font-sans)",
                      boxSizing: "border-box",
                    }}
                  />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 11, fontWeight: 500, marginBottom: 6, color: "#CFCAC4" }}>End Date *</label>
                  <input
                    type="date"
                    required
                    value={createLeaveForm.endDate}
                    onChange={(e) => setCreateLeaveForm((f) => ({ ...f, endDate: e.target.value }))}
                    style={{
                      width: "100%",
                      padding: "10px 14px",
                      borderRadius: 8,
                      border: "1px solid #2B2B2B",
                      background: "#0D0D0D",
                      color: "#FFFFFF",
                      fontSize: 13,
                      fontFamily: "var(--font-sans)",
                      boxSizing: "border-box",
                    }}
                  />
                </div>
              </div>

              <div>
                <label style={{ display: "block", fontSize: 11, fontWeight: 500, marginBottom: 6, color: "#CFCAC4" }}>Reason (Optional)</label>
                <textarea
                  value={createLeaveForm.reason}
                  onChange={(e) => setCreateLeaveForm((f) => ({ ...f, reason: e.target.value }))}
                  placeholder="e.g. Family vacation or medical appointment"
                  rows={3}
                  style={{
                    width: "100%",
                    padding: "10px 14px",
                    borderRadius: 8,
                    border: "1px solid #2B2B2B",
                    background: "#0D0D0D",
                    color: "#FFFFFF",
                    fontSize: 13,
                    fontFamily: "var(--font-sans)",
                    boxSizing: "border-box",
                  }}
                />
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 10 }}>
                <button
                  type="button"
                  onClick={() => setShowCreateLeaveModal(false)}
                  className="b"
                  style={{
                    minHeight: 44,
                    padding: "0 20px",
                    background: "transparent",
                    border: "1px solid #2B2B2B",
                    color: "#CFCAC4",
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="b"
                  style={{
                    minHeight: 44,
                    padding: "0 22px",
                    background: "#2F7556",
                    color: "#FFFFFF",
                    fontWeight: 600,
                    opacity: actionLoading ? 0.7 : 1,
                  }}
                >
                  {actionLoading ? "Submitting..." : "Submit Leave Request"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 5: MISSED CHECKOUTS ADMIN REVIEW QUEUE                                */}
      {/* ========================================================================= */}
      {activeTab === "missed" && isPrivileged && (
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div
            style={{
              background: "#141414",
              border: "1px solid rgba(255, 255, 255, 0.06)",
              borderRadius: 10,
              padding: "20px 22px",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <div>
                <div style={{ fontSize: 16, fontWeight: 500, color: "#FFFFFF" }}>Missed Checkouts Queue</div>
                <div style={{ fontSize: 12, color: "#CFCAC4" }}>Open historical sessions flagged for administrator resolution</div>
              </div>
            </div>

            {missedCheckouts.length === 0 ? (
              <div style={{ padding: 40, textAlign: "center", color: "#8A8580" }}>
                <CheckCircle2 size={36} color="#6FDC95" style={{ margin: "0 auto 12px" }} />
                <div style={{ fontSize: 15, fontWeight: 500, color: "#FFFFFF" }}>All clean!</div>
                <div style={{ fontSize: 12, marginTop: 4 }}>No unresolved or missed checkouts pending review.</div>
              </div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                  <thead>
                    <tr
                      style={{
                        color: "#8A8580",
                        borderBottom: "1px solid rgba(255, 255, 255, 0.06)",
                        background: "rgba(0, 0, 0, 0.22)",
                        textAlign: "left",
                      }}
                    >
                      <th style={{ padding: "10px 16px", fontWeight: 500, fontSize: 12 }}>Team Member</th>
                      <th style={{ padding: "10px 12px", fontWeight: 500, fontSize: 12 }}>Date</th>
                      <th style={{ padding: "10px 12px", fontWeight: 500, fontSize: 12 }}>Check-In Time</th>
                      <th style={{ padding: "10px 12px", fontWeight: 500, fontSize: 12 }}>Status / Flag</th>
                      <th style={{ padding: "10px 16px", fontWeight: 500, fontSize: 12, textAlign: "right" }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {missedCheckouts.map((sess: any) => (
                      <tr
                        key={sess.id}
                        style={{
                          borderBottom: "1px solid rgba(255, 255, 255, 0.04)",
                          transition: "background 150ms ease",
                        }}
                        className="hover:bg-white/[0.03]"
                      >
                        <td style={{ padding: "12px 16px", fontWeight: 500, color: "#FFFFFF" }}>
                          {sess.user?.name || sess.userId}
                        </td>
                        <td data-label="Date" style={{ padding: "12px 12px", color: "#CFCAC4" }}>
                          {sess.date}
                        </td>
                        <td data-label="Check-In Time" style={{ padding: "12px 12px", color: "#CFCAC4" }}>
                          {getTimeInTimezone(sess.checkInTime, firmTimezone).formatted}
                        </td>
                        <td data-label="Status / Flag" style={{ padding: "12px 12px" }}>
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              padding: "3px 10px",
                              borderRadius: 99,
                              fontSize: 11,
                              fontWeight: 500,
                              background: "rgba(255, 107, 94, 0.14)",
                              color: "#FF9A8F",
                              border: "1px solid rgba(255, 255, 255, 0.06)",
                            }}
                          >
                            {sess.flaggedReason || "Missed Checkout"}
                          </span>
                        </td>
                        <td data-label="Action" style={{ padding: "12px 16px", textAlign: "right" }}>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedMissedSession(sess);
                              setResolutionType("OFFICE_HOURS");
                              setResolutionNote("");
                            }}
                            className="b"
                            style={{
                              minHeight: 36,
                              padding: "0 18px",
                              background: "#2F7556",
                              color: "#FFFFFF",
                              fontSize: 12,
                              fontWeight: 600,
                            }}
                          >
                            Resolve
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── RESOLVE MISSED CHECKOUT MODAL ── */}
      {selectedMissedSession && (
        <div className="m-dialog"
          role="dialog"
          aria-modal="true"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 9999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "rgba(0, 0, 0, 0.75)",
            backdropFilter: "blur(4px)",
            padding: 20,
          }}
        >
          <div
            style={{
              background: "#161616",
              border: "1px solid #2B2B2B",
              borderRadius: 12,
              padding: "24px 28px",
              maxWidth: 460,
              width: "100%",
              boxShadow: "0 20px 40px rgba(0,0,0,0.6)",
              color: "#FFFFFF",
            }}
          >
            <h3 style={{ margin: "0 0 6px", fontSize: 16, fontWeight: 500, color: "#FFFFFF" }}>Resolve Missed Checkout</h3>
            <p style={{ margin: "0 0 16px", color: "#CFCAC4", fontSize: 12 }}>
              Resolving session for <strong style={{ color: "#FFFFFF" }}>{selectedMissedSession.user?.name || "Team member"}</strong> on <strong style={{ color: "#FFFFFF" }}>{selectedMissedSession.date}</strong>.
            </p>

            <div style={{ display: "flex", flexDirection: "column", gap: 14, marginBottom: 18 }}>
              <div>
                <label style={{ display: "block", fontSize: 11, fontWeight: 500, color: "#CFCAC4", marginBottom: 6 }}>
                  Resolution Strategy
                </label>
                <select
                  value={resolutionType}
                  onChange={(e: any) => setResolutionType(e.target.value)}
                  style={{
                    width: "100%",
                    padding: "10px 14px",
                    background: "#0D0D0D",
                    border: "1px solid #2B2B2B",
                    borderRadius: 8,
                    color: "#FFFFFF",
                    fontSize: 13,
                    fontFamily: "var(--font-sans)",
                  }}
                >
                  <option value="OFFICE_HOURS">Standard Office Closing Time (18:00)</option>
                  <option value="LAST_ACTIVITY">Last Recorded Task Activity</option>
                  <option value="CUSTOM">Custom Timestamp</option>
                </select>
              </div>

              {resolutionType === "CUSTOM" && (
                <div>
                  <label style={{ display: "block", fontSize: 11, fontWeight: 500, color: "#CFCAC4", marginBottom: 6 }}>
                    Custom Checkout Timestamp (UTC / ISO)
                  </label>
                  <input
                    type="datetime-local"
                    value={customCheckoutTime}
                    onChange={(e) => setCustomCheckoutTime(e.target.value)}
                    style={{
                      width: "100%",
                      padding: "10px 14px",
                      background: "#0D0D0D",
                      border: "1px solid #2B2B2B",
                      borderRadius: 8,
                      color: "#FFFFFF",
                      fontSize: 13,
                      fontFamily: "var(--font-sans)",
                    }}
                  />
                </div>
              )}

              <div>
                <label style={{ display: "block", fontSize: 11, fontWeight: 500, color: "#CFCAC4", marginBottom: 6 }}>
                  Mandatory Audit Resolution Note *
                </label>
                <textarea
                  rows={2}
                  required
                  value={resolutionNote}
                  onChange={(e) => setResolutionNote(e.target.value)}
                  placeholder="e.g. Employee forgot to clock out; verified office departure"
                  style={{
                    width: "100%",
                    padding: "10px 14px",
                    background: "#0D0D0D",
                    border: "1px solid #2B2B2B",
                    borderRadius: 8,
                    color: "#FFFFFF",
                    fontSize: 13,
                    fontFamily: "var(--font-sans)",
                    boxSizing: "border-box",
                  }}
                />
              </div>
            </div>

            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button
                type="button"
                onClick={() => setSelectedMissedSession(null)}
                className="b"
                style={{
                  minHeight: 44,
                  padding: "0 20px",
                  background: "transparent",
                  border: "1px solid #2B2B2B",
                  color: "#CFCAC4",
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleResolveMissedCheckout}
                disabled={submittingAtt || !resolutionNote.trim()}
                className="b"
                style={{
                  minHeight: 44,
                  padding: "0 22px",
                  background: "#2F7556",
                  color: "#FFFFFF",
                  fontWeight: 600,
                  opacity: submittingAtt || !resolutionNote.trim() ? 0.6 : 1,
                }}
              >
                {submittingAtt ? "Resolving..." : "Confirm Resolution"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── OPTION B: REPLACEMENT TASK PICKER MODAL ── */}
      {showReplacementModal && (
        <div className="m-dialog"
          role="dialog"
          aria-modal="true"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 9999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "rgba(0, 0, 0, 0.75)",
            backdropFilter: "blur(4px)",
            padding: 20,
          }}
        >
          <div
            style={{
              background: "#161616",
              border: "1px solid #2B2B2B",
              borderRadius: 12,
              padding: "24px 28px",
              maxWidth: 460,
              width: "100%",
              boxShadow: "0 20px 40px rgba(0,0,0,0.6)",
              color: "#FFFFFF",
            }}
          >
            <h3 style={{ margin: "0 0 6px", fontSize: 16, fontWeight: 500, color: "#FFA64D" }}>Select Replacement Task</h3>
            <p style={{ margin: "0 0 16px", color: "#CFCAC4", fontSize: 12 }}>
              Your pre-break task is completed or no longer available. You must select an authorized task to resume work tracking.
            </p>

            <div style={{ display: "flex", flexDirection: "column", gap: 14, marginBottom: 18 }}>
              <div>
                <label style={{ display: "block", fontSize: 11, fontWeight: 500, color: "#CFCAC4", marginBottom: 6 }}>
                  Project
                </label>
                <select
                  value={replacementProjectId}
                  onChange={(e) => {
                    setReplacementProjectId(e.target.value);
                    setReplacementTaskId("");
                  }}
                  style={{
                    width: "100%",
                    padding: "10px 14px",
                    background: "#0D0D0D",
                    border: "1px solid #2B2B2B",
                    borderRadius: 8,
                    color: "#FFFFFF",
                    fontSize: 13,
                    fontFamily: "var(--font-sans)",
                  }}
                >
                  <option value="">— Select project —</option>
                  {projects.map((p: any) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label style={{ display: "block", fontSize: 11, fontWeight: 500, color: "#CFCAC4", marginBottom: 6 }}>
                  Assigned Task
                </label>
                <select
                  value={replacementTaskId}
                  onChange={(e) => setReplacementTaskId(e.target.value)}
                  disabled={!replacementProjectId}
                  style={{
                    width: "100%",
                    padding: "10px 14px",
                    background: "#0D0D0D",
                    border: "1px solid #2B2B2B",
                    borderRadius: 8,
                    color: "#FFFFFF",
                    fontSize: 13,
                    fontFamily: "var(--font-sans)",
                    opacity: !replacementProjectId ? 0.5 : 1,
                  }}
                >
                  <option value="">— Select replacement task —</option>
                  {replacementProjectId && tasksForProject(replacementProjectId).map((t: any) => (
                    <option key={t.id} value={t.id}>{t.title}</option>
                  ))}
                </select>
              </div>
            </div>

            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button
                type="button"
                onClick={() => setShowReplacementModal(false)}
                className="b"
                style={{
                  minHeight: 44,
                  padding: "0 20px",
                  background: "transparent",
                  border: "1px solid #2B2B2B",
                  color: "#CFCAC4",
                }}
              >
                Remain on Break
              </button>
              <button
                type="button"
                onClick={handleConfirmReplacementResume}
                disabled={submittingAtt || !replacementProjectId || !replacementTaskId}
                className="b"
                style={{
                  minHeight: 44,
                  padding: "0 22px",
                  background: "#2F7556",
                  color: "#FFFFFF",
                  fontWeight: 600,
                  opacity: submittingAtt || !replacementProjectId || !replacementTaskId ? 0.6 : 1,
                }}
              >
                {submittingAtt ? "Resuming..." : "Resume Work"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── CHECKOUT SUMMARY PREVIEW & CONFIRMATION MODAL ── */}
      {showCheckoutModal && (
        <div className="m-dialog"
          role="dialog"
          aria-modal="true"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 9999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "rgba(0, 0, 0, 0.75)",
            backdropFilter: "blur(4px)",
            padding: 20,
          }}
        >
          <div
            style={{
              background: "#161616",
              border: "1px solid #2B2B2B",
              borderRadius: 12,
              padding: "24px 28px",
              maxWidth: 500,
              width: "100%",
              boxShadow: "0 20px 40px rgba(0,0,0,0.6)",
              color: "#FFFFFF",
            }}
          >
            <h3 style={{ margin: "0 0 6px", fontSize: 18, fontWeight: 500, color: "#FFFFFF" }}>
              {checkoutType === "interim" ? "Interim Shift Departure" : "Final Daily Checkout"}
            </h3>
            <p style={{ margin: "0 0 16px", color: "#CFCAC4", fontSize: 13 }}>
              {checkoutType === "interim"
                ? "This will pause your current shift and log completed time. You can return and start shift #2 later today."
                : "Review your full workday time breakdown before finalizing your attendance session."}
            </p>

            {previewLoading ? (
              <div style={{ padding: 24, textAlign: "center", color: "#8A8580" }}>Loading preview...</div>
            ) : previewData ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 14, marginBottom: 18 }}>
                {/* Stats Grid */}
                <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                  <div style={{ background: "rgba(0, 0, 0, 0.3)", padding: "12px 10px", borderRadius: 8, textAlign: "center" }}>
                    <div style={{ fontSize: 10, color: "#8A8580", textTransform: "uppercase", letterSpacing: ".05em" }}>Work Time</div>
                    <div style={{ fontSize: 18, fontWeight: 600, color: "#9FE8B5", marginTop: 4, fontVariantNumeric: "tabular-nums" }}>
                      {formatMinutes(previewData.totalWorkMinutes)}
                    </div>
                  </div>
                  <div style={{ background: "rgba(0, 0, 0, 0.3)", padding: "12px 10px", borderRadius: 8, textAlign: "center" }}>
                    <div style={{ fontSize: 10, color: "#8A8580", textTransform: "uppercase", letterSpacing: ".05em" }}>Break Time</div>
                    <div style={{ fontSize: 18, fontWeight: 600, color: "#FFC38A", marginTop: 4, fontVariantNumeric: "tabular-nums" }}>
                      {formatMinutes(previewData.totalBreakMinutes)}
                    </div>
                  </div>
                  <div style={{ background: "rgba(0, 0, 0, 0.3)", padding: "12px 10px", borderRadius: 8, textAlign: "center" }}>
                    <div style={{ fontSize: 10, color: "#8A8580", textTransform: "uppercase", letterSpacing: ".05em" }}>Elapsed</div>
                    <div style={{ fontSize: 18, fontWeight: 500, color: "#FFFFFF", marginTop: 4, fontVariantNumeric: "tabular-nums" }}>
                      {formatMinutes(previewData.totalElapsedMinutes)}
                    </div>
                  </div>
                </div>

                {/* Task Breakdown list */}
                {previewData.taskBreakdown?.length > 0 && (
                  <div>
                    <div style={{ fontSize: 10, fontWeight: 500, color: "#8A8580", textTransform: "uppercase", letterSpacing: ".05em", marginBottom: 6 }}>
                      Task Timesheet Breakdown
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 120, overflowY: "auto" }}>
                      {previewData.taskBreakdown.map((tb: any) => (
                        <div key={tb.taskId} style={{ display: "flex", justifyContent: "space-between", fontSize: 12, padding: "6px 10px", background: "rgba(0, 0, 0, 0.25)", borderRadius: 6 }}>
                          <span style={{ color: "#FFFFFF" }}>{tasks.find((t: any) => t.id === tb.taskId)?.title || tb.taskId}</span>
                          <span style={{ fontWeight: 600, color: "#9FE8B5" }}>{formatMinutes(tb.minutes)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <label style={{ display: "block", fontSize: 11, fontWeight: 500, color: "#CFCAC4", marginBottom: 6 }}>
                    Checkout Note (Optional)
                  </label>
                  <input
                    type="text"
                    value={checkoutNote}
                    onChange={(e) => setCheckoutNote(e.target.value)}
                    placeholder="e.g. Half-day client meeting / End of regular workday"
                    style={{
                      width: "100%",
                      padding: "10px 14px",
                      background: "#0D0D0D",
                      border: "1px solid #2B2B2B",
                      borderRadius: 8,
                      color: "#FFFFFF",
                      fontSize: 13,
                      fontFamily: "var(--font-sans)",
                      boxSizing: "border-box",
                    }}
                  />
                </div>
              </div>
            ) : null}

            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button
                type="button"
                onClick={() => setShowCheckoutModal(false)}
                className="b"
                style={{
                  minHeight: 44,
                  padding: "0 20px",
                  background: "transparent",
                  border: "1px solid #2B2B2B",
                  color: "#CFCAC4",
                }}
              >
                Cancel
              </button>
              {checkoutType === "interim" ? (
                <button
                  type="button"
                  onClick={handleInterimDeparture}
                  disabled={submittingAtt}
                  className="b"
                  style={{
                    minHeight: 44,
                    padding: "0 22px",
                    background: "#2F7556",
                    color: "#FFFFFF",
                    fontWeight: 600,
                  }}
                >
                  {submittingAtt ? "Recording..." : "Confirm Interim Departure"}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleConfirmFinalCheckout}
                  disabled={submittingAtt}
                  className="b"
                  style={{
                    minHeight: 44,
                    padding: "0 22px",
                    background: "rgba(255, 107, 94, 0.15)",
                    border: "1px solid rgba(255, 107, 94, 0.3)",
                    color: "#FF9A8F",
                    fontWeight: 600,
                  }}
                >
                  {submittingAtt ? "Finalizing..." : "Confirm Final Checkout"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  </div>
);
}
