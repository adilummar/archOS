"use client";
import { useEffect, useState } from "react";
import { GST_STATES } from "@/lib/billing";
import { panOf, type CompanyDetails } from "@/lib/company-details";
import { api } from "@/lib/api-client";
import { toast } from "@/lib/store/toast.store";

const URL = "/api/v1/settings/company";
const STATES = Object.entries(GST_STATES).sort((a, b) => a[1].localeCompare(b[1]));
const input = "w-full min-h-10 px-3.5 py-2.5 rounded-lg border border-border bg-[#0D0D0D] text-primary text-sm outline-none focus:border-accent";

function Field({ label, hint, wide, children }: { label: string; hint?: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <label className={`block ${wide ? "md:col-span-2" : ""}`}>
      <span className="block text-xs font-semibold text-muted mb-1.5">{label}</span>
      {children}
      {hint && <span className="block text-xs text-muted mt-1">{hint}</span>}
    </label>
  );
}

/** What invoices made out to this firm show. Saved separately from the General Profile, with its own checks. */
export function CompanyDetailsSection() {
  const [form, setForm] = useState<CompanyDetails | null>(null);
  const [saved, setSaved] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<{ saved: boolean; details: CompanyDetails }>(URL).then((r) => { setForm(r.details); setSaved(r.saved); }).catch((e) => setError(e.message));
  }, []);

  const set = (patch: Partial<CompanyDetails>) => setForm((f) => f && { ...f, ...patch });
  // The GSTIN already says the state and the PAN.
  const setGstin = (value: string) => {
    const gstin = value.toUpperCase().replace(/\s/g, "");
    set({ gstin, ...(gstin.length === 15 && GST_STATES[gstin.slice(0, 2)] ? { stateCode: gstin.slice(0, 2), pan: panOf(gstin) } : {}) });
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = await api.put<{ saved: boolean; details: CompanyDetails }>(URL, form);
      setForm(r.details);
      setSaved(true);
      toast("Company details saved", "success");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <h2 className="text-lg font-bold text-primary mb-1">Company Details</h2>
      <p className="text-sm text-muted mb-6">Your ARCH OS invoices are made out with these details. Changes apply to new invoices only.</p>
      {error && <p role="alert" className="text-sm text-danger mb-4">{error}</p>}
      {!form ? !error && <p className="text-sm text-muted">Loading...</p> : (
        <form onSubmit={submit} className="bg-card border border-border rounded-[14px] p-6 max-md:p-4">
          {!saved && <p className="text-sm text-warning mb-5">Not saved yet. Please check what we filled in from your profile, then save.</p>}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Registered name" hint="As on your GST certificate or PAN card" wide>
              <input required maxLength={160} value={form.legalName} onChange={(e) => set({ legalName: e.target.value })} className={input} />
            </Field>
            <Field label="Registered address, with PIN code" wide>
              <textarea required maxLength={500} rows={3} value={form.address} onChange={(e) => set({ address: e.target.value })} className={input} />
            </Field>
            <Field label="GSTIN" hint="Leave empty if you are not registered for GST">
              <input maxLength={20} autoComplete="off" value={form.gstin} onChange={(e) => setGstin(e.target.value)} className={input} />
            </Field>
            <Field label="State">
              <select required value={form.stateCode} onChange={(e) => set({ stateCode: e.target.value })} className={input}>
                <option value="">Choose a state</option>
                {STATES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
              </select>
            </Field>
            <Field label="PAN (optional)">
              <input maxLength={10} autoComplete="off" value={form.pan} onChange={(e) => set({ pan: e.target.value.toUpperCase() })} className={input} />
            </Field>
            <Field label="Billing email (optional)" hint="Where invoices should be sent">
              <input type="email" maxLength={254} value={form.billingEmail} onChange={(e) => set({ billingEmail: e.target.value })} className={input} />
            </Field>
          </div>
          <div className="flex justify-end mt-6">
            <button type="submit" disabled={busy} className="min-h-11 px-5 rounded-full bg-accent text-[#080808] text-sm font-semibold disabled:opacity-50">{busy ? "Saving..." : "Save company details"}</button>
          </div>
        </form>
      )}
    </div>
  );
}
