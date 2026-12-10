"use client";

import React, { useState, useMemo } from "react";
import {
  CalendarDays,
  Clock,
  Plus,
  Trash2,
  Edit2,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Info,
  Calendar,
  Sparkles,
} from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { toast } from "@/lib/store/toast.store";
import { useFirmSettings, useUpdateFirmSettings } from "@/hooks/useSettings";
import {
  useHolidays,
  useHolidayMutations,
  useReconcilePreview,
  FirmHolidayItem,
} from "@/hooks/useHolidays";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";

const SATURDAY_OPTIONS = [
  { value: "all_off", label: "All Saturdays Off (Recommended)" },
  { value: "second_fourth_off", label: "2nd & 4th Saturday Off (Alternate)" },
  { value: "first_third_off", label: "1st & 3rd Saturday Off" },
  { value: "all_working", label: "All Saturdays Working" },
];

const DAY_LABELS = [
  { day: 1, label: "Mon" },
  { day: 2, label: "Tue" },
  { day: 3, label: "Wed" },
  { day: 4, label: "Thu" },
  { day: 5, label: "Fri" },
  { day: 6, label: "Sat" },
  { day: 7, label: "Sun" },
];

export function WorkingDaysHolidaysSection() {
  const firm = useAuthStore((s) => s.firm);
  const firmId = firm?.id || "";

  const currentYear = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);

  // Settings query & mutation
  const { data: serverFirm } = useFirmSettings(firmId);
  const updateSettingsMut = useUpdateFirmSettings(firmId);
  const liveFirm = serverFirm ?? firm;

  // Holidays query & mutations
  const { data: holidaysData, isLoading: isLoadingHolidays } = useHolidays(firmId, selectedYear);
  const holidays = holidaysData?.holidays || [];
  const holidayMutations = useHolidayMutations(firmId);

  // Reconciliation preview query
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const {
    data: previewData,
    isLoading: isLoadingPreview,
    refetch: refetchPreview,
  } = useReconcilePreview(firmId, isPreviewOpen);

  // Work Schedule Local State
  const [scheduleEditing, setScheduleEditing] = useState(false);
  const [workweekDays, setWorkweekDays] = useState<number[]>(
    Array.isArray(liveFirm?.workweekDays) && liveFirm.workweekDays.length > 0
      ? liveFirm.workweekDays
      : [1, 2, 3, 4, 5]
  );
  const [saturdayPolicy, setSaturdayPolicy] = useState<string>(
    liveFirm?.saturdayPolicy || "all_off"
  );

  // Sync state when firm settings load
  React.useEffect(() => {
    if (liveFirm) {
      if (Array.isArray(liveFirm.workweekDays) && liveFirm.workweekDays.length > 0) {
        setWorkweekDays(liveFirm.workweekDays);
      }
      if (liveFirm.saturdayPolicy) {
        setSaturdayPolicy(liveFirm.saturdayPolicy);
      }
    }
  }, [liveFirm]);

  // Holiday Modal State
  const [holidayModalOpen, setHolidayModalOpen] = useState(false);
  const [editingHoliday, setEditingHoliday] = useState<FirmHolidayItem | null>(null);
  const [holidayName, setHolidayName] = useState("");
  const [holidayDate, setHolidayDate] = useState("");
  const [holidayIsRecurring, setHolidayIsRecurring] = useState(false);
  const [holidayDescription, setHolidayDescription] = useState("");
  const [holidayError, setHolidayError] = useState("");

  // Delete Confirm State
  const [deletingHoliday, setDeletingHoliday] = useState<FirmHolidayItem | null>(null);

  // Reconcile Confirm State
  const [isReconciling, setIsReconciling] = useState(false);

  // Handle Day Toggle
  const toggleWorkweekDay = (day: number) => {
    if (!scheduleEditing) return;
    setWorkweekDays((prev) => {
      if (prev.includes(day)) {
        if (prev.length <= 1) return prev; // Keep at least 1 working day
        return prev.filter((d) => d !== day).sort((a, b) => a - b);
      } else {
        return [...prev, day].sort((a, b) => a - b);
      }
    });
  };

  // Save Schedule
  const handleSaveSchedule = async () => {
    try {
      await updateSettingsMut.mutateAsync({
        workweekDays,
        saturdayPolicy,
      });
      useAuthStore.setState((s) => ({
        ...s,
        firm: s.firm
          ? {
              ...s.firm,
              workweekDays,
              saturdayPolicy,
            }
          : null,
      }));
      toast("Working schedule and Saturday rules updated successfully", "success");
      setScheduleEditing(false);
    } catch (err: any) {
      toast(err.message || "Failed to update working schedule", "error");
    }
  };

  const handleCancelSchedule = () => {
    if (liveFirm) {
      setWorkweekDays(
        Array.isArray(liveFirm.workweekDays) && liveFirm.workweekDays.length > 0
          ? liveFirm.workweekDays
          : [1, 2, 3, 4, 5]
      );
      setSaturdayPolicy(liveFirm.saturdayPolicy || "all_off");
    }
    setScheduleEditing(false);
  };

  // Open Add Holiday
  const handleOpenAddHoliday = () => {
    setEditingHoliday(null);
    setHolidayName("");
    setHolidayDate(`${selectedYear}-01-01`);
    setHolidayIsRecurring(false);
    setHolidayDescription("");
    setHolidayError("");
    setHolidayModalOpen(true);
  };

  // Open Edit Holiday
  const handleOpenEditHoliday = (item: FirmHolidayItem) => {
    setEditingHoliday(item);
    setHolidayName(item.name);
    setHolidayDate(item.date);
    setHolidayIsRecurring(item.isRecurring);
    setHolidayDescription(item.description || "");
    setHolidayError("");
    setHolidayModalOpen(true);
  };

  // Save Holiday (Create / Update)
  const handleSaveHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = holidayName.trim();
    if (!trimmedName) {
      return setHolidayError("Holiday name is required");
    }
    if (!holidayDate) {
      return setHolidayError("Date is required");
    }

    try {
      if (editingHoliday) {
        await holidayMutations.updateHoliday.mutateAsync({
          id: editingHoliday.id,
          name: trimmedName,
          date: holidayDate,
          isRecurring: holidayIsRecurring,
          description: holidayDescription.trim() || undefined,
        });
        toast(`Holiday "${trimmedName}" updated`, "success");
      } else {
        await holidayMutations.createHoliday.mutateAsync({
          name: trimmedName,
          date: holidayDate,
          isRecurring: holidayIsRecurring,
          description: holidayDescription.trim() || undefined,
        });
        toast(`Holiday "${trimmedName}" added`, "success");
      }
      setHolidayModalOpen(false);
    } catch (err: any) {
      setHolidayError(err.message || "Failed to save holiday");
    }
  };

  // Confirm Delete
  const handleDeleteHoliday = async () => {
    if (!deletingHoliday) return;
    try {
      await holidayMutations.deleteHoliday.mutateAsync(deletingHoliday.id);
      toast(`Holiday "${deletingHoliday.name}" deleted`, "success");
      setDeletingHoliday(null);
    } catch (err: any) {
      toast(err.message || "Failed to delete holiday", "error");
    }
  };

  // Execute Deadline Reconciliation
  const handleExecuteReconcile = async () => {
    setIsReconciling(true);
    try {
      const res = await holidayMutations.reconcileDeadlines.mutateAsync();
      toast(
        res.shiftedCount > 0
          ? `Successfully reconciled ${res.shiftedCount} task deadline(s)`
          : "All active task deadlines are already aligned with working days",
        "success"
      );
      setIsPreviewOpen(false);
    } catch (err: any) {
      toast(err.message || "Failed to reconcile deadlines", "error");
    } finally {
      setIsReconciling(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 28, maxWidth: 1040 }}>
      {/* ── Section Header ── */}
      <div>
        <h2
          style={{
            fontSize: "22px",
            fontWeight: 600,
            color: "var(--color-text-primary)",
            margin: "0 0 6px 0",
            letterSpacing: "-0.01em",
          }}
        >
          Working Days & Holidays
        </h2>
        <p style={{ fontSize: "13px", color: "var(--color-text-muted)", margin: 0 }}>
          Configure firm working schedule, recurring weekly offs, Saturday policies, statutory holidays, and automatic deadline reconciliation.
        </p>
      </div>

      {/* ── Card 1: Work Schedule & Saturday Rules ── */}
      <div
        style={{
          background: "var(--color-bg-card)",
          border: "1px solid var(--color-border)",
          borderRadius: "var(--radius-lg)",
          padding: "24px",
        }}
      >
        <div className="m-wrap" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div
              className="m-noshrink"
              style={{
                width: 40,
                height: 40,
                borderRadius: "var(--radius-md)",
                background: "rgba(47, 117, 86, 0.15)",
                border: "1px solid rgba(111, 220, 149, 0.25)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "var(--color-accent)",
              }}
            >
              <Clock size={18} strokeWidth={1.8} />
            </div>
            <div>
              <h3 style={{ fontSize: "15px", fontWeight: 600, color: "var(--color-text-primary)", margin: 0 }}>
                Weekly Work Schedule & Offs
              </h3>
              <p style={{ fontSize: "12px", color: "var(--color-text-muted)", margin: "2px 0 0" }}>
                Active working days dictate task deadline rules, leave calculations, and attendance expectations.
              </p>
            </div>
          </div>

          <div>
            {!scheduleEditing ? (
              <button
                type="button"
                onClick={() => setScheduleEditing(true)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "8px 14px",
                  borderRadius: "var(--radius-sm)",
                  background: "transparent",
                  border: "1px solid var(--color-border)",
                  color: "var(--color-text-primary)",
                  fontSize: "12px",
                  fontWeight: 500,
                  cursor: "pointer",
                }}
              >
                <Edit2 size={13} strokeWidth={1.8} />
                Edit Schedule
              </button>
            ) : (
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  onClick={handleCancelSchedule}
                  disabled={updateSettingsMut.isPending}
                  style={{
                    padding: "8px 14px",
                    borderRadius: "var(--radius-sm)",
                    background: "transparent",
                    border: "1px solid var(--color-border)",
                    color: "var(--color-text-secondary)",
                    fontSize: "12px",
                    cursor: "pointer",
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveSchedule}
                  disabled={updateSettingsMut.isPending}
                  style={{
                    padding: "8px 16px",
                    borderRadius: "var(--radius-sm)",
                    background: "var(--color-accent)",
                    color: "#080808",
                    border: "none",
                    fontSize: "12px",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  {updateSettingsMut.isPending ? "Saving..." : "Save Schedule"}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Days Pill Toggle */}
        <div style={{ marginBottom: 22 }}>
          <label style={{ display: "block", fontSize: "12px", fontWeight: 500, color: "var(--color-text-secondary)", marginBottom: 8 }}>
            Designated Working Days
          </label>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {DAY_LABELS.map(({ day, label }) => {
              const isActive = workweekDays.includes(day);
              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => toggleWorkweekDay(day)}
                  disabled={!scheduleEditing}
                  style={{
                    padding: "8px 18px",
                    borderRadius: "var(--radius-sm)",
                    fontSize: "12px",
                    fontWeight: 600,
                    border: isActive
                      ? "1px solid var(--color-accent)"
                      : "1px solid var(--color-border)",
                    background: isActive ? "rgba(47, 117, 86, 0.25)" : "var(--color-bg-canvas)",
                    color: isActive ? "var(--color-accent)" : "var(--color-text-muted)",
                    cursor: scheduleEditing ? "pointer" : "default",
                    opacity: !scheduleEditing && !isActive ? 0.6 : 1,
                    transition: "all 0.15s ease",
                  }}
                >
                  {label} {isActive ? "✓" : ""}
                </button>
              );
            })}
          </div>
          {scheduleEditing && (
            <p style={{ fontSize: "11px", color: "var(--color-text-muted)", marginTop: 6 }}>
              Click to toggle regular working days. Unselected days are treated as weekly offs.
            </p>
          )}
        </div>

        {/* Saturday Specific Policy */}
        <div>
          <label style={{ display: "block", fontSize: "12px", fontWeight: 500, color: "var(--color-text-secondary)", marginBottom: 8 }}>
            Saturday Policy
          </label>
          <div style={{ maxWidth: 420 }}>
            <select
              value={saturdayPolicy}
              onChange={(e) => setSaturdayPolicy(e.target.value)}
              disabled={!scheduleEditing}
              style={{
                width: "100%",
                padding: "9px 12px",
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--color-border)",
                background: !scheduleEditing ? "var(--color-bg-canvas)" : "#0D0D0D",
                color: "var(--color-text-primary)",
                fontSize: "13px",
                cursor: scheduleEditing ? "pointer" : "default",
                outline: "none",
              }}
            >
              {SATURDAY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <p style={{ fontSize: "11px", color: "var(--color-text-muted)", marginTop: 6 }}>
            {saturdayPolicy === "all_off" && "Every Saturday is non-working. No tasks can be scheduled on Saturdays."}
            {saturdayPolicy === "second_fourth_off" && "1st, 3rd & 5th Saturdays are working days; 2nd & 4th Saturdays are non-working."}
            {saturdayPolicy === "first_third_off" && "1st & 3rd Saturdays are non-working; 2nd, 4th & 5th Saturdays are working."}
            {saturdayPolicy === "all_working" && "All Saturdays are treated as regular business working days."}
          </p>
        </div>
      </div>

      {/* ── Card 2: Firm Holidays & Festivals ── */}
      <div
        style={{
          background: "var(--color-bg-card)",
          border: "1px solid var(--color-border)",
          borderRadius: "var(--radius-lg)",
          padding: "24px",
        }}
      >
        <div className="m-wrap" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div
              className="m-noshrink"
              style={{
                width: 40,
                height: 40,
                borderRadius: "var(--radius-md)",
                background: "rgba(111, 220, 149, 0.12)",
                border: "1px solid rgba(111, 220, 149, 0.25)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "var(--color-accent)",
              }}
            >
              <CalendarDays size={18} strokeWidth={1.8} />
            </div>
            <div>
              <h3 style={{ fontSize: "15px", fontWeight: 600, color: "var(--color-text-primary)", margin: 0 }}>
                Firm Holidays & Festivals
              </h3>
              <p style={{ fontSize: "12px", color: "var(--color-text-muted)", margin: "2px 0 0" }}>
                Designated public holidays, festivals, and firm shutdowns.
              </p>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {/* Year Selector */}
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              style={{
                padding: "7px 10px",
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--color-border)",
                background: "#0D0D0D",
                color: "var(--color-text-primary)",
                fontSize: "12px",
                cursor: "pointer",
                outline: "none",
              }}
            >
              {[currentYear - 1, currentYear, currentYear + 1, currentYear + 2].map((yr) => (
                <option key={yr} value={yr}>
                  {yr} Calendar
                </option>
              ))}
            </select>

            {/* Add Holiday Button */}
            <button
              type="button"
              onClick={handleOpenAddHoliday}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "8px 14px",
                borderRadius: "var(--radius-sm)",
                background: "var(--color-accent)",
                color: "#080808",
                border: "none",
                fontSize: "12px",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              <Plus size={14} strokeWidth={2.2} />
              Add Holiday
            </button>
          </div>
        </div>

        {/* Holidays Table */}
        {isLoadingHolidays ? (
          <div style={{ padding: "32px 0", textAlign: "center", color: "var(--color-text-muted)", fontSize: "13px" }}>
            Loading firm holidays...
          </div>
        ) : holidays.length === 0 ? (
          <div
            style={{
              padding: "36px 16px",
              textAlign: "center",
              background: "var(--color-bg-canvas)",
              borderRadius: "var(--radius-md)",
              border: "1px dashed var(--color-border)",
            }}
          >
            <Calendar size={32} style={{ color: "var(--color-text-muted)", marginBottom: 8, opacity: 0.5 }} />
            <p style={{ fontSize: "13px", fontWeight: 500, color: "var(--color-text-secondary)", margin: 0 }}>
              No holidays configured for {selectedYear}
            </p>
            <p style={{ fontSize: "12px", color: "var(--color-text-muted)", margin: "4px 0 16px" }}>
              Add firm statutory holidays, cultural festivals, or annual office closures.
            </p>
            <button
              type="button"
              onClick={handleOpenAddHoliday}
              style={{
                padding: "7px 14px",
                borderRadius: "var(--radius-sm)",
                background: "transparent",
                border: "1px solid var(--color-border)",
                color: "var(--color-text-primary)",
                fontSize: "12px",
                cursor: "pointer",
              }}
            >
              + Add First Holiday
            </button>
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
              <thead>
                <tr style={{ borderBottom: "1px solid var(--color-border)", textAlign: "left" }}>
                  <th style={{ padding: "10px 12px", color: "var(--color-text-muted)", fontWeight: 500 }}>Date</th>
                  <th style={{ padding: "10px 12px", color: "var(--color-text-muted)", fontWeight: 500 }}>Holiday Name</th>
                  <th style={{ padding: "10px 12px", color: "var(--color-text-muted)", fontWeight: 500 }}>Type</th>
                  <th style={{ padding: "10px 12px", color: "var(--color-text-muted)", fontWeight: 500 }}>Description</th>
                  <th style={{ padding: "10px 12px", color: "var(--color-text-muted)", fontWeight: 500, textAlign: "right" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {holidays.map((h) => (
                  <tr
                    key={h.id}
                    style={{
                      borderBottom: "1px solid rgba(255, 255, 255, 0.04)",
                      transition: "background 0.15s ease",
                    }}
                  >
                    <td style={{ padding: "12px", color: "var(--color-text-primary)", fontWeight: 500 }}>
                      {h.date}
                    </td>
                    <td data-label="Holiday Name" style={{ padding: "12px", color: "var(--color-text-primary)", fontWeight: 600 }}>
                      {h.name}
                    </td>
                    <td data-label="Type" style={{ padding: "12px" }}>
                      {h.isRecurring ? (
                        <span
                          style={{
                            fontSize: "11px",
                            padding: "3px 8px",
                            borderRadius: "12px",
                            background: "rgba(111, 220, 149, 0.15)",
                            color: "var(--color-accent)",
                            border: "1px solid rgba(111, 220, 149, 0.3)",
                          }}
                        >
                          Annual Recurring
                        </span>
                      ) : (
                        <span
                          style={{
                            fontSize: "11px",
                            padding: "3px 8px",
                            borderRadius: "12px",
                            background: "rgba(255, 255, 255, 0.05)",
                            color: "var(--color-text-muted)",
                            border: "1px solid var(--color-border)",
                          }}
                        >
                          One-off ({h.date.slice(0, 4)})
                        </span>
                      )}
                    </td>
                    <td data-label="Description" style={{ padding: "12px", color: "var(--color-text-muted)", fontSize: "12px" }}>
                      {h.description || "—"}
                    </td>
                    <td data-label="Actions" style={{ padding: "12px", textAlign: "right" }}>
                      <div style={{ display: "inline-flex", gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => handleOpenEditHoliday(h)}
                          title="Edit Holiday"
                          style={{
                            padding: "6px",
                            borderRadius: "var(--radius-sm)",
                            background: "transparent",
                            border: "1px solid var(--color-border)",
                            color: "var(--color-text-secondary)",
                            cursor: "pointer",
                          }}
                        >
                          <Edit2 size={13} strokeWidth={1.8} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingHoliday(h)}
                          title="Delete Holiday"
                          style={{
                            padding: "6px",
                            borderRadius: "var(--radius-sm)",
                            background: "transparent",
                            border: "1px solid rgba(239, 68, 68, 0.3)",
                            color: "var(--color-destructive)",
                            cursor: "pointer",
                          }}
                        >
                          <Trash2 size={13} strokeWidth={1.8} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ── Card 3: Deadline Reconciliation Engine ── */}
      <div
        style={{
          background: "var(--color-bg-card)",
          border: "1px solid var(--color-border)",
          borderRadius: "var(--radius-lg)",
          padding: "24px",
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16 }}>
          <div style={{ display: "flex", gap: 14 }}>
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: "var(--radius-md)",
                background: "rgba(245, 158, 11, 0.12)",
                border: "1px solid rgba(245, 158, 11, 0.25)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#F59E0B",
                flexShrink: 0,
              }}
            >
              <RefreshCw size={18} strokeWidth={1.8} />
            </div>
            <div>
              <h3 style={{ fontSize: "15px", fontWeight: 600, color: "var(--color-text-primary)", margin: 0 }}>
                Automated Deadline Reconciliation
              </h3>
              <p style={{ fontSize: "12px", color: "var(--color-text-muted)", margin: "4px 0 10px", lineHeight: 1.5 }}>
                When firm holidays or weekly offs are updated, existing active task completion dates that land on non-working days can be automatically moved forward to the next valid working day. Contractual project handover dates remain strictly locked.
              </p>
              <div style={{ display: "flex", gap: 10 }}>
                <button
                  type="button"
                  onClick={() => {
                    setIsPreviewOpen(true);
                    refetchPreview();
                  }}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "8px 14px",
                    borderRadius: "var(--radius-sm)",
                    background: "transparent",
                    border: "1px solid var(--color-border)",
                    color: "var(--color-text-primary)",
                    fontSize: "12px",
                    fontWeight: 500,
                    cursor: "pointer",
                  }}
                >
                  <RefreshCw size={13} strokeWidth={1.8} />
                  Preview Calendar Impact
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Inline Preview Panel */}
        {isPreviewOpen && (
          <div
            style={{
              marginTop: 20,
              padding: "16px",
              background: "var(--color-bg-canvas)",
              borderRadius: "var(--radius-md)",
              border: "1px solid var(--color-border)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
              <div>
                <h4 style={{ fontSize: "14px", fontWeight: 600, color: "var(--color-text-primary)", margin: 0 }}>
                  Reconciliation Impact Preview
                </h4>
                <p style={{ fontSize: "12px", color: "var(--color-text-muted)", margin: "2px 0 0" }}>
                  {isLoadingPreview
                    ? "Scanning active project tasks..."
                    : previewData?.totalAffected === 0
                    ? "All active task deadlines already align with valid firm working days."
                    : `${previewData?.totalAffected} active task(s) currently land on non-working days.`}
                </p>
              </div>

              {!isLoadingPreview && previewData && previewData.totalAffected > 0 && (
                <button
                  type="button"
                  onClick={handleExecuteReconcile}
                  disabled={isReconciling}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "8px 16px",
                    borderRadius: "var(--radius-sm)",
                    background: "var(--color-accent)",
                    color: "#080808",
                    border: "none",
                    fontSize: "12px",
                    fontWeight: 600,
                    cursor: isReconciling ? "not-allowed" : "pointer",
                  }}
                >
                  {isReconciling ? "Shifting Deadlines..." : `Apply & Shift ${previewData.totalAffected} Task(s)`}
                </button>
              )}
            </div>

            {isLoadingPreview ? (
              <div style={{ padding: "24px 0", textAlign: "center", color: "var(--color-text-muted)", fontSize: "12px" }}>
                Calculating impact...
              </div>
            ) : previewData?.totalAffected === 0 ? (
              <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--color-accent)", fontSize: "12px" }}>
                <CheckCircle2 size={16} />
                <span>Zero conflicts found. No task deadline movements required.</span>
              </div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                {previewData?.atRiskCount ? (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      padding: "8px 12px",
                      background: "rgba(245, 158, 11, 0.12)",
                      border: "1px solid rgba(245, 158, 11, 0.25)",
                      borderRadius: "var(--radius-sm)",
                      color: "#F59E0B",
                      fontSize: "12px",
                      marginBottom: 12,
                    }}
                  >
                    <AlertTriangle size={15} />
                    <span>
                      {previewData.atRiskCount} task(s) will be marked <strong>At Risk</strong> because shifting pushes them past their milestone or project completion date.
                    </span>
                  </div>
                ) : null}

                <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
                  <thead>
                    <tr style={{ borderBottom: "1px solid var(--color-border)", textAlign: "left" }}>
                      <th style={{ padding: "8px 10px", color: "var(--color-text-muted)" }}>Task</th>
                      <th style={{ padding: "8px 10px", color: "var(--color-text-muted)" }}>Project / Milestone</th>
                      <th style={{ padding: "8px 10px", color: "var(--color-text-muted)" }}>Current Due Date</th>
                      <th style={{ padding: "8px 10px", color: "var(--color-text-muted)" }}>Reason</th>
                      <th style={{ padding: "8px 10px", color: "var(--color-text-muted)" }}>Proposed Working Day</th>
                      <th style={{ padding: "8px 10px", color: "var(--color-text-muted)" }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewData?.items.map((item) => (
                      <tr key={item.taskId} style={{ borderBottom: "1px solid rgba(255, 255, 255, 0.04)" }}>
                        <td style={{ padding: "10px", color: "var(--color-text-primary)", fontWeight: 500 }}>
                          {item.title}
                        </td>
                        <td data-label="Project / Milestone" style={{ padding: "10px", color: "var(--color-text-muted)" }}>
                          {item.projectName}
                          {item.stageName ? ` • ${item.stageName}` : ""}
                        </td>
                        <td data-label="Current Due Date" style={{ padding: "10px", color: "#EF4444", textDecoration: "line-through" }}>
                          {item.oldDueDate}
                        </td>
                        <td data-label="Reason" style={{ padding: "10px", color: "var(--color-text-muted)" }}>
                          {item.nonWorkingReason}
                        </td>
                        <td data-label="Proposed Working Day" style={{ padding: "10px", color: "var(--color-accent)", fontWeight: 600 }}>
                          {item.newDueDate}
                        </td>
                        <td data-label="Status" style={{ padding: "10px" }}>
                          {item.isAtRisk ? (
                            <span
                              style={{
                                fontSize: "11px",
                                padding: "2px 6px",
                                borderRadius: "8px",
                                background: "rgba(245, 158, 11, 0.15)",
                                color: "#F59E0B",
                                border: "1px solid rgba(245, 158, 11, 0.3)",
                              }}
                              title={item.riskReason}
                            >
                              ⚠️ At Risk
                            </span>
                          ) : (
                            <span
                              style={{
                                fontSize: "11px",
                                padding: "2px 6px",
                                borderRadius: "8px",
                                background: "rgba(111, 220, 149, 0.15)",
                                color: "var(--color-accent)",
                              }}
                            >
                              Clean Shift
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── Modal: Add / Edit Holiday ── */}
      {holidayModalOpen && (
        <div className="m-dialog"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0, 0, 0, 0.75)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            backdropFilter: "blur(4px)",
          }}
        >
          <div
            style={{
              background: "var(--color-bg-card)",
              border: "1px solid var(--color-border)",
              borderRadius: "var(--radius-lg)",
              width: "100%",
              maxWidth: 480,
              padding: "24px",
              boxShadow: "0 20px 40px rgba(0, 0, 0, 0.6)",
            }}
          >
            <h3 style={{ fontSize: "16px", fontWeight: 600, color: "var(--color-text-primary)", margin: "0 0 16px 0" }}>
              {editingHoliday ? "Edit Firm Holiday" : "Add Firm Holiday"}
            </h3>

            {holidayError && (
              <div
                style={{
                  padding: "8px 12px",
                  background: "rgba(239, 68, 68, 0.15)",
                  border: "1px solid rgba(239, 68, 68, 0.3)",
                  borderRadius: "var(--radius-sm)",
                  color: "#EF4444",
                  fontSize: "12px",
                  marginBottom: 16,
                }}
              >
                {holidayError}
              </div>
            )}

            <form onSubmit={handleSaveHoliday} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div>
                <label style={{ display: "block", fontSize: "12px", fontWeight: 500, color: "var(--color-text-secondary)", marginBottom: 6 }}>
                  Holiday / Festival Name *
                </label>
                <input
                  type="text"
                  value={holidayName}
                  onChange={(e) => setHolidayName(e.target.value)}
                  placeholder="e.g. Diwali, Independence Day, Annual Shutdown"
                  style={{
                    width: "100%",
                    padding: "9px 12px",
                    borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--color-border)",
                    background: "var(--color-bg-input)",
                    color: "var(--color-text-primary)",
                    fontSize: "13px",
                    outline: "none",
                  }}
                  autoFocus
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "12px", fontWeight: 500, color: "var(--color-text-secondary)", marginBottom: 6 }}>
                  Date *
                </label>
                <input
                  type="date"
                  value={holidayDate}
                  onChange={(e) => setHolidayDate(e.target.value)}
                  style={{
                    width: "100%",
                    padding: "9px 12px",
                    borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--color-border)",
                    background: "var(--color-bg-input)",
                    color: "var(--color-text-primary)",
                    fontSize: "13px",
                    outline: "none",
                  }}
                />
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 4 }}>
                <input
                  type="checkbox"
                  id="recurring-checkbox"
                  checked={holidayIsRecurring}
                  onChange={(e) => setHolidayIsRecurring(e.target.checked)}
                  style={{ cursor: "pointer", width: 16, height: 16 }}
                />
                <label htmlFor="recurring-checkbox" style={{ fontSize: "13px", color: "var(--color-text-primary)", cursor: "pointer" }}>
                  Annual Recurring Holiday (repeats on same date each year)
                </label>
              </div>

              <div>
                <label style={{ display: "block", fontSize: "12px", fontWeight: 500, color: "var(--color-text-secondary)", marginBottom: 6 }}>
                  Notes / Description (Optional)
                </label>
                <textarea
                  value={holidayDescription}
                  onChange={(e) => setHolidayDescription(e.target.value)}
                  placeholder="Additional context or closure notice..."
                  rows={2}
                  style={{
                    width: "100%",
                    padding: "9px 12px",
                    borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--color-border)",
                    background: "var(--color-bg-input)",
                    color: "var(--color-text-primary)",
                    fontSize: "13px",
                    outline: "none",
                    resize: "vertical",
                  }}
                />
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 12 }}>
                <button
                  type="button"
                  onClick={() => setHolidayModalOpen(false)}
                  style={{
                    padding: "8px 14px",
                    borderRadius: "var(--radius-sm)",
                    background: "transparent",
                    border: "1px solid var(--color-border)",
                    color: "var(--color-text-secondary)",
                    fontSize: "12px",
                    cursor: "pointer",
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={holidayMutations.createHoliday.isPending || holidayMutations.updateHoliday.isPending}
                  style={{
                    padding: "8px 18px",
                    borderRadius: "var(--radius-sm)",
                    background: "var(--color-accent)",
                    color: "#080808",
                    border: "none",
                    fontSize: "12px",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  {holidayMutations.createHoliday.isPending || holidayMutations.updateHoliday.isPending
                    ? "Saving..."
                    : editingHoliday
                    ? "Update Holiday"
                    : "Add Holiday"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Dialog: Confirm Delete Holiday ── */}
      <ConfirmDialog
        isOpen={Boolean(deletingHoliday)}
        title="Delete Firm Holiday"
        description={`Are you sure you want to remove "${deletingHoliday?.name}" (${deletingHoliday?.date}) from the firm holiday calendar?`}
        confirmLabel="Delete Holiday"
        cancelLabel="Cancel"
        isDestructive={true}
        onConfirm={handleDeleteHoliday}
        onCancel={() => setDeletingHoliday(null)}
      />
    </div>
  );
}
