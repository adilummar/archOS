"use client";
/**
 * NewProjectDrawer — slide-in form for creating a project (Task 4.2).
 * Fields: name, client, template, fee structure, location, dates,
 * project value, agreed fee, team lead, staff, contractors.
 * Stages are instantiated from the selected template (first stage → in_progress).
 */

import { useMemo, useState } from "react";
import { useRouter, useParams } from "next/navigation";
import { Drawer } from "../shared/Drawer";
import { toast } from "../../lib/store/toast.store";
import { uid, nowIso } from "../../lib/store/uid";
import { useAuthStore } from "../../lib/store/auth.store";
import { canViewProjectFinance } from "../../lib/project-finance";
import { useFirmStore } from "../../lib/store/firm.store";
import { useProjectStore } from "../../lib/store/project.store";
import { useStaff } from "../../hooks/useStaff";
import { Avatar } from "../shared/Avatar";
import { Plus, X } from "lucide-react";
import type { Project, ProjectStage, TemplateStage } from "../../lib/store/types";
import { useInstantiateProject, useCreateClient } from "@/hooks/useProjects";
import { useCategories } from "@/hooks/useCategories";
import { useTemplates } from "@/hooks/useTemplates";

interface Props {
  open: boolean;
  onClose: () => void;
}

const FEE_OPTIONS = [
  { value: "lump_sum", label: "Lump Sum" },
  { value: "percentage", label: "% of Value" },
  { value: "per_stage", label: "Per Stage" },
] as const;

const stageFromTemplate = (ts: TemplateStage, index: number): ProjectStage => ({
  id: uid(),
  templateStageId: ts.id,
  name: ts.name,
  order: ts.order,
  status: index === 0 ? "in_progress" : "pending",
  isClientApprovalRequired: ts.isClientApprovalRequired,
  description: ts.description,
  drawingTypesExpected: ts.drawingTypesExpected,
  paymentMilestone: ts.isPaymentMilestone
    ? { amount: 0, percentage: ts.paymentPercentage, status: "pending" }
    : undefined,
  isCustom: false,
});

const formatINR = (n: number) => `₹${n.toLocaleString("en-IN")}`;

export function NewProjectDrawer({ open, onClose }: Props) {
  const router = useRouter();
  const params = useParams<{ firmSlug: string }>();
  const firmSlug = params?.firmSlug ?? "demo";

  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const clients = useFirmStore((s) => s.clients);
  const contractors = useFirmStore((s) => s.contractors);
  const { data: staffUsers = [], isLoading: isLoadingStaff, isError: isErrorStaff } = useStaff(firm?.id || "");
  const addProject = useProjectStore((s) => s.addProject);

  const instantiateProjectMut = useInstantiateProject(firm?.id || "");
  const createClientMut = useCreateClient(firm?.id || "");
  const { data: categories = [], isLoading: isLoadingCategories } = useCategories(firm?.id || "");
  const {
    data: templates = [],
    isLoading: isLoadingTemplates,
    isError: isErrorTemplates,
    refetch: refetchTemplates,
  } = useTemplates(firm?.id || "");

  const firmClients = useMemo(
    () => clients.filter((c) => c.firmId === firm?.id),
    [clients, firm]
  );
  const activeTemplates = useMemo(
    () => templates.filter((t) => !t.isArchived),
    [templates]
  );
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
  
  const [templateId, setTemplateId] = useState("");
  const [feeStructure, setFeeStructure] = useState<Project["feeStructure"]>("per_stage");
  const [location, setLocation] = useState("");
  const [startDate, setStartDate] = useState("");
  const [expectedEndDate, setExpectedEndDate] = useState("");
  const [projectValue, setProjectValue] = useState("");
  const [feeAgreed, setFeeAgreed] = useState("");
  const [teamLeadId, setTeamLeadId] = useState("");
  const [staffIds, setStaffIds] = useState<string[]>([]);
  const [contractorIds, setContractorIds] = useState<string[]>([]);
  const [error, setError] = useState("");

  const selectedTemplate = activeTemplates.find((t) => t.id === templateId);
  const selectedClient = firmClients.find((c) => c.id === clientId);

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

  const reset = () => {
    setName("");
    setCategoryId("");
    setClientId("");
    setIsNewClient(false);
    setNewClientName("");
    setNewClientEmail("");
    setTemplateId("");
    setFeeStructure("per_stage");
    setLocation("");
    setStartDate("");
    setExpectedEndDate("");
    setProjectValue("");
    setFeeAgreed("");
    setTeamLeadId("");
    setStaffIds([]);
    setContractorIds([]);
    setError("");
  };

  const handleSubmit = async () => {
    if (!firm || !user) return;
    if (!name.trim()) return setError("Project name is required.");
    if (!categoryId) return setError("Project category is required.");
    if (!isNewClient && !clientId) return setError("Select a client.");
    if (isNewClient && !newClientName.trim()) return setError("Client name is required.");
    if (!templateId || !selectedTemplate) return setError("Select a project template.");
    if (selectedTemplate.stages.length === 0) return setError("This template has no stages. Add stages to it in Settings, or pick another template.");
    if (!teamLeadId) return setError("Assign a team lead.");

    try {
      let finalClientId = clientId;
      let finalClientName = selectedClient?.name ?? "Client";

      if (isNewClient) {
        // Create client in DB first
        const newClientRecord = await createClientMut.mutateAsync({
          name: newClientName.trim(),
          email: newClientEmail.trim() || "no-email@example.com",
        });

        // Add to frontend store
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
      }
      const project = await instantiateProjectMut.mutateAsync({
        templateId,
        categoryId,
        name: name.trim(),
        clientId: finalClientId,
        clientName: finalClientName,
        teamLeadId,
        staffIds,
        location: location.trim(),
        description: "",
        startDate: startDate ? new Date(startDate).toISOString() : undefined,
        expectedEndDate: expectedEndDate ? new Date(expectedEndDate).toISOString() : undefined,
        feeAgreed: feeAgreed ? Number(feeAgreed) : undefined,
      });

      toast(`Project "${name}" created from Template!`, "success");
      reset();
      onClose();
      window.location.href = `/${firmSlug}/projects/${project.id}`;
    } catch (err: any) {
      setError(err.message || "Failed to create project");
      // The template may have been archived/edited since the list was loaded: refresh and clear the selection.
      if (/template/i.test(err?.message || "")) {
        setTemplateId("");
        refetchTemplates();
      }
    }
  };

  // No usable template exists: a project cannot be created. Show an explanation instead of the form.
  if (!isLoadingTemplates && !isErrorTemplates && activeTemplates.length === 0) {
    return (
      <Drawer open={open} onClose={onClose} title="New Project" width={520}>
        <div
          role="status"
          style={{ display: "flex", flexDirection: "column", gap: 14, padding: "8px 0" }}
        >
          <h3 style={{ margin: 0, fontSize: "var(--text-md)", fontWeight: 600, color: "var(--color-text-primary)" }}>
            Create a project template first
          </h3>
          <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--color-text-muted)", lineHeight: 1.5 }}>
            Every project is created from a project template, which defines its stages and tasks.
            Your firm doesn&apos;t have an active template yet, so a project can&apos;t be created.
          </p>
          {user?.role === "admin" ? (
            <div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  router.push(`/${firmSlug}/settings?section=project-templates`);
                }}
                style={primaryBtnStyle}
              >
                Go to Templates
              </button>
            </div>
          ) : (
            <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--color-text-secondary)" }}>
              Please ask an admin to create a template in Settings.
            </p>
          )}
          <div>
            <button type="button" onClick={onClose} style={ghostBtnStyle}>
              Close
            </button>
          </div>
        </div>
      </Drawer>
    );
  }

  return (
    <Drawer open={open} onClose={onClose} title="New Project" width={520}>
      <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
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
            placeholder="e.g., Meera Nair Residence — Kunnamangalam"
            style={inputStyle}
          />
        </Field>

        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <label style={{ fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--color-text-primary)" }}>Client <span style={{ color: "var(--color-destructive)" }}>*</span></label>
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
                  {c.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
          <Field label="Project Category" required>
            {isLoadingCategories ? (
              <div style={{ ...inputStyle, display: "flex", alignItems: "center", color: "var(--color-text-muted)" }}>
                Loading categories…
              </div>
            ) : categories.length === 0 ? (
              <div style={{ ...inputStyle, borderColor: "rgba(239, 68, 68, 0.4)", color: "#EF4444", fontSize: "var(--text-xs)" }}>
                No active categories.{" "}
                {user?.role === "admin" ? (
                  <button
                    type="button"
                    onClick={() => { onClose(); router.push(`/${firmSlug}/settings?section=project-categories`); }}
                    style={{ background: "none", border: "none", color: "#6FDC95", textDecoration: "underline", cursor: "pointer", padding: 0 }}
                  >
                    Configure in Settings →
                  </button>
                ) : (
                  "Please ask an admin to configure categories in Settings."
                )}
              </div>
            ) : (
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                style={inputStyle}
              >
                <option value="">Select category…</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
          </Field>

          <Field label="Template" required>
            {isLoadingTemplates ? (
              <div style={{ ...inputStyle, display: "flex", alignItems: "center", color: "var(--color-text-muted)" }}>
                Loading templates…
              </div>
            ) : isErrorTemplates ? (
              <div
                style={{
                  ...inputStyle,
                  borderColor: "rgba(239, 68, 68, 0.4)",
                  color: "#EF4444",
                  fontSize: "var(--text-xs)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <span>Failed to load templates</span>
                <button
                  type="button"
                  onClick={() => refetchTemplates()}
                  style={{
                    background: "none",
                    border: "none",
                    color: "#6FDC95",
                    textDecoration: "underline",
                    cursor: "pointer",
                    padding: 0,
                    fontSize: "var(--text-xs)",
                  }}
                >
                  Retry
                </button>
              </div>
            ) : activeTemplates.length === 0 ? (
              <div
                style={{
                  ...inputStyle,
                  borderColor: "rgba(239, 68, 68, 0.4)",
                  color: "#EF4444",
                  fontSize: "var(--text-xs)",
                }}
              >
                No active templates.{" "}
                {user?.role === "admin" ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      router.push(`/${firmSlug}/settings?section=project-templates`);
                    }}
                    style={{
                      background: "none",
                      border: "none",
                      color: "#6FDC95",
                      textDecoration: "underline",
                      cursor: "pointer",
                      padding: 0,
                    }}
                  >
                    Configure in Settings →
                  </button>
                ) : (
                  "Please ask an admin to configure templates in Settings."
                )}
              </div>
            ) : (
              <select
                value={templateId}
                onChange={(e) => setTemplateId(e.target.value)}
                style={inputStyle}
              >
                <option value="">Select template…</option>
                {activeTemplates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}{t.isDefault ? " (Default)" : ""}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>

        {!selectedTemplate && (
          <p style={{ margin: "-6px 0 0", fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>
            A template is required — the project&apos;s stages and tasks are created from it.
          </p>
        )}
        {selectedTemplate && (
          <p style={{ margin: "-6px 0 0", fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>
            {selectedTemplate.stages.length} stages · {selectedTemplate.stages.filter((s) => s.isClientApprovalRequired).length} client approval gates
            {selectedTemplate.description ? ` · ${selectedTemplate.description}` : ""}
          </p>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
          <Field label="Start Date">
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              style={inputStyle}
            />
          </Field>

          <Field label="Expected End">
            <input
              type="date"
              value={expectedEndDate}
              onChange={(e) => setExpectedEndDate(e.target.value)}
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
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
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
                    background: feeStructure === opt.value ? "var(--color-bg-card-hover)" : "transparent",
                    border: "none",
                    borderRadius: "calc(var(--radius-sm) - 2px)",
                    padding: "7px 4px",
                    fontSize: "var(--text-xs)",
                    fontWeight: feeStructure === opt.value ? 600 : 400,
                    color: feeStructure === opt.value ? "var(--color-text-primary)" : "var(--color-text-muted)",
                    cursor: "pointer",
                    transition: "all var(--duration-fast)",
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </Field>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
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
                          border: active ? "1px solid var(--color-accent)" : "1px solid var(--color-border)",
                          background: active ? "var(--color-accent-muted)" : "var(--color-bg-card)",
                          cursor: "pointer",
                          fontSize: "var(--text-xs)",
                          color: active ? "var(--color-accent)" : "var(--color-text-secondary)",
                          transition: "all var(--duration-fast)",
                        }}
                      >
                        <Avatar name={u.name} color={u.avatarColor} initials={u.avatarInitials} size="sm" />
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
                        border: active ? "1px solid var(--color-accent)" : "1px solid var(--color-border)",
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

          {feeAgreed && Number(feeAgreed) > 0 && (
            <p style={{ margin: 0, fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>
              Milestones will be distributed across payment stages (≈{formatINR(Math.round(Number(feeAgreed) / 100))} per 1%).
            </p>
          )}
          </>
        )}

        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: 10,
            paddingTop: 8,
            borderTop: "1px solid var(--color-border)",
          }}
        >
          <button
            type="button"
            onClick={onClose}
            style={ghostBtnStyle}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!selectedTemplate || instantiateProjectMut.isPending}
            style={{
              ...primaryBtnStyle,
              ...(!selectedTemplate || instantiateProjectMut.isPending ? { opacity: 0.5, cursor: "not-allowed" } : {}),
            }}
          >
            Create Project
          </button>
        </div>
      </div>
    </Drawer>
  );
}

// ─── Shared styles ────────────────────────────────────────────────────────────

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

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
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
