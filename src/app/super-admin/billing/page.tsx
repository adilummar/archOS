"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { GST_STATES, rupees, type SellerSettings } from "@/lib/billing";
import { dayText } from "@/lib/subscription";
import type { Invoice } from "@/services/billing.service";
import { ErrorBox, Field, inputClass, invoiceStatus, plainButton, platformRequest, primaryButton, type InvoiceStatusKey } from "@/components/super-admin/platform-ui";

const FILTERS = [["", "All"], ["unpaid", "Unpaid"], ["paid", "Paid"], ["cancelled", "Cancelled"]] as const;

export default function BillingPage() {
  const [settings, setSettings] = useState<SellerSettings | null>(null);
  const [editing, setEditing] = useState(false);
  const [filter, setFilter] = useState("");
  const [rows, setRows] = useState<Invoice[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = useCallback((status: string, after: string | null) => {
    const q = new URLSearchParams({ ...(status && { status }), ...(after && { cursor: after }) });
    return platformRequest<{ rows: Invoice[]; nextCursor: string | null }>(`/api/v1/platform/billing/invoices?${q}`).then((d) => {
      setRows((prev) => (after ? [...(prev ?? []), ...d.rows] : d.rows));
      setCursor(d.nextCursor);
    }).catch((e) => setError(e.message));
  }, []);
  useEffect(() => { void load(filter, null); }, [load, filter]);
  useEffect(() => {
    platformRequest<SellerSettings>("/api/v1/platform/billing/settings")
      .then((s) => { setSettings(s); setEditing(!s.legalName); })
      .catch((e) => setError(e.message));
  }, []);

  return (
    <div className="max-w-5xl">
      <h1 className="text-2xl font-bold mb-2">Billing</h1>
      <p className="text-muted mb-6">To make an invoice or record a payment, open the firm.</p>
      <ErrorBox text={error} />

      <section className="bg-surface border border-border p-6 rounded-lg mb-6">
        <div className="flex items-center justify-between gap-3 mb-2 m-wrap">
          <h2 className="text-lg font-bold">Your business details</h2>
          {settings && !editing && <button type="button" onClick={() => setEditing(true)} className={plainButton}>Edit</button>}
        </div>
        {settings && !editing && (
          <p className="text-muted" data-testid="seller-summary">
            {settings.legalName}, {settings.address}, {GST_STATES[settings.stateCode]}.{" "}
            {settings.gstin ? `GSTIN ${settings.gstin}, GST ${settings.gstRate}%, SAC ${settings.sacCode}.` : "No GSTIN: invoices carry no GST."}
          </p>
        )}
        {settings && editing && (
          <SellerForm initial={settings} onSaved={(s) => { setSettings(s); setEditing(false); }} onCancel={settings.legalName ? () => setEditing(false) : undefined} />
        )}
      </section>

      <div className="flex items-center justify-between gap-3 mb-3 m-wrap">
        <h2 className="text-lg font-bold">Invoices</h2>
        <div className="flex gap-2 flex-wrap">
          {FILTERS.map(([key, label]) => (
            <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}
              className={`px-3 py-1 rounded-full border text-xs font-medium ${filter === key ? "border-accent text-accent" : "border-border text-muted"}`}>{label}</button>
          ))}
        </div>
      </div>
      <div className="bg-surface border border-border rounded-lg overflow-x-auto">
        <table className="m-cards w-full text-left">
          <thead className="bg-canvas border-b border-border text-muted">
            <tr>{["Invoice", "Firm", "Date", "Period", "Total", "Status"].map((h) => <th key={h} className="p-4 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows?.map((i) => {
              const s = invoiceStatus[i.status as InvoiceStatusKey];
              return (
                <tr key={i.id}>
                  <td className="p-4"><Link href={`/super-admin/billing/${i.id}`} className="text-accent hover:underline font-medium whitespace-nowrap">{i.number}</Link></td>
                  <td data-label="Firm" className="p-4"><Link href={`/super-admin/firms/${i.firmId}`} className="hover:underline">{i.firmName}</Link></td>
                  <td data-label="Date" className="p-4 text-muted whitespace-nowrap">{dayText(i.issuedOn)}</td>
                  <td data-label="Period" className="p-4 text-muted">{dayText(i.startsOn)} to {dayText(i.endsOn)}</td>
                  <td data-label="Total" className="p-4 whitespace-nowrap">{rupees(i.total)}</td>
                  <td data-label="Status" className={`p-4 ${s.tone}`}>{s.label}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows?.length === 0 && <div className="p-4 text-muted">{filter ? "No invoices here." : "No invoices yet."}</div>}
        {!rows && !error && <div className="p-4 text-muted">Loading...</div>}
      </div>
      {cursor && <button type="button" onClick={() => void load(filter, cursor)} className={`${plainButton} mt-4`}>Show more</button>}
    </div>
  );
}

function SellerForm({ initial, onSaved, onCancel }: { initial: SellerSettings; onSaved: (s: SellerSettings) => void; onCancel?: () => void }) {
  const [form, setForm] = useState({ ...initial, gstRate: String(initial.gstRate) });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const bind = (key: keyof typeof form) => ({
    value: form[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setForm({ ...form, [key]: e.target.value }),
    className: inputClass,
  });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onSaved(await platformRequest<SellerSettings>("/api/v1/platform/billing/settings", "PUT", form));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save}>
      <p className="text-muted mb-4">These are printed on every new invoice. Invoices already made keep the details they had.</p>
      <div className="grid grid-cols-2 gap-4 m-stack mb-4">
        <Field label="Business name"><input required maxLength={120} {...bind("legalName")} /></Field>
        <Field label="State">
          <select required {...bind("stateCode")}>
            <option value="">Choose a state</option>
            {Object.entries(GST_STATES).sort((a, b) => a[1].localeCompare(b[1])).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        </Field>
        <Field label="Address" wide><input required maxLength={500} {...bind("address")} /></Field>
        <Field label="GSTIN (empty if not registered: no GST is added)"><input maxLength={20} {...bind("gstin")} /></Field>
        <Field label="SAC code (ask your accountant)"><input maxLength={8} {...bind("sacCode")} /></Field>
        <Field label="GST rate in %"><input type="number" required min={0} max={50} step="0.01" {...bind("gstRate")} /></Field>
        <Field label="Invoice prefix, up to 4 letters (ARC gives ARC/26-27/0001)"><input required maxLength={4} {...bind("invoicePrefix")} /></Field>
        <Field label="Billing email (firms see it when a payment is due)"><input {...bind("email")} /></Field>
        <Field label="Phone (firms see it too)"><input maxLength={40} {...bind("phone")} /></Field>
        <Field label="How to pay, printed on unpaid invoices" wide><textarea rows={3} maxLength={600} {...bind("paymentNote")} /></Field>
      </div>
      <ErrorBox text={error} />
      <div className="flex gap-2 justify-end">
        {onCancel && <button type="button" onClick={onCancel} className={plainButton}>Cancel</button>}
        <button type="submit" disabled={busy} className={primaryButton}>{busy ? "Saving..." : "Save details"}</button>
      </div>
    </form>
  );
}
