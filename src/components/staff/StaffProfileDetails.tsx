"use client";
/* eslint-disable @next/next/no-img-element -- the photo is a small data URL resized in the browser; next/image does not apply */

/**
 * The Profile tab of a team member: A. Personal information, B. Employment details, C. Account access, plus a "still to add" hint for the people
 * who may add it (the person themselves for their personal details; the Admin for everything). Date of birth and emergency contact are shown
 * only to the Admin and the person (the server never sends them to anyone else: they read "Private" here).
 */
import { useState } from "react";
import Link from "next/link";
import { format, parseISO } from "date-fns";
import { Briefcase, ShieldCheck, User as UserIcon, Pencil } from "lucide-react";
import { StaffDetailsDialog } from "./StaffDetailsDialog";
import { EMPLOYMENT_TYPE_LABEL, EMPLOYMENT_STATUS_LABEL, ROLE_LABEL, employmentStatus, missingDetails, type EmploymentType, type ProfileView } from "@/lib/staff-profile-shared";

const STATUS_COLOR = { active: "#9FE8B5", on_notice: "#FFC38A", inactive: "#8C877D" } as const;

function Item({ label, children, testId }: { label: string; children: React.ReactNode; testId?: string }) {
  return (
    <div data-testid={testId} style={{ minWidth: 0 }}>
      <div style={{ fontSize: 12, color: "#8C877D", marginBottom: 3 }}>{label}</div>
      <div style={{ fontSize: 15, color: "#F5F2EB", fontWeight: 500, overflowWrap: "anywhere" }}>{children}</div>
    </div>
  );
}
const NotAdded = ({ priv }: { priv?: boolean }) => <span style={{ color: "#6F6B63", fontWeight: 400 }}>{priv ? "Private" : "Not added"}</span>;
const fmtDate = (d: string | null | undefined) => { if (!d) return null; try { return format(parseISO(d.slice(0, 10)), "dd MMM yyyy"); } catch { return d; } };

function Section({ icon, title, testId, children }: { icon: React.ReactNode; title: string; testId: string; children: React.ReactNode }) {
  return (
    <section className="staff-card" data-testid={testId} style={{ padding: "22px 24px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 18, color: "#F5F2EB", fontSize: 17, fontWeight: 600 }}>{icon}{title}</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "20px 40px" }}>{children}</div>
    </section>
  );
}

export function StaffProfileDetails({
  firmId, firmSlug, staffId, user, profile, isAdmin, isSelf,
}: {
  firmId: string; firmSlug: string; staffId: string; isAdmin: boolean; isSelf: boolean;
  user: { name: string; email: string; phone?: string | null; role: string; designation?: string | null; joinedAt?: string | null; status: string; avatarInitials?: string | null; avatarColor?: string | null };
  profile: ProfileView & { sensitiveVisible: boolean };
}) {
  const [editing, setEditing] = useState(false);
  const canEdit = isAdmin || isSelf;
  const mode: "admin" | "self" = isAdmin ? "admin" : "self";
  const status = employmentStatus(user.status, profile.onNotice);
  const priv = !profile.sensitiveVisible;
  const missing = canEdit ? missingDetails(profile, user.phone, mode) : [];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }} data-testid="staff-profile-details">
      {canEdit && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ fontSize: 13, color: "#8C877D" }} data-testid="staff-profile-missing">
            {missing.length === 0 ? "All details are filled in." : <>Still to add: <span style={{ color: "#CFCAC4" }}>{missing.join(", ")}</span></>}
          </div>
          <button type="button" className="staff-btn-secondary" data-testid="staff-edit-details" onClick={() => setEditing(true)} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <Pencil size={14} /> {isSelf && !isAdmin ? "Edit my details" : "Edit details"}
          </button>
        </div>
      )}

      <Section icon={<UserIcon size={18} />} title="A. Personal information" testId="profile-personal">
        <Item label="Full name">{user.name}</Item>
        <Item label="Profile photo" testId="profile-photo">
          {profile.photo ? <img src={profile.photo} alt="" style={{ width: 56, height: 56, borderRadius: "50%", objectFit: "cover", border: "1px solid #333" }} /> : <NotAdded />}
        </Item>
        <Item label="Email address">{user.email}</Item>
        <Item label="Phone number" testId="profile-phone">{user.phone || <NotAdded />}</Item>
        <Item label="Date of birth" testId="profile-dob">{priv ? <NotAdded priv /> : fmtDate(profile.dateOfBirth) ?? <NotAdded />}</Item>
        <Item label="Emergency contact" testId="profile-emergency">
          {priv ? <NotAdded priv /> : profile.emergencyContactName || profile.emergencyContactPhone ? <>{profile.emergencyContactName}{profile.emergencyContactName && profile.emergencyContactPhone ? " · " : ""}{profile.emergencyContactPhone}</> : <NotAdded />}
        </Item>
      </Section>

      <Section icon={<Briefcase size={18} />} title="B. Employment details" testId="profile-employment">
        <Item label="Employee ID" testId="profile-employee-id">{profile.employeeId || <NotAdded />}</Item>
        <Item label="Department">{profile.department || <NotAdded />}</Item>
        <Item label="System role">{ROLE_LABEL[user.role] ?? user.role}</Item>
        <Item label="Designation">{user.designation || <NotAdded />}</Item>
        <Item label="Date of joining">{fmtDate(user.joinedAt) ?? <NotAdded />}</Item>
        <Item label="Employment type">{profile.employmentType ? EMPLOYMENT_TYPE_LABEL[profile.employmentType as EmploymentType] ?? profile.employmentType : <NotAdded />}</Item>
        <Item label="Reporting manager">{profile.reportingManager ? profile.reportingManager.name : <NotAdded />}</Item>
        <Item label="Employment status" testId="profile-status">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 7, color: STATUS_COLOR[status] }}>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: STATUS_COLOR[status] }} />{EMPLOYMENT_STATUS_LABEL[status]}
          </span>
        </Item>
      </Section>

      <Section icon={<ShieldCheck size={18} />} title="C. Account access" testId="profile-access">
        <Item label="Login email">{user.email}</Item>
        <Item label="Account status">{user.status === "active" ? "Active" : "Deactivated (cannot sign in)"}</Item>
        <Item label="Access level">{ROLE_LABEL[user.role] ?? user.role}</Item>
        {isAdmin && (
          <Item label="Password and sign-in">
            <Link href={`/${firmSlug}/staff/${staffId}?tab=credentials`} style={{ color: "#6FDC95", fontSize: 14 }}>Manage credentials &amp; access →</Link>
          </Item>
        )}
      </Section>

      {editing && (
        <StaffDetailsDialog
          firmId={firmId} staffId={staffId} mode={mode} user={user} profile={profile}
          onClose={() => setEditing(false)}
        />
      )}
    </div>
  );
}
