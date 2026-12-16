"use client";

/**
 * Site reports from the database: what happened on site on a given day. A SEPARATE record from a site visit, optionally linked to one.
 * Roles (enforced by the API; the UI mirrors it): Admin / Team Lead (own projects) manage everything; Staff create reports on their
 * projects and edit or delete only their OWN; Accounts see a count only. SITE_REPORTS flag off = a disabled panel.
 */
import React, { useMemo, useState } from "react";
import { format, parseISO } from "date-fns";
import { ClipboardList, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { toast } from "@/lib/store/toast.store";
import { useProjects } from "@/hooks/useProjects";
import { useEvents, useEventCounts, useSiteReports, useSiteReportMutations, type EventRecord, type SiteReportRecord } from "@/hooks/useEvents";
import { getTodayInTimezone } from "@/lib/timezone";
import { C, Footer, Modal, input, label, useSubmit, type Person } from "./EventDialogs";

const pill = (color: string): React.CSSProperties => ({ display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 9px", borderRadius: 99, fontSize: 11, fontWeight: 600, color, border: `1px solid color-mix(in srgb, ${color} 33%, transparent)`, background: `color-mix(in srgb, ${color} 9%, transparent)` });
const smallBtn = (danger = false): React.CSSProperties => ({ minHeight: 30, padding: "0 12px", borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: "pointer", background: "transparent", color: danger ? C.red : C.text, border: `1px solid ${danger ? "rgba(255,154,143,0.4)" : C.line}` });
const prettyDate = (d: string) => { try { return format(parseISO(d), "EEE d MMM yyyy"); } catch { return d; } };

// ── Dialogs ───────────────────────────────────────────────────────────────────────────────────────────────────────────
export function ReportDialog({ existing, projects, defaultProjectId, visitsFor, fixedVisitId, today, onSubmit, onClose }: {
  existing?: SiteReportRecord; projects?: Person[]; defaultProjectId?: string; visitsFor: (projectId: string) => Array<{ id: string; label: string }>;
  fixedVisitId?: string; today: string; onSubmit: (v: { projectId: string; data: Record<string, unknown> }) => Promise<unknown>; onClose: () => void;
}) {
  const [projectId, setProjectId] = useState(existing?.projectId ?? defaultProjectId ?? projects?.[0]?.id ?? "");
  const [date, setDate] = useState(existing?.date ?? today);
  const [visitId, setVisitId] = useState<string>(existing?.siteVisitId ?? fixedVisitId ?? "");
  const [work, setWork] = useState(existing?.workCompleted ?? "");
  const [issues, setIssues] = useState(existing?.mistakesOrIssues ?? "");
  const [materials, setMaterials] = useState(existing?.materialsReceived ?? "");
  const [weather, setWeather] = useState(existing?.weather ?? "");
  const [workers, setWorkers] = useState(existing?.workersPresent != null ? String(existing.workersPresent) : "");
  const w = workers.trim() === "" ? null : Number(workers);
  const valid = !!projectId && work.trim().length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date) && (w === null || (Number.isInteger(w) && w >= 0));
  const visits = projectId ? visitsFor(projectId) : [];
  const { busy, error, run } = useSubmit(() => onSubmit({
    projectId,
    data: { date, workCompleted: work.trim(), mistakesOrIssues: issues.trim() || null, materialsReceived: materials.trim() || null, weather: weather.trim() || null, workersPresent: w, siteVisitId: visitId || null },
  }), onClose);
  return (
    <Modal title={existing ? "Edit site report" : "Add a site report"} onClose={onClose} busy={busy} wide>
      <form onSubmit={run}>
        <div style={{ display: "grid", gap: 12 }}>
          {!existing && projects && (
            <div><label style={label} htmlFor="sr-project">Project</label>
              <select id="sr-project" style={input} value={projectId} onChange={(e) => { setProjectId(e.target.value); setVisitId(""); }} disabled={busy}>
                {projects.length === 0 && <option value="">No project available</option>}
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select></div>
          )}
          <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div><label style={label} htmlFor="sr-date">Date</label><input id="sr-date" type="date" style={input} value={date} onChange={(e) => setDate(e.target.value)} disabled={busy} /></div>
            <div><label style={label} htmlFor="sr-visit">Linked site visit (optional)</label>
              <select id="sr-visit" style={input} value={visitId} onChange={(e) => setVisitId(e.target.value)} disabled={busy || !!fixedVisitId}>
                <option value="">Not linked to a visit</option>
                {visits.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
              </select></div>
          </div>
          <div><label style={label} htmlFor="sr-work">Work completed</label><textarea id="sr-work" style={{ ...input, minHeight: 72, resize: "vertical" }} value={work} onChange={(e) => setWork(e.target.value)} disabled={busy} autoFocus /></div>
          <div><label style={label} htmlFor="sr-issues">Issues / mistakes found</label><textarea id="sr-issues" style={{ ...input, minHeight: 56, resize: "vertical" }} value={issues} onChange={(e) => setIssues(e.target.value)} disabled={busy} /></div>
          <div><label style={label} htmlFor="sr-mat">Materials received</label><input id="sr-mat" style={input} value={materials} onChange={(e) => setMaterials(e.target.value)} disabled={busy} /></div>
          <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div><label style={label} htmlFor="sr-weather">Weather</label><input id="sr-weather" style={input} value={weather} onChange={(e) => setWeather(e.target.value)} maxLength={200} disabled={busy} /></div>
            <div><label style={label} htmlFor="sr-workers">Workers present</label><input id="sr-workers" type="number" min={0} style={input} value={workers} onChange={(e) => setWorkers(e.target.value)} disabled={busy} /></div>
          </div>
        </div>
        <Footer busy={busy} error={error} onClose={onClose} submitLabel={existing ? "Save report" : "Add report"} disabled={!valid} />
      </form>
    </Modal>
  );
}

function DeleteReportDialog({ report, onSubmit, onClose }: { report: SiteReportRecord; onSubmit: () => Promise<unknown>; onClose: () => void }) {
  const { busy, error, run } = useSubmit(onSubmit, onClose);
  return (
    <Modal title="Delete site report" onClose={onClose} busy={busy}>
      <form onSubmit={run}>
        <div style={{ fontSize: 13, color: C.text }}>The report for {prettyDate(report.date)} will be deleted. A snapshot is kept in the activity log.</div>
        <Footer busy={busy} error={error} onClose={onClose} submitLabel="Delete report" danger />
      </form>
    </Modal>
  );
}

// ── Shared state: dialogs + helpers used by the panel and by the per-visit list ───────────────────────────────────────
function useReportActions(projectId?: string, fixedVisitId?: string) {
  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const firmId = firm?.id ?? "";
  const role = user?.role ?? "";
  const featureOn = !!firm?.enabledFeatures?.includes("SITE_REPORTS");
  const isAccounts = role === "accounts";
  const today = getTodayInTimezone(firm?.timezone || "Asia/Kolkata");
  const projectsQ = useProjects(firmId, { enabled: featureOn && !isAccounts });
  const visitsQ = useEvents("siteVisit", firmId, projectId, featureOn && !isAccounts);
  const m = useSiteReportMutations();
  const projects = useMemo(() => (projectsQ.data ?? []).filter((p) => p.status !== "cancelled"), [projectsQ.data]);
  const canWriteRole = role === "admin" || role === "team_lead" || role === "staff";
  const canCreate = canWriteRole && (projectId ? projects.some((p) => p.id === projectId) : projects.length > 0);
  const visitsFor = (pid: string) => (visitsQ.data ?? []).filter((v: EventRecord) => v.projectId === pid && v.status !== "cancelled").map((v: EventRecord) => ({ id: v.id, label: `${v.purpose ?? "Site visit"} · ${v.date}` }));
  return { firmId, role, featureOn, isAccounts, today, projects, canCreate, visitsFor, m, fixedVisitId, projectId };
}

type RDialog = { type: "add" } | { type: "edit" | "delete"; report: SiteReportRecord } | null;

function ReportRow({ r, visitLabel, onEdit, onDelete }: { r: SiteReportRecord; visitLabel?: string | null; onEdit: () => void; onDelete: () => void }) {
  return (
    <article style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 10, padding: "12px 14px" }} data-testid="report-card">
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: C.text }}>{prettyDate(r.date)} <span style={{ fontWeight: 400, color: C.muted }}>· {r.reportedByName ?? "—"}</span></div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {visitLabel && <span style={pill(C.blue)}>Visit: {visitLabel}</span>}
          {r.mistakesOrIssues && <span style={pill(C.red)}>Issue noted</span>}
        </div>
      </div>
      <div style={{ marginTop: 8, fontSize: 13, color: C.text, whiteSpace: "pre-wrap" }}>{r.workCompleted}</div>
      {r.mistakesOrIssues && <div style={{ marginTop: 6, fontSize: 12, color: C.red, whiteSpace: "pre-wrap" }}>Issue: {r.mistakesOrIssues}</div>}
      <div style={{ marginTop: 6, fontSize: 12, color: C.muted, display: "flex", gap: 12, flexWrap: "wrap" }}>
        {r.weather && <span>{r.weather}</span>}
        {r.workersPresent != null && <span>{r.workersPresent} workers</span>}
        {r.materialsReceived && <span>Materials: {r.materialsReceived}</span>}
      </div>
      {r.canManage && (
        <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
          <button type="button" style={smallBtn()} onClick={onEdit}><Pencil size={11} style={{ verticalAlign: "-1px" }} /> Edit</button>
          <button type="button" style={smallBtn(true)} onClick={onDelete}><Trash2 size={11} style={{ verticalAlign: "-1px" }} /> Delete</button>
        </div>
      )}
    </article>
  );
}

function ReportDialogs({ dialog, setDialog, a }: { dialog: RDialog; setDialog: (d: RDialog) => void; a: ReturnType<typeof useReportActions> }) {
  const close = () => setDialog(null);
  const common = { visitsFor: a.visitsFor, today: a.today, onClose: close };
  return (
    <>
      {dialog?.type === "add" && <ReportDialog {...common} projects={a.projectId ? undefined : a.projects.map((p) => ({ id: p.id, name: p.name }))} defaultProjectId={a.projectId} fixedVisitId={a.fixedVisitId}
        onSubmit={async (v) => { await a.m.create.mutateAsync(v); toast("Site report added", "success"); }} />}
      {dialog?.type === "edit" && <ReportDialog {...common} existing={dialog.report} onSubmit={async (v) => { await a.m.update.mutateAsync({ id: dialog.report.id, data: v.data }); toast("Site report updated", "success"); }} />}
      {dialog?.type === "delete" && <DeleteReportDialog report={dialog.report} onClose={close} onSubmit={async () => { await a.m.remove.mutateAsync(dialog.report.id); toast("Site report deleted", "default"); }} />}
    </>
  );
}

/** Reports linked to ONE visit, shown inside the visit card, with an "Add report for this visit" action. */
export function LinkedReports({ visit }: { visit: EventRecord }) {
  const a = useReportActions(visit.projectId, visit.id);
  const q = useSiteReports(a.firmId, visit.projectId, a.featureOn && !a.isAccounts);
  const [dialog, setDialog] = useState<RDialog>(null);
  if (!a.featureOn || a.isAccounts) return null;
  const mine = (q.data ?? []).filter((r) => r.siteVisitId === visit.id);
  return (
    <div data-testid="linked-reports">
      <div style={{ color: C.muted, marginBottom: 4 }}>Site reports for this visit ({mine.length})</div>
      {q.isError && <div role="alert" style={{ color: C.red }}>Could not load the reports.</div>}
      {mine.length === 0 && !q.isError && <div style={{ color: C.muted }}>No report linked to this visit yet.</div>}
      <div style={{ display: "grid", gap: 8 }}>{mine.map((r) => <ReportRow key={r.id} r={r} onEdit={() => setDialog({ type: "edit", report: r })} onDelete={() => setDialog({ type: "delete", report: r })} />)}</div>
      {a.canCreate && visit.status !== "cancelled" && <button type="button" style={{ ...smallBtn(), marginTop: 8 }} onClick={() => setDialog({ type: "add" })}><Plus size={11} style={{ verticalAlign: "-1px" }} /> Add report for this visit</button>}
      <ReportDialogs dialog={dialog} setDialog={setDialog} a={a} />
    </div>
  );
}

/** All site reports of a project (tab) or of the caller's scope (page). */
export function SiteReportsPanel({ projectId }: { projectId?: string }) {
  const a = useReportActions(projectId);
  const q = useSiteReports(a.firmId, projectId, a.featureOn && !a.isAccounts);
  const countsQ = useEventCounts(a.firmId, projectId, a.featureOn && a.isAccounts);
  const visitsQ = useEvents("siteVisit", a.firmId, projectId, a.featureOn && !a.isAccounts);
  const [dialog, setDialog] = useState<RDialog>(null);
  const [search, setSearch] = useState("");
  const [projectFilter, setProjectFilter] = useState("all");
  const visitLabel = (id: string | null) => { const v = (visitsQ.data ?? []).find((x) => x.id === id); return v ? `${v.purpose ?? "Site visit"} · ${v.date}` : null; };
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (q.data ?? []).filter((r) => (!s || r.workCompleted.toLowerCase().includes(s) || (r.mistakesOrIssues ?? "").toLowerCase().includes(s)) && (projectFilter === "all" || r.projectId === projectFilter));
  }, [q.data, search, projectFilter]);
  const projectName = (id: string) => (a.projects.find((p) => p.id === id)?.name ?? "");

  if (!a.featureOn) {
    return (
      <div className="pw-card" style={{ padding: 28, textAlign: "center", color: C.muted }} data-testid="reports-disabled">
        <ClipboardList size={28} style={{ opacity: 0.5 }} />
        <div style={{ marginTop: 8, color: C.text, fontWeight: 600 }}>Site reports are not enabled for this firm</div>
        <div style={{ fontSize: 12, marginTop: 4 }}>Ask your platform administrator to enable the site reports feature.</div>
      </div>
    );
  }
  if (a.isAccounts) {
    return (
      <div className="pw-card" style={{ padding: 20 }} data-testid="reports-counts-only">
        <div style={{ color: C.text, fontWeight: 600, marginBottom: 4 }}>Site reports</div>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 12 }}>Accounts can see counts only, not report contents.</div>
        {countsQ.isError ? <div role="alert" style={{ color: C.red, fontSize: 13 }}>Could not load the count.</div>
          : <span style={pill(C.green)}><b data-testid="count-reports">{countsQ.data?.siteReports ?? "…"}</b> reports</span>}
      </div>
    );
  }
  if (q.isLoading) return <div className="pw-card" style={{ padding: 24, color: C.muted }} aria-busy="true">Loading site reports…</div>;
  if (q.isError) {
    return (
      <div className="pw-card" style={{ padding: 24 }} role="alert" data-testid="reports-error">
        <div style={{ color: C.red, fontWeight: 600 }}>Could not load site reports</div>
        <div style={{ color: C.muted, fontSize: 12, margin: "6px 0 12px" }}>{q.error instanceof Error ? q.error.message : "Unexpected error"}</div>
        <button type="button" style={smallBtn()} onClick={() => q.refetch()}><RefreshCw size={12} style={{ verticalAlign: "-2px" }} /> Retry</button>
      </div>
    );
  }
  return (
    <div data-testid="reports-panel">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: C.text }}>Site reports <span style={{ color: C.muted, fontWeight: 400, fontSize: 12 }}>{(q.data ?? []).length}</span></div>
        <div className={projectId ? undefined : "m-filters"} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {!projectId && (
            <>
              <input aria-label="Search site reports" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ minHeight: 34, padding: "0 10px", borderRadius: 8, background: "var(--color-bg-input)", color: C.text, border: `1px solid ${C.line}`, fontSize: 12 }} />
              <select aria-label="Report project filter" value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)} style={{ minHeight: 34, padding: "0 8px", borderRadius: 8, background: "var(--color-bg-input)", color: C.text, border: `1px solid ${C.line}`, fontSize: 12 }}>
                <option value="all">All projects</option>
                {a.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </>
          )}
          {a.canCreate && <button type="button" onClick={() => setDialog({ type: "add" })} style={{ minHeight: 34, padding: "0 14px", borderRadius: 8, background: C.green, color: "#0B0B0B", border: 0, fontWeight: 700, fontSize: 13, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6 }}><Plus size={14} /> Add site report</button>}
        </div>
      </div>
      {(q.data ?? []).length === 0 ? (
        <div className="pw-card" style={{ padding: 30, textAlign: "center", color: C.muted }} data-testid="reports-empty">
          <ClipboardList size={28} style={{ opacity: 0.45 }} />
          <div style={{ marginTop: 8, color: C.text, fontWeight: 600 }}>No site reports yet</div>
          <div style={{ fontSize: 12, marginTop: 4 }}>{a.canCreate ? "Add the first report for what happened on site." : "Reports of your projects will appear here."}</div>
        </div>
      ) : rows.length === 0 ? <div style={{ fontSize: 12, color: C.muted }}>No reports match your filters.</div>
        : <div style={{ display: "grid", gap: 8 }}>{rows.map((r) => (
          <div key={r.id}>
            {!projectId && <div style={{ fontSize: 11, color: C.green, margin: "0 0 3px 2px" }}>{projectName(r.projectId)}</div>}
            <ReportRow r={r} visitLabel={visitLabel(r.siteVisitId)} onEdit={() => setDialog({ type: "edit", report: r })} onDelete={() => setDialog({ type: "delete", report: r })} />
          </div>))}</div>}
      <ReportDialogs dialog={dialog} setDialog={setDialog} a={a} />
    </div>
  );
}
