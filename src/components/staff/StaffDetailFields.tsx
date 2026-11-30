"use client";

/**
 * Inputs for the personal / employment details of a team member (UserProfile). One component, used by the Add Staff form and the Edit details
 * dialog, so a field is defined once. `show` picks which fields appear (the person editing themselves only gets their personal ones).
 */
import { EMPLOYMENT_TYPES, EMPLOYMENT_TYPE_LABEL, type EmploymentType } from "@/lib/staff-profile-shared";

export interface DetailValues {
  phone: string; dateOfBirth: string; emergencyContactName: string; emergencyContactPhone: string;
  employeeId: string; department: string; employmentType: string; reportingManagerId: string; joinedAt: string; onNotice: boolean;
}
export type DetailKey = keyof DetailValues;
export const EMPTY_DETAILS: DetailValues = { phone: "", dateOfBirth: "", emergencyContactName: "", emergencyContactPhone: "", employeeId: "", department: "", employmentType: "", reportingManagerId: "", joinedAt: "", onNotice: false };
export const DEPARTMENT_SUGGESTIONS = ["Architecture", "Interior Design", "Structural", "MEP", "Landscape", "Drafting", "Site / Execution", "Admin & Accounts"];

export function StaffDetailFields({
  values, onChange, show, managers, idPrefix = "sd",
}: {
  values: DetailValues;
  onChange: (patch: Partial<DetailValues>) => void;
  show: ReadonlyArray<DetailKey>;
  managers?: Array<{ id: string; name: string; role?: string }>;
  idPrefix?: string;
}) {
  const on = (k: DetailKey) => show.includes(k);
  const today = new Date().toISOString().slice(0, 10);
  const field = (k: DetailKey, label: string, node: React.ReactNode) =>
    on(k) ? (
      <div key={k}>
        <label className="staff-label" htmlFor={`${idPrefix}-${k}`}>{label}</label>
        {node}
      </div>
    ) : null;
  const input = (k: DetailKey, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input id={`${idPrefix}-${k}`} className="staff-input" value={String(values[k] ?? "")} onChange={(e) => onChange({ [k]: e.target.value } as Partial<DetailValues>)} {...props} />
  );

  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
      {field("employeeId", "Employee ID", input("employeeId", { placeholder: "e.g. ARCH-001", maxLength: 32 }))}
      {field("department", "Department", <>
        {input("department", { placeholder: "e.g. Architecture", maxLength: 60, list: `${idPrefix}-departments` })}
        <datalist id={`${idPrefix}-departments`}>{DEPARTMENT_SUGGESTIONS.map((d) => <option key={d} value={d} />)}</datalist>
      </>)}
      {field("employmentType", "Employment type",
        <select id={`${idPrefix}-employmentType`} className="staff-input" value={values.employmentType} onChange={(e) => onChange({ employmentType: e.target.value })}>
          <option value="">Not set</option>
          {EMPLOYMENT_TYPES.map((t) => <option key={t} value={t}>{EMPLOYMENT_TYPE_LABEL[t as EmploymentType]}</option>)}
        </select>)}
      {field("joinedAt", "Date of joining", input("joinedAt", { type: "date", max: today }))}
      {field("reportingManagerId", "Reporting manager",
        <select id={`${idPrefix}-reportingManagerId`} className="staff-input" value={values.reportingManagerId} onChange={(e) => onChange({ reportingManagerId: e.target.value })}>
          <option value="">Not set</option>
          {(managers ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>)}
      {field("onNotice", "Employment status",
        <select id={`${idPrefix}-onNotice`} className="staff-input" value={values.onNotice ? "notice" : "active"} onChange={(e) => onChange({ onNotice: e.target.value === "notice" })}>
          <option value="active">Active</option>
          <option value="notice">On notice</option>
        </select>)}
      {field("phone", "Phone number", input("phone", { placeholder: "+91 98765 43210", maxLength: 30, type: "tel" }))}
      {field("dateOfBirth", "Date of birth", input("dateOfBirth", { type: "date", max: today }))}
      {field("emergencyContactName", "Emergency contact name", input("emergencyContactName", { placeholder: "Name", maxLength: 80 }))}
      {field("emergencyContactPhone", "Emergency contact phone", input("emergencyContactPhone", { placeholder: "+91 …", maxLength: 30, type: "tel" }))}
    </div>
  );
}
