"use client";
/**
 * Shared building blocks of the project side panels (New project and Edit project), so both look and behave the same:
 * field + input styles, the collapsible section card, the client picker, Timeline & site fields, Team allocation,
 * Contractors & consultants and the Project status editor.
 */

import { useState, useSyncExternalStore } from "react";
import { format } from "date-fns";
import { Check, ChevronDown, ChevronRight, X } from "lucide-react";
import {
  CONTRACTOR_DISCIPLINES,
  HOLD_REASONS,
  MAX_CONTRACTORS,
  disciplineLabel,
  durationMonths,
  workloadBand,
  type WorkloadBand,
} from "@/lib/project-setup";

// ─── Types ────────────────────────────────────────────────────────────────────

export type SectionState = "not_started" | "in_progress" | "completed";

export interface StaffOption {
  id: string;
  name: string;
  role?: string;
  status?: string;
  designation?: string;
}

export interface ContractorRow {
  name: string;
  discipline: string;
}

export interface TimelineValues {
  startDate: string;
  expectedEndDate: string;
  location: string;
  mapsLink: string;
  plotArea: string;
  builtUpArea: string;
  floors: string;
}

export interface HoldValues {
  statusReason: string;
  statusEffectiveDate: string;
  expectedResumeDate: string;
  statusNote: string;
}

export const STATE_LABEL: Record<SectionState, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  completed: "Completed",
};

export const STATE_COLOR: Record<SectionState, string> = {
  not_started: "var(--color-text-muted)",
  in_progress: "var(--color-warning)",
  completed: "var(--color-success)",
};

const BAND_COLOR: Record<WorkloadBand, string> = {
  light: "var(--color-success)",
  moderate: "var(--color-warning)",
  heavy: "var(--color-destructive)",
};

const BAND_LABEL: Record<WorkloadBand, string> = { light: "Light", moderate: "Moderate", heavy: "Heavy" };

export const fmtDay = (d: string) => {
  const date = new Date(d);
  return Number.isNaN(date.getTime()) ? d : format(date, "d MMM yyyy");
};

/** Timeline & site state: complete with both dates and a location, started with any of its fields. */
export function timelineState(v: TimelineValues): SectionState {
  if (v.startDate && v.expectedEndDate && v.location.trim()) return "completed";
  const fields = [v.startDate, v.expectedEndDate, v.location, v.mapsLink, v.plotArea, v.builtUpArea, v.floors];
  return fields.some((x) => x.trim()) ? "in_progress" : "not_started";
}

const WIDE_QUERY = "(min-width: 960px)";
function subscribeWide(onChange: () => void) {
  const mq = window.matchMedia(WIDE_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}
/** True when the viewport has room for the expanded (two-column) layout. */
export function useIsWideViewport() {
  return useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE_QUERY).matches, () => true);
}

// ─── Small pieces ─────────────────────────────────────────────────────────────

export function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
      <span style={labelStyle}>
        {label}
        {required && <span style={{ color: "var(--color-destructive)" }}> *</span>}
      </span>
      {children}
    </label>
  );
}

export function StateIcon({ state, size = 28 }: { state: SectionState; size?: number }) {
  const color = STATE_COLOR[state];
  return (
    <span
      aria-hidden
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: "50%",
        border: `1.5px solid ${state === "not_started" ? "var(--color-text-muted)" : color}`,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {state === "completed" ? (
        <Check size={size * 0.5} color={color} strokeWidth={2.5} />
      ) : state === "in_progress" ? (
        <span
          style={{
            width: size * 0.36,
            height: size * 0.36,
            borderRadius: "50%",
            border: `1.5px solid ${color}`,
            background: `linear-gradient(90deg, ${color} 50%, transparent 50%)`,
          }}
        />
      ) : (
        <span
          style={{ width: size * 0.32, height: size * 0.32, borderRadius: "50%", border: "1.5px solid var(--color-text-muted)" }}
        />
      )}
    </span>
  );
}

export function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: "var(--text-xs)" }}>
      <span style={{ color: "var(--color-text-muted)" }}>{label}</span>
      <span style={{ color: "var(--color-text-primary)", fontWeight: 600, textAlign: "right", overflowWrap: "anywhere" }}>{value}</span>
    </div>
  );
}

/** One collapsible section of the panel: state icon, title + subtitle, a right-hand tag, and the body when open. */
export function SectionCard({
  title,
  subtitle,
  state,
  tag,
  open,
  onToggle,
  sectionRef,
  children,
}: {
  title: string;
  subtitle: string;
  state: SectionState;
  /** Right-hand tag, e.g. the section state or "Edited". */
  tag?: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  sectionRef?: (el: HTMLDivElement | null) => void;
  children: React.ReactNode;
}) {
  return (
    <div
      ref={sectionRef}
      style={{
        border: `1px solid ${open ? "color-mix(in srgb, var(--color-accent) 55%, transparent)" : "var(--color-border)"}`,
        borderRadius: 14,
        background: "var(--color-bg-card)",
        overflow: "hidden",
        transition: "border-color var(--duration-fast)",
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        style={{
          width: "100%",
          display: "flex",
          alignItems: "center",
          gap: 12,
          padding: "13px 16px",
          background: "transparent",
          border: "none",
          borderBottom: open ? "1px solid var(--color-border)" : "none",
          cursor: "pointer",
          textAlign: "left",
        }}
      >
        <StateIcon state={state} />
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: "block", fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--color-text-primary)" }}>
            {title}
          </span>
          <span style={{ display: "block", fontSize: "var(--text-xs)", color: "var(--color-text-muted)", marginTop: 2 }}>
            {subtitle}
          </span>
        </span>
        {tag}
        {open ? (
          <ChevronDown size={16} color="var(--color-text-muted)" />
        ) : (
          <ChevronRight size={16} color="var(--color-text-muted)" />
        )}
      </button>
      {open && <div style={{ padding: 16 }}>{children}</div>}
    </div>
  );
}

/** The state of a section as a coloured word (New project). */
export function StateTag({ state }: { state: SectionState }) {
  return (
    <span style={{ fontSize: 11, fontWeight: state === "not_started" ? 400 : 600, color: STATE_COLOR[state] }}>
      {STATE_LABEL[state]}
    </span>
  );
}

// ─── Client picker ────────────────────────────────────────────────────────────

export function ClientPicker({
  clientId,
  isNewClient,
  newClientName,
  newClientEmail,
  options,
  locked,
  canAddClient,
  invalid,
  onClientId,
  onNewClientName,
  onNewClientEmail,
  onToggleNew,
}: {
  clientId: string;
  isNewClient: boolean;
  newClientName: string;
  newClientEmail: string;
  options: { id: string; label: string }[];
  /** The client is fixed (e.g. a project made from a won lead). */
  locked?: boolean;
  canAddClient: boolean;
  invalid: boolean;
  onClientId: (v: string) => void;
  onNewClientName: (v: string) => void;
  onNewClientEmail: (v: string) => void;
  onToggleNew: () => void;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <Field label="Client" required>
        {isNewClient ? (
          <input
            type="text"
            value={newClientName}
            onChange={(e) => onNewClientName(e.target.value)}
            placeholder="New client name"
            style={inputStyle(invalid)}
          />
        ) : (
          <select value={clientId} disabled={locked} onChange={(e) => onClientId(e.target.value)} style={inputStyle(invalid)}>
            <option value="">Select client…</option>
            {options.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        )}
      </Field>
      {isNewClient && (
        <input
          type="email"
          value={newClientEmail}
          onChange={(e) => onNewClientEmail(e.target.value)}
          placeholder="Client email (optional)"
          style={inputStyle(false)}
        />
      )}
      {canAddClient && !locked && (
        <button type="button" onClick={onToggleNew} style={linkBtnStyle}>
          {isNewClient ? "Select existing client" : "+ Add new client"}
        </button>
      )}
    </div>
  );
}

// ─── Timeline & site ──────────────────────────────────────────────────────────

export function TimelineSiteFields({
  values,
  onChange,
}: {
  values: TimelineValues;
  onChange: <K extends keyof TimelineValues>(key: K, value: string) => void;
}) {
  const months = durationMonths(values.startDate, values.expectedEndDate);
  return (
    <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
      <Field label="Start date">
        <input type="date" value={values.startDate} onChange={(e) => onChange("startDate", e.target.value)} style={inputStyle(false)} />
      </Field>
      <Field label="Expected completion">
        <input
          type="date"
          value={values.expectedEndDate}
          min={values.startDate || undefined}
          onChange={(e) => onChange("expectedEndDate", e.target.value)}
          style={inputStyle(false)}
        />
      </Field>
      <Field label="Duration (auto)">
        <div
          aria-live="polite"
          style={{
            ...inputStyle(false),
            fontFamily: "var(--font-mono)",
            fontSize: "var(--text-xs)",
            color: months === null ? "var(--color-text-muted)" : "var(--color-text-primary)",
            display: "flex",
            alignItems: "center",
          }}
        >
          {months === null ? "— months" : `${months} ${months === 1 ? "month" : "months"}`}
        </div>
      </Field>
      <Field label="Site location">
        <input
          type="text"
          value={values.location}
          onChange={(e) => onChange("location", e.target.value)}
          placeholder="e.g., Kunnamangalam, Kozhikode"
          style={inputStyle(false)}
        />
      </Field>
      <Field label="Google Maps link">
        <input
          type="url"
          value={values.mapsLink}
          onChange={(e) => onChange("mapsLink", e.target.value)}
          placeholder="Paste a pin link"
          style={inputStyle(false)}
        />
      </Field>
      <Field label="Plot area">
        <input type="text" value={values.plotArea} onChange={(e) => onChange("plotArea", e.target.value)} placeholder="e.g., 10 cents" style={inputStyle(false)} />
      </Field>
      <Field label="Built-up area">
        <input type="text" value={values.builtUpArea} onChange={(e) => onChange("builtUpArea", e.target.value)} placeholder="e.g., 2400 sq.ft" style={inputStyle(false)} />
      </Field>
      <Field label="Floors">
        <input type="text" value={values.floors} onChange={(e) => onChange("floors", e.target.value)} placeholder="e.g., 2" maxLength={20} style={inputStyle(false)} />
      </Field>
    </div>
  );
}

// ─── Team allocation ──────────────────────────────────────────────────────────

export function LeadSelect({
  value,
  onChange,
  options,
  disabled,
  isLoading,
  isError,
  invalid,
}: {
  value: string;
  onChange: (v: string) => void;
  options: StaffOption[];
  disabled: boolean;
  isLoading: boolean;
  isError: boolean;
  invalid: boolean;
}) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} style={inputStyle(invalid)}>
      <option value="">{isLoading ? "Loading team…" : isError ? "Failed to load team" : "Select lead…"}</option>
      {options.map((u) => (
        <option key={u.id} value={u.id}>
          {u.name}
          {u.designation ? ` (${u.designation})` : ""}
        </option>
      ))}
    </select>
  );
}

export function TeamAllocation({
  teamLeadId,
  staffIds,
  onTeamLead,
  onToggleStaff,
  leadOptions,
  memberOptions,
  workload,
  leadLocked,
  isLoading,
  isError,
  leadMissing,
}: {
  teamLeadId: string;
  staffIds: string[];
  /** Called with the new lead; a member who becomes the lead is dropped from the members by the caller. */
  onTeamLead: (id: string) => void;
  onToggleStaff: (id: string) => void;
  leadOptions: StaffOption[];
  memberOptions: StaffOption[];
  workload: Record<string, number>;
  leadLocked: boolean;
  isLoading: boolean;
  isError: boolean;
  leadMissing: boolean;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <Field label="Team lead" required>
        <LeadSelect
          value={teamLeadId}
          onChange={onTeamLead}
          options={leadOptions}
          disabled={leadLocked || isLoading || isError}
          isLoading={isLoading}
          isError={isError}
          invalid={leadMissing}
        />
      </Field>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
          <span style={labelStyle}>Team members</span>
          <span style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>{staffIds.length} selected</span>
        </div>
        {isLoading ? (
          <div style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>Loading team…</div>
        ) : isError ? (
          <div style={{ fontSize: "var(--text-xs)", color: "var(--color-destructive)" }}>Failed to load team</div>
        ) : memberOptions.length === 0 ? (
          <div style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>No active staff to add.</div>
        ) : (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {memberOptions.map((u) => {
              const active = staffIds.includes(u.id);
              const count = workload[u.id] ?? 0;
              const band = workloadBand(count);
              return (
                <button
                  key={u.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onToggleStaff(u.id)}
                  title={`${u.name}: ${count} live ${count === 1 ? "project" : "projects"}`}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "9px 14px",
                    borderRadius: 999,
                    border: `1px solid ${active ? "var(--color-accent)" : "var(--color-border)"}`,
                    background: active ? "var(--color-accent-muted)" : "var(--color-bg-card)",
                    cursor: "pointer",
                    transition: "all var(--duration-fast)",
                  }}
                >
                  <span style={{ width: 7, height: 7, borderRadius: "50%", background: BAND_COLOR[band], flexShrink: 0 }} />
                  <span style={{ fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--color-text-primary)" }}>
                    {u.name.split(" ")[0]}
                  </span>
                  <span style={{ fontSize: 11, color: "var(--color-text-muted)" }}>
                    {count} active · {BAND_LABEL[band]}
                  </span>
                </button>
              );
            })}
          </div>
        )}
        <span style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>
          Workload counts live projects per person. Prefer lighter loads.
        </span>
      </div>
    </div>
  );
}

// ─── Contractors & consultants ────────────────────────────────────────────────

export function ContractorsEditor({
  contractors,
  onChange,
  disabled,
}: {
  contractors: ContractorRow[];
  onChange: (c: ContractorRow[]) => void;
  disabled?: boolean;
}) {
  const [name, setName] = useState("");
  const [discipline, setDiscipline] = useState<string>(CONTRACTOR_DISCIPLINES[0].value);
  const full = contractors.length >= MAX_CONTRACTORS;
  const cannotAdd = !name.trim() || full || !!disabled;
  const add = () => {
    const n = name.trim();
    if (!n || full || disabled) return;
    onChange([...contractors, { name: n.slice(0, 200), discipline }]);
    setName("");
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", gap: 10 }}>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          disabled={disabled}
          placeholder="Name or firm"
          aria-label="Contractor name or firm"
          maxLength={200}
          style={{ ...inputStyle(false), flex: 1 }}
        />
        <select
          value={discipline}
          onChange={(e) => setDiscipline(e.target.value)}
          disabled={disabled}
          aria-label="Discipline"
          style={{ ...inputStyle(false), width: 150, flexShrink: 0 }}
        >
          {CONTRACTOR_DISCIPLINES.map((d) => (
            <option key={d.value} value={d.value}>
              {d.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={add}
          disabled={cannotAdd}
          style={{
            ...primaryBtnStyle,
            padding: "0 18px",
            fontWeight: 600,
            ...(cannotAdd ? { opacity: 0.55, cursor: "not-allowed" } : {}),
          }}
        >
          Add
        </button>
      </div>
      {contractors.length > 0 && (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
          {contractors.map((c, i) => (
            <li
              key={`${c.name}-${i}`}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "8px 10px 8px 12px",
                borderRadius: 8,
                border: "1px solid var(--color-border)",
                background: "var(--color-bg-input)",
              }}
            >
              <span style={{ flex: 1, minWidth: 0, fontSize: "var(--text-sm)", color: "var(--color-text-primary)", overflowWrap: "anywhere" }}>
                {c.name}
              </span>
              <span
                style={{
                  fontSize: 11,
                  color: "var(--color-text-secondary)",
                  border: "1px solid var(--color-border)",
                  borderRadius: 999,
                  padding: "2px 8px",
                  whiteSpace: "nowrap",
                }}
              >
                {disciplineLabel(c.discipline)}
              </span>
              <button
                type="button"
                aria-label={`Remove ${c.name}`}
                disabled={disabled}
                onClick={() => onChange(contractors.filter((_, j) => j !== i))}
                style={{ background: "transparent", border: "none", color: "var(--color-text-muted)", cursor: "pointer", display: "flex", padding: 2 }}
              >
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {full && (
        <span style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>
          Maximum of {MAX_CONTRACTORS} contractors reached.
        </span>
      )}
    </div>
  );
}

// ─── Project status ───────────────────────────────────────────────────────────

export interface StatusOption {
  value: string;
  label: string;
  disabled?: boolean;
  title?: string;
}

export function StatusEditor({
  status,
  options,
  onStatus,
  hold,
  onHoldChange,
  help,
  locked,
}: {
  status: string;
  options: StatusOption[];
  onStatus: (value: string) => void;
  hold: HoldValues;
  onHoldChange: <K extends keyof HoldValues>(key: K, value: string) => void;
  /** Explanation under the status buttons. */
  help?: React.ReactNode;
  /** Nothing can be changed (e.g. a cancelled project). */
  locked?: boolean;
}) {
  const onHold = status === "on_hold";
  const holdEnabled = onHold && !locked;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div
        role="radiogroup"
        aria-label="Project status"
        style={{ ...segmentWrapStyle, display: "grid", gridTemplateColumns: `repeat(${options.length}, 1fr)` }}
      >
        {options.map((o) => {
          const disabled = !!o.disabled || !!locked;
          const selected = status === o.value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              title={o.title}
              onClick={() => !disabled && onStatus(o.value)}
              style={{
                ...segmentBtnStyle(selected),
                padding: "10px 8px",
                ...(disabled && !selected ? { opacity: 0.45, cursor: "not-allowed" } : disabled ? { cursor: "not-allowed" } : {}),
              }}
            >
              {o.label}
            </button>
          );
        })}
      </div>
      {help}
      <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, opacity: onHold ? 1 : 0.6 }}>
        <Field label="Reason" required={onHold}>
          <select
            value={hold.statusReason}
            onChange={(e) => onHoldChange("statusReason", e.target.value)}
            disabled={!holdEnabled}
            style={inputStyle(false)}
          >
            <option value="">Select a reason…</option>
            {HOLD_REASONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
            {hold.statusReason && !(HOLD_REASONS as readonly string[]).includes(hold.statusReason) && (
              <option value={hold.statusReason}>{hold.statusReason}</option>
            )}
          </select>
        </Field>
        <Field label="Effective date">
          <input
            type="date"
            value={hold.statusEffectiveDate}
            onChange={(e) => onHoldChange("statusEffectiveDate", e.target.value)}
            disabled={!holdEnabled}
            style={inputStyle(false)}
          />
        </Field>
        <Field label="Expected resume">
          <input
            type="date"
            value={hold.expectedResumeDate}
            min={hold.statusEffectiveDate || undefined}
            onChange={(e) => onHoldChange("expectedResumeDate", e.target.value)}
            disabled={!holdEnabled}
            style={inputStyle(false)}
          />
        </Field>
        <Field label="Note">
          <input
            type="text"
            value={hold.statusNote}
            onChange={(e) => onHoldChange("statusNote", e.target.value)}
            disabled={!holdEnabled}
            maxLength={500}
            placeholder="e.g., Waiting for client approval"
            style={inputStyle(false)}
          />
        </Field>
      </div>
    </div>
  );
}

// ─── Shared styles ────────────────────────────────────────────────────────────

export const inputStyle = (invalid: boolean): React.CSSProperties => ({
  width: "100%",
  minHeight: 42,
  background: "var(--color-bg-input)",
  border: `1px solid ${invalid ? "var(--color-destructive)" : "var(--color-border)"}`,
  borderRadius: 8,
  padding: "9px 12px",
  fontSize: "var(--text-sm)",
  color: "var(--color-text-primary)",
  outline: "none",
  boxSizing: "border-box",
  transition: "border-color var(--duration-fast)",
});

export const labelStyle: React.CSSProperties = {
  fontSize: 10,
  fontWeight: 600,
  letterSpacing: "0.08em",
  textTransform: "uppercase",
  color: "var(--color-text-muted)",
};

export const primaryBtnStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  background: "var(--color-accent)",
  color: "#fff",
  border: "none",
  borderRadius: 8,
  padding: "8px 18px",
  fontSize: "var(--text-sm)",
  fontWeight: 500,
  cursor: "pointer",
  transition: "background var(--duration-fast)",
};

export const ghostBtnStyle: React.CSSProperties = {
  background: "transparent",
  border: "1px solid var(--color-border)",
  color: "var(--color-text-secondary)",
  borderRadius: 8,
  padding: "8px 18px",
  fontSize: "var(--text-sm)",
  cursor: "pointer",
  transition: "all var(--duration-fast)",
};

export const footerGhostStyle: React.CSSProperties = {
  ...ghostBtnStyle,
  padding: "12px 16px",
  fontWeight: 600,
  color: "var(--color-text-primary)",
  whiteSpace: "nowrap",
};

export const linkBtnStyle: React.CSSProperties = {
  alignSelf: "flex-start",
  background: "none",
  border: "none",
  color: "var(--color-accent)",
  fontSize: "var(--text-xs)",
  cursor: "pointer",
  padding: 0,
};

export const segmentWrapStyle: React.CSSProperties = {
  display: "inline-flex",
  gap: 4,
  padding: 4,
  borderRadius: 10,
  border: "1px solid var(--color-border)",
  background: "var(--color-bg-input)",
};

export const segmentBtnStyle = (active: boolean): React.CSSProperties => ({
  background: active ? "var(--color-accent-muted)" : "transparent",
  border: "none",
  borderRadius: 7,
  padding: "8px 12px",
  fontSize: "var(--text-sm)",
  fontWeight: active ? 600 : 400,
  color: active ? "var(--color-text-primary)" : "var(--color-text-secondary)",
  cursor: "pointer",
  transition: "all var(--duration-fast)",
  whiteSpace: "nowrap",
});

export const cardStyle: React.CSSProperties = {
  border: "1px solid var(--color-border)",
  borderRadius: 14,
  background: "var(--color-bg-card)",
  padding: 16,
};

export const cardTitleStyle: React.CSSProperties = {
  fontSize: "var(--text-sm)",
  fontWeight: 600,
  color: "var(--color-text-primary)",
};

export const noticeStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
  fontSize: "var(--text-sm)",
  padding: "10px 12px",
  borderRadius: 8,
  border: "1px solid",
};

/** The pinned "N required fields left" line above the footer buttons. */
export function RequiredStatus({ missing, okText = "All required fields set" }: { missing: string[]; okText?: string }) {
  return (
    <div
      role="status"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        padding: "8px 12px",
        borderRadius: 8,
        border: `1px solid ${missing.length ? "var(--color-warning)" : "var(--color-success)"}`,
        fontFamily: "var(--font-mono)",
        fontSize: 11,
        color: "var(--color-text-secondary)",
      }}
    >
      <span>
        {missing.length ? (
          <>
            <span style={{ color: "var(--color-warning)", marginRight: 8 }}>!</span>
            {missing.length} required {missing.length === 1 ? "field" : "fields"} left
          </>
        ) : (
          <>
            <span style={{ color: "var(--color-success)", marginRight: 8 }}>✓</span>
            {okText}
          </>
        )}
      </span>
      {missing.length > 0 && <span style={{ color: "var(--color-text-muted)", textAlign: "right" }}>{missing.join(" · ")}</span>}
    </div>
  );
}
