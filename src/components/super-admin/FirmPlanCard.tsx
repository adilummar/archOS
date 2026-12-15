"use client";
import { useEffect, useState } from "react";
import { knownModules, MODULES } from "@/lib/modules";
import { effectiveLimit, isAtLimit, liveProjectsText, usageText } from "@/lib/project-usage";

interface PlanOption { key: string; name: string; projectLimit: number | null; isActive: boolean }
export interface FirmPlanInfo {
  id: string;
  planType: string;
  projectLimitOverride: number | null;
  liveProjects: number;
  enabledFeatures: string[];
}

const primary = "px-4 py-2 bg-accent text-white rounded font-medium hover:bg-accent-muted transition-colors disabled:opacity-50";
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** The firm's plan, its own project limit and its modules. Nothing is saved until Save is pressed. */
export function FirmPlanCard({ firm, onSaved }: { firm: FirmPlanInfo; onSaved: (changes: Partial<FirmPlanInfo>) => void }) {
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [planType, setPlanType] = useState(firm.planType);
  const [override, setOverride] = useState(firm.projectLimitOverride?.toString() ?? "");
  const [features, setFeatures] = useState<string[]>(knownModules(firm.enabledFeatures));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    fetch("/api/v1/platform/plans").then((r) => (r.ok ? r.json() : Promise.reject())).then((d) => setPlans(d.data))
      .catch(() => setMessage({ ok: false, text: "The plans could not be loaded." }));
  }, []);

  const chosen = plans.find((p) => p.key === planType);
  const usage = { live: firm.liveProjects, limit: effectiveLimit(chosen?.projectLimit ?? null, override ? Number(override) : null) };
  const planDirty = planType !== firm.planType || override !== (firm.projectLimitOverride?.toString() ?? "");
  const modulesDirty = !sameSet(features, knownModules(firm.enabledFeatures));
  // Unfinished modules are listed only where a firm already has one, so it can be switched off.
  const shown = MODULES.filter((m) => m.ready || firm.enabledFeatures.includes(m.key));

  const save = async () => {
    setBusy(true);
    setMessage(null);
    const send = async (url: string, body: object) => {
      const res = await fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error ?? "The changes could not be saved.");
      return d.data;
    };
    try {
      if (planDirty) {
        const d = await send(`/api/v1/platform/firms/${firm.id}`, {
          ...(planType !== firm.planType ? { planType } : {}),
          projectLimitOverride: override === "" ? null : Number(override),
        });
        onSaved({ planType: d.planType, projectLimitOverride: d.projectLimitOverride });
      }
      if (modulesDirty) onSaved({ enabledFeatures: await send(`/api/v1/platform/firms/${firm.id}/features`, { enabledFeatures: features }) });
      setMessage({ ok: true, text: "Saved. It applies to the firm at once." });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : "The changes could not be saved." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="bg-surface border border-border p-6 rounded-lg mb-6">
      <h2 className="text-lg font-bold mb-4">Plan and modules</h2>
      <div className="grid grid-cols-2 gap-4 mb-2 m-stack">
        <label className="flex flex-col gap-1 text-sm text-secondary font-medium">Plan
          <select value={planType} onChange={(e) => setPlanType(e.target.value)} className="p-2 border border-border rounded bg-canvas text-primary text-sm">
            {!chosen && <option value={planType}>{planType}</option>}
            {plans.filter((p) => p.isActive || p.key === firm.planType).map((p) => (
              <option key={p.key} value={p.key}>{p.name} ({p.projectLimit === null ? "no limit" : liveProjectsText(p.projectLimit)})</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm text-secondary font-medium">Own project limit (empty = plan limit)
          <input type="number" min={1} step={1} value={override} onChange={(e) => setOverride(e.target.value)} className="p-2 border border-border rounded bg-canvas text-primary text-sm" />
        </label>
      </div>
      {chosen && (
        <p data-testid="firm-usage" className={isAtLimit(usage) ? "text-danger" : "text-muted"}>
          {usageText(usage)}{isAtLimit(usage) ? ". The firm cannot create or reopen a project." : ""}
        </p>
      )}

      <fieldset className="mt-5">
        <legend className="text-sm text-secondary font-medium mb-2">Modules</legend>
        <div className="grid grid-cols-3 gap-2 m-stack">
          {shown.map((m) => (
            <label key={m.key} className="flex items-center gap-2">
              <input type="checkbox" checked={features.includes(m.key)} onChange={(e) => setFeatures(e.target.checked ? [...features, m.key] : features.filter((f) => f !== m.key))} />
              {m.label}{!m.ready && <span className="text-xs text-muted">(not finished)</span>}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="flex items-center justify-end gap-3 mt-5">
        {message && <span role="status" className={message.ok ? "text-muted" : "text-danger"}>{message.text}</span>}
        <button type="button" onClick={save} disabled={busy || !(planDirty || modulesDirty)} className={primary}>{busy ? "Saving..." : "Save"}</button>
      </div>
    </section>
  );
}
