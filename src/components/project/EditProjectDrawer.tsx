"use client";
/**
 * EditProjectDrawer — "Edit project" side panel, built from the same parts as New project (project-form-parts.tsx).
 *
 * The essentials (name, client, category) are pinned at the top; below them collapsible sections: Timeline & site,
 * Team allocation, Contractors & consultants, Project status, Fees (Admin only) and Description, then the Danger zone.
 * A section that differs from the saved project is tagged "Edited". Only changed fields are sent (PATCH
 * /api/v1/projects/{id}); contractors come from the project detail and are sent only once loaded and changed.
 * Expand (wide screens) adds a Live summary + Changes column, like New project.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Ban, Loader2, Maximize2, Minimize2, Trash2 } from "lucide-react";
import { Drawer } from "../shared/Drawer";
import { toast } from "../../lib/store/toast.store";
import { nowIso } from "../../lib/store/uid";
import { useAuthStore } from "../../lib/store/auth.store";
import { canViewProjectFinance } from "../../lib/project-finance";
import { useFirmStore } from "../../lib/store/firm.store";
import { useProjectStore } from "../../lib/store/project.store";
import {
  useUpdateProject,
  useCreateClient,
  useClientOptions,
  useProject,
  useProjectSetupContext,
} from "../../hooks/useProjects";
import { useStaff } from "../../hooks/useStaff";
import { useCategories } from "@/hooks/useCategories";
import { CancelProjectDialog } from "./CancelProjectDialog";
import { DeleteProjectDialog } from "./DeleteProjectDialog";
import {
  ClientPicker,
  ContractorsEditor,
  Field,
  SectionCard,
  StateIcon,
  StatusEditor,
  SummaryRow,
  TeamAllocation,
  TimelineSiteFields,
  cardStyle,
  cardTitleStyle,
  fmtDay,
  footerGhostStyle,
  ghostBtnStyle,
  inputStyle,
  noticeStyle,
  primaryBtnStyle,
  segmentBtnStyle,
  segmentWrapStyle,
  timelineState,
  useIsWideViewport,
  RequiredStatus,
  type ContractorRow,
  type SectionState,
  type StaffOption,
  type StatusOption,
} from "./project-form-parts";
import type { Project } from "../../lib/store/types";

interface Props {
  open: boolean;
  project: Project | null;
  onClose: () => void;
  onDeleted?: () => void;
  onCancelled?: () => void;
}

type SectionId = "timeline" | "team" | "contractors" | "status" | "fees" | "description";

interface EditForm {
  name: string;
  clientId: string;
  isNewClient: boolean;
  newClientName: string;
  newClientEmail: string;
  categoryId: string;
  startDate: string;
  expectedEndDate: string;
  location: string;
  mapsLink: string;
  plotArea: string;
  builtUpArea: string;
  floors: string;
  teamLeadId: string;
  staffIds: string[];
  contractors: ContractorRow[];
  status: string;
  statusReason: string;
  statusEffectiveDate: string;
  expectedResumeDate: string;
  statusNote: string;
  projectValue: string;
  feeAgreed: string;
  feeStructure: Project["feeStructure"];
  description: string;
}

const day = (v: string | null | undefined) => (v ? v.slice(0, 10) : "");

function formFromProject(p: Project): EditForm {
  return {
    name: p.name,
    clientId: p.clientId ?? "",
    isNewClient: false,
    newClientName: "",
    newClientEmail: "",
    categoryId: p.categoryId ?? (typeof p.category === "object" && p.category ? p.category.id : ""),
    startDate: day(p.startDate),
    expectedEndDate: day(p.expectedEndDate),
    location: p.location ?? "",
    mapsLink: p.mapsLink ?? "",
    plotArea: p.plotArea ?? "",
    builtUpArea: p.projectArea ?? "",
    floors: p.floors ?? "",
    teamLeadId: p.teamLeadId ?? "",
    staffIds: p.staffIds ?? [],
    contractors: [],
    status: p.status,
    statusReason: p.statusReason ?? "",
    statusEffectiveDate: day(p.statusEffectiveDate),
    expectedResumeDate: day(p.expectedResumeDate),
    statusNote: p.statusNote ?? "",
    projectValue: p.projectValue != null ? String(p.projectValue) : "",
    feeAgreed: p.feeAgreed != null ? String(p.feeAgreed) : "",
    feeStructure: p.feeStructure,
    description: p.description ?? "",
  };
}

const SECTION_FIELDS: Record<SectionId, (keyof EditForm)[]> = {
  timeline: ["startDate", "expectedEndDate", "location", "mapsLink", "plotArea", "builtUpArea", "floors"],
  team: ["teamLeadId", "staffIds"],
  contractors: ["contractors"],
  status: ["status", "statusReason", "statusEffectiveDate", "expectedResumeDate", "statusNote"],
  fees: ["projectValue", "feeAgreed", "feeStructure"],
  description: ["description"],
};
const HOLD_FIELDS = ["statusReason", "statusEffectiveDate", "expectedResumeDate", "statusNote"] as const;

const SECTION_TITLE: Record<SectionId, string> = {
  timeline: "Timeline & site",
  team: "Team allocation",
  contractors: "Contractors & consultants",
  status: "Project status",
  fees: "Fees",
  description: "Description",
};

const sameValue = (a: unknown, b: unknown) => {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    // Members are a set; contractors are an ordered list.
    if (a.every((x) => typeof x === "string")) return [...a].sort().join("\u0000") === [...b].sort().join("\u0000");
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return a === b;
};

const FEE_OPTIONS = [
  { value: "lump_sum", label: "Lump sum" },
  { value: "percentage", label: "% of value" },
  { value: "per_stage", label: "Per stage" },
] as const;

const EDIT_STATUS_OPTIONS: StatusOption[] = [
  { value: "active", label: "Active" },
  { value: "on_hold", label: "On hold" },
  { value: "completed", label: "Completed" },
];

const STATUS_LABEL: Record<string, string> = { active: "Active", on_hold: "On hold", completed: "Completed", cancelled: "Cancelled" };

const VIEW_KEY = "archos.editProject.view";
function readExpandedPref(): boolean {
  try {
    if (typeof window === "undefined") return false;
    return JSON.parse(window.localStorage.getItem(VIEW_KEY) || "{}")?.expanded !== false;
  } catch {
    return true;
  }
}

export function EditProjectDrawer({ open, project, onClose, onDeleted, onCancelled }: Props) {
  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const firmId = firm?.id || "";
  const clients = useFirmStore((s) => s.clients);
  const updateProject = useProjectStore((s) => s.updateProject);
  const { data: staffUsers = [], isLoading: isLoadingStaff, isError: isErrorStaff } = useStaff(firmId);
  const updateProjectMutation = useUpdateProject(firmId);
  const createClientMut = useCreateClient(firmId);
  const { data: clientOptions = [] } = useClientOptions(firmId, open);
  const { data: setupCtx } = useProjectSetupContext(firmId, open);
  const { data: allCategories = [], isLoading: isLoadingCategories } = useCategories(firmId, { includeInactive: true });

  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);

  const canCancel = (user?.role === "admin" || (user?.role === "team_lead" && project?.teamLeadId === user?.id)) && project !== null;
  const canDelete = user?.role === "admin" && project !== null;
  const canFinance = canViewProjectFinance(user?.role);
  const canAddClient = user?.role === "admin"; // the API lets only Admin create clients

  // ── size, remembered per browser ──────────────────────────────────────────
  const wideViewport = useIsWideViewport();
  const [expandedPref, setExpandedPref] = useState<boolean>(readExpandedPref);
  useEffect(() => {
    try {
      localStorage.setItem(VIEW_KEY, JSON.stringify({ expanded: expandedPref }));
    } catch {
      /* ignore */
    }
  }, [expandedPref]);
  const expanded = expandedPref && wideViewport;

  // ── form: filled from the project each time the panel opens (state adjusted during render) ──
  const openKey = open && project ? project.id : null;
  const [initKey, setInitKey] = useState<string | null>(null);
  const [form, setForm] = useState<EditForm | null>(null);
  const [initial, setInitial] = useState<EditForm | null>(null);
  const [contractorsFor, setContractorsFor] = useState<string | null>(null);
  const [openSections, setOpenSections] = useState<Set<SectionId>>(() => new Set(Object.keys(SECTION_TITLE) as SectionId[]));
  const [error, setError] = useState("");
  const [showMissing, setShowMissing] = useState(false);
  const sectionRefs = useRef<Partial<Record<SectionId, HTMLDivElement | null>>>({});

  if (openKey !== initKey) {
    setInitKey(openKey);
    if (project && openKey) {
      const f = formFromProject(project);
      setForm(f);
      setInitial(f);
      setContractorsFor(null);
      setOpenSections(new Set(Object.keys(SECTION_TITLE) as SectionId[]));
      setError("");
      setShowMissing(false);
    }
  }

  // Contractors live in their own table: take them from the project detail once it has loaded.
  const { data: detail } = useProject(firmId, openKey ?? "");
  if (openKey && initKey === openKey && detail?.id === openKey && Array.isArray(detail.contractors) && contractorsFor !== openKey) {
    const list = detail.contractors.map((c) => ({ name: c.name, discipline: c.discipline }));
    setContractorsFor(openKey);
    setForm((f) => (f ? { ...f, contractors: list } : f));
    setInitial((i) => (i ? { ...i, contractors: list } : i));
  }
  const contractorsReady = !!openKey && contractorsFor === openKey;

  const set = <K extends keyof EditForm>(key: K, value: EditForm[K]) => setForm((f) => (f ? { ...f, [key]: value } : f));

  // Clients from the database, plus any added in this session that the list has not refetched yet,
  // plus the project's own client so the picker never shows it as unselected while the list loads.
  const firmClients = useMemo(() => {
    const byId = new Map<string, { id: string; name: string; label: string }>();
    for (const c of clientOptions) byId.set(c.id, { id: c.id, name: c.name, label: c.company ? `${c.name} (${c.company})` : c.name });
    for (const c of clients) if (c.firmId === firmId && !byId.has(c.id)) byId.set(c.id, { id: c.id, name: c.name, label: c.name });
    if (project?.clientId && !byId.has(project.clientId)) {
      byId.set(project.clientId, { id: project.clientId, name: project.clientName, label: project.clientName });
    }
    return [...byId.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [clientOptions, clients, firmId, project]);

  const activeStaff = useMemo(
    () => (staffUsers as StaffOption[]).filter((u) => u.status === "active"),
    [staffUsers]
  );
  const leadOptions = useMemo<StaffOption[]>(() => {
    const leads = activeStaff.filter((u) => u.role === "team_lead");
    // Keep the current lead selectable even when their account is no longer an active Team Lead.
    const currentId = project?.teamLeadId;
    if (currentId && !leads.some((u) => u.id === currentId)) {
      const known = (staffUsers as StaffOption[]).find((u) => u.id === currentId);
      const name = known?.name ?? project?.teamLead?.name;
      if (name) return [{ id: currentId, name, role: "team_lead" }, ...leads];
    }
    return leads;
  }, [activeStaff, staffUsers, project]);
  const memberOptions = useMemo(
    () => activeStaff.filter((u) => u.role === "staff" && u.id !== form?.teamLeadId),
    [activeStaff, form?.teamLeadId]
  );
  const workload = setupCtx?.workload ?? {};

  if (!project || !form || !initial) return null;

  // ── derived ───────────────────────────────────────────────────────────────
  const changed = (k: keyof EditForm) => !sameValue(form[k], initial[k]);
  const clientChanged = form.isNewClient || changed("clientId");
  const sections: SectionId[] = ["timeline", "team", "contractors", "status", ...(canFinance ? (["fees"] as const) : []), "description"];
  const sectionChanged = (id: SectionId) => SECTION_FIELDS[id].some(changed);
  const editedSections = sections.filter(sectionChanged);
  const essentialsChanged = changed("name") || clientChanged || changed("categoryId");
  const hasChanges = essentialsChanged || editedSections.length > 0;
  const holdChanged = HOLD_FIELDS.some(changed);
  const statusChanged = changed("status");
  const isCancelled = project.status === "cancelled";

  // Projects made before the client list existed keep only a client NAME (no linked client). They still have a client:
  // saving keeps that name, and the note under the picker offers to link it to the client list (reported on staging 2026-12-14).
  const legacyClientName = !project.clientId && project.clientName?.trim() ? project.clientName.trim() : null;
  const legacyMatch = legacyClientName ? firmClients.find((c) => c.name.trim().toLowerCase() === legacyClientName.toLowerCase()) : undefined;
  const keepsLegacyClient = Boolean(legacyClientName) && !form.isNewClient && !form.clientId;
  const missing: string[] = [];
  if (!form.name.trim()) missing.push("Name");
  if (form.isNewClient ? !form.newClientName.trim() : !form.clientId && !keepsLegacyClient) missing.push("Client");
  if (!form.categoryId) missing.push("Category");
  if (!form.teamLeadId) missing.push("Team lead");
  const isMissing = (label: string) => showMissing && missing.includes(label);

  const selectedClient = firmClients.find((c) => c.id === form.clientId);
  const selectedLead = leadOptions.find((u) => u.id === form.teamLeadId);
  const onHold = form.status === "on_hold";

  const sectionState: Record<SectionId, SectionState> = {
    timeline: timelineState(form),
    team: form.teamLeadId ? "completed" : form.staffIds.length ? "in_progress" : "not_started",
    contractors: form.contractors.length ? "completed" : "not_started",
    status: onHold && !form.statusReason ? "in_progress" : "completed",
    fees: form.feeAgreed || form.projectValue ? "completed" : "not_started",
    description: form.description.trim() ? "completed" : "not_started",
  };

  const sectionSubtitle: Record<SectionId, string> = {
    timeline:
      form.startDate || form.expectedEndDate
        ? `${form.startDate ? fmtDay(form.startDate) : "?"} → ${form.expectedEndDate ? fmtDay(form.expectedEndDate) : "?"}`
        : "Dates, site and areas",
    team: `${selectedLead ? selectedLead.name : "No lead"} · ${form.staffIds.length} ${form.staffIds.length === 1 ? "member" : "members"}`,
    contractors: !contractorsReady ? "Loading…" : form.contractors.length ? `${form.contractors.length} recorded` : "None recorded · Optional",
    status: STATUS_LABEL[form.status] ?? form.status,
    fees: "Project value, agreed fee and fee structure",
    description: form.description.trim() ? form.description.trim().slice(0, 60) + (form.description.trim().length > 60 ? "…" : "") : "No description yet",
  };

  // ── actions ───────────────────────────────────────────────────────────────
  const toggleSection = (id: SectionId) =>
    setOpenSections((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allOpen = sections.every((id) => openSections.has(id));
  const toggleAll = () => setOpenSections(allOpen ? new Set() : new Set(sections));
  const jumpToSection = (id: SectionId) => {
    setOpenSections((cur) => new Set(cur).add(id));
    requestAnimationFrame(() => sectionRefs.current[id]?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  };

  const isSaving = updateProjectMutation.isPending || createClientMut.isPending;
  const isRequiredValid = missing.length === 0;
  const isSaveDisabled = isSaving || !isRequiredValid;

  const handleSubmit = async () => {
    if (!firm || !user) return;
    setError("");
    if (missing.length > 0) {
      setShowMissing(true);
      if (missing.includes("Team lead")) jumpToSection("team");
      return setError(`Fill in the required fields: ${missing.join(", ")}.`);
    }
    const selectedCat = allCategories.find((c) => c.id === form.categoryId);
    if (selectedCat && !selectedCat.isActive && form.categoryId !== initial.categoryId) {
      return setError("Cannot switch to an inactive category. Please choose an active category.");
    }
    if (form.startDate && form.expectedEndDate && form.expectedEndDate < form.startDate) {
      jumpToSection("timeline");
      return setError("Expected completion cannot be before the start date.");
    }
    const sendHold = onHold && (statusChanged || holdChanged);
    if (sendHold && !form.statusReason) {
      jumpToSection("status");
      return setError("Choose a reason for putting the project on hold.");
    }
    if (sendHold && form.statusEffectiveDate && form.expectedResumeDate && form.expectedResumeDate < form.statusEffectiveDate) {
      jumpToSection("status");
      return setError("Expected resume cannot be before the effective date.");
    }
    if (!hasChanges) {
      toast("No changes to save", "default");
      onClose();
      return;
    }

    try {
      const patch: Record<string, unknown> = {};
      if (changed("name")) patch.name = form.name.trim();
      if (changed("categoryId")) patch.categoryId = form.categoryId;

      if (clientChanged) {
        let finalClientId = form.clientId;
        let finalClientName = selectedClient?.name ?? project.clientName;
        if (form.isNewClient) {
          const rec = await createClientMut.mutateAsync({ name: form.newClientName.trim(), email: form.newClientEmail.trim() });
          useFirmStore.getState().addClient({
            id: rec.id,
            firmId: rec.firmId,
            name: rec.name,
            email: rec.email,
            phone: rec.phone || "",
            portalEnabled: rec.portalEnabled,
            createdAt: new Date(rec.createdAt).toISOString(),
          });
          finalClientId = rec.id;
          finalClientName = rec.name;
          // A retry after a later failure must not create the client twice.
          setForm((f) => (f ? { ...f, isNewClient: false, clientId: rec.id } : f));
        }
        patch.clientId = finalClientId;
        patch.clientName = finalClientName;
      }

      // Timeline & site: an emptied field clears the stored value.
      if (changed("startDate")) patch.startDate = form.startDate;
      if (changed("expectedEndDate")) patch.expectedEndDate = form.expectedEndDate;
      if (changed("location")) patch.location = form.location.trim();
      if (changed("mapsLink")) patch.mapsLink = form.mapsLink.trim();
      if (changed("floors")) patch.floors = form.floors.trim();
      if (changed("plotArea")) patch.plotArea = form.plotArea.trim();
      if (changed("builtUpArea")) patch.projectArea = form.builtUpArea.trim();

      if (changed("teamLeadId")) patch.teamLeadId = form.teamLeadId;
      if (changed("staffIds")) patch.staffIds = form.staffIds;
      if (contractorsReady && changed("contractors")) patch.contractors = form.contractors;

      if (statusChanged) patch.status = form.status;
      if (sendHold) {
        patch.statusReason = form.statusReason;
        patch.statusEffectiveDate = form.statusEffectiveDate;
        patch.expectedResumeDate = form.expectedResumeDate;
        patch.statusNote = form.statusNote.trim();
      }

      if (canFinance) {
        if (changed("projectValue")) patch.projectValue = form.projectValue ? Number(form.projectValue) : null;
        if (changed("feeAgreed")) patch.feeAgreed = form.feeAgreed ? Number(form.feeAgreed) : 0;
        if (changed("feeStructure")) patch.feeStructure = form.feeStructure;
      }
      if (changed("description")) patch.description = form.description;

      await updateProjectMutation.mutateAsync({ projectId: project.id, data: patch });
      updateProject(project.id, { ...(patch as Partial<Project>), updatedAt: nowIso() });
      toast(`Project "${form.name.trim()}" updated`, "success");
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error && err.message ? err.message : "Failed to save changes. Please try again.");
    }
  };

  // ── pinned header: size toggle + essentials ───────────────────────────────
  const visibleCategories = allCategories.filter((c) => c.isActive || c.id === project.categoryId);
  const header = (
    <div style={{ display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, paddingBottom: 12 }}>
          <button
            type="button"
            onClick={toggleAll}
            aria-label={allOpen ? "Collapse all sections" : "Expand all sections"}
            style={{ ...ghostBtnStyle, padding: "9px 12px", color: "var(--color-text-primary)", whiteSpace: "nowrap" }}
            data-testid="ep-toggle-all"
          >
            {allOpen ? "Collapse all" : "Expand all"}
          </button>
        {wideViewport && (
          <button
            type="button"
            onClick={() => setExpandedPref((v) => !v)}
            style={{ ...ghostBtnStyle, display: "flex", alignItems: "center", gap: 8, padding: "9px 12px", color: "var(--color-text-primary)", whiteSpace: "nowrap" }}
          >
            {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            {expanded ? "Collapse" : "Expand"}
          </button>
        )}
      </div>
      <div style={{ margin: "0 -20px", height: 1, background: "var(--color-border)" }} />
      <div
        className="m-stack"
        style={{
          display: "grid",
          gridTemplateColumns: expanded ? "1.4fr 1fr 1fr" : "1fr",
          gap: 12,
          padding: "18px 0 18px",
        }}
      >
        <Field label="Project name" required>
          <input
            type="text"
            value={form.name}
            onChange={(e) => set("name", e.target.value)}
            placeholder="e.g., Meera Nair Residence — Kunnamangalam"
            style={inputStyle(isMissing("Name"))}
          />
        </Field>
        <ClientPicker
          clientId={form.clientId}
          isNewClient={form.isNewClient}
          newClientName={form.newClientName}
          newClientEmail={form.newClientEmail}
          options={firmClients}
          canAddClient={canAddClient}
          invalid={isMissing("Client")}
          onClientId={(v) => set("clientId", v)}
          onNewClientName={(v) => set("newClientName", v)}
          onNewClientEmail={(v) => set("newClientEmail", v)}
          onToggleNew={() => set("isNewClient", !form.isNewClient)}
        />
        {keepsLegacyClient && (
          <div data-testid="legacy-client-note" style={{ marginTop: -6, marginBottom: 12, fontSize: 12, color: "var(--color-text-muted)", display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <span>
              Saved as <strong style={{ color: "var(--color-text-primary)" }}>{legacyClientName}</strong>, not linked to your client list. Saving keeps this name.
            </span>
            {legacyMatch ? (
              <button type="button" onClick={() => set("clientId", legacyMatch.id)} style={{ background: "none", border: "none", padding: 0, color: "#6FDC95", cursor: "pointer", fontSize: 12 }}>
                Link to {legacyMatch.label}
              </button>
            ) : canAddClient ? (
              <button
                type="button"
                onClick={() => setForm((f) => (f ? { ...f, isNewClient: true, newClientName: legacyClientName ?? "" } : f))}
                style={{ background: "none", border: "none", padding: 0, color: "#6FDC95", cursor: "pointer", fontSize: 12 }}
              >
                Add to client list
              </button>
            ) : null}
          </div>
        )}
        <Field label="Category" required>
          {isLoadingCategories ? (
            <div style={{ ...inputStyle(false), color: "var(--color-text-muted)" }}>Loading…</div>
          ) : (
            <select value={form.categoryId} onChange={(e) => set("categoryId", e.target.value)} style={inputStyle(isMissing("Category"))}>
              <option value="">Select category…</option>
              {visibleCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {!c.isActive ? " (Inactive)" : ""}
                </option>
              ))}
            </select>
          )}
          {allCategories.some((c) => c.id === form.categoryId && !c.isActive) && (
            <span style={{ fontSize: "var(--text-xs)", color: "var(--color-warning)" }}>
              This category is inactive. You may keep it or choose an active one.
            </span>
          )}
        </Field>
      </div>
    </div>
  );

  // ── sections ──────────────────────────────────────────────────────────────
  const statusHelp = (
    <p style={{ margin: 0, fontSize: "var(--text-xs)", color: "var(--color-text-muted)", lineHeight: 1.5 }}>
      {isCancelled
        ? "This project is cancelled. A cancelled project cannot be reopened."
        : project.status === "completed" && form.status === "completed"
        ? "A completed project is read-only. Choose Active to reopen it; it then counts as a live project again."
        : project.status !== "completed" && form.status === "completed"
        ? "Its tasks, meetings and site visits become read-only. You can reopen it later."
        : onHold
        ? "On hold pauses the project with the reason on record. Cancelling is done from the Danger zone below."
        : "Cancelling is done from the Danger zone below, which asks for the reason."}
    </p>
  );

  const sectionBody: Record<SectionId, React.ReactNode> = {
    timeline: <TimelineSiteFields values={form} onChange={(k, v) => set(k, v)} />,
    team: (
      <TeamAllocation
        teamLeadId={form.teamLeadId}
        staffIds={form.staffIds}
        onTeamLead={(v) => setForm((f) => (f ? { ...f, teamLeadId: v, staffIds: f.staffIds.filter((x) => x !== v) } : f))}
        onToggleStaff={(id) =>
          setForm((f) => (f ? { ...f, staffIds: f.staffIds.includes(id) ? f.staffIds.filter((x) => x !== id) : [...f.staffIds, id] } : f))
        }
        leadOptions={leadOptions}
        memberOptions={memberOptions}
        workload={workload}
        leadLocked={false}
        isLoading={isLoadingStaff}
        isError={isErrorStaff}
        leadMissing={isMissing("Team lead")}
      />
    ),
    contractors: contractorsReady ? (
      <ContractorsEditor contractors={form.contractors} onChange={(c) => set("contractors", c)} />
    ) : (
      <div style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>Loading contractors…</div>
    ),
    status: (
      <StatusEditor
        status={form.status}
        options={isCancelled ? [{ value: "cancelled", label: "Cancelled" }] : EDIT_STATUS_OPTIONS}
        onStatus={(v) => set("status", v)}
        hold={form}
        onHoldChange={(k, v) => set(k, v)}
        help={statusHelp}
        locked={isCancelled}
      />
    ),
    fees: (
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
          <Field label="Project value (₹)">
            <input
              type="number"
              min={0}
              value={form.projectValue}
              onChange={(e) => set("projectValue", e.target.value)}
              placeholder="e.g., 8500000"
              style={inputStyle(false)}
            />
          </Field>
          <Field label="Agreed fee (₹)">
            <input
              type="number"
              min={0}
              value={form.feeAgreed}
              onChange={(e) => set("feeAgreed", e.target.value)}
              placeholder="e.g., 680000"
              style={inputStyle(false)}
            />
          </Field>
        </div>
        <Field label="Fee structure">
          <div role="radiogroup" aria-label="Fee structure" style={{ ...segmentWrapStyle, display: "grid", gridTemplateColumns: "repeat(3, 1fr)" }}>
            {FEE_OPTIONS.map((o) => (
              <button
                key={o.value}
                type="button"
                role="radio"
                aria-checked={form.feeStructure === o.value}
                onClick={() => set("feeStructure", o.value)}
                style={{ ...segmentBtnStyle(form.feeStructure === o.value), padding: "10px 8px" }}
              >
                {o.label}
              </button>
            ))}
          </div>
        </Field>
        <span style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)", lineHeight: 1.5 }}>
          If the project has a payment schedule, change the agreed fee in its Payments tab, together with the schedule.
        </span>
      </div>
    ),
    description: (
      <Field label="Description">
        <textarea
          value={form.description}
          onChange={(e) => set("description", e.target.value)}
          placeholder="Brief description of the project…"
          rows={4}
          style={{ ...inputStyle(false), resize: "vertical" }}
        />
      </Field>
    ),
  };

  const editedTag = (
    <span
      style={{
        fontSize: 11,
        fontWeight: 600,
        color: "var(--color-accent)",
        border: "1px solid color-mix(in srgb, var(--color-accent) 45%, transparent)",
        borderRadius: 999,
        padding: "1px 8px",
      }}
    >
      Edited
    </span>
  );

  const sectionsList = (
    <div className="m-stack" style={{ display: "grid", gridTemplateColumns: expanded ? "minmax(0, 1fr) minmax(0, 1fr)" : "minmax(0, 1fr)", gap: 12, alignItems: "start", minWidth: 0 }}>
      {sections.map((id) => (
        <SectionCard
          key={id}
          title={SECTION_TITLE[id]}
          subtitle={sectionSubtitle[id]}
          state={sectionState[id]}
          tag={sectionChanged(id) ? editedTag : undefined}
          open={openSections.has(id)}
          onToggle={() => toggleSection(id)}
          sectionRef={(el) => {
            sectionRefs.current[id] = el;
          }}
        >
          {sectionBody[id]}
        </SectionCard>
      ))}
    </div>
  );

  const summaryColumn = (
    <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 12, alignItems: "start" }}>
      <div style={cardStyle}>
        <div style={cardTitleStyle}>Live summary</div>
        <div style={{ fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--color-text-primary)", marginTop: 12, overflowWrap: "anywhere" }}>
          {form.name.trim() || "Untitled project"}
        </div>
        <div style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)", marginTop: 2 }}>
          {(form.isNewClient ? form.newClientName.trim() : selectedClient?.name) || "No client"}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 14 }}>
          <SummaryRow
            label="Timeline"
            value={
              form.startDate || form.expectedEndDate
                ? `${form.startDate ? fmtDay(form.startDate) : "?"} → ${form.expectedEndDate ? fmtDay(form.expectedEndDate) : "?"}`
                : "Not set"
            }
          />
          <SummaryRow label="Team" value={`${selectedLead ? selectedLead.name.split(" ")[0] : "No lead"} + ${form.staffIds.length}`} />
          <SummaryRow label="Site" value={form.location.trim() || "Not set"} />
          <SummaryRow label="Status" value={STATUS_LABEL[form.status] ?? form.status} />
        </div>
      </div>

      <div style={cardStyle}>
        <div style={cardTitleStyle}>
          Changes · {editedSections.length + (essentialsChanged ? 1 : 0)}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 10 }}>
          {sections.map((id) => {
            const edited = sectionChanged(id);
            return (
              <button
                key={id}
                type="button"
                onClick={() => jumpToSection(id)}
                style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 0", background: "transparent", border: "none", cursor: "pointer", textAlign: "left" }}
              >
                <StateIcon state={sectionState[id]} size={22} />
                <span style={{ flex: 1, fontSize: "var(--text-sm)", color: "var(--color-text-primary)" }}>{SECTION_TITLE[id]}</span>
                <span style={{ fontSize: 11, fontWeight: edited ? 600 : 400, color: edited ? "var(--color-accent)" : "var(--color-text-muted)" }}>
                  {edited ? "Edited" : "Unchanged"}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  // ── danger zone ───────────────────────────────────────────────────────────
  const dangerZone = (canCancel || canDelete) && (
    <div
      style={{
        borderRadius: 14,
        border: "1px solid rgba(255, 107, 94, 0.22)",
        background: "rgba(255, 107, 94, 0.03)",
        padding: 16,
        display: "flex",
        flexDirection: "column",
        gap: 14,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <AlertTriangle size={15} color="#FF9A8F" />
        <span style={{ fontSize: 11, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.08em", color: "#FF9A8F" }}>
          Danger Zone
        </span>
      </div>
      <p style={{ fontSize: 12, color: "var(--color-text-muted)", margin: 0, lineHeight: 1.5 }}>
        Careful: These actions alter project availability or permanently remove records.
      </p>

      {canCancel && (
        <div style={dangerRowStyle}>
          <div>
            <div style={dangerTitleStyle}>Cancel Project</div>
            <div style={dangerTextStyle}>
              {isCancelled ? "This project is currently marked as cancelled." : "Halt operations and mark as cancelled while preserving full history."}
            </div>
          </div>
          {!isCancelled ? (
            <button
              type="button"
              onClick={() => setIsCancelModalOpen(true)}
              style={{ ...dangerBtnStyle, background: "rgba(255, 107, 94, 0.1)", border: "1px solid rgba(255, 107, 94, 0.3)", color: "#FF9A8F" }}
            >
              <Ban size={13} /> Cancel Project
            </button>
          ) : (
            <span style={{ fontSize: 11, color: "var(--color-text-muted)", fontStyle: "italic" }}>Already cancelled</span>
          )}
        </div>
      )}

      {canDelete && (
        <div style={dangerRowStyle}>
          <div>
            <div style={dangerTitleStyle}>Delete Project</div>
            <div style={dangerTextStyle}>Permanently remove project. Protected and blocked if historical records exist.</div>
          </div>
          <button
            type="button"
            onClick={() => setIsDeleteModalOpen(true)}
            style={{ ...dangerBtnStyle, background: "rgba(255, 75, 75, 0.12)", border: "1px solid rgba(255, 75, 75, 0.35)", color: "#FF6B6B" }}
          >
            <Trash2 size={13} /> Delete Project
          </button>
        </div>
      )}
    </div>
  );

  // ── footer ────────────────────────────────────────────────────────────────
  const editedCount = editedSections.length + (essentialsChanged ? 1 : 0);
  const footer = (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <RequiredStatus
        missing={missing}
        okText={editedCount ? `${editedCount} ${editedCount === 1 ? "part" : "parts"} edited` : "No changes yet"}
      />
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" onClick={onClose} style={footerGhostStyle} disabled={isSaving}>
          Cancel
        </button>
        <button
          type="button"
          onClick={handleSubmit}
          disabled={isSaveDisabled}
          style={{
            ...primaryBtnStyle,
            flex: 1,
            justifyContent: "center",
            padding: "12px 18px",
            fontWeight: 600,
            ...(isSaveDisabled ? { opacity: 0.6, cursor: "not-allowed" } : {}),
          }}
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
  );

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Edit project"
      titleAdornment={
        project.code ? (
          <span
            title="Project number"
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 11,
              color: "var(--color-text-secondary)",
              border: "1px solid var(--color-border)",
              borderRadius: 6,
              padding: "2px 7px",
              whiteSpace: "nowrap",
            }}
          >
            {project.code}
          </span>
        ) : undefined
      }
      header={header}
      footer={footer}
      width={expanded ? 980 : 480}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 14, paddingBottom: 24 }}>
        {error && (
          <div
            role="alert"
            style={{
              ...noticeStyle,
              background: "var(--color-destructive-muted)",
              borderColor: "var(--color-destructive)",
              color: "var(--color-destructive)",
            }}
          >
            {error}
          </div>
        )}

        {expanded ? (
          <>
            {sectionsList}
            {summaryColumn}
            {dangerZone}
          </>
        ) : (
          <>
            {sectionsList}
            {dangerZone}
          </>
        )}
      </div>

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

const dangerRowStyle: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  paddingTop: 12,
  borderTop: "1px solid var(--color-border)",
  gap: 12,
  flexWrap: "wrap",
};

const dangerTitleStyle: React.CSSProperties = { fontSize: 13, fontWeight: 500, color: "var(--color-text-primary)" };

const dangerTextStyle: React.CSSProperties = {
  fontSize: 11,
  color: "var(--color-text-muted)",
  marginTop: 2,
  maxWidth: 340,
  lineHeight: 1.4,
};

const dangerBtnStyle: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 500,
  padding: "6px 14px",
  borderRadius: 6,
  cursor: "pointer",
  display: "flex",
  alignItems: "center",
  gap: 6,
  whiteSpace: "nowrap",
};
