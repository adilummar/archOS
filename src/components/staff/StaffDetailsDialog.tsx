"use client";
/* eslint-disable @next/next/no-img-element -- the photo is a small data URL resized in the browser; next/image does not apply */

/**
 * Edit details dialog. Admin: every personal and employment detail of the person. The person themselves: only their personal details
 * (phone, date of birth, emergency contact, photo); the server enforces the same split. Only what changed is sent.
 */
import { useMemo, useRef, useState } from "react";
import { Camera, X } from "lucide-react";
import { useUpdateStaff, useStaff } from "@/hooks/useStaff";
import { toast } from "@/lib/store/toast.store";
import { StaffDetailFields, EMPTY_DETAILS, type DetailValues, type DetailKey } from "./StaffDetailFields";
import { diffDetails, fileToResizedDataUrl } from "@/lib/staff-profile-shared";

const SELF_KEYS: DetailKey[] = ["phone", "dateOfBirth", "emergencyContactName", "emergencyContactPhone"];
const ADMIN_KEYS: DetailKey[] = ["employeeId", "department", "employmentType", "joinedAt", "reportingManagerId", "onNotice", ...SELF_KEYS];

export function StaffDetailsDialog({
  firmId, staffId, mode, user, profile, onClose,
}: {
  firmId: string; staffId: string; mode: "admin" | "self";
  user: { name: string; phone?: string | null; joinedAt?: string | null; avatarInitials?: string | null; avatarColor?: string | null };
  profile: { employeeId: string | null; department: string | null; employmentType: string | null; reportingManager: { id: string; name: string } | null; onNotice: boolean; dateOfBirth: string | null; emergencyContactName: string | null; emergencyContactPhone: string | null; photo: string | null };
  onClose: () => void;
}) {
  const update = useUpdateStaff(firmId);
  const { data: directory = [] } = useStaff(mode === "admin" ? firmId : "");
  const initial: DetailValues = useMemo(() => ({
    ...EMPTY_DETAILS,
    phone: user.phone ?? "", dateOfBirth: profile.dateOfBirth ?? "", emergencyContactName: profile.emergencyContactName ?? "", emergencyContactPhone: profile.emergencyContactPhone ?? "",
    employeeId: profile.employeeId ?? "", department: profile.department ?? "", employmentType: profile.employmentType ?? "",
    reportingManagerId: profile.reportingManager?.id ?? "", joinedAt: (user.joinedAt ?? "").slice(0, 10), onNotice: profile.onNotice,
  }), [user, profile]);
  const [values, setValues] = useState<DetailValues>(initial);
  const [photo, setPhoto] = useState<string | null | undefined>(undefined); // undefined = unchanged
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const keys = mode === "admin" ? ADMIN_KEYS : SELF_KEYS;
  const managers = useMemo(
    () => (directory as Array<{ id: string; name: string; role?: string; status?: string }>).filter((m) => m.id !== staffId && (m.status ?? "active") === "active").map((m) => ({ id: m.id, name: m.name, role: m.role })),
    [directory, staffId]
  );
  const shownPhoto = photo === undefined ? profile.photo : photo;

  const save = async () => {
    const data = diffDetails(initial as unknown as Record<string, unknown>, values as unknown as Record<string, unknown>, keys);
    if (photo !== undefined) data.photo = photo;
    if (Object.keys(data).length === 0) { onClose(); return; }
    setSaving(true);
    try {
      await update.mutateAsync({ staffId, data: { action: "profile", ...data } });
      toast("Details saved", "success");
      onClose();
    } catch (err) {
      toast(err instanceof Error && err.message ? err.message : "Could not save the details", "error");
    } finally {
      setSaving(false);
    }
  };

  const pickPhoto = async (file: File | undefined) => {
    if (!file) return;
    try { setPhoto(await fileToResizedDataUrl(file)); } catch (err) { toast(err instanceof Error ? err.message : "Could not use that image", "error"); }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Edit details" data-testid="staff-details-dialog" style={{ position: "fixed", inset: 0, zIndex: 100, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.75)", backdropFilter: "blur(6px)" }} onClick={onClose} />
      <div className="staff-card" style={{ position: "relative", width: 560, maxWidth: "100%", maxHeight: "92vh", overflowY: "auto", padding: 26, zIndex: 1, background: "#161616", borderColor: "#2B2B2B", boxShadow: "0 20px 40px rgba(0,0,0,0.6)" }}>
        <div className="staff-flex-row" style={{ justifyContent: "space-between", marginBottom: 18 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "#F5F2EB" }}>{mode === "self" ? "Edit my details" : `Edit details · ${user.name}`}</h2>
            <p style={{ margin: "4px 0 0", fontSize: 12, color: "#8C877D" }}>
              {mode === "self" ? "Your name, email and work details are managed by your Admin." : "Personal and employment details. Login email, role and password are under Credentials & Access."}
            </p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", color: "#8C877D", padding: 4 }}><X size={18} /></button>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 16 }}>
          <div style={{ width: 64, height: 64, borderRadius: "50%", overflow: "hidden", border: "1px solid #333", background: user.avatarColor || "#242424", display: "grid", placeItems: "center", color: "#fff", fontWeight: 700 }}>
            {shownPhoto ? <img src={shownPhoto} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : (user.avatarInitials || user.name.slice(0, 2).toUpperCase())}
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input ref={fileRef} type="file" accept="image/*" data-testid="staff-photo-input" style={{ display: "none" }} onChange={(e) => { void pickPhoto(e.target.files?.[0]); e.target.value = ""; }} />
            <button type="button" className="staff-btn-secondary" onClick={() => fileRef.current?.click()} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><Camera size={14} /> {shownPhoto ? "Change photo" : "Upload photo"}</button>
            {shownPhoto && <button type="button" className="staff-btn-secondary" onClick={() => setPhoto(null)}>Remove</button>}
          </div>
        </div>

        <StaffDetailFields values={values} onChange={(p) => setValues((v) => ({ ...v, ...p }))} show={keys} managers={managers} idPrefix="edit" />

        <div className="staff-flex-row" style={{ gap: 12, marginTop: 22 }}>
          <button type="button" className="staff-btn-primary" style={{ flex: 1 }} disabled={saving} onClick={save}>{saving ? "Saving..." : "Save details"}</button>
          <button type="button" className="staff-btn-secondary" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
