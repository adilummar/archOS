"use client";
/**
 * EditProjectDrawer — slide-in form for editing an existing project.
 * Allows admin / team_lead to update name, client, location, dates,
 * fee values, fee structure, status, team lead, staff, and contractors.
 */

import { useMemo, useState, useEffect } from "react";
import { Drawer } from "../shared/Drawer";
import { toast } from "../../lib/store/toast.store";
import { nowIso } from "../../lib/store/uid";
import { useAuthStore } from "../../lib/store/auth.store";
import { canViewProjectFinance } from "../../lib/project-finance";
import { useFirmStore } from "../../lib/store/firm.store";
import { useProjectStore } from "../../lib/store/project.store";
import { useUpdateProject, useCreateClient, useClientOptions } from "../../hooks/useProjects";
import { useStaff } from "../../hooks/useStaff";
import { useCategories } from "@/hooks/useCategories";
import { Avatar } from "../shared/Avatar";
import { CancelProjectDialog } from "./CancelProjectDialog";
import { DeleteProjectDialog } from "./DeleteProjectDialog";
import { X, Plus, Loader2, AlertTriangle, Ban, Trash2 } from "lucide-react";
import type { Project } from "../../lib/store/types";

interface Props {
  open: boolean;
  project: Project | null;
  onClose: () => void;
  onDeleted?: () => void;
  onCancelled?: () => void;
}

const FEE_OPTIONS = [
  { value: "lump_sum", label: "Lump Sum" },
  { value: "percentage", label: "% of Value" },
  { value: "per_stage", label: "Per Stage" },
] as const;

const STATUS_OPTIONS: { value: Project["status"]; label: string }[] = [
  { value: "active", label: "Active" },
  { value: "on_hold", label: "On Hold" },
  { value: "completed", label: "Completed" },
];

export function EditProjectDrawer({ open, project, onClose, onDeleted, onCancelled }: Props) {
  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const clients = useFirmStore((s) => s.clients);
  const contractors = useFirmStore((s) => s.contractors);
  const updateProject = useProjectStore((s) => s.updateProject);
  const { data: staffUsers = [], isLoading: isLoadingStaff, isError: isErrorStaff } = useStaff(firm?.id || "");
  const updateProjectMutation = useUpdateProject(firm?.id || "");
  const createClientMut = useCreateClient(firm?.id || "");
  const { data: clientOptions = [] } = useClientOptions(firm?.id || "", open);
  const { data: allCategories = [], isLoading: isLoadingCategories } = useCategories(firm?.id || "", { includeInactive: true });

  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);

  const canCancel = (user?.role === "admin" || (user?.role === "team_lead" && project?.teamLeadId === user?.id)) && project !== null;
  const canDelete = user?.role === "admin" && project !== null;

  // Clients from the database, plus any added in this session that the list has not refetched yet,
  // plus the project's own client so the picker never shows it as unselected while the list loads.
  const firmClients = useMemo(() => {
    const byId = new Map<string, { id: string; name: string; label: string }>();
    for (const c of clientOptions) byId.set(c.id, { id: c.id, name: c.name, label: c.company ? `${c.name} (${c.company})` : c.name });
    for (const c of clients) if (c.firmId === firm?.id && !byId.has(c.id)) byId.set(c.id, { id: c.id, name: c.name, label: c.name });
    if (project?.clientId && !byId.has(project.clientId)) {
      byId.set(project.clientId, { id: project.clientId, name: project.clientName, label: project.clientName });
    }
    return [...byId.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [clientOptions, clients, firm, project]);
  const activeStaff = useMemo(
    () => staffUsers.filter((u) => u.status === "active"),
    [staffUsers]
  );

  const [name, setName] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [clientId, setClientId] = useState("");
  const [isNewClient, setIsNewClient] = useState(false);
  const [newClientName, setNewClientName] = useState("");
  const [newClientEmail, setNewClientEmail] = useState("");
  const [status, setStatus] = useState<Project["status"]>("active");
  const [feeStructure, setFeeStructure] = useState<Project["feeStructure"]>("per_stage");
  const [location, setLocation] = useState("");
  const [startDate, setStartDate] = useState("");
  const [expectedEndDate, setExpectedEndDate] = useState("");
  const [startDateChanged, setStartDateChanged] = useState(false);
  const [endDateChanged, setEndDateChanged] = useState(false);
  const [projectValue, setProjectValue] = useState("");
  const [feeAgreed, setFeeAgreed] = useState("");
  const [teamLeadId, setTeamLeadId] = useState("");
  const [staffIds, setStaffIds] = useState<string[]>([]);
  const [contractorIds, setContractorIds] = useState<string[]>([]);
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (project) {
      setName(project.name);
      setCategoryId(project.categoryId ?? (typeof project.category === "object" && project.category ? project.category.id : ""));
      setClientId(project.clientId);
      setIsNewClient(false);
      setNewClientName("");
      setNewClientEmail("");
      setStatus(project.status);
      setFeeStructure(project.feeStructure);
      setLocation(project.location ?? "");
      setStartDate(project.startDate?.slice(0, 10) ?? "");
      setExpectedEndDate(project.expectedEndDate?.slice(0, 10) ?? "");
      setStartDateChanged(false);
      setEndDateChanged(false);
      setProjectValue(project.projectValue != null ? String(project.projectValue) : "");
      setFeeAgreed(project.feeAgreed != null ? String(project.feeAgreed) : "");
      setTeamLeadId(project.teamLeadId ?? "");
      setStaffIds(project.staffIds ?? []);
      setContractorIds(project.contractorIds ?? []);
      setDescription(project.description ?? "");
      setError("");
    }
  }, [project]);

  const toggleStaff = (id: string) => {
    setStaffIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleContractor = (id: string) => {
    setContractorIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSubmit = async () => {
    if (!firm || !user || !project) return;
    if (!name.trim()) return setError("Project name is required.");
    if (!categoryId) return setError("Project category is required.");
    if (!isNewClient && !clientId) return setError("Select a client.");
    if (isNewClient && !newClientName.trim()) return setError("Client name is required.");
    if (!teamLeadId) return setError("Assign a team lead.");

    const selectedCat = allCategories.find((c) => c.id === categoryId);
    if (selectedCat && !selectedCat.isActive && categoryId !== project.categoryId) {
      return setError("Cannot switch to an inactive category. Please choose an active category.");
    }

    try {
      let finalClientId = clientId;
      let finalClientName = firmClients.find((c) => c.id === clientId)?.name ?? project.clientName;

      if (isNewClient) {
        const newClientRecord = await createClientMut.mutateAsync({
          name: newClientName.trim(),
          email: newClientEmail.trim(),
        });

        useFirmStore.getState().addClient({
          id: newClientRecord.id,
          firmId: newClientRecord.firmId,
          name: newClientRecord.name,
          email: newClientRecord.email,
          phone: newClientRecord.phone || "",
          portalEnabled: newClientRecord.portalEnabled,
          createdAt: new Date(newClientRecord.createdAt).toISOString(),
        });

        finalClientId = newClientRecord.id;
        finalClientName = newClientRecord.name;
        setClientId(newClientRecord.id);
      }

      // Only include dates that the user explicitly changed — never auto-override
      const patch: Partial<Project> = {
        name: name.trim(),
        categoryId,
        clientId: finalClientId,
        clientName: finalClientName,
        status,
        feeStructure,
        location,
        projectValue: projectValue ? Number(projectValue) : undefined,
        feeAgreed: feeAgreed ? Number(feeAgreed) : 0,
        teamLeadId,
        staffIds,
        contractorIds,
        description: description || undefined,
        updatedAt: nowIso(),
      };

      if (startDateChanged && startDate) patch.startDate = startDate;
      if (endDateChanged && expectedEndDate) patch.expectedEndDate = expectedEndDate;

      await updateProjectMutation.mutateAsync({ projectId: project.id, data: patch });
      updateProject(project.id, patch);
      toast(`Project "${name.trim()}" updated`, "success");
      onClose();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to save changes. Please try again.";
      setError(message);
    }
  };

  if (!project) return null;

  const isSaving = updateProjectMutation.isPending || createClientMut.isPending;
  const isRequiredValid =
    name.trim().length > 0 &&
    (isNewClient ? newClientName.trim().length > 0 : !!clientId) &&
    !!categoryId &&
    !!teamLeadId;
  const isSaveDisabled = isSaving || !isRequiredValid;

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Edit Project"
      width={520}
      footer={
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            width: "100%",
          }}
        >
          {error ? (
            <span
              style={{
                fontSize: 12,
                color: "var(--color-destructive)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                maxWidth: "230px",
              }}
              title={error}
            >
              {error}
            </span>
          ) : (
            <span />
          )}

          <div style={{ display: "flex", gap: 10, alignItems: "center", marginLeft: "auto" }}>
            <button
              type="button"
              onClick={onClose}
              style={ghostBtnStyle}
              disabled={isSaving}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              style={{
                ...primaryBtnStyle,
                opacity: isSaveDisabled ? 0.6 : 1,
                cursor: isSaveDisabled ? "not-allowed" : "pointer",
              }}
              disabled={isSaveDisabled}
              title={
                isSaving
                  ? "Saving in progress…"
                  : !name.trim()
                  ? "Project name is required"
                  : (isNewClient ? !newClientName.trim() : !clientId)
                  ? "Client is required"
                  : !categoryId
                  ? "Category is required"
                  : !teamLeadId
                  ? "Team lead is required"
                  : undefined
              }
            >
              {isSaving ? (
                <>
                  <Loader2 size={14} className="animate-spin" /> Saving…
                </>
              ) : (
                "Save Changes"
              )}
            </button>
          </div>
        </div>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 18, paddingBottom: 24 }}>
        {error && (
          <div
            style={{
              background: "var(--color-destructive-muted)",
              color: "var(--color-destructive)",
              fontSize: "var(--text-sm)",
              padding: "10px 12px",
              borderRadius: "var(--radius-sm)",
              border: "1px solid var(--color-destructive)",
            }}
          >
            {error}
          </div>
        )}

        <Field label="Project Name" required>
          <input
            autoFocus
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Meera Nair Residence"
            style={inputStyle}
          />
        </Field>

        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <label style={{ fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--color-text-primary)" }}>
              Client <span style={{ color: "var(--color-destructive)" }}>*</span>
            </label>
            <button
              type="button"
              onClick={() => setIsNewClient(!isNewClient)}
              style={{ background: "none", border: "none", color: "var(--color-accent)", fontSize: "var(--text-xs)", cursor: "pointer", padding: 0 }}
            >
              {isNewClient ? "Select existing" : "+ Add new client"}
            </button>
          </div>
          {isNewClient ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <input
                type="text"
                value={newClientName}
                onChange={(e) => setNewClientName(e.target.value)}
                placeholder="Client Name *"
                style={inputStyle}
              />
              <input
                type="email"
                value={newClientEmail}
                onChange={(e) => setNewClientEmail(e.target.value)}
                placeholder="Email (optional)"
                style={inputStyle}
              />
            </div>
          ) : (
            <select
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              style={inputStyle}
            >
              <option value="">Select client…</option>
              {firmClients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
          <Field label="Project Category" required>
            {isLoadingCategories ? (
              <div style={{ ...inputStyle, display: "flex", alignItems: "center", color: "var(--color-text-muted)" }}>
                Loading categories…
              </div>
            ) : (
              <div>
                <select
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  style={inputStyle}
                >
                  <option value="">Select category…</option>
                  {allCategories
                    .filter((c) => c.isActive || c.id === project?.categoryId)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} {!c.isActive ? "(Inactive)" : ""}
                      </option>
                    ))}
                </select>
                {allCategories.find((c) => c.id === categoryId && !c.isActive) && (
                  <p style={{ margin: "4px 0 0", fontSize: "var(--text-xs)", color: "#FF9A8F" }}>
                    This category is inactive. You may keep it or reassign to an active category.
                  </p>
                )}
              </div>
            )}
          </Field>

          <Field label="Status">
            <select
              value={status}
              disabled={project.status === "cancelled"}
              onChange={(e) => setStatus(e.target.value as Project["status"])}
              style={{
                ...inputStyle,
                cursor: project.status === "cancelled" ? "not-allowed" : "pointer",
                opacity: project.status === "cancelled" ? 0.7 : 1,
              }}
            >
              {project.status === "cancelled" && (
                <option value="cancelled">Cancelled (Locked)</option>
              )}
              {STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            {project.status === "completed" && status === "completed" && (
              <span style={{ fontSize: 11, color: "var(--color-text-muted)", marginTop: 4, display: "block" }}>
                A completed project is read-only. Choose Active to reopen it; it then counts as a live project again.
              </span>
            )}
            {project.status !== "completed" && status === "completed" && (
              <span style={{ fontSize: 11, color: "#FFC38A", marginTop: 4, display: "block" }}>
                Its tasks, meetings and site visits become read-only. You can reopen it later.
              </span>
            )}
            {project.status === "cancelled" && (
              <span style={{ fontSize: 11, color: "#FF9A8F", marginTop: 4, display: "block" }}>
                Cancelled projects cannot be reactivated from the general edit drawer.
              </span>
            )}
          </Field>
        </div>

        <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
          <Field label="Start Date">
            <input
              type="date"
              value={startDate}
              onChange={(e) => { setStartDate(e.target.value); setStartDateChanged(true); }}
              style={inputStyle}
            />
          </Field>
          <Field label="Expected End">
            <input
              type="date"
              value={expectedEndDate}
              onChange={(e) => { setExpectedEndDate(e.target.value); setEndDateChanged(true); }}
              style={inputStyle}
            />
          </Field>
        </div>

        <Field label="Location">
          <input
            type="text"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="e.g., Kunnamangalam, Kozhikode"
            style={inputStyle}
          />
        </Field>

        {/* Project money (value, agreed fee, fee structure) is Admin-only; the server drops it for everyone else */}
        {canViewProjectFinance(user?.role) && (
          <>
          <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
            <Field label="Project Value (₹)">
              <input
                type="number"
                min={0}
                value={projectValue}
                onChange={(e) => setProjectValue(e.target.value)}
                placeholder="e.g., 8500000"
                style={inputStyle}
              />
            </Field>
            <Field label="Agreed Fee (₹)">
              <input
                type="number"
                min={0}
                value={feeAgreed}
                onChange={(e) => setFeeAgreed(e.target.value)}
                placeholder="e.g., 680000"
                style={inputStyle}
              />
            </Field>
          </div>

          <Field label="Fee Structure">
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(3, 1fr)",
                gap: 6,
                background: "var(--color-bg-input)",
                border: "1px solid var(--color-border)",
                borderRadius: "var(--radius-sm)",
                padding: 3,
              }}
            >
              {FEE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setFeeStructure(opt.value)}
                  style={{
                    background:
                      feeStructure === opt.value ? "var(--color-bg-card-hover)" : "transparent",
                    border: "none",
                    borderRadius: "calc(var(--radius-sm) - 2px)",
                    padding: "7px 4px",
                    fontSize: "var(--text-xs)",
                    fontWeight: feeStructure === opt.value ? 600 : 400,
                    color:
                      feeStructure === opt.value
                        ? "var(--color-text-primary)"
                        : "var(--color-text-muted)",
                    cursor: "pointer",
                    transition: "all var(--duration-fast)",
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </Field>
          </>
        )}

        <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
          <Field label="Team Lead" required>
            <select
              value={teamLeadId}
              onChange={(e) => setTeamLeadId(e.target.value)}
              style={inputStyle}
              disabled={isLoadingStaff || isErrorStaff}
            >
              <option value="">
                {isLoadingStaff ? "Loading team..." : isErrorStaff ? "Failed to load team" : "Select lead..."}
              </option>
              {activeStaff
                .filter((u) => u.role === "admin" || u.role === "team_lead")
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.designation})
                  </option>
                ))}
            </select>
          </Field>

          <Field label="Team">
            {isLoadingStaff ? (
              <div style={{ color: "var(--color-text-dim)", padding: "8px 0" }}>Loading team...</div>
            ) : isErrorStaff ? (
              <div style={{ color: "var(--color-danger)", padding: "8px 0" }}>Failed to load team</div>
            ) : (
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 6,
                  minHeight: 38,
                  padding: "6px 8px",
                  background: "var(--color-bg-input)",
                  border: "1px solid var(--color-border)",
                  borderRadius: "var(--radius-sm)",
                }}
              >
                {activeStaff
                  .filter((u) => u.id !== teamLeadId)
                  .map((u) => {
                  const active = staffIds.includes(u.id);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => toggleStaff(u.id)}
                      title={u.name}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 5,
                        padding: "3px 8px 3px 3px",
                        borderRadius: 999,
                        border: active
                          ? "1px solid var(--color-accent)"
                          : "1px solid var(--color-border)",
                        background: active ? "var(--color-accent-muted)" : "var(--color-bg-card)",
                        cursor: "pointer",
                        fontSize: "var(--text-xs)",
                        color: active ? "var(--color-accent)" : "var(--color-text-secondary)",
                        transition: "all var(--duration-fast)",
                      }}
                    >
                      <Avatar
                        name={u.name}
                        color={u.avatarColor}
                        initials={u.avatarInitials}
                        size="sm"
                      />
                      {u.name.split(" ")[0]}
                    </button>
                  );
                })}
              </div>
            )}
          </Field>
        </div>

        <Field label="Contractors">
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 6,
              minHeight: 38,
              padding: "6px 8px",
              background: "var(--color-bg-input)",
              border: "1px solid var(--color-border)",
              borderRadius: "var(--radius-sm)",
            }}
          >
            {contractors
              .filter((c) => c.firmId === firm?.id)
              .map((c) => {
                const active = contractorIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => toggleContractor(c.id)}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      padding: "5px 10px",
                      borderRadius: 999,
                      border: active
                        ? "1px solid var(--color-accent)"
                        : "1px solid var(--color-border)",
                      background: active ? "var(--color-accent-muted)" : "var(--color-bg-card)",
                      cursor: "pointer",
                      fontSize: "var(--text-xs)",
                      color: active ? "var(--color-accent)" : "var(--color-text-secondary)",
                      transition: "all var(--duration-fast)",
                    }}
                  >
                    {active ? <X size={10} strokeWidth={2} /> : <Plus size={10} strokeWidth={2} />}
                    {c.company} · {c.trade}
                  </button>
                );
              })}
            {contractors.filter((c) => c.firmId === firm?.id).length === 0 && (
              <span style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>
                No contractors on file
              </span>
            )}
          </div>
        </Field>

        <Field label="Description">
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Brief description of the project…"
            rows={3}
            style={{ ...inputStyle, resize: "vertical" }}
          />
        </Field>

        {/* Danger Zone: Project Cancellation and Deletion */}
        {(canCancel || canDelete) && (
          <>
            <div style={{ margin: "14px 0", borderTop: "1px solid rgba(255, 255, 255, 0.08)" }} />
            <div
              style={{
                borderRadius: "8px",
                border: "1px solid rgba(255, 107, 94, 0.22)",
                background: "rgba(255, 107, 94, 0.03)",
                padding: "16px",
                display: "flex",
                flexDirection: "column",
                gap: "14px",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <AlertTriangle size={15} color="#FF9A8F" />
                <span
                  style={{
                    fontSize: "11px",
                    fontWeight: 600,
                    textTransform: "uppercase",
                    letterSpacing: "0.08em",
                    color: "#FF9A8F",
                  }}
                >
                  Danger Zone
                </span>
              </div>

              <p style={{ fontSize: "12px", color: "#8A8580", margin: 0, lineHeight: 1.5 }}>
                Careful: These actions alter project availability or permanently remove records.
              </p>

              {/* Cancel Project Action */}
              {canCancel && (
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    paddingTop: "12px",
                    borderTop: "1px solid rgba(255, 255, 255, 0.06)",
                    gap: "12px",
                    flexWrap: "wrap",
                  }}
                >
                  <div>
                    <div style={{ fontSize: "13px", fontWeight: 500, color: "#F3F1EE" }}>
                      Cancel Project
                    </div>
                    <div style={{ fontSize: "11px", color: "#8A8580", marginTop: "2px", maxWidth: "340px", lineHeight: "1.4" }}>
                      {project?.status === "cancelled"
                        ? "This project is currently marked as cancelled."
                        : "Halt operations and mark as cancelled while preserving full history."}
                    </div>
                  </div>

                  {project?.status !== "cancelled" ? (
                    <button
                      type="button"
                      onClick={() => setIsCancelModalOpen(true)}
                      style={{
                        background: "rgba(255, 107, 94, 0.1)",
                        border: "1px solid rgba(255, 107, 94, 0.3)",
                        color: "#FF9A8F",
                        fontSize: "12px",
                        fontWeight: 500,
                        padding: "6px 14px",
                        borderRadius: "6px",
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        gap: "6px",
                        whiteSpace: "nowrap",
                      }}
                    >
                      <Ban size={13} /> Cancel Project
                    </button>
                  ) : (
                    <span style={{ fontSize: "11px", color: "#8A8580", fontStyle: "italic" }}>
                      Already cancelled
                    </span>
                  )}
                </div>
              )}

              {/* Delete Project Action (Admin only) */}
              {canDelete && (
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    paddingTop: "12px",
                    borderTop: "1px solid rgba(255, 255, 255, 0.06)",
                    gap: "12px",
                    flexWrap: "wrap",
                  }}
                >
                  <div>
                    <div style={{ fontSize: "13px", fontWeight: 500, color: "#F3F1EE" }}>
                      Delete Project
                    </div>
                    <div style={{ fontSize: "11px", color: "#8A8580", marginTop: "2px", maxWidth: "340px", lineHeight: "1.4" }}>
                      Permanently remove project. Protected and blocked if historical records exist.
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setIsDeleteModalOpen(true)}
                    style={{
                      background: "rgba(255, 75, 75, 0.12)",
                      border: "1px solid rgba(255, 75, 75, 0.35)",
                      color: "#FF6B6B",
                      fontSize: "12px",
                      fontWeight: 500,
                      padding: "6px 14px",
                      borderRadius: "6px",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                      whiteSpace: "nowrap",
                    }}
                  >
                    <Trash2 size={13} /> Delete Project
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Confirmation Dialogs for Danger Zone Actions */}
      {isCancelModalOpen && (
        <CancelProjectDialog
          open={isCancelModalOpen}
          project={project}
          onClose={() => setIsCancelModalOpen(false)}
          onSuccess={() => {
            setIsCancelModalOpen(false);
            onClose();
            onCancelled?.();
          }}
        />
      )}

      {isDeleteModalOpen && (
        <DeleteProjectDialog
          open={isDeleteModalOpen}
          project={project}
          onClose={() => setIsDeleteModalOpen(false)}
          onSuccess={() => {
            setIsDeleteModalOpen(false);
            onClose();
            onDeleted?.();
          }}
          onSwitchToCancel={() => {
            setIsDeleteModalOpen(false);
            setIsCancelModalOpen(true);
          }}
        />
      )}
    </Drawer>
  );
}

const inputStyle: React.CSSProperties = {
  width: "100%",
  background: "var(--color-bg-input)",
  border: "1px solid var(--color-border)",
  borderRadius: "var(--radius-sm)",
  padding: "8px 12px",
  fontSize: "var(--text-sm)",
  color: "var(--color-text-primary)",
  outline: "none",
  boxSizing: "border-box",
  transition: "border-color var(--duration-fast)",
};

const primaryBtnStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  background: "var(--color-accent)",
  color: "#fff",
  border: "none",
  borderRadius: "var(--radius-sm)",
  padding: "8px 18px",
  fontSize: "var(--text-sm)",
  fontWeight: 500,
  cursor: "pointer",
  transition: "background var(--duration-fast)",
};

const ghostBtnStyle: React.CSSProperties = {
  background: "transparent",
  border: "1px solid var(--color-border)",
  color: "var(--color-text-secondary)",
  borderRadius: "var(--radius-sm)",
  padding: "8px 18px",
  fontSize: "var(--text-sm)",
  cursor: "pointer",
  transition: "all var(--duration-fast)",
};

function Field({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <span
        style={{
          fontSize: 10,
          fontWeight: 600,
          letterSpacing: "0.08em",
          textTransform: "uppercase",
          color: "var(--color-text-muted)",
        }}
      >
        {label}
        {required && <span style={{ color: "var(--color-destructive)" }}> *</span>}
      </span>
      {children}
    </label>
  );
}
