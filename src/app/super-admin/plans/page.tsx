"use client";
import { useEffect, useState } from "react";

interface Plan {
  key: string;
  name: string;
  description: string;
  projectLimit: number | null;
  monthlyPrice: number | null;
  isActive: boolean;
  firmCount: number;
}
type Form = { name: string; description: string; projectLimit: string; monthlyPrice: string; isActive: boolean };

const URL = "/api/v1/platform/plans";
const input = "p-2 border border-border rounded bg-canvas text-primary w-full";
const primary = "px-4 py-2 bg-accent text-white rounded font-medium hover:bg-accent-muted transition-colors disabled:opacity-50";
const plain = "px-4 py-2 border border-border rounded font-medium text-primary hover:bg-canvas transition-colors";
const NEW = "";
const blank: Form = { name: "", description: "", projectLimit: "", monthlyPrice: "", isActive: true };
const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

export default function PlansPage() {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState<Form>(blank);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () => fetch(URL).then((r) => (r.ok ? r.json() : Promise.reject())).then((d) => setPlans(d.data)).catch(() => setError("The plans could not be loaded."));
  useEffect(() => { void load(); }, []);

  const open = (p: Plan | null) => {
    setEditing(p ? p.key : NEW);
    setForm(p ? { name: p.name, description: p.description, projectLimit: p.projectLimit?.toString() ?? "", monthlyPrice: p.monthlyPrice?.toString() ?? "", isActive: p.isActive } : blank);
    setError("");
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch(editing === NEW ? URL : `${URL}/${encodeURIComponent(editing!)}`, {
        method: editing === NEW ? "POST" : "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) return setError(d?.error ?? "The plan could not be saved.");
      setEditing(null);
      await load();
    } catch {
      setError("Network error. Please check your connection.");
    } finally {
      setBusy(false);
    }
  };

  const editedPlan = plans?.find((p) => p.key === editing);

  return (
    <div className="max-w-5xl">
      <div className="flex items-center justify-between mb-2 m-wrap">
        <h1 className="text-2xl font-bold">Plans</h1>
        <button type="button" onClick={() => open(null)} className={primary}>Add plan</button>
      </div>
      <p className="text-muted mb-6">
        A live project is one that is Active or On hold. Completed and cancelled projects are free. A lower limit never closes a project: it only stops new ones.
      </p>
      {error && <div role="alert" className="mb-4 p-3 bg-danger/10 text-danger rounded border border-danger/20">{error}</div>}

      {editing !== null && (
        <form onSubmit={save} className="bg-surface border border-border p-6 rounded-lg mb-6 grid grid-cols-2 gap-4 m-stack">
          <h2 className="text-lg font-medium col-span-2">{editing === NEW ? "New plan" : `Edit ${editedPlan?.name ?? "plan"}`}</h2>
          <label className="flex flex-col gap-1 text-sm text-secondary font-medium">Name
            <input required maxLength={60} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={`${input} text-sm font-normal`} />
          </label>
          <label className="flex flex-col gap-1 text-sm text-secondary font-medium">Note (optional)
            <input maxLength={200} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={`${input} text-sm font-normal`} />
          </label>
          <label className="flex flex-col gap-1 text-sm text-secondary font-medium">Live projects (empty = no limit)
            <input type="number" min={1} step={1} value={form.projectLimit} onChange={(e) => setForm({ ...form, projectLimit: e.target.value })} className={`${input} text-sm font-normal`} />
          </label>
          <label className="flex flex-col gap-1 text-sm text-secondary font-medium">Price per month in ₹, before GST (optional)
            <input type="number" min={0} step="0.01" value={form.monthlyPrice} onChange={(e) => setForm({ ...form, monthlyPrice: e.target.value })} className={`${input} text-sm font-normal`} />
          </label>
          <label className="flex items-center gap-2 col-span-2">
            <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
            Offered to firms (firms already on the plan keep it when this is off)
          </label>
          {!!editedPlan?.firmCount && <p className="text-muted col-span-2">{editedPlan.firmCount} firm{editedPlan.firmCount === 1 ? " is" : "s are"} on this plan. A new limit applies to them at once.</p>}
          <div className="flex gap-2 justify-end col-span-2">
            <button type="button" onClick={() => setEditing(null)} className={plain}>Cancel</button>
            <button type="submit" disabled={busy} className={primary}>{busy ? "Saving..." : "Save plan"}</button>
          </div>
        </form>
      )}

      <div className="bg-surface border border-border rounded-lg overflow-x-auto">
        <table className="m-cards w-full text-left">
          <thead className="bg-canvas border-b border-border text-muted">
            <tr>
              <th className="p-4 font-medium">Plan</th>
              <th className="p-4 font-medium">Live projects</th>
              <th className="p-4 font-medium">Price per month</th>
              <th className="p-4 font-medium">Firms</th>
              <th className="p-4 font-medium"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {plans?.map((p) => (
              <tr key={p.key}>
                <td className="p-4">
                  <span className="font-medium text-primary">{p.name}</span>
                  {!p.isActive && <span className="ml-2 text-xs text-muted">Not offered</span>}
                  {p.description && <div className="text-xs text-muted">{p.description}</div>}
                </td>
                <td data-label="Live projects" className="p-4 text-muted">{p.projectLimit ?? "No limit"}</td>
                <td data-label="Price per month" className="p-4 text-muted">{p.monthlyPrice === null ? "Not set" : rupees(p.monthlyPrice)}</td>
                <td data-label="Firms" className="p-4 text-muted">{p.firmCount}</td>
                <td data-label="Actions" className="p-4"><button type="button" onClick={() => open(p)} className="text-accent hover:underline font-medium">Edit</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!plans && !error && <div className="p-4 text-muted">Loading...</div>}
      </div>
    </div>
  );
}
