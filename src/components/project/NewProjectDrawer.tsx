"use client";
/**
 * NewProjectDrawer — "New project" side panel.
 *
 * Two modes (Quick create / Complete setup) and two sizes (narrow drawer / expanded). The essentials (name, client,
 * category, template) are pinned at the top; Complete setup adds four accordion sections (Timeline & site, Team
 * allocation, Contractors & consultants, Project status), and when expanded a Live summary + Setup progress column.
 * The footer always shows the required fields still missing, Save as draft, Cancel and the create button.
 * Every project is instantiated from a template (first stage -> in_progress) by POST /api/v1/projects/instantiate.
 */

import { isAtLimit, limitMessage } from "@/lib/project-usage";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter, useParams } from "next/navigation";
import { format } from "date-fns";
import { Check, ChevronDown, ChevronRight, Maximize2, Minimize2, X } from "lucide-react";
import { Drawer } from "../shared/Drawer";
import { toast } from "../../lib/store/toast.store";
import { useAuthStore } from "../../lib/store/auth.store";
import { useFirmStore } from "../../lib/store/firm.store";
import { useStaff } from "../../hooks/useStaff";
import {
  useInstantiateProject,
  useCreateClient,
  useProjectSetupContext,
  useSaveProjectDraft,
  useDeleteProjectDraft,
  useClientOptions,
} from "@/hooks/useProjects";
import { useCategories } from "@/hooks/useCategories";
import { useTemplates } from "@/hooks/useTemplates";
import {
  CONTRACTOR_DISCIPLINES,
  HOLD_REASONS,
  MAX_CONTRACTORS,
  disciplineLabel,
  durationMonths,
  workloadBand,
  type WorkloadBand,
} from "@/lib/project-setup";

interface Props {
  open: boolean;
  onClose: () => void;
  /** A won lead that becomes this project: the form starts filled in, its client is fixed, and the saved draft is left alone. */
  lead?: { id: string; clientId: string; name: string; location: string };
}

interface StaffOption {
  id: string;
  name: string;
  role?: string;
  status?: string;
  designation?: string;
}

const errMsg = (err: unknown, fallback: string) =>
  err instanceof Error && err.message ? err.message : fallback;

type Mode = "quick" | "complete";
type SectionId = "timeline" | "team" | "contractors" | "status";
type SectionState = "not_started" | "in_progress" | "completed";

interface FormState {
  name: string;
  clientId: string;
  isNewClient: boolean;
  newClientName: string;
  newClientEmail: string;
  categoryId: string;
  templateId: string;
  startDate: string;
  expectedEndDate: string;
  location: string;
  mapsLink: string;
  plotArea: string;
  builtUpArea: string;
  floors: string;
  teamLeadId: string;
  staffIds: string[];
  contractors: { name: string; discipline: string }[];
  status: "active" | "on_hold";
  statusReason: string;
  statusEffectiveDate: string;
  expectedResumeDate: string;
  statusNote: string;
}

const EMPTY_FORM: FormState = {
  name: "",
  clientId: "",
  isNewClient: false,
  newClientName: "",
  newClientEmail: "",
  categoryId: "",
  templateId: "",
  startDate: "",
  expectedEndDate: "",
  location: "",
  mapsLink: "",
  plotArea: "",
  builtUpArea: "",
  floors: "",
  teamLeadId: "",
  staffIds: [],
  contractors: [],
  status: "active",
  statusReason: "",
  statusEffectiveDate: "",
  expectedResumeDate: "",
  statusNote: "",
};

const VIEW_KEY = "archos.newProject.view";

function readViewPref(): { mode?: unknown; expanded?: unknown } {
  try {
    if (typeof window === "undefined") return {};
    const v = JSON.parse(window.localStorage.getItem(VIEW_KEY) || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

const SECTIONS: { id: SectionId; title: string; progressLabel: string }[] = [
  { id: "timeline", title: "Timeline & site", progressLabel: "Timeline & site" },
  { id: "team", title: "Team allocation", progressLabel: "Team allocation" },
  { id: "contractors", title: "Contractors & consultants", progressLabel: "Contractors" },
  { id: "status", title: "Project status", progressLabel: "Project status" },
];

const STATE_LABEL: Record<SectionState, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  completed: "Completed",
};

const STATE_COLOR: Record<SectionState, string> = {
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

const fmtDay = (d: string) => {
  const date = new Date(d);
  return Number.isNaN(date.getTime()) ? d : format(date, "d MMM yyyy");
};

/** Restore a saved draft onto the empty form, keeping only known keys with the right types. */
function formFromDraft(data: Record<string, unknown> | null | undefined): FormState {
  const out: FormState = { ...EMPTY_FORM, staffIds: [], contractors: [] };
  if (!data || typeof data !== "object") return out;
  const target = out as unknown as Record<string, unknown>;
  for (const key of Object.keys(EMPTY_FORM) as (keyof FormState)[]) {
    const v = data[key];
    const base = EMPTY_FORM[key];
    if (Array.isArray(base) ? Array.isArray(v) : typeof base === typeof v) target[key] = v;
  }
  out.staffIds = out.staffIds.filter((x) => typeof x === "string");
  out.contractors = out.contractors.filter(
    (c) => c && typeof c.name === "string" && typeof c.discipline === "string"
  );
  if (out.status !== "on_hold") out.status = "active";
  return out;
}

const WIDE_QUERY = "(min-width: 960px)";
function subscribeWide(onChange: () => void) {
  const mq = window.matchMedia(WIDE_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}
/** True when the viewport has room for the expanded (two-column) layout. */
function useIsWideViewport() {
  return useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE_QUERY).matches, () => true);
}

export function NewProjectDrawer({ open, onClose, lead }: Props) {
  const router = useRouter();
  const params = useParams<{ firmSlug: string }>();
  const firmSlug = params?.firmSlug ?? "demo";

  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const firmId = firm?.id || "";
  const clients = useFirmStore((s) => s.clients);
  const { data: staffUsers = [], isLoading: isLoadingStaff, isError: isErrorStaff } = useStaff(firmId);

  const instantiateProjectMut = useInstantiateProject(firmId);
  const createClientMut = useCreateClient(firmId);
  const saveDraftMut = useSaveProjectDraft(firmId);
  const deleteDraftMut = useDeleteProjectDraft(firmId);
  const { data: setupCtx } = useProjectSetupContext(firmId, open);
  const { data: clientOptions = [] } = useClientOptions(firmId, open);
  const { data: categories = [], isLoading: isLoadingCategories } = useCategories(firmId);
  const {
    data: templates = [],
    isLoading: isLoadingTemplates,
    isError: isErrorTemplates,
    refetch: refetchTemplates,
  } = useTemplates(firmId);

  const isLeadCreator = user?.role === "team_lead";
  const wideViewport = useIsWideViewport();

  // ── view (mode + size), remembered per browser ────────────────────────────
  const [mode, setMode] = useState<Mode>(() => (readViewPref().mode === "complete" ? "complete" : "quick"));
  const [expandedPref, setExpandedPref] = useState<boolean>(() => readViewPref().expanded === true);
  useEffect(() => {
    try {
      localStorage.setItem(VIEW_KEY, JSON.stringify({ mode, expanded: expandedPref }));
    } catch {
      /* ignore */
    }
  }, [mode, expandedPref]);
  const expanded = expandedPref && wideViewport;

  // ── form ──────────────────────────────────────────────────────────────────
  const [rawForm, setForm] = useState<FormState>(() => (lead ? { ...EMPTY_FORM, name: lead.name, clientId: lead.clientId, location: lead.location } : EMPTY_FORM));
  const [dirty, setDirty] = useState(false);
  const set = useCallback(<K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setDirty(true);
  }, []);
  const toggleStaff = useCallback((id: string) => {
    setForm((f) => ({
      ...f,
      staffIds: f.staffIds.includes(id) ? f.staffIds.filter((x) => x !== id) : [...f.staffIds, id],
    }));
    setDirty(true);
  }, []);
  const [openSection, setOpenSection] = useState<SectionId | null>(null);
  const [error, setError] = useState("");
  const [showMissing, setShowMissing] = useState(false);
  const [draftNotice, setDraftNotice] = useState<string | null>(null);
  const [draftChecked, setDraftChecked] = useState(!!lead);
  const sectionRefs = useRef<Partial<Record<SectionId, HTMLDivElement | null>>>({});

  // Clients from the database, plus any added in this session that the list has not refetched yet.
  const firmClients = useMemo(() => {
    const byId = new Map<string, { id: string; name: string }>();
    for (const c of clientOptions) byId.set(c.id, { id: c.id, name: c.company ? `${c.name} (${c.company})` : c.name });
    for (const c of clients) if (c.firmId === firmId && !byId.has(c.id)) byId.set(c.id, { id: c.id, name: c.name });
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [clientOptions, clients, firmId]);
  const canAddClient = user?.role === "admin"; // the API lets only Admin create clients
  const activeTemplates = useMemo(() => templates.filter((t) => !t.isArchived), [templates]);
  const activeStaff = useMemo(
    () => (staffUsers as StaffOption[]).filter((u) => u.status === "active"),
    [staffUsers]
  );
  const leadOptions = useMemo<StaffOption[]>(() => {
    const leads = activeStaff.filter((u) => u.role === "team_lead");
    // A Team Lead always leads the projects they create (the server enforces it).
    if (isLeadCreator && user && !leads.some((u) => u.id === user.id)) {
      return [{ id: user.id, name: user.name, role: "team_lead" }, ...leads];
    }
    return leads;
  }, [activeStaff, isLeadCreator, user]);

  // Defaults (derived, not stored): first category, the default (or first) template, and the creator as lead
  // for a Team Lead.
  const form = useMemo<FormState>(() => {
    const defTemplate = activeTemplates.find((t) => t.isDefault) ?? activeTemplates[0];
    return {
      ...rawForm,
      categoryId: rawForm.categoryId || categories[0]?.id || "",
      templateId: rawForm.templateId || defTemplate?.id || "",
      teamLeadId: isLeadCreator && user ? user.id : rawForm.teamLeadId,
    };
  }, [rawForm, categories, activeTemplates, isLeadCreator, user]);

  const memberOptions = useMemo(
    () => activeStaff.filter((u) => u.role === "staff" && u.id !== form.teamLeadId),
    [activeStaff, form.teamLeadId]
  );

  // Restore the saved draft once per mount, only onto an untouched form (state adjusted during render).
  if (open && setupCtx && !draftChecked) {
    setDraftChecked(true);
    if (setupCtx.draft && !dirty) {
      setForm(formFromDraft(setupCtx.draft.data));
      setDraftNotice(`Draft from ${format(new Date(setupCtx.draft.updatedAt), "d MMM, h:mm a")} restored`);
    }
  }

  const selectedTemplate = activeTemplates.find((t) => t.id === form.templateId);
  const selectedClient = firmClients.find((c) => c.id === form.clientId);
  const selectedLead = leadOptions.find((u) => u.id === form.teamLeadId);
  const workload = setupCtx?.workload ?? {};
  const atLimit = !!setupCtx && isAtLimit(setupCtx.usage);

  // ── required fields ───────────────────────────────────────────────────────
  const missing = useMemo(() => {
    const m: string[] = [];
    if (!form.name.trim()) m.push("Name");
    if (form.isNewClient ? !form.newClientName.trim() : !form.clientId) m.push("Client");
    if (!form.categoryId) m.push("Category");
    if (!form.templateId) m.push("Template");
    if (!form.teamLeadId) m.push("Team lead");
    return m;
  }, [form]);
  const requiredTotal = 5;

  // ── section states ────────────────────────────────────────────────────────
  const sectionState = useMemo<Record<SectionId, SectionState>>(() => {
    const timelineFields = [
      form.startDate,
      form.expectedEndDate,
      form.location,
      form.mapsLink,
      form.plotArea,
      form.builtUpArea,
      form.floors,
    ];
    const timeline: SectionState =
      form.startDate && form.expectedEndDate && form.location.trim()
        ? "completed"
        : timelineFields.some((v) => v.trim())
        ? "in_progress"
        : "not_started";
    const team: SectionState = form.teamLeadId
      ? "completed"
      : form.staffIds.length > 0
      ? "in_progress"
      : "not_started";
    const contractors: SectionState = form.contractors.length > 0 ? "completed" : "not_started";
    const status: SectionState =
      form.status === "active" ? "completed" : form.statusReason ? "completed" : "in_progress";
    return { timeline, team, contractors, status };
  }, [form]);
  const sectionsDone = SECTIONS.filter((s) => sectionState[s.id] === "completed").length;

  const progressPct =
    mode === "complete"
      ? ((requiredTotal - missing.length + sectionsDone) / (requiredTotal + SECTIONS.length)) * 100
      : ((requiredTotal - missing.length) / requiredTotal) * 100;

  const months = durationMonths(form.startDate, form.expectedEndDate);

  // ── actions ───────────────────────────────────────────────────────────────
  const toggleSection = (id: SectionId) => setOpenSection((cur) => (cur === id ? null : id));
  const jumpToSection = (id: SectionId) => {
    if (mode !== "complete") setMode("complete");
    setOpenSection(id);
    requestAnimationFrame(() =>
      sectionRefs.current[id]?.scrollIntoView({ behavior: "smooth", block: "nearest" })
    );
  };

  const resetForm = () => {
    setForm({ ...EMPTY_FORM, staffIds: [], contractors: [] });
    setDirty(false);
    setOpenSection(null);
    setError("");
    setShowMissing(false);
    setDraftNotice(null);
  };

  const discardDraft = async () => {
    try {
      await deleteDraftMut.mutateAsync();
    } catch {
      /* the draft may already be gone */
    }
    resetForm();
    toast("Draft discarded", "success");
  };

  const handleSaveDraft = async () => {
    setError("");
    try {
      await saveDraftMut.mutateAsync({ ...form } as unknown as Record<string, unknown>);
      toast("Draft saved. It will be here next time you open New project.", "success");
      setDirty(false);
      onClose();
    } catch (err) {
      setError(errMsg(err, "Could not save the draft"));
    }
  };

  const handleSubmit = async () => {
    if (!firm || !user) return;
    setError("");
    if (missing.length > 0) {
      setShowMissing(true);
      if (missing.includes("Team lead") && mode === "complete") jumpToSection("team");
      setError(`Fill in the required fields: ${missing.join(", ")}.`);
      return;
    }
    if (!selectedTemplate) return setError("Select a project template.");
    if (selectedTemplate.stages.length === 0) {
      return setError("This template has no stages. Add stages to it in Settings, or pick another template.");
    }
    if (form.status === "on_hold" && !form.statusReason) {
      jumpToSection("status");
      return setError("Choose a reason for putting the project on hold.");
    }
    if (form.startDate && form.expectedEndDate && form.expectedEndDate < form.startDate) {
      jumpToSection("timeline");
      return setError("Expected completion cannot be before the start date.");
    }

    try {
      let finalClientId = form.clientId;
      let finalClientName = selectedClient?.name ?? "Client";

      if (form.isNewClient) {
        const newClientRecord = await createClientMut.mutateAsync({
          name: form.newClientName.trim(),
          email: form.newClientEmail.trim(),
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
        // A retry after a later failure must not create the client twice.
        setForm((f) => ({ ...f, isNewClient: false, clientId: newClientRecord.id }));
      }

      const onHold = form.status === "on_hold";
      const project = await instantiateProjectMut.mutateAsync({
        templateId: form.templateId,
        categoryId: form.categoryId,
        name: form.name.trim(),
        clientId: finalClientId,
        clientName: finalClientName,
        teamLeadId: form.teamLeadId,
        staffIds: form.staffIds,
        location: form.location.trim(),
        description: "",
        plotArea: form.plotArea.trim() || undefined,
        projectArea: form.builtUpArea.trim() || undefined,
        mapsLink: form.mapsLink.trim() || undefined,
        floors: form.floors.trim() || undefined,
        startDate: form.startDate ? new Date(form.startDate).toISOString() : undefined,
        expectedEndDate: form.expectedEndDate ? new Date(form.expectedEndDate).toISOString() : undefined,
        contractors: form.contractors,
        leadId: lead?.id,
        status: form.status,
        statusReason: onHold ? form.statusReason : undefined,
        statusEffectiveDate: onHold && form.statusEffectiveDate ? form.statusEffectiveDate : undefined,
        expectedResumeDate: onHold && form.expectedResumeDate ? form.expectedResumeDate : undefined,
        statusNote: onHold ? form.statusNote.trim() || undefined : undefined,
      });

      if (setupCtx?.draft && !lead) deleteDraftMut.mutate();
      toast(`Project ${project.code ? `${project.code} ` : ""}"${form.name.trim()}" created`, "success");
      resetForm();
      onClose();
      window.location.assign(`/${firmSlug}/projects/${project.id}`);
    } catch (err) {
      const message = errMsg(err, "Failed to create project");
      setError(message);
      // The template may have been archived/edited since the list was loaded: refresh and clear the selection.
      if (/template/i.test(message)) {
        setForm((f) => ({ ...f, templateId: "" }));
        refetchTemplates();
      }
    }
  };

  const busy = instantiateProjectMut.isPending || createClientMut.isPending;
  const width = expanded ? 1080 : 480;

  // No usable template exists: a project cannot be created. Show an explanation instead of the form.
  if (!isLoadingTemplates && !isErrorTemplates && activeTemplates.length === 0) {
    return (
      <Drawer open={open} onClose={onClose} title="New project" width={480}>
        <div role="status" style={{ display: "flex", flexDirection: "column", gap: 14, padding: "8px 0" }}>
          <h3 style={{ margin: 0, fontSize: "var(--text-md)", fontWeight: 600, color: "var(--color-text-primary)" }}>
            Create a project template first
          </h3>
          <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--color-text-muted)", lineHeight: 1.5 }}>
            Every project is created from a project template, which defines its stages and tasks. Your firm
            doesn&apos;t have an active template yet, so a project can&apos;t be created.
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

  const isMissing = (label: string) => showMissing && missing.includes(label);

  // ── pinned header: mode tabs, size toggle, progress bar, essentials ───────
  const header = (
    <div style={{ display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, paddingBottom: 12 }}>
        <div role="tablist" aria-label="Setup mode" style={segmentWrapStyle}>
          {(["quick", "complete"] as Mode[]).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              style={segmentBtnStyle(mode === m)}
            >
              {m === "quick" ? "Quick create" : "Complete setup"}
            </button>
          ))}
        </div>
        {wideViewport && (
          <button
            type="button"
            onClick={() => setExpandedPref((v) => !v)}
            style={{ ...ghostBtnStyle, display: "flex", alignItems: "center", gap: 8, padding: "9px 14px", color: "var(--color-text-primary)" }}
          >
            {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            {expanded ? "Collapse" : "Expand"}
          </button>
        )}
      </div>

      {/* progress bar, edge to edge */}
      <div
        role="progressbar"
        aria-label="Setup progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progressPct)}
        style={{ margin: "0 -20px", height: 3, background: "var(--color-border)" }}
      >
        <div
          style={{
            height: "100%",
            width: `${progressPct}%`,
            background: "var(--color-accent)",
            transition: "width var(--duration-base, 200ms) ease",
          }}
        />
      </div>

      <div
        className="m-stack"
        style={{
          display: "grid",
          gridTemplateColumns: expanded ? "1.4fr 1fr 1fr 1.2fr" : "1fr 1fr",
          gap: expanded ? 12 : "12px 12px",
          padding: "18px 0 18px",
        }}
      >
        <div style={{ gridColumn: expanded ? "auto" : "1 / -1" }}>
          <Field label="Project name" required>
            <input
              type="text"
              value={form.name}
              onChange={(e) => set("name", e.target.value)}
              placeholder="e.g., Meera Nair Residence — Kunnamangalam"
              style={inputStyle(isMissing("Name"))}
            />
          </Field>
        </div>

        <div style={{ gridColumn: expanded ? "auto" : "1 / -1", display: "flex", flexDirection: "column", gap: 8 }}>
          <Field label="Client" required>
            {form.isNewClient ? (
              <input
                type="text"
                value={form.newClientName}
                onChange={(e) => set("newClientName", e.target.value)}
                placeholder="New client name"
                style={inputStyle(isMissing("Client"))}
              />
            ) : (
              <select
                value={form.clientId}
                disabled={!!lead}
                onChange={(e) => set("clientId", e.target.value)}
                style={inputStyle(isMissing("Client"))}
              >
                <option value="">Select client…</option>
                {firmClients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {form.isNewClient && (
            <input
              type="email"
              value={form.newClientEmail}
              onChange={(e) => set("newClientEmail", e.target.value)}
              placeholder="Client email (optional)"
              style={inputStyle(false)}
            />
          )}
          {canAddClient && !lead && (
            <button type="button" onClick={() => set("isNewClient", !form.isNewClient)} style={linkBtnStyle}>
              {form.isNewClient ? "Select existing client" : "+ Add new client"}
            </button>
          )}
        </div>

        <Field label="Category" required>
          {isLoadingCategories ? (
            <div style={{ ...inputStyle(false), color: "var(--color-text-muted)" }}>Loading…</div>
          ) : categories.length === 0 ? (
            <div style={{ ...inputStyle(true), fontSize: "var(--text-xs)", color: "var(--color-destructive)" }}>
              No active categories.{" "}
              {user?.role === "admin" ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    router.push(`/${firmSlug}/settings?section=project-categories`);
                  }}
                  style={linkBtnStyle}
                >
                  Configure →
                </button>
              ) : (
                "Ask an admin to add one."
              )}
            </div>
          ) : (
            <select
              value={form.categoryId}
              onChange={(e) => set("categoryId", e.target.value)}
              style={inputStyle(isMissing("Category"))}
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
            <div style={{ ...inputStyle(false), color: "var(--color-text-muted)" }}>Loading…</div>
          ) : isErrorTemplates ? (
            <div
              style={{
                ...inputStyle(true),
                fontSize: "var(--text-xs)",
                color: "var(--color-destructive)",
                display: "flex",
                justifyContent: "space-between",
              }}
            >
              <span>Failed to load</span>
              <button type="button" onClick={() => refetchTemplates()} style={linkBtnStyle}>
                Retry
              </button>
            </div>
          ) : (
            <select
              value={form.templateId}
              onChange={(e) => set("templateId", e.target.value)}
              style={inputStyle(isMissing("Template"))}
              title={
                selectedTemplate
                  ? `${selectedTemplate.stages.length} stages · ${
                      selectedTemplate.stages.filter((s) => s.isClientApprovalRequired).length
                    } client approval gates`
                  : undefined
              }
            >
              <option value="">Select template…</option>
              {activeTemplates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
    </div>
  );

  // ── sections ──────────────────────────────────────────────────────────────
  const sectionSubtitle: Record<SectionId, string> = {
    timeline: "Dates, site and areas",
    team: "Lead and members",
    contractors: form.contractors.length ? `${form.contractors.length} added · Optional` : "Optional",
    status: form.status === "on_hold" ? "On hold" : "Active",
  };

  const sectionBody: Record<SectionId, React.ReactNode> = {
    timeline: (
      <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
        <Field label="Start date">
          <input type="date" value={form.startDate} onChange={(e) => set("startDate", e.target.value)} style={inputStyle(false)} />
        </Field>
        <Field label="Expected completion">
          <input
            type="date"
            value={form.expectedEndDate}
            min={form.startDate || undefined}
            onChange={(e) => set("expectedEndDate", e.target.value)}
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
            value={form.location}
            onChange={(e) => set("location", e.target.value)}
            placeholder="e.g., Kunnamangalam, Kozhikode"
            style={inputStyle(false)}
          />
        </Field>
        <Field label="Google Maps link">
          <input
            type="url"
            value={form.mapsLink}
            onChange={(e) => set("mapsLink", e.target.value)}
            placeholder="Paste a pin link"
            style={inputStyle(false)}
          />
        </Field>
        <Field label="Plot area">
          <input type="text" value={form.plotArea} onChange={(e) => set("plotArea", e.target.value)} placeholder="e.g., 10 cents" style={inputStyle(false)} />
        </Field>
        <Field label="Built-up area">
          <input type="text" value={form.builtUpArea} onChange={(e) => set("builtUpArea", e.target.value)} placeholder="e.g., 2400 sq.ft" style={inputStyle(false)} />
        </Field>
        <Field label="Floors">
          <input type="text" value={form.floors} onChange={(e) => set("floors", e.target.value)} placeholder="e.g., 2" maxLength={20} style={inputStyle(false)} />
        </Field>
      </div>
    ),
    team: (
      <TeamAllocation
        form={form}
        set={set}
        toggleStaff={toggleStaff}
        leadOptions={leadOptions}
        memberOptions={memberOptions}
        workload={workload}
        isLeadCreator={isLeadCreator}
        isLoading={isLoadingStaff}
        isError={isErrorStaff}
        leadMissing={isMissing("Team lead")}
      />
    ),
    contractors: <ContractorsEditor contractors={form.contractors} onChange={(c) => set("contractors", c)} />,
    status: <StatusEditor form={form} set={set} />,
  };

  const sectionsList = (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
      {SECTIONS.map((s) => {
        const isOpen = openSection === s.id;
        const st = sectionState[s.id];
        return (
          <div
            key={s.id}
            ref={(el) => {
              sectionRefs.current[s.id] = el;
            }}
            style={{
              border: `1px solid ${isOpen ? "color-mix(in srgb, var(--color-accent) 55%, transparent)" : "var(--color-border)"}`,
              borderRadius: 14,
              background: "var(--color-bg-card)",
              overflow: "hidden",
              transition: "border-color var(--duration-fast)",
            }}
          >
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => toggleSection(s.id)}
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                gap: 12,
                padding: "13px 16px",
                background: "transparent",
                border: "none",
                borderBottom: isOpen ? "1px solid var(--color-border)" : "none",
                cursor: "pointer",
                textAlign: "left",
              }}
            >
              <StateIcon state={st} />
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: "block", fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--color-text-primary)" }}>
                  {s.title}
                </span>
                <span style={{ display: "block", fontSize: "var(--text-xs)", color: "var(--color-text-muted)", marginTop: 2 }}>
                  {sectionSubtitle[s.id]}
                </span>
              </span>
              <span style={{ fontSize: 11, fontWeight: st === "not_started" ? 400 : 600, color: STATE_COLOR[st] }}>
                {STATE_LABEL[st]}
              </span>
              {isOpen ? (
                <ChevronDown size={16} color="var(--color-text-muted)" />
              ) : (
                <ChevronRight size={16} color="var(--color-text-muted)" />
              )}
            </button>
            {isOpen && <div style={{ padding: 16 }}>{sectionBody[s.id]}</div>}
          </div>
        );
      })}
    </div>
  );

  const summaryColumn = (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, position: "sticky", top: 0, alignSelf: "start" }}>
      <div style={cardStyle}>
        <div style={cardTitleStyle}>Live summary</div>
        <div style={{ fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--color-text-primary)", marginTop: 12, overflowWrap: "anywhere" }}>
          {form.name.trim() || "Untitled project"}
        </div>
        <div style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)", marginTop: 2 }}>
          {(form.isNewClient ? form.newClientName.trim() : selectedClient?.name) || "No client yet"}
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
          <SummaryRow
            label="Team"
            value={`${selectedLead ? selectedLead.name.split(" ")[0] : "No lead"} + ${form.staffIds.length}`}
          />
          <SummaryRow label="Site" value={form.location.trim() || "Not set"} />
        </div>
      </div>

      <div style={cardStyle}>
        <div style={cardTitleStyle}>
          Setup progress · {sectionsDone}/{SECTIONS.length}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 10 }}>
          {SECTIONS.map((s) => {
            const st = sectionState[s.id];
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => jumpToSection(s.id)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: "6px 0",
                  background: "transparent",
                  border: "none",
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                <StateIcon state={st} size={22} />
                <span style={{ flex: 1, fontSize: "var(--text-sm)", color: "var(--color-text-primary)" }}>{s.progressLabel}</span>
                <span style={{ fontSize: 11, fontWeight: st === "not_started" ? 400 : 600, color: STATE_COLOR[st] }}>
                  {STATE_LABEL[st]}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  const quickCard = (
    <div style={{ ...cardStyle, maxWidth: expanded ? 560 : undefined }}>
      <div style={{ fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--color-text-primary)" }}>Quick create</div>
      <p style={{ margin: "4px 0 14px", fontSize: "var(--text-xs)", color: "var(--color-text-muted)", lineHeight: 1.5 }}>
        Only the essentials. Timeline, fees, contractors and the rest can be added from the project page any time.
      </p>
      <Field label="Team lead" required>
        <LeadSelect
          value={form.teamLeadId}
          onChange={(v) => set("teamLeadId", v)}
          options={leadOptions}
          disabled={isLeadCreator || isLoadingStaff || isErrorStaff}
          isLoading={isLoadingStaff}
          isError={isErrorStaff}
          invalid={isMissing("Team lead")}
        />
      </Field>
      <button type="button" onClick={() => setMode("complete")} style={{ ...linkBtnStyle, marginTop: 16 }}>
        Need more? Switch to Complete setup →
      </button>
    </div>
  );

  // ── footer ────────────────────────────────────────────────────────────────
  const footer = (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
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
              All required fields set
            </>
          )}
        </span>
        {missing.length > 0 && <span style={{ color: "var(--color-text-muted)", textAlign: "right" }}>{missing.join(" · ")}</span>}
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        {!lead && (
          <button type="button" onClick={handleSaveDraft} disabled={saveDraftMut.isPending || busy} style={footerGhostStyle}>
            {saveDraftMut.isPending ? "Saving…" : "Save as draft"}
          </button>
        )}
        <button type="button" onClick={onClose} style={footerGhostStyle}>
          Cancel
        </button>
        <button
          type="button"
          onClick={handleSubmit}
          disabled={busy || atLimit}
          style={{
            ...primaryBtnStyle,
            flex: 1,
            justifyContent: "center",
            padding: "12px 18px",
            fontWeight: 600,
            ...(busy || atLimit ? { opacity: 0.6, cursor: "not-allowed" } : {}),
          }}
        >
          {busy ? "Creating…" : mode === "quick" ? "Quick create" : "Create project"}
        </button>
      </div>
    </div>
  );

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="New project"
      titleAdornment={
        <span
          title="Project number (assigned when the project is created)"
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
          {setupCtx?.nextCode ?? "ARC-…"}
        </span>
      }
      header={header}
      footer={footer}
      width={width}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {atLimit && (
          <div role="alert" data-testid="project-limit" style={{ ...noticeStyle, borderColor: "var(--color-warning)", color: "var(--color-text-secondary)" }}>
            {limitMessage(setupCtx.usage)}
          </div>
        )}
        {draftNotice && (
          <div style={{ ...noticeStyle, borderColor: "var(--color-border)", color: "var(--color-text-secondary)" }}>
            <span>{draftNotice}</span>
            <button type="button" onClick={discardDraft} style={linkBtnStyle} disabled={deleteDraftMut.isPending}>
              Discard draft
            </button>
          </div>
        )}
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

        {mode === "quick" ? (
          quickCard
        ) : expanded ? (
          <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 320px", gap: 20, alignItems: "start" }}>
            {sectionsList}
            {summaryColumn}
          </div>
        ) : (
          sectionsList
        )}
      </div>
    </Drawer>
  );
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function StateIcon({ state, size = 28 }: { state: SectionState; size?: number }) {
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

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: "var(--text-xs)" }}>
      <span style={{ color: "var(--color-text-muted)" }}>{label}</span>
      <span style={{ color: "var(--color-text-primary)", fontWeight: 600, textAlign: "right", overflowWrap: "anywhere" }}>{value}</span>
    </div>
  );
}

function LeadSelect({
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

function TeamAllocation({
  form,
  set,
  toggleStaff,
  leadOptions,
  memberOptions,
  workload,
  isLeadCreator,
  isLoading,
  isError,
  leadMissing,
}: {
  form: FormState;
  set: <K extends keyof FormState>(key: K, value: FormState[K]) => void;
  toggleStaff: (id: string) => void;
  leadOptions: StaffOption[];
  memberOptions: StaffOption[];
  workload: Record<string, number>;
  isLeadCreator: boolean;
  isLoading: boolean;
  isError: boolean;
  leadMissing: boolean;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <Field label="Team lead" required>
        <LeadSelect
          value={form.teamLeadId}
          onChange={(v) => {
            set("teamLeadId", v);
            if (form.staffIds.includes(v)) set("staffIds", form.staffIds.filter((x) => x !== v));
          }}
          options={leadOptions}
          disabled={isLeadCreator || isLoading || isError}
          isLoading={isLoading}
          isError={isError}
          invalid={leadMissing}
        />
      </Field>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
          <span style={labelStyle}>Team members</span>
          <span style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>{form.staffIds.length} selected</span>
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
              const active = form.staffIds.includes(u.id);
              const count = workload[u.id] ?? 0;
              const band = workloadBand(count);
              return (
                <button
                  key={u.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleStaff(u.id)}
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

function ContractorsEditor({
  contractors,
  onChange,
}: {
  contractors: FormState["contractors"];
  onChange: (c: FormState["contractors"]) => void;
}) {
  const [name, setName] = useState("");
  const [discipline, setDiscipline] = useState<string>(CONTRACTOR_DISCIPLINES[0].value);
  const full = contractors.length >= MAX_CONTRACTORS;
  const add = () => {
    const n = name.trim();
    if (!n || full) return;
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
          placeholder="Name or firm"
          aria-label="Contractor name or firm"
          maxLength={200}
          style={{ ...inputStyle(false), flex: 1 }}
        />
        <select
          value={discipline}
          onChange={(e) => setDiscipline(e.target.value)}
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
          disabled={!name.trim() || full}
          style={{
            ...primaryBtnStyle,
            padding: "0 18px",
            fontWeight: 600,
            ...(!name.trim() || full ? { opacity: 0.55, cursor: "not-allowed" } : {}),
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

function StatusEditor({
  form,
  set,
}: {
  form: FormState;
  set: <K extends keyof FormState>(key: K, value: FormState[K]) => void;
}) {
  const onHold = form.status === "on_hold";
  const options: { value: "active" | "on_hold" | "cancelled"; label: string }[] = [
    { value: "active", label: "Active" },
    { value: "on_hold", label: "On hold" },
    { value: "cancelled", label: "Cancelled" },
  ];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div role="radiogroup" aria-label="Project status" style={{ ...segmentWrapStyle, display: "grid", gridTemplateColumns: "repeat(3, 1fr)" }}>
        {options.map((o) => {
          const disabled = o.value === "cancelled";
          const selected = form.status === o.value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              title={disabled ? "A project is cancelled later, from its project page" : undefined}
              onClick={() => !disabled && set("status", o.value as FormState["status"])}
              style={{
                ...segmentBtnStyle(selected),
                padding: "10px 8px",
                ...(disabled ? { opacity: 0.45, cursor: "not-allowed" } : {}),
              }}
            >
              {o.label}
            </button>
          );
        })}
      </div>
      <p style={{ margin: 0, fontSize: "var(--text-xs)", color: "var(--color-text-muted)", lineHeight: 1.5 }}>
        On hold creates the project already paused, with the reason on record. Cancelling is done later from the
        project page by an admin.
      </p>
      <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, opacity: onHold ? 1 : 0.6 }}>
        <Field label="Reason" required={onHold}>
          <select
            value={form.statusReason}
            onChange={(e) => set("statusReason", e.target.value)}
            disabled={!onHold}
            style={inputStyle(false)}
          >
            <option value="">Select a reason…</option>
            {HOLD_REASONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Effective date">
          <input
            type="date"
            value={form.statusEffectiveDate}
            onChange={(e) => set("statusEffectiveDate", e.target.value)}
            disabled={!onHold}
            style={inputStyle(false)}
          />
        </Field>
        <Field label="Expected resume">
          <input
            type="date"
            value={form.expectedResumeDate}
            min={form.statusEffectiveDate || undefined}
            onChange={(e) => set("expectedResumeDate", e.target.value)}
            disabled={!onHold}
            style={inputStyle(false)}
          />
        </Field>
        <Field label="Note">
          <input
            type="text"
            value={form.statusNote}
            onChange={(e) => set("statusNote", e.target.value)}
            disabled={!onHold}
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

const inputStyle = (invalid: boolean): React.CSSProperties => ({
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

const labelStyle: React.CSSProperties = {
  fontSize: 10,
  fontWeight: 600,
  letterSpacing: "0.08em",
  textTransform: "uppercase",
  color: "var(--color-text-muted)",
};

const primaryBtnStyle: React.CSSProperties = {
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

const ghostBtnStyle: React.CSSProperties = {
  background: "transparent",
  border: "1px solid var(--color-border)",
  color: "var(--color-text-secondary)",
  borderRadius: 8,
  padding: "8px 18px",
  fontSize: "var(--text-sm)",
  cursor: "pointer",
  transition: "all var(--duration-fast)",
};

const footerGhostStyle: React.CSSProperties = {
  ...ghostBtnStyle,
  padding: "12px 16px",
  fontWeight: 600,
  color: "var(--color-text-primary)",
  whiteSpace: "nowrap",
};

const linkBtnStyle: React.CSSProperties = {
  alignSelf: "flex-start",
  background: "none",
  border: "none",
  color: "var(--color-accent)",
  fontSize: "var(--text-xs)",
  cursor: "pointer",
  padding: 0,
};

const segmentWrapStyle: React.CSSProperties = {
  display: "inline-flex",
  gap: 4,
  padding: 4,
  borderRadius: 10,
  border: "1px solid var(--color-border)",
  background: "var(--color-bg-input)",
};

const segmentBtnStyle = (active: boolean): React.CSSProperties => ({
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

const cardStyle: React.CSSProperties = {
  border: "1px solid var(--color-border)",
  borderRadius: 14,
  background: "var(--color-bg-card)",
  padding: 16,
};

const cardTitleStyle: React.CSSProperties = {
  fontSize: "var(--text-sm)",
  fontWeight: 600,
  color: "var(--color-text-primary)",
};

const noticeStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
  fontSize: "var(--text-sm)",
  padding: "10px 12px",
  borderRadius: 8,
  border: "1px solid",
};

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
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
