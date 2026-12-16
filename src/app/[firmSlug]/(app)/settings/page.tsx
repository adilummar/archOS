"use client";
/**
 * Settings — admin-only firm configuration hub.
 * Sections: Firm Profile | Team & Roles | Portal Settings | Leave Settings | Notification Preferences
 */

import { isAtLimit, usageText } from "@/lib/project-usage";
import { dayText } from "@/lib/subscription";
import { useEffect, useState, Suspense } from "react";
import { useRouter, usePathname, useSearchParams, useParams } from "next/navigation";
import Link from "next/link";
import { getVisibleSettingsNav, resolveActiveSection, type SettingsSection, type SettingsGroupIcon } from "@/lib/settings-nav";
import {
  ArrowLeft,
  Building2,
  Users,
  Globe,
  CalendarDays,
  Bell,
  Clock,
  Receipt,
  Sliders,
  Edit2,
  Save,
  X,
  ChevronDown,
  ChevronRight,
  RotateCcw,
  Ban,
  ShieldOff,
  Check,
  LayoutTemplate,
  GripVertical,
  Plus,
  Trash2,
  Copy,
  Star,
  Layers,
  Workflow,
  Wallet,
} from "lucide-react";
import { CompanyDetailsSection } from "@/components/settings/CompanyDetailsSection";
import { ProjectCategoriesSection } from "@/components/settings/ProjectCategoriesSection";
import { WorkingDaysHolidaysSection } from "@/components/settings/WorkingDaysHolidaysSection";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useAuthStore } from "@/lib/store/auth.store";
import { canViewProjectFinance } from "@/lib/project-finance";
import { canManageTemplates } from "@/lib/template-permissions";
import { useFirmStore } from "@/lib/store/firm.store";
import { toast } from "@/lib/store/toast.store";
import { useFirmSettings, useUpdateFirmSettings } from "@/hooks/useSettings";
import { useCreateTemplate, useDeleteTemplate, useTemplates, useUpdateTemplate } from "@/hooks/useTemplates";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { DEFAULT_RESIDENTIAL_TEMPLATE_STAGES } from "@/lib/project-template";
import { Avatar } from "@/components/shared/Avatar";
import { passwordProblem } from "@/lib/password-policy";
import { addStaffMember, changeStaffPassword, editStaffMember, suspendStaffMember, unsuspendStaffMember } from "@/app/actions/staff.actions";
import { useAddStaff, useStaff } from "@/hooks/useStaff";
import { EMPLOYMENT_TYPES, EMPLOYMENT_TYPE_LABEL } from "@/lib/staff-profile-shared";
import { DEPARTMENT_SUGGESTIONS } from "@/components/staff/StaffDetailFields";
import { useQueryClient } from "@tanstack/react-query";
import { invalidateStaffData } from "@/lib/query-invalidation";
import { Key } from "lucide-react";
import { StatusBadge } from "@/components/shared/StatusBadge";
import type { User, Role, ProjectTemplate, TemplateStage, TemplateTask } from "@/lib/store/types";

// ─── Types ────────────────────────────────────────────────────────────────────

type Section = SettingsSection;


// ─── Skeleton ─────────────────────────────────────────────────────────────────

function SkeletonBlock({
  height,
  width = "100%",
}: {
  height: number;
  width?: string | number;
}) {
  return (
    <div
      style={{
        height,
        width,
        borderRadius: "var(--radius-sm)",
        background: "var(--color-bg-card)",
        position: "relative",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: 0,
          background:
            "linear-gradient(90deg, transparent 0%, var(--color-bg-card-hover) 50%, transparent 100%)",
          animation: "shimmer 1.5s infinite",
        }}
      />
    </div>
  );
}

function SettingsSkeleton() {
  return (
    <div
      style={{
        display: "flex",
        gap: 0,
        minHeight: "calc(100vh - 60px)",
      }}
    >
      {/* Sidebar skeleton */}
      <div
        style={{
          width: 240,
          borderRight: "1px solid var(--color-border)",
          padding: "28px 16px",
          display: "flex",
          flexDirection: "column",
          gap: 8,
          flexShrink: 0,
        }}
      >
        <SkeletonBlock height={16} width={80} />
        <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
          {[3, 4, 1, 1, 1].map((n, gi) => (
            <div key={gi} style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: gi === 0 ? 0 : 10 }}>
              <SkeletonBlock height={14} width={110} />
              {Array.from({ length: n }).map((_, i) => (
                <SkeletonBlock key={i} height={32} />
              ))}
            </div>
          ))}
        </div>
      </div>
      {/* Content skeleton */}
      <div
        style={{
          flex: 1,
          padding: "28px 32px",
          display: "flex",
          flexDirection: "column",
          gap: 20,
        }}
      >
        <SkeletonBlock height={36} width={200} />
        <SkeletonBlock height={20} width={300} />
        <SkeletonBlock height={120} />
        <SkeletonBlock height={64} />
        <SkeletonBlock height={64} />
        <SkeletonBlock height={64} />
      </div>
    </div>
  );
}

// ─── Shared primitives ────────────────────────────────────────────────────────

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2
      style={{
        fontSize: "var(--text-lg)",
        fontFamily: "var(--font-display)",
        fontWeight: 700,
        color: "var(--color-text-primary)",
        margin: "0 0 4px",
        letterSpacing: "-0.02em",
      }}
    >
      {children}
    </h2>
  );
}

function SectionSubtitle({ children }: { children: React.ReactNode }) {
  return (
    <p
      style={{
        fontSize: "var(--text-sm)",
        color: "var(--color-text-muted)",
        margin: "0 0 24px",
      }}
    >
      {children}
    </p>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <label
      style={{
        display: "block",
        fontSize: "var(--text-xs)",
        fontWeight: 600,
        color: "var(--color-text-muted)",
        letterSpacing: "0.06em",
        textTransform: "uppercase",
        marginBottom: 6,
      }}
    >
      {children}
    </label>
  );
}

function Input({
  value,
  onChange,
  disabled = false,
  type = "text",
  placeholder = "",
  name,
  onBlur,
  required,
  ariaLabel,
}: {
  value: string | number;
  onChange: (v: string) => void;
  disabled?: boolean;
  type?: string;
  placeholder?: string;
  name?: string;
  onBlur?: () => void;
  required?: boolean;
  /** Accessible name; falls back to the placeholder so no field is unnamed (SET-02). */
  ariaLabel?: string;
}) {
  return (
    <input
      type={type}
      name={name}
      aria-label={ariaLabel ?? (placeholder || undefined)}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      placeholder={placeholder}
      required={required}
      style={{
        width: "100%",
        padding: "10px 14px",
        minHeight: "40px",
        borderRadius: "8px",
        border: "1px solid var(--color-border)",
        background: disabled ? "var(--color-bg-canvas)" : "#0D0D0D",
        color: disabled ? "var(--color-text-muted)" : "var(--color-text-primary)",
        fontSize: "var(--text-sm)",
        outline: "none",
        transition: "border-color var(--duration-fast), box-shadow var(--duration-fast)",
        cursor: disabled ? "not-allowed" : "text",
        boxSizing: "border-box",
      }}
      onFocus={(e) => {
        if (!disabled) {
          e.target.style.borderColor = "var(--color-accent)";
          e.target.style.boxShadow = "0 0 0 1px var(--color-accent)";
        }
      }}
      onBlur={(e) => {
        e.target.style.borderColor = "var(--color-border)";
        e.target.style.boxShadow = "none";
      }}
    />
  );
}

function Select({
  value,
  onChange,
  options,
  disabled = false,
  iconOnly = false,
  title,
  ariaLabel,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  disabled?: boolean;
  iconOnly?: boolean;
  title?: string;
  ariaLabel?: string;
}) {
  return (
    <select
      aria-label={ariaLabel ?? title}
      title={title}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      style={{
        width: "100%",
        padding: "10px 14px",
        minHeight: "40px",
        borderRadius: "8px",
        border: "1px solid var(--color-border)",
        background: disabled ? "var(--color-bg-canvas)" : "#0D0D0D",
        color: disabled ? "var(--color-text-muted)" : "var(--color-text-primary)",
        fontSize: "var(--text-sm)",
        outline: "none",
        cursor: disabled ? "not-allowed" : "pointer",
        boxSizing: "border-box",
      }}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

function PrimaryButton({
  onClick,
  children,
  icon,
  variant = "primary",
  disabled = false,
  iconOnly = false,
  title,
  ariaLabel,
}: {
  onClick: () => void;
  children?: React.ReactNode;
  icon?: React.ReactNode;
  variant?: "primary" | "ghost" | "danger" | "muted";
  disabled?: boolean;
  iconOnly?: boolean;
  title?: string;
  /** Accessible name; defaults to the title (an icon-only button otherwise has no name, SET-02). */
  ariaLabel?: string;
}) {
  const styles: Record<string, React.CSSProperties> = {
    primary: {
      background: "var(--color-accent)",
      color: "#080808",
      border: "none",
      fontWeight: 600,
    },
    ghost: {
      background: "transparent",
      color: "var(--color-text-secondary)",
      border: "1px solid var(--color-border)",
      fontWeight: 500,
    },
    danger: {
      background: "transparent",
      color: "var(--color-destructive)",
      border: "1px solid var(--color-destructive)",
      fontWeight: 500,
    },
    muted: {
      background: "var(--color-bg-input)",
      color: "var(--color-text-muted)",
      border: "1px solid var(--color-border)",
      fontWeight: 500,
    },
  };

  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel ?? (iconOnly ? title : undefined)}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        padding: iconOnly ? "8px" : "10px 20px",
        minHeight: iconOnly ? "36px" : "44px",
        borderRadius: iconOnly ? "8px" : "99px",
        fontSize: "var(--text-sm)",
        fontFamily: "var(--font-sans)",
        cursor: disabled ? "not-allowed" : "pointer",
        transition: "all var(--duration-fast)",
        opacity: disabled ? 0.5 : 1,
        whiteSpace: "nowrap",
        ...styles[variant],
      }}
      onMouseEnter={(e) => {
        if (disabled) return;
        if (variant === "primary") e.currentTarget.style.background = "var(--color-accent-hover)";
        if (variant === "ghost") e.currentTarget.style.background = "rgba(255, 255, 255, 0.05)";
        if (variant === "danger") e.currentTarget.style.background = "rgba(255, 107, 94, 0.15)";
        if (variant === "muted") e.currentTarget.style.background = "rgba(255, 255, 255, 0.05)";
      }}
      onMouseLeave={(e) => {
        if (disabled) return;
        if (variant === "primary") e.currentTarget.style.background = "var(--color-accent)";
        if (variant === "ghost") e.currentTarget.style.background = "transparent";
        if (variant === "danger") e.currentTarget.style.background = "transparent";
        if (variant === "muted") e.currentTarget.style.background = "var(--color-bg-input)";
      }}
    >
      {icon}
      {!iconOnly && children}
    </button>
  );
}

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: string;
}) {
  return (
    <label
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 10,
        cursor: "pointer",
        userSelect: "none",
      }}
    >
      <span
        onClick={() => onChange(!checked)}
        style={{
          position: "relative",
          display: "inline-block",
          width: 40,
          height: 22,
          borderRadius: 11,
          background: checked ? "var(--color-accent)" : "var(--color-bg-card-hover)",
          border: `1px solid ${checked ? "var(--color-accent)" : "var(--color-border)"}`,
          transition: "all var(--duration-base)",
          flexShrink: 0,
        }}
      >
        <span
          style={{
            position: "absolute",
            top: 2,
            left: checked ? 18 : 2,
            width: 16,
            height: 16,
            borderRadius: "50%",
            background: checked ? "var(--color-text-inverse)" : "var(--color-text-muted)",
            transition: "left var(--duration-base)",
          }}
        />
      </span>
      {label && (
        <span style={{ fontSize: "var(--text-sm)", color: "var(--color-text-secondary)" }}>
          {label}
        </span>
      )}
    </label>
  );
}

function Divider() {
  return (
    <div
      style={{
        borderTop: "1px solid var(--color-border)",
        margin: "24px 0",
      }}
    />
  );
}

function Card({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <div
      style={{
        background: "var(--color-bg-card)",
        border: "1px solid var(--color-border)",
        borderRadius: "14px",
        padding: "24px 28px",
        ...style,
      }}
    >
      {children}
    </div>
  );
}

// ─── Section 1: Firm Profile ──────────────────────────────────────────────────

function FirmProfileSection() {
  const authFirm = useAuthStore((s) => s.firm);
  const { data: serverFirm, isLoading } = useFirmSettings(authFirm?.id || "");
  const updateSettingsMut = useUpdateFirmSettings(authFirm?.id || "");
  const liveFirm = serverFirm ?? authFirm;

  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({
    name: liveFirm?.name ?? "",
    address: liveFirm?.address ?? "",
    phone: liveFirm?.phone ?? "",
    email: liveFirm?.email ?? "",
    website: liveFirm?.website ?? "",
    timezone: liveFirm?.timezone ?? "Asia/Kolkata",
    officeStartTime: liveFirm?.officeStartTime ?? "09:15",
    officeEndTime: liveFirm?.officeEndTime ?? "18:00",
  });

  useEffect(() => {
    if (liveFirm) {
      setForm({
        name: liveFirm.name ?? "",
        address: liveFirm.address ?? "",
        phone: liveFirm.phone ?? "",
        email: liveFirm.email ?? "",
        website: liveFirm.website ?? "",
        timezone: liveFirm.timezone ?? "Asia/Kolkata",
        officeStartTime: liveFirm.officeStartTime ?? "09:15",
        officeEndTime: liveFirm.officeEndTime ?? "18:00",
      });
    }
  }, [liveFirm]);

  const handleSave = async () => {
    if (!liveFirm) return;
    try {
      await updateSettingsMut.mutateAsync(form);
      const authStore = useAuthStore.getState();
      if (authStore.firm && authStore.firm.id === liveFirm.id) {
        useAuthStore.setState({
          firm: {
            ...authStore.firm,
            name: form.name,
            address: form.address,
            phone: form.phone,
            email: form.email,
            website: form.website,
            timezone: form.timezone,
            officeStartTime: form.officeStartTime,
            officeEndTime: form.officeEndTime,
          },
        });
      }
      toast("Firm profile saved successfully", "success");
      setEditing(false);
    } catch (err: any) {
      toast(err.message || "Failed to save firm profile", "error");
    }
  };

  const handleCancel = () => {
    if (liveFirm) {
      setForm({
        name: liveFirm.name ?? "",
        address: liveFirm.address ?? "",
        phone: liveFirm.phone ?? "",
        email: liveFirm.email ?? "",
        website: liveFirm.website ?? "",
        timezone: liveFirm.timezone ?? "Asia/Kolkata",
        officeStartTime: liveFirm.officeStartTime ?? "09:15",
        officeEndTime: liveFirm.officeEndTime ?? "18:00",
      });
    }
    setEditing(false);
  };

  const usage = liveFirm && "usage" in liveFirm ? liveFirm.usage : undefined;

  return (
    <div>
      <SectionTitle>Firm Profile</SectionTitle>
      <SectionSubtitle>Basic details and operational configuration for your architecture firm.</SectionSubtitle>

      <Card>
        {/* Header row */}
        <div
          className="m-wrap"
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 16,
            marginBottom: 24,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <div
              style={{
                width: 52,
                height: 52,
                borderRadius: "var(--radius-md)",
                background: "var(--color-accent-muted)",
                border: "1px solid var(--color-accent-strong)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "var(--color-accent)",
                flexShrink: 0,
              }}
            >
              <Building2 size={22} strokeWidth={1.5} />
            </div>
            <div>
              <p
                style={{
                  fontSize: "var(--text-base)",
                  fontWeight: 600,
                  color: "var(--color-text-primary)",
                  margin: 0,
                }}
              >
                {liveFirm?.name ?? "—"}
              </p>
              <p style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)", margin: "2px 0 0" }}>
                {liveFirm?.email ?? "—"}
              </p>
            </div>
          </div>
          <div className="m-wrap" style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {authFirm?.subscription?.endsOn && (
              <span data-testid="subscription-ends" style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>
                {authFirm.subscription.kind === "trial" ? "Trial ends" : "Paid until"} {dayText(authFirm.subscription.endsOn)}
              </span>
            )}
            {usage && (
              <span data-testid="plan-usage" title="Live projects are Active or On hold. Completed and cancelled projects are free." style={{ fontSize: "var(--text-xs)", color: isAtLimit(usage) ? "var(--color-warning)" : "var(--color-text-muted)" }}>
                {usageText(usage)}
              </span>
            )}
            <StatusBadge
              status={liveFirm?.planType ?? "starter"}
              label={usage?.planName ?? "—"}
            />
            {!editing ? (
              <PrimaryButton
                onClick={() => setEditing(true)}
                icon={<Edit2 size={13} strokeWidth={2} />}
                variant="ghost"
              >
                Edit Profile
              </PrimaryButton>
            ) : (
              <div style={{ display: "flex", gap: 8 }}>
                <PrimaryButton
                  onClick={handleCancel}
                  icon={<X size={13} strokeWidth={2} />}
                  variant="ghost"
                  disabled={updateSettingsMut.isPending}
                >
                  Cancel
                </PrimaryButton>
                <PrimaryButton
                  onClick={handleSave}
                  icon={<Save size={13} strokeWidth={2} />}
                  disabled={updateSettingsMut.isPending}
                >
                  {updateSettingsMut.isPending ? "Saving..." : "Save Changes"}
                </PrimaryButton>
              </div>
            )}
          </div>
        </div>

        <div
          className="m-stack"
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 16,
          }}
        >
          <div>
            <FieldLabel>Firm Name</FieldLabel>
            <Input
              value={form.name}
              onChange={(v) => setForm((p) => ({ ...p, name: v }))}
              disabled={!editing}
              placeholder="Your Architecture Studio"
            />
          </div>
          <div>
            <FieldLabel>Phone</FieldLabel>
            <Input
              value={form.phone}
              onChange={(v) => setForm((p) => ({ ...p, phone: v }))}
              disabled={!editing}
              placeholder="+91 98765 43210"
            />
          </div>
          <div style={{ gridColumn: "1 / -1" }}>
            <FieldLabel>Address</FieldLabel>
            <Input
              value={form.address}
              onChange={(v) => setForm((p) => ({ ...p, address: v }))}
              disabled={!editing}
              placeholder="123 Studio Lane, City, State"
            />
          </div>
          <div>
            <FieldLabel>Email</FieldLabel>
            <Input
              value={form.email}
              onChange={(v) => setForm((p) => ({ ...p, email: v }))}
              disabled={!editing}
              placeholder="studio@example.com"
            />
          </div>
          <div>
            <FieldLabel>Timezone</FieldLabel>
            <Input
              value={form.timezone}
              onChange={(v) => setForm((p) => ({ ...p, timezone: v }))}
              disabled={!editing}
              placeholder="Asia/Kolkata"
            />
          </div>
          <div>
            <FieldLabel>Website</FieldLabel>
            <Input
              value={form.website ?? ""}
              onChange={(v) => setForm((p) => ({ ...p, website: v }))}
              disabled={!editing}
              placeholder="https://yourstudio.com"
            />
          </div>
          <div>
            <FieldLabel>Office Start Time (HH:MM)</FieldLabel>
            <Input
              value={form.officeStartTime}
              onChange={(v) => setForm((p) => ({ ...p, officeStartTime: v }))}
              disabled={!editing}
              placeholder="09:15"
            />
          </div>
          <div>
            <FieldLabel>Office End Time (HH:MM)</FieldLabel>
            <Input
              value={form.officeEndTime}
              onChange={(v) => setForm((p) => ({ ...p, officeEndTime: v }))}
              disabled={!editing}
              placeholder="18:00"
            />
          </div>
        </div>

        {editing && (
          <div
            style={{
              marginTop: 20,
              padding: "10px 14px",
              background: "var(--color-accent-muted)",
              border: "1px solid var(--color-accent-strong)",
              borderRadius: "var(--radius-sm)",
              fontSize: "var(--text-xs)",
              color: "var(--color-accent)",
            }}
          >
            Editing mode active. Changes will be saved directly to the database.
          </div>
        )}
      </Card>
    </div>
  );
}

// ─── Section 1B: Attendance & Working Hours ───────────────────────────────────

function AttendanceHoursSection() {
  const authFirm = useAuthStore((s) => s.firm);
  const { data: serverFirm, isLoading } = useFirmSettings(authFirm?.id || "");
  const updateSettingsMut = useUpdateFirmSettings(authFirm?.id || "");
  const liveFirm = serverFirm ?? authFirm;

  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({
    officeStartTime: liveFirm?.officeStartTime ?? "09:15",
    lateGraceMinutes: String(liveFirm?.lateGraceMinutes ?? 0),
    officeEndTime: liveFirm?.officeEndTime ?? "18:00",
    timezone: liveFirm?.timezone ?? "Asia/Kolkata",
    workweekDays: Array.isArray(liveFirm?.workweekDays) && liveFirm.workweekDays.length > 0 ? liveFirm.workweekDays : [1, 2, 3, 4, 5],
  });

  useEffect(() => {
    if (liveFirm) {
      setForm({
        officeStartTime: liveFirm.officeStartTime ?? "09:15",
        lateGraceMinutes: String(liveFirm.lateGraceMinutes ?? 0),
        officeEndTime: liveFirm.officeEndTime ?? "18:00",
        timezone: liveFirm.timezone ?? "Asia/Kolkata",
        workweekDays: Array.isArray(liveFirm.workweekDays) && liveFirm.workweekDays.length > 0 ? liveFirm.workweekDays : [1, 2, 3, 4, 5],
      });
    }
  }, [liveFirm]);

  const toggleDay = (day: number) => {
    if (!editing) return;
    setForm((p) => {
      const exists = p.workweekDays.includes(day);
      if (exists) {
        if (p.workweekDays.length <= 1) return p;
        return { ...p, workweekDays: p.workweekDays.filter((d) => d !== day).sort((a, b) => a - b) };
      } else {
        return { ...p, workweekDays: [...p.workweekDays, day].sort((a, b) => a - b) };
      }
    });
  };

  const handleSave = async () => {
    if (!liveFirm) return;
    const grace = Number(form.lateGraceMinutes.trim() === "" ? NaN : form.lateGraceMinutes);
    if (!Number.isInteger(grace) || grace < 0 || grace > 240) {
      toast("Late grace period must be a whole number of minutes between 0 and 240", "error");
      return;
    }
    try {
      await updateSettingsMut.mutateAsync({
        officeStartTime: form.officeStartTime,
        lateGraceMinutes: grace,
        officeEndTime: form.officeEndTime,
        timezone: form.timezone,
        workweekDays: form.workweekDays,
      });
      const authStore = useAuthStore.getState();
      if (authStore.firm && authStore.firm.id === liveFirm.id) {
        useAuthStore.setState({
          firm: {
            ...authStore.firm,
            officeStartTime: form.officeStartTime,
            lateGraceMinutes: grace,
            officeEndTime: form.officeEndTime,
            timezone: form.timezone,
            workweekDays: form.workweekDays,
          },
        });
      }
      toast("Attendance & working hours saved successfully", "success");
      setEditing(false);
    } catch (err: any) {
      toast(err.message || "Failed to save attendance settings", "error");
    }
  };

  const handleCancel = () => {
    if (liveFirm) {
      setForm({
        officeStartTime: liveFirm.officeStartTime ?? "09:15",
        lateGraceMinutes: String(liveFirm.lateGraceMinutes ?? 0),
        officeEndTime: liveFirm.officeEndTime ?? "18:00",
        timezone: liveFirm.timezone ?? "Asia/Kolkata",
        workweekDays: Array.isArray(liveFirm.workweekDays) && liveFirm.workweekDays.length > 0 ? liveFirm.workweekDays : [1, 2, 3, 4, 5],
      });
    }
    setEditing(false);
  };

  const dayLabels = [
    { day: 1, label: "Mon" },
    { day: 2, label: "Tue" },
    { day: 3, label: "Wed" },
    { day: 4, label: "Thu" },
    { day: 5, label: "Fri" },
    { day: 6, label: "Sat" },
    { day: 7, label: "Sun" },
  ];

  return (
    <div>
      <SectionTitle>Attendance & Working Hours</SectionTitle>
      <SectionSubtitle>
        Establish standard office working hours, timezone, and designated business workweek days.
      </SectionSubtitle>

      <Card>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 24 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: "var(--radius-md)",
                background: "var(--color-accent-muted)",
                border: "1px solid var(--color-accent-strong)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "var(--color-accent)",
                flexShrink: 0,
              }}
            >
              <Clock size={20} strokeWidth={1.5} />
            </div>
            <div>
              <p style={{ fontSize: "var(--text-base)", fontWeight: 600, color: "var(--color-text-primary)", margin: 0 }}>
                Working Hours Policy
              </p>
              <p style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)", margin: "2px 0 0" }}>
                Enforces active time tracking, overtime benchmarks, and daily session boundaries.
              </p>
            </div>
          </div>
          <div>
            {!editing ? (
              <PrimaryButton onClick={() => setEditing(true)} icon={<Edit2 size={13} strokeWidth={2} />} variant="ghost">
                Edit Hours
              </PrimaryButton>
            ) : (
              <div style={{ display: "flex", gap: 8 }}>
                <PrimaryButton onClick={handleCancel} icon={<X size={13} strokeWidth={2} />} variant="ghost" disabled={updateSettingsMut.isPending}>
                  Cancel
                </PrimaryButton>
                <PrimaryButton onClick={handleSave} icon={<Save size={13} strokeWidth={2} />} disabled={updateSettingsMut.isPending}>
                  {updateSettingsMut.isPending ? "Saving..." : "Save Changes"}
                </PrimaryButton>
              </div>
            )}
          </div>
        </div>

        <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
          <div>
            <FieldLabel>Office Start Time (HH:MM)</FieldLabel>
            <Input
              value={form.officeStartTime}
              onChange={(v) => setForm((p) => ({ ...p, officeStartTime: v }))}
              disabled={!editing}
              placeholder="09:15"
            />
            <p style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)", margin: "4px 0 0" }}>
              Expected morning arrival time for punctuality calculations.
            </p>
          </div>
          <div>
            <FieldLabel>Late Grace Period (minutes)</FieldLabel>
            <Input
              type="number"
              value={form.lateGraceMinutes}
              onChange={(v) => setForm((p) => ({ ...p, lateGraceMinutes: v }))}
              disabled={!editing}
              placeholder="0"
            />
            <p style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)", margin: "4px 0 0" }}>
              A check-in up to this many minutes after the start time still counts as on time (0 = none). Only affects future check-ins.
            </p>
          </div>
          <div>
            <FieldLabel>Office End Time (HH:MM)</FieldLabel>
            <Input
              value={form.officeEndTime ?? "18:00"}
              onChange={(v) => setForm((p) => ({ ...p, officeEndTime: v }))}
              disabled={!editing}
              placeholder="18:00"
            />
            <p style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)", margin: "4px 0 0" }}>
              Standard end of work shift; overtime is counted beyond this threshold.
            </p>
          </div>
          <div style={{ gridColumn: "1 / -1" }}>
            <FieldLabel>Studio Timezone</FieldLabel>
            <Input
              value={form.timezone}
              onChange={(v) => setForm((p) => ({ ...p, timezone: v }))}
              disabled={!editing}
              placeholder="Asia/Kolkata"
            />
            <p style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)", margin: "4px 0 0" }}>
              All daily attendance sessions and midnight cutoffs are evaluated in this timezone.
            </p>
          </div>
          <div style={{ gridColumn: "1 / -1" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
              <FieldLabel>Designated Workweek Days</FieldLabel>
              {editing && (
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, workweekDays: [1, 2, 3, 4, 5] }))}
                    style={{
                      background: "transparent",
                      border: "1px solid var(--color-border)",
                      borderRadius: "var(--radius-sm)",
                      padding: "2px 8px",
                      fontSize: "11px",
                      color: "var(--color-text-secondary)",
                      cursor: "pointer",
                    }}
                  >
                    5 Days (Mon–Fri)
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, workweekDays: [1, 2, 3, 4, 5, 6] }))}
                    style={{
                      background: "transparent",
                      border: "1px solid var(--color-border)",
                      borderRadius: "var(--radius-sm)",
                      padding: "2px 8px",
                      fontSize: "11px",
                      color: "var(--color-text-secondary)",
                      cursor: "pointer",
                    }}
                  >
                    6 Days (Mon–Sat)
                  </button>
                </div>
              )}
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {dayLabels.map(({ day, label }) => {
                const isSelected = form.workweekDays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    disabled={!editing}
                    onClick={() => toggleDay(day)}
                    style={{
                      padding: "8px 16px",
                      borderRadius: "var(--radius-sm)",
                      border: `1px solid ${isSelected ? "var(--color-accent)" : "var(--color-border)"}`,
                      background: isSelected ? "var(--color-accent-muted)" : "var(--color-bg-input)",
                      color: isSelected ? "var(--color-accent)" : "var(--color-text-secondary)",
                      fontWeight: isSelected ? 600 : 400,
                      fontSize: "var(--text-sm)",
                      cursor: editing ? "pointer" : "default",
                      transition: "all var(--duration-fast)",
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <Divider />

        {/* Operational info card */}
        <div
          style={{
            padding: "16px",
            background: "var(--color-bg-canvas)",
            borderRadius: "var(--radius-sm)",
            border: "1px solid var(--color-border)",
          }}
        >
          <p style={{ fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--color-text-primary)", margin: "0 0 6px" }}>
            Attendance Rules & Lifecycle
          </p>
          <ul style={{ margin: 0, padding: "0 0 0 18px", display: "flex", flexDirection: "column", gap: 4 }}>
            <li style={{ fontSize: "var(--text-xs)", color: "var(--color-text-secondary)", lineHeight: 1.5 }}>
              <strong>One Session Per Day:</strong> Each employee has exactly one authoritative attendance session per firm-local date.
            </li>
            <li style={{ fontSize: "var(--text-xs)", color: "var(--color-text-secondary)", lineHeight: 1.5 }}>
              <strong>Break & Idle Time:</strong> Pauses and meal breaks are tracked in non-overlapping intervals and excluded from billable active work.
            </li>
            <li style={{ fontSize: "var(--text-xs)", color: "var(--color-text-secondary)", lineHeight: 1.5 }}>
              <strong>Automatic Checkout Prevention:</strong> Sessions unclosed at midnight trigger an administrative missed checkout preview for correction.
            </li>
          </ul>
        </div>
      </Card>
    </div>
  );
}

// ─── Section 1C: Finance & Business Defaults ──────────────────────────────────

function FinanceDefaultsSection() {
  const authFirm = useAuthStore((s) => s.firm);
  const { data: serverFirm, isLoading } = useFirmSettings(authFirm?.id || "");
  const updateSettingsMut = useUpdateFirmSettings(authFirm?.id || "");
  const liveFirm = serverFirm ?? authFirm;

  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({
    defaultCurrency: "INR",
    defaultFeeStructure: "per_stage",
  });

  useEffect(() => {
    if (liveFirm) {
      const anyFirm = liveFirm as any;
      setForm({
        defaultCurrency: anyFirm.defaultCurrency ?? anyFirm.settings?.defaultCurrency ?? "INR",
        defaultFeeStructure: anyFirm.defaultFeeStructure ?? anyFirm.settings?.defaultFeeStructure ?? "per_stage",
      });
    }
  }, [liveFirm]);

  const handleSave = async () => {
    if (!liveFirm) return;
    try {
      await updateSettingsMut.mutateAsync({
        defaultCurrency: form.defaultCurrency,
        defaultFeeStructure: form.defaultFeeStructure,
      });
      const authStore = useAuthStore.getState();
      if (authStore.firm && authStore.firm.id === liveFirm.id) {
        useAuthStore.setState({
          firm: {
            ...authStore.firm,
            settings: {
              ...authStore.firm.settings,
              defaultCurrency: form.defaultCurrency,
              defaultFeeStructure: form.defaultFeeStructure,
            },
          },
        });
      }
      toast("Finance defaults saved successfully", "success");
      setEditing(false);
    } catch (err: any) {
      toast(err.message || "Failed to save finance defaults", "error");
    }
  };

  const handleCancel = () => {
    if (liveFirm) {
      const anyFirm = liveFirm as any;
      setForm({
        defaultCurrency: anyFirm.defaultCurrency ?? anyFirm.settings?.defaultCurrency ?? "INR",
        defaultFeeStructure: anyFirm.defaultFeeStructure ?? anyFirm.settings?.defaultFeeStructure ?? "per_stage",
      });
    }
    setEditing(false);
  };

  return (
    <div>
      <SectionTitle>Finance & Billing Defaults</SectionTitle>
      <SectionSubtitle>
        Configure standard billing currencies and project fee computation models. Your GSTIN is under Company Details.
      </SectionSubtitle>

      <Card>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 24 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: "var(--radius-md)",
                background: "var(--color-accent-muted)",
                border: "1px solid var(--color-accent-strong)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "var(--color-accent)",
                flexShrink: 0,
              }}
            >
              <Receipt size={20} strokeWidth={1.5} />
            </div>
            <div>
              <p style={{ fontSize: "var(--text-base)", fontWeight: 600, color: "var(--color-text-primary)", margin: 0 }}>
                Financial Baseline
              </p>
              <p style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)", margin: "2px 0 0" }}>
                Default commercial values applied when new projects or invoices are created.
              </p>
            </div>
          </div>
          <div>
            {!editing ? (
              <PrimaryButton onClick={() => setEditing(true)} icon={<Edit2 size={13} strokeWidth={2} />} variant="ghost">
                Edit Finance
              </PrimaryButton>
            ) : (
              <div style={{ display: "flex", gap: 8 }}>
                <PrimaryButton onClick={handleCancel} icon={<X size={13} strokeWidth={2} />} variant="ghost" disabled={updateSettingsMut.isPending}>
                  Cancel
                </PrimaryButton>
                <PrimaryButton onClick={handleSave} icon={<Save size={13} strokeWidth={2} />} disabled={updateSettingsMut.isPending}>
                  {updateSettingsMut.isPending ? "Saving..." : "Save Changes"}
                </PrimaryButton>
              </div>
            )}
          </div>
        </div>

        <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
          <div>
            <FieldLabel>Default Billing Currency</FieldLabel>
            <select aria-label="Default billing currency"
              value={form.defaultCurrency}
              onChange={(e) => setForm((p) => ({ ...p, defaultCurrency: e.target.value }))}
              disabled={!editing}
              style={{
                width: "100%",
                padding: "8px 12px",
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--color-border)",
                background: !editing ? "var(--color-bg-canvas)" : "var(--color-bg-input)",
                color: !editing ? "var(--color-text-muted)" : "var(--color-text-primary)",
                fontSize: "var(--text-sm)",
                outline: "none",
                cursor: !editing ? "not-allowed" : "pointer",
                boxSizing: "border-box",
              }}
            >
              <option value="INR">INR — Indian Rupee (₹)</option>
              <option value="USD">USD — US Dollar ($)</option>
              <option value="EUR">EUR — Euro (€)</option>
              <option value="GBP">GBP — British Pound (£)</option>
              <option value="AED">AED — UAE Dirham</option>
              <option value="CAD">CAD — Canadian Dollar ($)</option>
              <option value="AUD">AUD — Australian Dollar ($)</option>
              <option value="SGD">SGD — Singapore Dollar ($)</option>
            </select>
            <p style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)", margin: "4px 0 0" }}>
              Standard currency for new project quotes, invoices, and payment tracking.
            </p>
          </div>

          <div>
            <FieldLabel>Default Fee Structure</FieldLabel>
            <select aria-label="Default fee structure"
              value={form.defaultFeeStructure}
              onChange={(e) => setForm((p) => ({ ...p, defaultFeeStructure: e.target.value }))}
              disabled={!editing}
              style={{
                width: "100%",
                padding: "8px 12px",
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--color-border)",
                background: !editing ? "var(--color-bg-canvas)" : "var(--color-bg-input)",
                color: !editing ? "var(--color-text-muted)" : "var(--color-text-primary)",
                fontSize: "var(--text-sm)",
                outline: "none",
                cursor: !editing ? "not-allowed" : "pointer",
                boxSizing: "border-box",
              }}
            >
              <option value="per_stage">Per Stage (Milestone based billing)</option>
              <option value="lump_sum">Lump Sum (Fixed project contract)</option>
              <option value="percentage">Percentage (Percentage of construction cost)</option>
            </select>
            <p style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)", margin: "4px 0 0" }}>
              Pre-selected fee structure when instantiating new projects from templates.
            </p>
          </div>
        </div>

        <Divider />

        {/* Milestone Billing Notice */}
        <div
          style={{
            padding: "16px",
            background: "var(--color-bg-canvas)",
            borderRadius: "var(--radius-sm)",
            border: "1px solid var(--color-border)",
          }}
        >
          <p style={{ fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--color-text-primary)", margin: "0 0 6px" }}>
            Milestone Billing & Payment Terms
          </p>
          <p style={{ fontSize: "var(--text-xs)", color: "var(--color-text-secondary)", margin: 0, lineHeight: 1.5 }}>
            When a stage is marked as a Payment Milestone in Templates, completing all tasks in that stage triggers an automatic draft invoice notification according to the fee percentage allocated.
          </p>
        </div>
      </Card>
    </div>
  );
}

const GeneralProfileSection = FirmProfileSection;

// ─── Section 2: Team & Roles ─────────────────────────────────────────────────

interface StaffRowState {
  role: Role;
  costRatePerHour: string;
}

// One column template for the header AND every row, with fixed avatar/actions widths: `auto` columns collapsed to 0
// in the header (its avatar/actions cells are empty), which pushed every heading one column to the left.
const STAFF_GRID_COLUMNS = "32px minmax(200px, 1.6fr) minmax(110px, 1fr) 150px 110px 172px";

function StaffRow({
  user,
  onSave,
  onDiscontinue,
  onReactivate,
  onChangePassword,
  onEdit,
}: {
  user: User;
  onSave: (id: string, patch: { role: Role; costRatePerHour: number }) => void;
  onDiscontinue: (id: string) => void;
  onReactivate: (id: string) => void;
  onChangePassword?: (id: string, name: string) => void;
    onEdit?: (user: User) => void;
}) {
  const isDiscontinued = user.status === "discontinued";
  const [confirmDiscontinue, setConfirmDiscontinue] = useState(false);
  // A designation that just repeats the role key ("team_lead", "admin") adds nothing next to the Role column.
  const designation = (user.designation || "").trim();
  const showDesignation = designation !== "" && designation.toLowerCase().replace(/\s+/g, "_") !== String(user.role).toLowerCase();
  const [row, setRow] = useState<StaffRowState>({
    role: user.role,
    costRatePerHour: String(user.costRatePerHour),
  });

  const roleOptions: { value: Role; label: string }[] = [
    { value: "admin", label: "Admin" },
    { value: "team_lead", label: "Team Lead" },
    { value: "staff", label: "Team" },
    { value: "accounts", label: "Accounts" },
  ];
  // A role change gives or takes away access, so it waits for a confirmation instead of saving on change (SET-01).
  const [pendingRole, setPendingRole] = useState<Role | null>(null);
  const roleLabel = (r: Role) => roleOptions.find((o) => o.value === r)?.label ?? r;

  return (
    <div
      className="m-staffrow"
      style={{
        display: "grid",
        gridTemplateColumns: STAFF_GRID_COLUMNS,
        alignItems: "center",
        gap: 12,
        padding: "12px 16px",
        borderRadius: "var(--radius-sm)",
        border: "1px solid var(--color-border)",
        background: isDiscontinued ? "transparent" : "var(--color-bg-canvas)",
        opacity: isDiscontinued ? 0.55 : 1,
      }}
    >
      {/* Avatar */}
      <Avatar
        name={user.name}
        initials={user.avatarInitials}
        color={user.avatarColor}
        size="md"
      />

      {/* Name + email */}
      <div style={{ minWidth: 0 }}>
        <p
          style={{
            fontSize: "var(--text-sm)",
            fontWeight: 500,
            color: "var(--color-text-primary)",
            margin: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {user.name}
        </p>
        <p
          style={{
            fontSize: "var(--text-xs)",
            color: "var(--color-text-muted)",
            margin: "2px 0 0",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {user.email}
        </p>
      </div>

      {/* Designation */}
      <p
        title={showDesignation ? designation : "No designation set"}
        style={{
          fontSize: "var(--text-sm)",
          color: showDesignation ? "var(--color-text-secondary)" : "var(--color-text-muted)",
          margin: 0,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {showDesignation ? designation : "—"}
      </p>

      {/* Role dropdown */}
      <Select
        value={row.role}
        onChange={(v) => {
          if (v !== row.role) setPendingRole(v as Role);
        }}
        options={roleOptions}
        disabled={isDiscontinued}
        ariaLabel={`Role for ${user.name}`}
      />
      <ConfirmDialog
        isOpen={pendingRole !== null}
        title="Change role?"
        description={pendingRole ? `${user.name} will change from ${roleLabel(row.role)} to ${roleLabel(pendingRole)}. This changes what they can see and do straight away.` : ""}
        confirmLabel="Change role"
        onConfirm={() => {
          if (!pendingRole) return;
          const role = pendingRole;
          setPendingRole(null);
          setRow((p) => ({ ...p, role }));
          onSave(user.id, { role, costRatePerHour: parseFloat(row.costRatePerHour) || 0 });
        }}
        onCancel={() => setPendingRole(null)}
      />

      {/* Cost rate (the column heading is hidden on phones, so the field gets its own label there) */}
      <span className="m-only" style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>Cost (₹/hr)</span>
      <Input
        type="number"
        value={row.costRatePerHour}
        onChange={(v) => setRow((p) => ({ ...p, costRatePerHour: v }))}
        onBlur={() => onSave(user.id, { role: row.role, costRatePerHour: parseFloat(row.costRatePerHour) || 0 })}
        disabled={isDiscontinued}
        placeholder="₹/hr"
        ariaLabel={`Cost per hour for ${user.name}`}
      />

      {/* Actions */}
      <div style={{ display: "flex", gap: 6, justifyContent: "flex-end", alignItems: "center" }}>
        {!isDiscontinued && confirmDiscontinue ? (
          // Cancel sits where the red icon was (rightmost), so a double-click lands on Cancel, never on Discontinue.
          <div role="alertdialog" aria-label={`Discontinue ${user.name}?`} style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <button
              type="button"
              onClick={() => { setConfirmDiscontinue(false); onDiscontinue(user.id); }}
              style={{ padding: "6px 10px", fontSize: "var(--text-xs)", fontWeight: 600, borderRadius: "var(--radius-sm)", border: "1px solid rgba(255, 107, 94, 0.5)", background: "rgba(255, 107, 94, 0.14)", color: "#FF9A8F", cursor: "pointer" }}
            >
              Discontinue
            </button>
            <button
              type="button"
              autoFocus
              onClick={() => setConfirmDiscontinue(false)}
              style={{ padding: "6px 10px", fontSize: "var(--text-xs)", fontWeight: 600, borderRadius: "var(--radius-sm)", border: "1px solid var(--color-border)", background: "transparent", color: "var(--color-text-primary)", cursor: "pointer" }}
            >
              Cancel
            </button>
          </div>
        ) : isDiscontinued ? (
          <PrimaryButton
            onClick={() => onReactivate(user.id)}
            icon={<RotateCcw size={12} strokeWidth={2} />}
            variant="muted"
              iconOnly title="Reactivate Team Member" ariaLabel={`Reactivate ${user.name}`}></PrimaryButton>
        ) : (
          <>
            <PrimaryButton
              onClick={() => onSave(user.id, {
                role: row.role,
                costRatePerHour: parseFloat(row.costRatePerHour) || 0,
              })}
              icon={<Save size={12} strokeWidth={2} />}
              variant="ghost"
                iconOnly title="Save" ariaLabel={`Save changes for ${user.name}`}></PrimaryButton>
            {onChangePassword && (
              <PrimaryButton
                onClick={() => onChangePassword(user.id, user.name)}
                icon={<Key size={12} strokeWidth={2} />}
                variant="ghost"
                  iconOnly title="Change Password" ariaLabel={`Change password for ${user.name}`}></PrimaryButton>
            )}
            {onEdit && (
              <PrimaryButton
                onClick={() => onEdit(user)}
                icon={<Edit2 size={12} strokeWidth={2} />}
                variant="ghost"
                  iconOnly title="Edit Team Member" ariaLabel={`Edit ${user.name}`}></PrimaryButton>
            )}
            <PrimaryButton
              onClick={() => setConfirmDiscontinue(true)}
              icon={<Ban size={12} strokeWidth={2} />}
              variant="danger"
              iconOnly title="Discontinue Team Member" ariaLabel={`Discontinue ${user.name}`}></PrimaryButton>
          </>
        )}
      </div>
    </div>
  );
}

function StaffRolesSection() {
  const authFirm = useAuthStore((s) => s.firm);
  const { data: staff = [], isLoading, isError } = useStaff(authFirm?.id || "");
  const queryClient = useQueryClient();
  const addStaffMutation = useAddStaff(authFirm?.id || "");
  const [showDiscontinued, setShowDiscontinued] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [editUser, setEditUser] = useState<User | null>(null);
  const [showPasswordModal, setShowPasswordModal] = useState<{ id: string; name: string } | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [actionLoading, setActionLoading] = useState(false);

  const firmUsers = staff.filter((u: any) => u.firmId === authFirm?.id);
  const active = firmUsers.filter((u: any) => u.status === "active");
  const discontinued = firmUsers.filter((u: any) => u.status === "discontinued");

  const handleSave = async (id: string, patch: { role?: Role; costRatePerHour?: number }) => {
    try {
      await editStaffMember(id, patch);
      invalidateStaffData(queryClient);
      toast("Team member updated", "success");
    } catch (e: any) {
      toast(e.message || "Failed to update", "error");
    }
  };

  const handleDiscontinue = async (id: string) => {
    try {
      await suspendStaffMember(id);
      invalidateStaffData(queryClient);
      toast("Team member discontinued", "warning");
    } catch (e: any) {
      toast(e.message || "Failed to discontinue", "error");
    }
  };

  const handleReactivate = async (id: string) => {
    try {
      await unsuspendStaffMember(id);
      invalidateStaffData(queryClient);
      toast("Team member reactivated", "success");
    } catch (e: any) {
      toast(e.message || "Failed to reactivate", "error");
    }
  };

  const handleEditSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!editUser) return;
    setActionLoading(true);
    try {
      const fd = new FormData(e.currentTarget);
      const patch = {
        name: fd.get("name") as string,
        email: fd.get("email") as string,
        role: fd.get("role") as any,
        designation: fd.get("designation") as string,
        costRatePerHour: Number(fd.get("costRatePerHour")) || 0
      };
      await editStaffMember(editUser.id, patch);
      invalidateStaffData(queryClient);
      toast("Profile updated successfully", "success");
      setEditUser(null);
    } catch (err: any) {
      toast(err.message || "Failed to update team member", "error");
    } finally {
      setActionLoading(false);
    }
  };

  const handleAddStaff = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!authFirm) return;
    setActionLoading(true);
    try {
      const fd = new FormData(e.currentTarget);
      const data = {
        name: fd.get("name") as string,
        email: fd.get("email") as string,
        password: fd.get("password") as string,
        role: fd.get("role") as string,
        designation: fd.get("designation") as string,
        costRatePerHour: Number(fd.get("costRatePerHour")) || 0,
        // optional personal / employment details (blank ones are skipped by the server)
        ...Object.fromEntries(
          ["employeeId", "department", "employmentType", "joinedAt", "dateOfBirth", "emergencyContactName", "emergencyContactPhone"].map((k) => [k, ((fd.get(k) as string) ?? "").trim()])
        ),
      };
      
      await addStaffMutation.mutateAsync(data);
      
      toast("Team member added successfully", "success");
      setShowAddModal(false);
      // No reload needed, TanStack Query invalidates automatically
    } catch (err: any) {
      toast(err.message || "Failed to add team member", "error");
    } finally {
      setActionLoading(false);
    }
  };

  const handleChangePasswordSubmit = async () => {
    if (!showPasswordModal || !newPassword) return;
    const problem = passwordProblem(newPassword);
    if (problem) return toast(problem, "error");
    setActionLoading(true);
    try {
      await changeStaffPassword(showPasswordModal.id, newPassword);
      toast(`Password changed for ${showPasswordModal.name}`, "success");
      setShowPasswordModal(null);
      setNewPassword("");
    } catch (err: any) {
      toast(err.message || "Failed to change password", "error");
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div>
      <div className="m-wrap" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 24 }}>
        <div>
          <SectionTitle>Team &amp; Roles</SectionTitle>
          <SectionSubtitle>
            Manage team members, their roles, designations, and cost rates.
          </SectionSubtitle>
        </div>
        <PrimaryButton onClick={() => setShowAddModal(true)} icon={<Plus size={14} strokeWidth={2} />}>
          Add Team Member
        </PrimaryButton>
      </div>

      {/* Column headers */}
      {active.length > 0 && (
        <div
          className="m-staffhead"
          style={{
            display: "grid",
            gridTemplateColumns: STAFF_GRID_COLUMNS,
            gap: 12,
            // rows have a 1px border + 16px padding; match it so every heading sits over its column
            padding: "0 17px 8px",
          }}
        >
          {["", "Name / Email", "Designation", "Role", "Cost (₹/hr)", "Actions"].map((h, i) => (
            <span
              key={i}
              style={{
                textAlign: i === 5 ? "right" : "left",
                fontSize: "var(--text-xs)",
                fontWeight: 600,
                color: "var(--color-text-muted)",
                letterSpacing: "0.05em",
                textTransform: "uppercase",
              }}
            >
              {h}
            </span>
          ))}
        </div>
      )}

      {/* Active staff */}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {isLoading ? (
          <Card>
            <p style={{ textAlign: "center", color: "var(--color-text-muted)", fontSize: "var(--text-sm)", padding: "24px 0", margin: 0 }}>
              Loading team...
            </p>
          </Card>
        ) : isError ? (
          <Card>
            <p style={{ textAlign: "center", color: "#ef4444", fontSize: "var(--text-sm)", padding: "24px 0", margin: 0 }}>
              Failed to load team list.
            </p>
          </Card>
        ) : active.length === 0 ? (
          <Card>
            <p
              style={{
                textAlign: "center",
                color: "var(--color-text-muted)",
                fontSize: "var(--text-sm)",
                padding: "24px 0",
                margin: 0,
              }}
            >
              No team yet — invite team members to get started.
            </p>
          </Card>
        ) : (
          active.map((u) => (
            <StaffRow
              key={u.id}
              user={u}
              onSave={handleSave}
              onDiscontinue={handleDiscontinue}
              onReactivate={handleReactivate}
              onChangePassword={(id, name) => setShowPasswordModal({ id, name })}
              onEdit={(u) => setEditUser(u)}
            />
          ))
        )}
      </div>

      {/* Discontinued section */}
      {discontinued.length > 0 && (
        <>
          <Divider />
          <button
            onClick={() => setShowDiscontinued((p) => !p)}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              background: "none",
              border: "none",
              cursor: "pointer",
              color: "var(--color-text-muted)",
              fontSize: "var(--text-sm)",
              fontWeight: 500,
              padding: "0 0 12px",
            }}
          >
            {showDiscontinued ? (
              <ChevronDown size={14} strokeWidth={2} />
            ) : (
              <ChevronRight size={14} strokeWidth={2} />
            )}
            Discontinued Team ({discontinued.length})
          </button>

          {showDiscontinued && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {discontinued.map((u) => (
                <StaffRow
                  key={u.id}
                  user={u}
                  onSave={handleSave}
                  onDiscontinue={handleDiscontinue}
                  onReactivate={handleReactivate}
                  onChangePassword={(id, name) => setShowPasswordModal({ id, name })}
              onEdit={(u) => setEditUser(u)}
            />
              ))}
            </div>
          )}
        </>
      )}

      {/* ── ADD STAFF MODAL ── */}
      {showAddModal && (
        <div className="m-dialog" style={{ position: "fixed", zIndex: 9999, inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.5)" }} onClick={() => setShowAddModal(false)} />
          <div style={{ position: "relative", width: "100%", maxWidth: 520, maxHeight: "92vh", background: "var(--color-bg-card)", borderRadius: "var(--radius-lg)", border: "1px solid var(--color-border)", overflowX: "hidden", overflowY: "auto", display: "flex", flexDirection: "column", boxShadow: "0 20px 40px rgba(0,0,0,0.2)" }}>
            <div style={{ padding: "16px 24px", borderBottom: "1px solid var(--color-border)", display: "flex", alignItems: "center", justifyContent: "space-between", background: "var(--color-bg-canvas)" }}>
              <h3 style={{ margin: 0, fontSize: "var(--text-base)", fontWeight: 700, color: "var(--color-text-primary)" }}>Add Team Member</h3>
              <button onClick={() => setShowAddModal(false)} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--color-text-muted)" }}><X size={18} /></button>
            </div>
            <form onSubmit={handleAddStaff} style={{ padding: 24, display: "flex", flexDirection: "column", gap: 16 }}>
              <div><FieldLabel>Name</FieldLabel><Input name="name" value={undefined as any} onChange={() => {}} placeholder="Full Name" required /></div>
              <div><FieldLabel>Email</FieldLabel><Input name="email" type="email" value={undefined as any} onChange={() => {}} placeholder="email@studio.com" required /></div>
              <div><FieldLabel>Password</FieldLabel><Input name="password" type="text" value={undefined as any} onChange={() => {}} placeholder="Temporary Password" required /></div>
              <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div><FieldLabel>Role</FieldLabel><select aria-label="Role" name="role" style={{ width: "100%", padding: "8px 12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--color-border)", background: "var(--color-bg-input)", color: "var(--color-text-primary)" }}><option value="staff">Team</option><option value="team_lead">Team Lead</option><option value="admin">Admin</option><option value="accounts">Accounts</option></select></div>
                <div><FieldLabel>Cost / Hr</FieldLabel><Input name="costRatePerHour" type="number" value={undefined as any} onChange={() => {}} placeholder="₹" /></div>
              </div>
              <div><FieldLabel>Designation</FieldLabel><Input name="designation" value={undefined as any} onChange={() => {}} placeholder="e.g. Senior Architect" /></div>
              <details data-testid="settings-add-more-details">
                <summary style={{ cursor: "pointer", fontSize: "var(--text-sm)", color: "var(--color-accent)" }}>More details (optional): employee ID, department, employment type, date of birth, emergency contact</summary>
                <div className="m-stack" style={{ marginTop: 14, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                  <div><FieldLabel>Employee ID</FieldLabel><Input name="employeeId" value={undefined as any} onChange={() => {}} placeholder="e.g. ARCH-001" /></div>
                  <div>
                    <FieldLabel>Department</FieldLabel>
                    <input aria-label="Department" name="department" list="settings-add-departments" maxLength={60} placeholder="e.g. Architecture" style={{ width: "100%", padding: "8px 12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--color-border)", background: "var(--color-bg-input)", color: "var(--color-text-primary)" }} />
                    <datalist id="settings-add-departments">{DEPARTMENT_SUGGESTIONS.map((d) => <option key={d} value={d} />)}</datalist>
                  </div>
                  <div>
                    <FieldLabel>Employment type</FieldLabel>
                    <select aria-label="Employment type" name="employmentType" style={{ width: "100%", padding: "8px 12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--color-border)", background: "var(--color-bg-input)", color: "var(--color-text-primary)" }}>
                      <option value="">Not set</option>
                      {EMPLOYMENT_TYPES.map((t) => <option key={t} value={t}>{EMPLOYMENT_TYPE_LABEL[t]}</option>)}
                    </select>
                  </div>
                  <div><FieldLabel>Date of joining</FieldLabel><Input name="joinedAt" type="date" value={undefined as any} onChange={() => {}} /></div>
                  <div><FieldLabel>Date of birth</FieldLabel><Input name="dateOfBirth" type="date" value={undefined as any} onChange={() => {}} /></div>
                  <div><FieldLabel>Emergency contact name</FieldLabel><Input name="emergencyContactName" value={undefined as any} onChange={() => {}} placeholder="Name" /></div>
                  <div><FieldLabel>Emergency contact phone</FieldLabel><Input name="emergencyContactPhone" type="tel" value={undefined as any} onChange={() => {}} placeholder="+91 …" /></div>
                </div>
              </details>
              <div style={{ marginTop: 8, display: "flex", gap: 12, justifyContent: "flex-end" }}>
                <button type="button" onClick={() => setShowAddModal(false)} style={{ padding: "9px 20px", background: "var(--color-bg-input)", border: "1px solid var(--color-border)", borderRadius: "var(--radius-md)", cursor: "pointer", color: "var(--color-text-primary)", fontWeight: 600 }}>Cancel</button>
                <button type="submit" disabled={actionLoading} style={{ padding: "9px 20px", background: "var(--color-accent)", color: "var(--color-text-inverse)", border: "none", borderRadius: "var(--radius-md)", cursor: actionLoading ? "not-allowed" : "pointer", fontWeight: 700, opacity: actionLoading ? 0.7 : 1 }}>
                  {actionLoading ? "Adding..." : "Add Team Member"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── CHANGE PASSWORD MODAL ── */}
      {showPasswordModal && (
        <div className="m-dialog" style={{ position: "fixed", zIndex: 9999, inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.5)" }} onClick={() => { setShowPasswordModal(null); setNewPassword(""); }} />
          <div style={{ position: "relative", width: "100%", maxWidth: 360, background: "var(--color-bg-card)", borderRadius: "var(--radius-lg)", border: "1px solid var(--color-border)", overflow: "hidden", display: "flex", flexDirection: "column", boxShadow: "0 20px 40px rgba(0,0,0,0.2)" }}>
            <div style={{ padding: "16px 20px", borderBottom: "1px solid var(--color-border)", display: "flex", alignItems: "center", justifyContent: "space-between", background: "var(--color-bg-canvas)" }}>
              <h3 style={{ margin: 0, fontSize: "var(--text-base)", fontWeight: 700, color: "var(--color-text-primary)" }}>Change Password</h3>
              <button onClick={() => { setShowPasswordModal(null); setNewPassword(""); }} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--color-text-muted)" }}><X size={18} /></button>
            </div>
            <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 16 }}>
              <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--color-text-secondary)", lineHeight: 1.5 }}>
                Setting a new password for <strong>{showPasswordModal.name}</strong>.
              </p>
              <div>
                <FieldLabel>New Password</FieldLabel>
                <Input value={newPassword} onChange={setNewPassword} type="text" placeholder="Enter new password" />
              </div>
              <div style={{ marginTop: 8, display: "flex", gap: 10, justifyContent: "flex-end" }}>
                <button onClick={() => { setShowPasswordModal(null); setNewPassword(""); }} style={{ padding: "8px 16px", background: "var(--color-bg-input)", border: "1px solid var(--color-border)", borderRadius: "var(--radius-md)", cursor: "pointer", color: "var(--color-text-primary)", fontWeight: 600 }}>Cancel</button>
                <button onClick={handleChangePasswordSubmit} disabled={actionLoading || !newPassword} style={{ padding: "8px 16px", background: "var(--color-accent)", color: "var(--color-text-inverse)", border: "none", borderRadius: "var(--radius-md)", cursor: actionLoading || !newPassword ? "not-allowed" : "pointer", fontWeight: 700, opacity: (actionLoading || !newPassword) ? 0.7 : 1 }}>
                  {actionLoading ? "Saving..." : "Change Password"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── EDIT STAFF MODAL ── */}
      {editUser && (
        <div className="m-dialog" style={{ position: "fixed", zIndex: 9999, inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.5)" }} onClick={() => setEditUser(null)} />
          <div style={{ position: "relative", width: "100%", maxWidth: 440, background: "var(--color-bg-card)", borderRadius: "var(--radius-lg)", border: "1px solid var(--color-border)", overflow: "hidden", display: "flex", flexDirection: "column", boxShadow: "0 20px 40px rgba(0,0,0,0.2)" }}>
            <div style={{ padding: "16px 24px", borderBottom: "1px solid var(--color-border)", display: "flex", alignItems: "center", justifyContent: "space-between", background: "var(--color-bg-canvas)" }}>
              <h3 style={{ margin: 0, fontSize: "var(--text-base)", fontWeight: 700, color: "var(--color-text-primary)" }}>Edit Team Member</h3>
              <button onClick={() => setEditUser(null)} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--color-text-muted)" }}><X size={18} /></button>
            </div>
            <form onSubmit={handleEditSubmit} style={{ padding: 24, display: "flex", flexDirection: "column", gap: 16 }}>
              <div><FieldLabel>Name</FieldLabel><Input name="name" value={editUser.name} onChange={(v) => setEditUser({...editUser, name: v})} placeholder="Full Name" /></div>
              <div><FieldLabel>Email</FieldLabel><Input name="email" type="email" value={editUser.email} onChange={(v) => setEditUser({...editUser, email: v})} placeholder="email@studio.com" /></div>
              <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div>
                  <FieldLabel>Role</FieldLabel>
                  <select aria-label="Role" name="role" value={editUser.role} onChange={(e) => setEditUser({...editUser, role: e.target.value as any})} style={{ width: "100%", padding: "8px 12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--color-border)", background: "var(--color-bg-input)", color: "var(--color-text-primary)" }}>
                    <option value="staff">Team</option>
                    <option value="team_lead">Team Lead</option>
                    <option value="admin">Admin</option>
                    <option value="accounts">Accounts</option>
                  </select>
                </div>
                <div><FieldLabel>Cost / Hr</FieldLabel><Input name="costRatePerHour" type="number" value={editUser.costRatePerHour || 0} onChange={(v) => setEditUser({...editUser, costRatePerHour: Number(v)})} placeholder="₹" /></div>
              </div>
              <div><FieldLabel>Designation</FieldLabel><Input name="designation" value={editUser.designation || ""} onChange={(v) => setEditUser({...editUser, designation: v})} placeholder="e.g. Senior Architect" /></div>
              <div style={{ marginTop: 8, display: "flex", gap: 12, justifyContent: "flex-end" }}>
                <button type="button" onClick={() => setEditUser(null)} style={{ padding: "9px 20px", background: "var(--color-bg-input)", border: "1px solid var(--color-border)", borderRadius: "var(--radius-md)", cursor: "pointer", color: "var(--color-text-primary)", fontWeight: 600 }}>Cancel</button>
                <button type="submit" disabled={actionLoading} style={{ padding: "9px 20px", background: "var(--color-accent)", color: "var(--color-text-inverse)", border: "none", borderRadius: "var(--radius-md)", cursor: actionLoading ? "not-allowed" : "pointer", fontWeight: 700, opacity: actionLoading ? 0.7 : 1 }}>
                  {actionLoading ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function PortalSettingsSection() {
  const authFirm = useAuthStore((s) => s.firm);
  const { data: serverFirm, isLoading } = useFirmSettings(authFirm?.id || "");
  const updateSettingsMut = useUpdateFirmSettings(authFirm?.id || "");
  const liveFirm = serverFirm ?? authFirm;

  const [form, setForm] = useState({
    defaultFileRequestWindowDays: "7",
    clientApprovalReminderDays: "3",
    clientApprovalEscalateDays: "7",
    maxClientSessions: "3",
    drawingNumberingEnabled: true,
    minimumTaskLeadTimeDays: "3",
    priorityPeriodDays: "7",
  });

  useEffect(() => {
    if (liveFirm) {
      const defaultFileRequestWindowDays = "defaultFileRequestWindowDays" in liveFirm
        ? (liveFirm as any).defaultFileRequestWindowDays
        : liveFirm.settings?.defaultFileRequestWindowDays ?? 7;
      const clientApprovalReminderDays = "clientApprovalReminderDays" in liveFirm
        ? (liveFirm as any).clientApprovalReminderDays
        : liveFirm.settings?.clientApprovalReminderDays ?? 3;
      const clientApprovalEscalateDays = "clientApprovalEscalateDays" in liveFirm
        ? (liveFirm as any).clientApprovalEscalateDays
        : liveFirm.settings?.clientApprovalEscalateDays ?? 7;
      const maxClientSessions = "maxClientSessions" in liveFirm
        ? (liveFirm as any).maxClientSessions
        : liveFirm.settings?.maxClientSessions ?? 3;
      const drawingNumberingEnabled = "drawingNumberingEnabled" in liveFirm
        ? (liveFirm as any).drawingNumberingEnabled
        : liveFirm.settings?.drawingNumberingEnabled ?? true;

      setForm({
        defaultFileRequestWindowDays: String(defaultFileRequestWindowDays),
        clientApprovalReminderDays: String(clientApprovalReminderDays),
        clientApprovalEscalateDays: String(clientApprovalEscalateDays),
        maxClientSessions: String(maxClientSessions),
        drawingNumberingEnabled: Boolean(drawingNumberingEnabled),
        minimumTaskLeadTimeDays: String(liveFirm.minimumTaskLeadTimeDays ?? 3),
        priorityPeriodDays: String(liveFirm.priorityPeriodDays ?? 7),
      });
    }
  }, [liveFirm]);

  const handleSave = async () => {
    if (!liveFirm) return;
    try {
      await updateSettingsMut.mutateAsync({
        minimumTaskLeadTimeDays: parseInt(form.minimumTaskLeadTimeDays) || 3,
        priorityPeriodDays: parseInt(form.priorityPeriodDays) || 7,
        defaultFileRequestWindowDays: parseInt(form.defaultFileRequestWindowDays) || 7,
        clientApprovalReminderDays: parseInt(form.clientApprovalReminderDays) || 3,
        clientApprovalEscalateDays: parseInt(form.clientApprovalEscalateDays) || 7,
        maxClientSessions: parseInt(form.maxClientSessions) || 3,
        drawingNumberingEnabled: form.drawingNumberingEnabled,
      });
      const authStore = useAuthStore.getState();
      if (authStore.firm && authStore.firm.id === liveFirm.id) {
        useAuthStore.setState({
          firm: {
            ...authStore.firm,
            minimumTaskLeadTimeDays: parseInt(form.minimumTaskLeadTimeDays) || 3,
            priorityPeriodDays: parseInt(form.priorityPeriodDays) || 7,
          },
        });
      }
      toast("Portal settings saved successfully", "success");
    } catch (err: any) {
      toast(err.message || "Failed to save portal settings", "error");
    }
  };

  const numberInputStyle: React.CSSProperties = {
    width: "100%",
    padding: "8px 12px",
    borderRadius: "var(--radius-sm)",
    border: "1px solid var(--color-border)",
    background: "var(--color-bg-input)",
    color: "var(--color-text-primary)",
    fontSize: "var(--text-sm)",
    outline: "none",
    boxSizing: "border-box",
  };

  return (
    <div>
      <SectionTitle>Portal Settings</SectionTitle>
      <SectionSubtitle>
        Configure client-portal behaviour, file request windows, and session limits.
      </SectionSubtitle>

      <Card>
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          {/* Row 1 */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <FieldLabel>File Request Window (days)</FieldLabel>
              <input aria-label="File request window (days)"
                type="number"
                min={1}
                value={form.defaultFileRequestWindowDays}
                onChange={(e) =>
                  setForm((p) => ({ ...p, defaultFileRequestWindowDays: e.target.value }))
                }
                style={numberInputStyle}
                onFocus={(e) => (e.target.style.borderColor = "var(--color-accent)")}
                onBlur={(e) => (e.target.style.borderColor = "var(--color-border)")}
              />
              <p style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)", margin: "4px 0 0" }}>
                Default window clients have to fulfil file requests.
              </p>
            </div>
            <div>
              <FieldLabel>Max Client Sessions</FieldLabel>
              <input aria-label="Max client sessions"
                type="number"
                min={1}
                max={10}
                value={form.maxClientSessions}
                onChange={(e) =>
                  setForm((p) => ({ ...p, maxClientSessions: e.target.value }))
                }
                style={numberInputStyle}
                onFocus={(e) => (e.target.style.borderColor = "var(--color-accent)")}
                onBlur={(e) => (e.target.style.borderColor = "var(--color-border)")}
              />
              <p style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)", margin: "4px 0 0" }}>
                Maximum concurrent portal login sessions per client.
              </p>
            </div>
          </div>

          {/* Row 1.5 */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-5">
            <div>
              <label style={{ fontSize: "10px", color: "var(--color-text-muted)", display: "block", marginBottom: "4px", textTransform: "uppercase", letterSpacing: "0.08em" }}>Minimum Task Lead Time (days)</label>
              <input aria-label="Minimum task lead time (days)"
                type="number"
                min={0}
                value={form.minimumTaskLeadTimeDays}
                onChange={(e) =>
                  setForm((p) => ({ ...p, minimumTaskLeadTimeDays: e.target.value }))
                }
                style={{
                  width: "100%",
                  padding: "8px 12px",
                  borderRadius: "var(--radius-sm)",
                  border: "1px solid var(--color-border)",
                  background: "var(--color-bg-input)",
                  color: "var(--color-text-primary)",
                  fontSize: "var(--text-sm)",
                  outline: "none",
                  boxSizing: "border-box"
                }}
                onFocus={(e) => (e.target.style.borderColor = "var(--color-accent)")}
                onBlur={(e) => (e.target.style.borderColor = "var(--color-border)")}
              />
              <p style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)", margin: "4px 0 0" }}>
                Minimum days in advance a task must be assigned. Requires override otherwise.
              </p>
            </div>
            <div>
              <label style={{ fontSize: "10px", color: "var(--color-text-muted)", display: "block", marginBottom: "4px", textTransform: "uppercase", letterSpacing: "0.08em" }}>Due Date Warning Limit (days)</label>
              <input aria-label="Due date warning limit (days)"
                type="number"
                min={1}
                value={form.priorityPeriodDays}
                onChange={(e) => setForm((p) => ({ ...p, priorityPeriodDays: e.target.value }))}
                style={{
                  width: "100%",
                  padding: "8px 12px",
                  borderRadius: "var(--radius-sm)",
                  border: "1px solid var(--color-border)",
                  background: "var(--color-bg-input)",
                  color: "var(--color-text-primary)",
                  fontSize: "var(--text-sm)",
                  outline: "none",
                  boxSizing: "border-box"
                }}
                onFocus={(e) => (e.target.style.borderColor = "var(--color-accent)")}
                onBlur={(e) => (e.target.style.borderColor = "var(--color-border)")}
              />
              <p style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)", margin: "4px 0 0" }}>
                Days before a deadline to show a warning badge on projects/tasks.
              </p>
            </div>
          </div>
          {/* Row 2 */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <FieldLabel>Client Approval Reminder (days)</FieldLabel>
              <input aria-label="Client approval reminder (days)"
                type="number"
                min={1}
                value={form.clientApprovalReminderDays}
                onChange={(e) =>
                  setForm((p) => ({ ...p, clientApprovalReminderDays: e.target.value }))
                }
                style={numberInputStyle}
                onFocus={(e) => (e.target.style.borderColor = "var(--color-accent)")}
                onBlur={(e) => (e.target.style.borderColor = "var(--color-border)")}
              />
              <p style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)", margin: "4px 0 0" }}>
                Days before sending a reminder for pending client approvals.
              </p>
            </div>
            <div>
              <FieldLabel>Client Approval Escalate (days)</FieldLabel>
              <input aria-label="Client approval escalate (days)"
                type="number"
                min={1}
                value={form.clientApprovalEscalateDays}
                onChange={(e) =>
                  setForm((p) => ({ ...p, clientApprovalEscalateDays: e.target.value }))
                }
                style={numberInputStyle}
                onFocus={(e) => (e.target.style.borderColor = "var(--color-accent)")}
                onBlur={(e) => (e.target.style.borderColor = "var(--color-border)")}
              />
              <p style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)", margin: "4px 0 0" }}>
                Days after which an unresolved approval escalates to admin.
              </p>
            </div>
          </div>

          {/* Toggle */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "14px 16px",
              borderRadius: "var(--radius-sm)",
              border: "1px solid var(--color-border)",
              background: "var(--color-bg-canvas)",
            }}
          >
            <div>
              <p
                style={{
                  fontSize: "var(--text-sm)",
                  fontWeight: 500,
                  color: "var(--color-text-primary)",
                  margin: 0,
                }}
              >
                Drawing Numbering Enabled
              </p>
              <p
                style={{
                  fontSize: "var(--text-xs)",
                  color: "var(--color-text-muted)",
                  margin: "2px 0 0",
                }}
              >
                Automatically assign drawing numbers (e.g. A-001, S-003) to new files.
              </p>
            </div>
            <Toggle
              checked={form.drawingNumberingEnabled}
              onChange={(v) => setForm((p) => ({ ...p, drawingNumberingEnabled: v }))}
            />
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <PrimaryButton
              onClick={handleSave}
              icon={<Save size={14} strokeWidth={2} />}
              disabled={updateSettingsMut.isPending}
            >
              {updateSettingsMut.isPending ? "Saving..." : "Save Settings"}
            </PrimaryButton>
          </div>
        </div>
      </Card>
    </div>
  );
}

// ─── Section 4: Leave Settings ────────────────────────────────────────────────

function LeaveSettingsSection() {
  const authFirm = useAuthStore((s) => s.firm);
  const { data: serverFirm, isLoading } = useFirmSettings(authFirm?.id || "");
  const updateSettingsMut = useUpdateFirmSettings(authFirm?.id || "");
  const liveFirm = serverFirm ?? authFirm;

  const [annualEntitlement, setAnnualEntitlement] = useState("21");
  const [workweekDays, setWorkweekDays] = useState<number[]>([1, 2, 3, 4, 5]);

  useEffect(() => {
    if (liveFirm && liveFirm.annualLeaveQuota !== undefined) {
      setAnnualEntitlement(String(liveFirm.annualLeaveQuota));
    }
    if (liveFirm && Array.isArray(liveFirm.workweekDays)) {
      setWorkweekDays(liveFirm.workweekDays);
    }
  }, [liveFirm]);

  const handleSave = async () => {
    if (!liveFirm) return;
    try {
      await updateSettingsMut.mutateAsync({
        annualLeaveQuota: parseInt(annualEntitlement) || 21,
        workweekDays,
      });
      const authStore = useAuthStore.getState();
      if (authStore.firm && authStore.firm.id === liveFirm.id) {
        useAuthStore.setState({
          firm: {
            ...authStore.firm,
            annualLeaveQuota: parseInt(annualEntitlement) || 21,
            workweekDays,
          },
        });
      }
      toast("Leave settings saved successfully", "success");
    } catch (err: any) {
      toast(err.message || "Failed to save leave settings", "error");
    }
  };

  return (
    <div>
      <SectionTitle>Leave Settings</SectionTitle>
      <SectionSubtitle>
        Configure leave policies and annual entitlements for your team.
      </SectionSubtitle>

      {/* Info card */}
      <Card style={{ marginBottom: 16, background: "var(--color-bg-canvas)" }}>
        <div
          style={{
            display: "flex",
            gap: 14,
            alignItems: "flex-start",
          }}
        >
          <CalendarDays
            size={20}
            strokeWidth={1.5}
            style={{ color: "var(--color-accent)", flexShrink: 0, marginTop: 2 }}
          />
          <div>
            <p
              style={{
                fontSize: "var(--text-sm)",
                fontWeight: 600,
                color: "var(--color-text-primary)",
                margin: "0 0 6px",
              }}
            >
              How leave works in ArchStudio
            </p>
            <ul
              style={{
                margin: 0,
                padding: "0 0 0 18px",
                display: "flex",
                flexDirection: "column",
                gap: 4,
              }}
            >
              {[
                "Team members submit leave requests specifying start date, end date, and reason.",
                "Requests go to admin for approval or rejection.",
                "Approved leave is automatically reflected in the attendance module.",
                "Annual entitlement is used to track remaining leave balance per team member.",
                "Carry-forward policies are not yet automated — manage manually for now.",
              ].map((item, i) => (
                <li
                  key={i}
                  style={{
                    fontSize: "var(--text-xs)",
                    color: "var(--color-text-muted)",
                    lineHeight: 1.6,
                  }}
                >
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Card>

      <Card>
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ maxWidth: 280 }}>
            <FieldLabel>Annual Leave Entitlement (days/year)</FieldLabel>
            <input aria-label="Annual leave entitlement (days per year)"
              type="number"
              min={0}
              max={365}
              value={annualEntitlement}
              onChange={(e) => setAnnualEntitlement(e.target.value)}
              style={{
                width: "100%",
                padding: "8px 12px",
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--color-border)",
                background: "var(--color-bg-input)",
                color: "var(--color-text-primary)",
                fontSize: "var(--text-sm)",
                outline: "none",
                boxSizing: "border-box",
              }}
              onFocus={(e) => (e.target.style.borderColor = "var(--color-accent)")}
              onBlur={(e) => (e.target.style.borderColor = "var(--color-border)")}
            />
            <p
              style={{
                fontSize: "var(--text-xs)",
                color: "var(--color-text-muted)",
                margin: "4px 0 0",
              }}
            >
              Number of paid leave days each team member is entitled to per calendar year.
            </p>
          </div>

          <div style={{ borderTop: "1px solid var(--color-border)", paddingTop: 20 }}>
            <FieldLabel>Standard Workweek Days</FieldLabel>
            <p style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)", margin: "0 0 12px" }}>
              Designate active office workdays used for attendance tracking and business-day leave calculations.
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginBottom: 12 }}>
              {[
                { id: 1, label: "Mon" },
                { id: 2, label: "Tue" },
                { id: 3, label: "Wed" },
                { id: 4, label: "Thu" },
                { id: 5, label: "Fri" },
                { id: 6, label: "Sat" },
                { id: 7, label: "Sun" },
              ].map((day) => {
                const isSelected = workweekDays.includes(day.id);
                return (
                  <button
                    key={day.id}
                    type="button"
                    onClick={() => {
                      if (isSelected) {
                        if (workweekDays.length > 1) {
                          setWorkweekDays(workweekDays.filter((d) => d !== day.id));
                        }
                      } else {
                        setWorkweekDays([...workweekDays, day.id].sort((a, b) => a - b));
                      }
                    }}
                    style={{
                      padding: "8px 16px",
                      borderRadius: "var(--radius-sm)",
                      border: `1px solid ${isSelected ? "var(--color-accent)" : "var(--color-border)"}`,
                      background: isSelected ? "var(--color-accent-muted)" : "var(--color-bg-input)",
                      color: isSelected ? "var(--color-accent)" : "var(--color-text-secondary)",
                      fontSize: "var(--text-sm)",
                      fontWeight: isSelected ? 600 : 400,
                      cursor: "pointer",
                      transition: "all var(--duration-fast)",
                    }}
                  >
                    {day.label}
                  </button>
                );
              })}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>Presets:</span>
              <button
                type="button"
                onClick={() => setWorkweekDays([1, 2, 3, 4, 5])}
                style={{
                  background: "transparent",
                  border: "none",
                  padding: 0,
                  fontSize: "var(--text-xs)",
                  color: "var(--color-accent)",
                  cursor: "pointer",
                  textDecoration: "underline",
                }}
              >
                Mon–Fri (5 Days)
              </button>
              <button
                type="button"
                onClick={() => setWorkweekDays([1, 2, 3, 4, 5, 6])}
                style={{
                  background: "transparent",
                  border: "none",
                  padding: 0,
                  fontSize: "var(--text-xs)",
                  color: "var(--color-accent)",
                  cursor: "pointer",
                  textDecoration: "underline",
                }}
              >
                Mon–Sat (6 Days)
              </button>
            </div>
          </div>

          <div
            style={{
              padding: "12px 16px",
              background: "var(--color-warning-muted)",
              border: "1px solid var(--color-warning)",
              borderRadius: "var(--radius-sm)",
              fontSize: "var(--text-xs)",
              color: "var(--color-warning)",
            }}
          >
            <strong>Note:</strong> Changing entitlement does not retroactively recalculate
            past leave balances. Effective from the next leave cycle.
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <PrimaryButton
              onClick={handleSave}
              icon={<Save size={14} strokeWidth={2} />}
              disabled={updateSettingsMut.isPending}
            >
              {updateSettingsMut.isPending ? "Saving..." : "Save Leave Settings"}
            </PrimaryButton>
          </div>
        </div>
      </Card>
    </div>
  );
}

// ─── Section 5: Notification Preferences ─────────────────────────────────────

interface NotifPref {
  key: string;
  label: string;
  description: string;
  group: string;
}

const NOTIF_PREFS: NotifPref[] = [
  // Tasks
  {
    key: "task_assigned",
    label: "Task assigned to me",
    description: "When a task is assigned to you",
    group: "Tasks",
  },
  {
    key: "task_due_today",
    label: "Task due today",
    description: "Daily reminder for tasks due today",
    group: "Tasks",
  },
  {
    key: "task_overdue",
    label: "Overdue task alert",
    description: "When a task becomes overdue",
    group: "Tasks",
  },
  // Approvals
  {
    key: "client_approval_needed",
    label: "Client approval requested",
    description: "When a stage is sent for client approval",
    group: "Approvals",
  },
  {
    key: "client_approval_overdue",
    label: "Client approval overdue",
    description: "When a client hasn't responded past the escalation window",
    group: "Approvals",
  },
  // Requests
  {
    key: "change_request_new",
    label: "New change request",
    description: "When a contractor raises a change request",
    group: "Requests",
  },
  {
    key: "rfi_new",
    label: "New RFI",
    description: "When a new RFI is raised on a project",
    group: "Requests",
  },
  {
    key: "file_request_new",
    label: "New file request",
    description: "When a client requests a file",
    group: "Requests",
  },
  // Finance
  {
    key: "invoice_created",
    label: "Invoice created",
    description: "When a new invoice is generated",
    group: "Finance",
  },
  {
    key: "invoice_overdue",
    label: "Invoice overdue",
    description: "When an invoice passes its due date unpaid",
    group: "Finance",
  },
  // Leave
  {
    key: "leave_request_new",
    label: "Leave request submitted",
    description: "When a team member submits a leave request (admin)",
    group: "Leave",
  },
  {
    key: "leave_approved",
    label: "Leave approved",
    description: "When your leave request is approved",
    group: "Leave",
  },
  {
    key: "leave_rejected",
    label: "Leave rejected",
    description: "When your leave request is rejected",
    group: "Leave",
  },
  // Meetings
  {
    key: "meeting_scheduled",
    label: "Meeting scheduled",
    description: "When a meeting is created that you are attending",
    group: "Meetings",
  },
];

function NotificationsSection() {
  const user = useAuthStore((s) => s.user);
  const storageKey = user?.id ? `archos_notif_prefs_${user.id}` : "archos_notif_prefs";

  const [prefs, setPrefs] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(NOTIF_PREFS.map((n) => [n.key, true]))
  );

  useEffect(() => {
    if (typeof window !== "undefined" && user?.id) {
      try {
        const stored = localStorage.getItem(`archos_notif_prefs_${user.id}`);
        if (stored) {
          setPrefs(JSON.parse(stored));
        }
      } catch {
        // ignore storage errors
      }
    }
  }, [user?.id]);

  const groups = Array.from(new Set(NOTIF_PREFS.map((n) => n.group)));

  const handleSave = () => {
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(storageKey, JSON.stringify(prefs));
      } catch {
        // ignore storage errors
      }
    }
    toast("Notification preferences saved", "success");
  };

  return (
    <div>
      <SectionTitle>Notification Preferences</SectionTitle>
      <SectionSubtitle>
        Choose which events trigger in-app notifications for your account.
      </SectionSubtitle>

      <Card>
        <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>
          {groups.map((group) => (
            <div key={group}>
              <p
                style={{
                  fontSize: "var(--text-xs)",
                  fontWeight: 700,
                  color: "var(--color-text-muted)",
                  letterSpacing: "0.07em",
                  textTransform: "uppercase",
                  margin: "0 0 12px",
                }}
              >
                {group}
              </p>
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                {NOTIF_PREFS.filter((n) => n.group === group).map((notif) => (
                  <div
                    key={notif.key}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "10px 14px",
                      borderRadius: "var(--radius-sm)",
                      border: "1px solid var(--color-border)",
                      background: "var(--color-bg-canvas)",
                    }}
                  >
                    <div>
                      <p
                        style={{
                          fontSize: "var(--text-sm)",
                          fontWeight: 500,
                          color: "var(--color-text-primary)",
                          margin: 0,
                        }}
                      >
                        {notif.label}
                      </p>
                      <p
                        style={{
                          fontSize: "var(--text-xs)",
                          color: "var(--color-text-muted)",
                          margin: "2px 0 0",
                        }}
                      >
                        {notif.description}
                      </p>
                    </div>
                    <Toggle
                      checked={prefs[notif.key] ?? true}
                      onChange={(v) => setPrefs((p) => ({ ...p, [notif.key]: v }))}
                    />
                  </div>
                ))}
              </div>
            </div>
          ))}

          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <PrimaryButton
              onClick={handleSave}
              icon={<Save size={14} strokeWidth={2} />}
            >
              Save Preferences
            </PrimaryButton>
          </div>
        </div>
      </Card>
    </div>
  );
}

// ─── Access Denied ────────────────────────────────────────────────────────────

function AccessDenied() {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        minHeight: "60vh",
        gap: 16,
        padding: 32,
      }}
    >
      <div
        style={{
          width: 56,
          height: 56,
          borderRadius: "var(--radius-md)",
          background: "var(--color-destructive-muted)",
          border: "1px solid var(--color-destructive)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "var(--color-destructive)",
        }}
      >
        <ShieldOff size={24} strokeWidth={1.5} />
      </div>
      <div style={{ textAlign: "center" }}>
        <h2
          style={{
            fontSize: "var(--text-lg)",
            fontWeight: 600,
            color: "var(--color-text-primary)",
            margin: "0 0 6px",
          }}
        >
          Access Denied
        </h2>
        <p
          style={{
            fontSize: "var(--text-sm)",
            color: "var(--color-text-muted)",
            margin: 0,
            maxWidth: 360,
          }}
        >
          Settings are only available to administrators. Contact your firm admin if you
          need changes made.
        </p>
      </div>
    </div>
  );
}

// ─── Settings Page ────────────────────────────────────────────────────────────

const GROUP_ICONS: Record<SettingsGroupIcon, React.ReactNode> = {
  workspace: <Building2 size={14} strokeWidth={1.5} />,
  people: <Users size={14} strokeWidth={1.5} />,
  workflow: <Workflow size={14} strokeWidth={1.5} />,
  finance: <Wallet size={14} strokeWidth={1.5} />,
  preferences: <Sliders size={14} strokeWidth={1.5} />,
};

function SettingsContent() {
  const user = useAuthStore((s) => s.user);
  const [ready, setReady] = useState(false);
  
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const params = useParams<{ firmSlug: string }>();
  const firmSlug = params?.firmSlug ?? "";
  
  const isAuthorized = user?.role === "admin" || user?.role === "team_lead";
  const navGroups = getVisibleSettingsNav(user?.role);
  // legacy ?section= values are normalised; a target the role cannot see lands on the role's default (never access-denied)
  const activeSection: Section = resolveActiveSection(searchParams.get("section"), user?.role);

  const handleSectionChange = (id: Section) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("section", id);
    router.push(`${pathname}?${params.toString()}`);
  };

  useEffect(() => {
    setReady(true);
  }, []);

  if (!user) return null;

  if (!ready) return <SettingsSkeleton />;

  if (!isAuthorized) return <AccessDenied />;

  return (
    <>
      <style>{`
        .settings-nav-link:hover:not([aria-current="page"]) { background: rgba(255, 255, 255, 0.05) !important; color: var(--color-text-primary) !important; }
        .settings-nav-link:focus-visible { outline: 2px solid var(--color-status-good); outline-offset: 2px; }
        @keyframes shimmer {
          0% { transform: translateX(-100%); }
          100% { transform: translateX(100%); }
        }
      `}</style>

      <div className="flex flex-col md:flex-row min-h-[calc(100vh-60px)] bg-[#080808] relative">
        {/* Top green ambiance glow */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-96 opacity-30 z-0"
          style={{
            background: "radial-gradient(ellipse 80% 50% at 50% -20%, rgba(111, 220, 149, 0.15), transparent 70%)",
          }}
        />

        {/* ── Left sidebar nav ── */}
        {/* Phones pick a section from one menu instead of the long nav strip */}
        <div className="m-only" style={{ position: "sticky", top: 0, zIndex: 20, background: "#0B0B0B", borderBottom: "1px solid #2B2B2B", padding: "10px 16px" }}>
          <select
            aria-label="Settings section"
            value={activeSection}
            onChange={(e) => handleSectionChange(e.target.value as Section)}
            style={{ width: "100%", minHeight: 44, padding: "0 12px", borderRadius: 8, border: "1px solid #2B2B2B", background: "#141414", color: "#FFFFFF" }}
          >
            {navGroups.map((group) => (
              <optgroup key={group.id} label={group.label}>
                {group.items.map((item) => (
                  <option key={item.id} value={item.id}>{item.label}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        <nav aria-label="Settings navigation" className="m-hide w-full md:w-[240px] shrink-0 border-b md:border-b-0 md:border-r border-[#2B2B2B] p-4 md:py-6 md:px-3 flex flex-row md:flex-col items-center md:items-stretch gap-1.5 overflow-x-auto md:overflow-y-auto whitespace-nowrap sticky top-0 md:h-[calc(100vh-52px)] z-10 bg-[#0B0B0B]">
          <Link
            href={`/${firmSlug}/dashboard`}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "8px 12px",
              marginBottom: 8,
              borderRadius: "8px",
              border: "1px solid #2B2B2B",
              background: "rgba(255, 255, 255, 0.04)",
              color: "#CFCAC4",
              fontSize: "12px",
              fontWeight: 500,
              textDecoration: "none",
              transition: "all var(--duration-fast)",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = "rgba(255, 255, 255, 0.08)";
              e.currentTarget.style.color = "#FFFFFF";
              e.currentTarget.style.borderColor = "#3D3D3D";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = "rgba(255, 255, 255, 0.04)";
              e.currentTarget.style.color = "#CFCAC4";
              e.currentTarget.style.borderColor = "#2B2B2B";
            }}
          >
            <ArrowLeft size={14} strokeWidth={1.8} />
            <span>Back to Dashboard</span>
          </Link>

          <p
            style={{
              fontSize: "11px",
              fontWeight: 700,
              color: "var(--color-text-muted)",
              letterSpacing: "0.08em",
              textTransform: "uppercase",
              padding: "0 12px 6px",
              margin: 0,
            }}
          >
            Settings
          </p>

          {navGroups.map((group, gi) => {
            const groupActive = group.items.some((i) => i.id === activeSection);
            const headingId = `settings-nav-${group.id}`;
            return (
              <section
                key={group.id}
                aria-labelledby={headingId}
                className={`flex shrink-0 flex-row items-center gap-1.5 md:flex-col md:items-stretch md:gap-0 ${gi === 0 ? "" : "ml-1 border-l border-[var(--color-border-subtle)] pl-3 md:ml-0 md:mt-[10px] md:border-l-0 md:border-t md:pl-0 md:pt-3"}`}
              >
                <h2
                  id={headingId}
                  className="px-0 pb-0 md:px-3 md:pb-1.5"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    margin: 0,
                    fontSize: "12px",
                    fontWeight: 600,
                    letterSpacing: "0.02em",
                    color: groupActive ? "var(--color-text-primary)" : "var(--color-text-muted)",
                  }}
                >
                  <span style={{ display: "flex", color: groupActive ? "var(--color-status-good)" : "var(--color-text-muted)" }}>
                    {GROUP_ICONS[group.icon]}
                  </span>
                  {group.label}
                </h2>
                <ul className="flex flex-row gap-1.5 md:flex-col md:gap-0.5" style={{ listStyle: "none", margin: 0, padding: 0 }}>
                  {group.items.map((item) => {
                    const isActive = activeSection === item.id;
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => handleSectionChange(item.id)}
                          aria-current={isActive ? "page" : undefined}
                          className="settings-nav-link py-[7px] pl-3.5 pr-3.5 md:pl-[34px]"
                          style={{
                            display: "flex",
                            alignItems: "center",
                            width: "100%",
                            minHeight: "36px",
                            borderRadius: "99px",
                            border: isActive ? "1px solid rgba(111, 220, 149, 0.25)" : "1px solid transparent",
                            background: isActive ? "var(--color-status-good-muted)" : "transparent",
                            color: isActive ? "var(--color-status-good)" : "var(--color-text-secondary)",
                            fontSize: "13px",
                            fontWeight: isActive ? 600 : 400,
                            cursor: "pointer",
                            textAlign: "left",
                            transition: "all var(--duration-fast)",
                          }}
                        >
                          {item.label}
                          {isActive && (
                            <span style={{ marginLeft: "auto" }}>
                              <ChevronRight size={12} strokeWidth={2} style={{ color: "var(--color-status-good)" }} />
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </nav>

        {/* ── Main content ── */}
        <main className="flex-1 p-4 md:py-8 md:px-10 min-w-0 max-w-[960px] relative z-1">
          {/* Page heading */}
          <div style={{ marginBottom: 32 }}>
            <div style={{ marginBottom: 10 }}>
              <Link
                href={`/${firmSlug}/dashboard`}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  color: "#8C877D",
                  fontSize: 13,
                  textDecoration: "none",
                  transition: "color 150ms ease",
                }}
                onMouseEnter={(e) => (e.currentTarget.style.color = "#FFFFFF")}
                onMouseLeave={(e) => (e.currentTarget.style.color = "#8C877D")}
              >
                <ArrowLeft size={14} strokeWidth={1.8} />
                <span>Back to Dashboard</span>
              </Link>
            </div>
            <h1
              style={{
                fontSize: "clamp(20px, 2vw, 26px)",
                fontFamily: "var(--font-display)",
                fontWeight: 700,
                color: "var(--color-text-primary)",
                margin: "0 0 4px",
                letterSpacing: "-0.03em",
              }}
            >
              Settings
            </h1>
            <p
              style={{
                fontSize: "var(--text-sm)",
                color: "var(--color-text-muted)",
                margin: 0,
              }}
            >
              {user?.role === "admin"
                ? "Manage firm configuration, team, working hours, templates, finance, and notification preferences."
                : "View your firm's project templates and manage your notification preferences."}
            </p>
          </div>

          {/* Section content */}
          {(activeSection === "general-profile" || activeSection === "firm-profile") && (user.role === "admin" ? <GeneralProfileSection /> : <AccessDenied />)}
          {activeSection === "company-details" && (user.role === "admin" ? <CompanyDetailsSection /> : <AccessDenied />)}
          {activeSection === "attendance-hours" && (user.role === "admin" ? <AttendanceHoursSection /> : <AccessDenied />)}
          {activeSection === "working-days-holidays" && (user.role === "admin" ? <WorkingDaysHolidaysSection /> : <AccessDenied />)}
          {activeSection === "project-templates" && <ProjectTemplatesSection />}
          {activeSection === "project-categories" && (user.role === "admin" ? <ProjectCategoriesSection /> : <AccessDenied />)}
          {activeSection === "staff-roles" && (user.role === "admin" ? <StaffRolesSection /> : <AccessDenied />)}
          {(activeSection === "leave-policies" || activeSection === "leave-settings") && (user.role === "admin" ? <LeaveSettingsSection /> : <AccessDenied />)}
          {(activeSection === "project-config" || activeSection === "portal-settings") && (user.role === "admin" ? <PortalSettingsSection /> : <AccessDenied />)}
          {activeSection === "finance-defaults" && (user.role === "admin" ? <FinanceDefaultsSection /> : <AccessDenied />)}
          {activeSection === "notifications" && <NotificationsSection />}
        </main>
      </div>
    </>
  );
}

// ─── Project Templates Section ──────────────────────────────────────────────

function SortableStageItem({
  stage,
  onUpdate,
  onRemove,
}: {
  stage: TemplateStage;
  onUpdate: (patch: Partial<TemplateStage>) => void;
  onRemove: () => void;
}) {
  const finUser = useAuthStore((s) => s.user);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: stage.id });

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : 1,
        display: "flex",
        alignItems: "center",
        gap: 12,
        background: "var(--color-bg-card)",
        border: "1px solid var(--color-border)",
        borderRadius: "var(--radius-sm)",
        padding: "12px 16px",
        position: "relative",
        zIndex: isDragging ? 10 : 1,
      }}
    >
      <div
        {...attributes}
        {...listeners}
        style={{
          cursor: "grab",
          color: "var(--color-text-muted)",
          display: "flex",
          alignItems: "center",
        }}
      >
        <GripVertical size={16} />
      </div>

      <div className="m-min0" style={{ flex: 1, display: "flex", flexDirection: "column", gap: 16 }}>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-center">
          <div>
            <label style={{ fontSize: 10, color: "var(--color-text-muted)", display: "block", marginBottom: 4 }}>
              STAGE NAME
            </label>
            <input aria-label="Stage name"
              type="text"
              value={stage.name}
              onChange={(e) => onUpdate({ name: e.target.value })}
              style={{ width: "100%", padding: "6px 10px", fontSize: "var(--text-sm)", borderRadius: "var(--radius-sm)", border: "1px solid var(--color-border)", background: "var(--color-bg-input)", color: "var(--color-text-primary)" }}
            />
          </div>
          <div>
            <label style={{ fontSize: 10, color: "var(--color-text-muted)", display: "block", marginBottom: 4 }}>
              DURATION (DAYS)
            </label>
            <input aria-label="Stage duration (days)"
              type="number"
              value={stage.defaultDurationDays}
              onChange={(e) => onUpdate({ defaultDurationDays: parseInt(e.target.value) || 0 })}
              style={{ width: "100%", padding: "6px 10px", fontSize: "var(--text-sm)", borderRadius: "var(--radius-sm)", border: "1px solid var(--color-border)", background: "var(--color-bg-input)", color: "var(--color-text-primary)" }}
            />
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 16 }}>
            <input aria-label="Client approval required"
              type="checkbox"
              checked={stage.isClientApprovalRequired}
              onChange={(e) => onUpdate({ isClientApprovalRequired: e.target.checked })}
            />
            <span style={{ fontSize: "var(--text-sm)", color: "var(--color-text-secondary)" }}>Client Approval</span>
          </div>
          {/* Payment milestones are project money: Admin-only (the server also removes them for everyone else) */}
          {canViewProjectFinance(finUser?.role) && (
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 16 }}>
              <input
                type="checkbox"
                id={`stage-milestone-${stage.id}`}
                checked={stage.isPaymentMilestone}
                onChange={(e) => onUpdate({ isPaymentMilestone: e.target.checked })}
              />
              <label htmlFor={`stage-milestone-${stage.id}`} style={{ fontSize: "var(--text-sm)", color: "var(--color-text-secondary)", cursor: "pointer" }}>
                Payment Milestone
              </label>
              {stage.isPaymentMilestone && (
                <div style={{ display: "inline-flex", alignItems: "center", gap: 2, marginLeft: 4 }}>
                  <input aria-label="Payment milestone percentage"
                    type="number"
                    min={0}
                    max={100}
                    value={stage.paymentPercentage ?? ""}
                    placeholder="%"
                    onChange={(e) => onUpdate({ paymentPercentage: parseFloat(e.target.value) || 0 })}
                    style={{
                      width: 48,
                      padding: "3px 6px",
                      fontSize: "var(--text-xs)",
                      borderRadius: "var(--radius-sm)",
                      border: "1px solid var(--color-border)",
                      background: "var(--color-bg-input)",
                      color: "var(--color-text-primary)",
                      textAlign: "center",
                    }}
                    title="Milestone Payment Percentage"
                  />
                  <span style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>%</span>
                </div>
              )}
            </div>
          )}
        </div>

        <div>
          <input aria-label="Stage description"
            type="text"
            value={stage.description ?? ""}
            placeholder="Stage description / scope of work summary (optional)"
            onChange={(e) => onUpdate({ description: e.target.value })}
            style={{
              width: "100%",
              padding: "4px 8px",
              fontSize: "var(--text-xs)",
              borderRadius: "var(--radius-sm)",
              border: "1px solid var(--color-border)",
              background: "var(--color-bg-input)",
              color: "var(--color-text-secondary)",
              outline: "none",
            }}
            onFocus={(e) => (e.target.style.borderColor = "var(--color-accent)")}
            onBlur={(e) => (e.target.style.borderColor = "var(--color-border)")}
          />
        </div>

        {/* Tasks List */}
        <div className="m-fields" style={{ paddingLeft: 12, borderLeft: "2px solid var(--color-border)", display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <span style={{ fontSize: 10, color: "var(--color-text-muted)", fontWeight: 600, letterSpacing: 0.5 }}>PRE-DEFINED TASKS</span>
            <button
              onClick={() => {
                const newTask: TemplateTask = {
                  id: `task-${Date.now()}`,
                  stageId: stage.id,
                  title: "New Task",
                  description: "",
                  order: (stage.tasks || []).length,
                  priority: "normal",
                };
                onUpdate({ tasks: [...(stage.tasks || []), newTask] });
              }}
              style={{
                display: "flex", alignItems: "center", gap: 4, fontSize: "var(--text-xs)", color: "var(--color-accent)",
                background: "transparent", border: "none", cursor: "pointer", fontWeight: 500
              }}
            >
              <Plus size={12} /> Add Task
            </button>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {(stage.tasks || []).length === 0 ? (
              <span style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>No tasks defined.</span>
            ) : null}
            {(stage.tasks || []).map((task, tIndex) => (
              <div key={task.id} style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <div style={{ width: 4, height: 4, borderRadius: 2, background: "var(--color-text-muted)", flexShrink: 0 }} />
                <input aria-label="Task title"
                  type="text"
                  value={task.title}
                  placeholder="Task title"
                  onChange={(e) => {
                    const newTasks = [...(stage.tasks || [])];
                    newTasks[tIndex] = { ...task, title: e.target.value };
                    onUpdate({ tasks: newTasks });
                  }}
                  style={{
                    flex: "1 1 180px", padding: "4px 8px", fontSize: "var(--text-xs)", borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--color-border)", background: "var(--color-bg-input)", color: "var(--color-text-primary)", outline: "none"
                  }}
                  onFocus={(e) => (e.target.style.borderColor = "var(--color-accent)")}
                  onBlur={(e) => (e.target.style.borderColor = "var(--color-border)")}
                />
                <input aria-label="Task instructions"
                  type="text"
                  value={task.description ?? ""}
                  placeholder="Task instructions (optional)"
                  onChange={(e) => {
                    const newTasks = [...(stage.tasks || [])];
                    newTasks[tIndex] = { ...task, description: e.target.value };
                    onUpdate({ tasks: newTasks });
                  }}
                  style={{
                    flex: "1 1 180px", padding: "4px 8px", fontSize: "var(--text-xs)", borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--color-border)", background: "var(--color-bg-input)", color: "var(--color-text-secondary)", outline: "none"
                  }}
                  onFocus={(e) => (e.target.style.borderColor = "var(--color-accent)")}
                  onBlur={(e) => (e.target.style.borderColor = "var(--color-border)")}
                />
                <select aria-label="Task priority"
                  value={task.priority}
                  onChange={(e) => {
                    const newTasks = [...(stage.tasks || [])];
                    newTasks[tIndex] = { ...task, priority: e.target.value as any };
                    onUpdate({ tasks: newTasks });
                  }}
                  style={{
                    width: 90, padding: "4px", fontSize: "var(--text-xs)", borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--color-border)", background: "var(--color-bg-input)", color: "var(--color-text-primary)", outline: "none"
                  }}
                  onFocus={(e) => (e.target.style.borderColor = "var(--color-accent)")}
                  onBlur={(e) => (e.target.style.borderColor = "var(--color-border)")}
                >
                  <option value="low">Low</option>
                  <option value="normal">Normal</option>
                  <option value="high">High</option>
                </select>
                <button
                  type="button"
                  aria-label={`Remove task ${task.title || ""}`.trim()}
                  title="Remove task"
                  onClick={() => {
                    const newTasks = (stage.tasks || []).filter((t) => t.id !== task.id);
                    onUpdate({ tasks: newTasks });
                  }}
                  style={{
                    background: "transparent", border: "none", color: "var(--color-text-muted)", cursor: "pointer", padding: 4, flexShrink: 0
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      <button
        type="button"
        aria-label={`Remove stage ${stage.name || ""}`.trim()}
        title="Remove stage"
        onClick={onRemove}
        style={{
          background: "transparent",
          border: "none",
          color: "var(--color-text-muted)",
          cursor: "pointer",
          padding: 4,
          alignSelf: "flex-start",
          marginTop: 12
        }}
      >
        <Trash2 size={16} />
      </button>
    </div>
  );
}

function ProjectTemplatesSection() {
  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  // Same rule as the server (canManageTemplates): Team Leads see templates read-only (ROLE-01).
  const isAdmin = canManageTemplates(user?.role);
  const { data: firmTemplates = [], isLoading: isLoadingTemplates } = useTemplates(firm?.id || "");
  const createTemplateMut = useCreateTemplate(firm?.id || "");
  const updateTemplateMut = useUpdateTemplate(firm?.id || "");
  const deleteTemplateMut = useDeleteTemplate(firm?.id || "");
  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(null);
  const [templateToDelete, setTemplateToDelete] = useState<ProjectTemplate | null>(null);

  useEffect(() => {
    if (!activeTemplateId && firmTemplates.length > 0) {
      setActiveTemplateId(firmTemplates[0].id);
    }
    if (activeTemplateId && !firmTemplates.some((t) => t.id === activeTemplateId) && firmTemplates[0]) {
      setActiveTemplateId(firmTemplates[0].id);
    }
  }, [firmTemplates, activeTemplateId]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  if (!firm) return null;

  const activeTemplate = firmTemplates.find((t) => t.id === activeTemplateId);

  const persistTemplate = (
    templateId: string,
    patch: { name?: string; feeStructure?: ProjectTemplate["feeStructure"]; stages?: TemplateStage[] }
  ) => {
    updateTemplateMut.mutate(
      {
        templateId,
        data: {
          name: patch.name,
          feeStructure: patch.feeStructure,
          stages: patch.stages?.map((stage, index) => ({
            name: stage.name,
            order: index,
            defaultDurationDays: stage.defaultDurationDays,
            description: stage.description,
            isClientApprovalRequired: stage.isClientApprovalRequired,
            isPaymentMilestone: stage.isPaymentMilestone,
            paymentPercentage: stage.paymentPercentage,
            drawingTypesExpected: stage.drawingTypesExpected,
            tasks: (stage.tasks ?? []).map((task, taskIndex) => ({
              title: task.title,
              description: task.description,
              order: taskIndex,
              priority: task.priority,
            })),
          })),
        },
      },
      {
        onError: (err) => {
          toast(err instanceof Error ? err.message : "Failed to save template", "error");
        },
      }
    );
  };

  const handleAddTemplate = async () => {
    try {
      const created = await createTemplateMut.mutateAsync({
        name: "Standard Residential",
        description: "Standard workflow for residential architecture projects",
        feeStructure: "per_stage",
        defaultFileRequestWindowDays: 7,
        isDefault: firmTemplates.length === 0,
        stages: DEFAULT_RESIDENTIAL_TEMPLATE_STAGES,
      });
      setActiveTemplateId(created.id);
      toast("Template created", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to create template", "error");
    }
  };

  const handleDuplicateTemplate = async () => {
    if (!activeTemplate || createTemplateMut.isPending) return;
    try {
      const duplicated = await createTemplateMut.mutateAsync({
        name: `${activeTemplate.name} (Copy)`,
        description: activeTemplate.description ?? "",
        feeStructure: activeTemplate.feeStructure ?? "per_stage",
        defaultFileRequestWindowDays: activeTemplate.defaultFileRequestWindowDays ?? 7,
        isDefault: false,
        stages: activeTemplate.stages.map((stg, i) => ({
          name: stg.name,
          order: i,
          defaultDurationDays: stg.defaultDurationDays,
          description: stg.description ?? "",
          isClientApprovalRequired: stg.isClientApprovalRequired ?? false,
          isPaymentMilestone: stg.isPaymentMilestone ?? false,
          paymentPercentage: stg.paymentPercentage,
          drawingTypesExpected: stg.drawingTypesExpected ?? [],
          tasks: (stg.tasks ?? []).map((tsk, ti) => ({
            title: tsk.title,
            description: tsk.description ?? "",
            order: ti,
            priority: tsk.priority ?? "normal",
          })),
        })),
      });
      setActiveTemplateId(duplicated.id);
      toast(`Template duplicated as "${duplicated.name}"`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to duplicate template", "error");
    }
  };

  const handleSetDefaultTemplate = async (template: ProjectTemplate) => {
    if (!template || updateTemplateMut.isPending || template.isDefault) return;
    try {
      await updateTemplateMut.mutateAsync({
        templateId: template.id,
        data: { isDefault: true },
      });
      toast(`"${template.name}" set as default template`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to set default template", "error");
    }
  };

  const handleDeleteTemplate = async () => {
    if (!templateToDelete || deleteTemplateMut.isPending) return;
    try {
      await deleteTemplateMut.mutateAsync(templateToDelete.id);
      toast(`Template "${templateToDelete.name}" deleted`, "success");
      if (activeTemplateId === templateToDelete.id) {
        const remaining = firmTemplates.filter((t) => t.id !== templateToDelete.id);
        setActiveTemplateId(remaining.length > 0 ? remaining[0].id : null);
      }
      setTemplateToDelete(null);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to delete template", "error");
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    if (!activeTemplate) return;
    const { active, over } = event;
    if (over && active.id !== over.id) {
      const oldIndex = activeTemplate.stages.findIndex((s) => s.id === active.id);
      const newIndex = activeTemplate.stages.findIndex((s) => s.id === over.id);

      const newStages = [...activeTemplate.stages];
      const [moved] = newStages.splice(oldIndex, 1);
      newStages.splice(newIndex, 0, moved);
      newStages.forEach((s, i) => { s.order = i; });

      persistTemplate(activeTemplate.id, { stages: newStages });
    }
  };

  const handleAddStage = () => {
    if (!activeTemplate) return;
    const newStage: TemplateStage = {
      id: `stage-${Date.now()}`,
      name: "New Stage",
      order: activeTemplate.stages.length,
      defaultDurationDays: 14,
      description: "",
      isClientApprovalRequired: false,
      isPaymentMilestone: false,
      paymentPercentage: 0,
      drawingTypesExpected: [],
    };
    persistTemplate(activeTemplate.id, {
      stages: [...activeTemplate.stages, newStage],
    });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 32 }}>
      <Card>
        <div className="m-wrap" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
          <div>
            <h2 style={{ fontSize: "var(--text-lg)", fontWeight: 600, color: "var(--color-text-primary)", margin: "0 0 4px" }}>
              Project Templates
            </h2>
            <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--color-text-muted)" }}>
              Define standardized stages and settings for new projects.
            </p>
          </div>
          {isAdmin ? (
            <PrimaryButton onClick={handleAddTemplate} icon={<Plus size={14} />}>
              New Template
            </PrimaryButton>
          ) : (
            <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--color-text-muted)" }}>
              View only: an Admin can change templates.
            </p>
          )}
        </div>

        {isLoadingTemplates && (
          <p style={{ margin: "0 0 16px", fontSize: "var(--text-sm)", color: "var(--color-text-muted)" }}>
            Loading templates...
          </p>
        )}

        {!isLoadingTemplates && firmTemplates.length === 0 && (
          <p style={{ margin: "0 0 16px", fontSize: "var(--text-sm)", color: "var(--color-text-muted)" }}>
            No project templates in this firm yet. Create one to instantiate stages and tasks on new projects.
          </p>
        )}

        {firmTemplates.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 24, borderBottom: "1px solid var(--color-border)", paddingBottom: 16 }}>
            {firmTemplates.map((t) => (
              <div
                key={t.id}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  borderRadius: "var(--radius-full)",
                  border: `1px solid ${activeTemplateId === t.id ? "var(--color-accent)" : "var(--color-border)"}`,
                  background: activeTemplateId === t.id ? "var(--color-accent-muted)" : "transparent",
                  paddingRight: isAdmin ? 4 : 0,
                  transition: "all var(--duration-fast)",
                }}
              >
                <button
                  type="button"
                  onClick={() => setActiveTemplateId(t.id)}
                  style={{
                    padding: "8px 14px",
                    background: "transparent",
                    border: "none",
                    color: activeTemplateId === t.id ? "var(--color-accent)" : "var(--color-text-secondary)",
                    fontSize: "var(--text-sm)",
                    fontWeight: activeTemplateId === t.id ? 600 : 400,
                    cursor: "pointer",
                  }}
                >
                  {t.name}
                  {t.isDefault && <span style={{ marginLeft: 6, fontSize: 10, opacity: 0.7 }}>(Default)</span>}
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    title={`Delete template "${t.name}"`}
                    aria-label={`Delete template "${t.name}"`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setTemplateToDelete(t);
                    }}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: 24,
                      height: 24,
                      borderRadius: "50%",
                      border: "none",
                      background: "transparent",
                      color: "var(--color-text-muted)",
                      cursor: "pointer",
                      marginRight: 4,
                      transition: "color var(--duration-fast)",
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.color = "var(--color-destructive)")}
                    onMouseLeave={(e) => (e.currentTarget.style.color = "var(--color-text-muted)")}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {activeTemplate && (
          <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12, marginBottom: -6 }}>
              {/* Default Template indicator or button */}
              <div>
                {activeTemplate.isDefault ? (
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      padding: "5px 12px",
                      borderRadius: "99px",
                      background: "rgba(200, 169, 126, 0.15)",
                      color: "var(--color-accent)",
                      fontSize: "12px",
                      fontWeight: 600,
                    }}
                  >
                    <Star size={13} fill="currentColor" />
                    Default Template
                  </span>
                ) : isAdmin ? (
                  <button
                    type="button"
                    onClick={() => handleSetDefaultTemplate(activeTemplate)}
                    disabled={updateTemplateMut.isPending}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      padding: "6px 14px",
                      borderRadius: "99px",
                      border: "1px solid var(--color-border)",
                      background: "transparent",
                      color: "var(--color-text-secondary)",
                      fontSize: "12px",
                      fontWeight: 500,
                      cursor: "pointer",
                      transition: "all var(--duration-fast)",
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.borderColor = "var(--color-accent)";
                      e.currentTarget.style.color = "var(--color-accent)";
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.borderColor = "var(--color-border)";
                      e.currentTarget.style.color = "var(--color-text-secondary)";
                    }}
                  >
                    <Star size={13} />
                    Set as Default
                  </button>
                ) : null}
              </div>

              {/* Action buttons: Duplicate and Delete */}
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={handleDuplicateTemplate}
                    disabled={createTemplateMut.isPending}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      padding: "6px 14px",
                      borderRadius: "99px",
                      border: "1px solid var(--color-border)",
                      background: "var(--color-bg-card)",
                      color: "var(--color-text-primary)",
                      fontSize: "12px",
                      fontWeight: 500,
                      cursor: "pointer",
                      transition: "all var(--duration-fast)",
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.borderColor = "var(--color-accent)";
                      e.currentTarget.style.color = "var(--color-accent)";
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.borderColor = "var(--color-border)";
                      e.currentTarget.style.color = "var(--color-text-primary)";
                    }}
                  >
                    <Copy size={13} />
                    {createTemplateMut.isPending ? "Duplicating..." : "Duplicate"}
                  </button>
                )}

                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setTemplateToDelete(activeTemplate)}
                    disabled={deleteTemplateMut.isPending}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      padding: "6px 14px",
                      borderRadius: "99px",
                      border: "1px solid rgba(255, 107, 94, 0.3)",
                      background: "rgba(255, 107, 94, 0.1)",
                      color: "#FF6B5E",
                      fontSize: "12px",
                      fontWeight: 500,
                      cursor: "pointer",
                      fontFamily: "var(--font-sans)",
                      transition: "all 0.15s ease",
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(255, 107, 94, 0.2)")}
                    onMouseLeave={(e) => (e.currentTarget.style.background = "rgba(255, 107, 94, 0.1)")}
                  >
                    <Trash2 size={13} />
                    Delete Template
                  </button>
                )}
              </div>
            </div>
            <fieldset disabled={!isAdmin} style={{ border: "none", margin: 0, padding: 0, minWidth: 0, display: "flex", flexDirection: "column", gap: 24 }}>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label style={{ fontSize: "var(--text-sm)", fontWeight: 500, color: "var(--color-text-primary)", display: "block", marginBottom: 6 }}>
                  Template Name
                </label>
                <input aria-label="Template name"
                  type="text"
                  defaultValue={activeTemplate.name}
                  key={activeTemplate.id}
                  onBlur={(e) => persistTemplate(activeTemplate.id, { name: e.target.value })}
                  style={{ width: "100%", padding: "8px 12px", fontSize: "var(--text-sm)", borderRadius: "var(--radius-sm)", border: "1px solid var(--color-border)", background: "var(--color-bg-input)", color: "var(--color-text-primary)" }}
                />
              </div>
              {isAdmin && (
                <div>
                  <label style={{ fontSize: "var(--text-sm)", fontWeight: 500, color: "var(--color-text-primary)", display: "block", marginBottom: 6 }}>
                    Fee Structure
                  </label>
                  <select aria-label="Fee structure"
                    value={activeTemplate.feeStructure}
                    onChange={(e) => {
                      const value = e.target.value;
                      if (value === "lump_sum" || value === "percentage" || value === "per_stage") {
                        persistTemplate(activeTemplate.id, { feeStructure: value });
                      }
                    }}
                    style={{ width: "100%", padding: "8px 12px", fontSize: "var(--text-sm)", borderRadius: "var(--radius-sm)", border: "1px solid var(--color-border)", background: "var(--color-bg-input)", color: "var(--color-text-primary)" }}
                  >
                    <option value="lump_sum">Lump Sum</option>
                    <option value="percentage">Percentage</option>
                    <option value="per_stage">Per Stage</option>
                  </select>
                </div>
              )}
            </div>

            <div>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
                <h3 style={{ fontSize: "var(--text-base)", fontWeight: 600, color: "var(--color-text-primary)", margin: 0 }}>
                  Stages
                </h3>
                {isAdmin && <button
                  type="button"
                  onClick={handleAddStage}
                  style={{
                    display: "flex", alignItems: "center", gap: 6, fontSize: "var(--text-sm)", color: "var(--color-accent)",
                    background: "transparent", border: "none", cursor: "pointer", fontWeight: 500
                  }}
                >
                  <Plus size={14} /> Add Stage
                </button>}
              </div>

              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                <SortableContext items={activeTemplate.stages.map((s) => s.id)} strategy={verticalListSortingStrategy}>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {activeTemplate.stages.map((stage) => (
                      <SortableStageItem
                        key={stage.id}
                        stage={stage}
                        onUpdate={(patch) => {
                          const newStages = activeTemplate.stages.map((s) =>
                            s.id === stage.id ? { ...s, ...patch } : s
                          );
                          persistTemplate(activeTemplate.id, { stages: newStages });
                        }}
                        onRemove={() => {
                          const newStages = activeTemplate.stages.filter((s) => s.id !== stage.id);
                          newStages.forEach((s, i) => { s.order = i; });
                          persistTemplate(activeTemplate.id, { stages: newStages });
                        }}
                      />
                    ))}
                  </div>
                </SortableContext>
              </DndContext>
            </div>
            </fieldset>
          </div>
        )}
      </Card>

      <ConfirmDialog
        isOpen={templateToDelete !== null}
        title={`Delete "${templateToDelete?.name}"?`}
        description={`Deleting this template will prevent it from being used for future project creation. All existing projects created from this template remain intact and unchanged.`}
        confirmLabel={deleteTemplateMut.isPending ? "Deleting..." : "Delete Template"}
        cancelLabel="Cancel"
        isDestructive={true}
        onConfirm={handleDeleteTemplate}
        onCancel={() => {
          if (!deleteTemplateMut.isPending) {
            setTemplateToDelete(null);
          }
        }}
      />
    </div>
  );
}




export default function SettingsPage() {
  return (
    <Suspense fallback={<SettingsSkeleton />}>
      <SettingsContent />
    </Suspense>
  );
}
