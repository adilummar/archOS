"use client";
/** Client directory: Admin and Accounts. The details here are what the firm's invoices will use (docs/FIRM_BUSINESS_PLAN.md step 3). */
import { useState } from "react";
import Link from "next/link";
import { Plus, Search, Users } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { toast } from "@/lib/store/toast.store";
import { btn, C, input, label, Modal } from "@/components/events/EventDialogs";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Drawer } from "@/components/shared/Drawer";
import { EmptyState } from "@/components/shared/EmptyState";
import { GST_STATES } from "@/lib/billing";
import { useClient, useClientActions, useClients, type ClientRecord } from "@/hooks/useCrm";
import { card, errorBox, Field, messageOf, page, td, TextField, th, twoColumns, useClientSave } from "./crm-ui";

const EMPTY = { name: "", company: "", phone: "", email: "", address: "", stateCode: "", gstin: "", notes: "" };

function ClientForm({ client, onClose, onSaved }: { client: ClientRecord | null; onClose: () => void; onSaved: (id: string) => void }) {
  const [form, setForm] = useState(() => {
    if (!client) return EMPTY;
    const { name, company, phone, email, address, stateCode, gstin, notes } = client;
    return { name, company, phone, email, address, stateCode, gstin, notes };
  });
  const { save } = useClientActions();
  const { busy, run, notice } = useClientSave(async (allowDuplicate) => {
    const saved = await save.mutateAsync({ ...(client ? { id: client.id } : {}), ...form, allowDuplicate });
    toast(client ? "Client saved" : "Client added", "success");
    onSaved(saved.id);
  }, onClose);
  return (
    <Modal title={client ? "Edit client" : "Add client"} onClose={onClose} busy={busy} wide>
      <form onSubmit={(e) => { e.preventDefault(); run(false); }}>
        <div className="m-stack" style={twoColumns}>
          <TextField form={form} set={setForm} name="name" label="Name" required maxLength={120} autoFocus />
          <TextField form={form} set={setForm} name="company" label="Company" maxLength={120} />
          <TextField form={form} set={setForm} name="phone" label="Phone" inputMode="tel" maxLength={40} />
          <TextField form={form} set={setForm} name="email" label="Email" inputMode="email" maxLength={254} />
          <Field label="Address" htmlFor="crm-address" wide>
            <textarea id="crm-address" style={input} rows={3} maxLength={500} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          </Field>
          <TextField form={form} set={setForm} name="gstin" label="GSTIN (if registered)" maxLength={20} />
          <Field label="State" htmlFor="crm-state">
            <select id="crm-state" style={input} value={form.stateCode} onChange={(e) => setForm({ ...form, stateCode: e.target.value })}>
              <option value="">{form.gstin ? "From the GSTIN" : "Choose…"}</option>
              {Object.entries(GST_STATES).sort((a, b) => a[1].localeCompare(b[1])).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </Field>
          <Field label="Notes" htmlFor="crm-notes" wide>
            <textarea id="crm-notes" style={input} rows={2} maxLength={1000} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </Field>
        </div>
        {notice}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
          <button type="button" style={btn(false)} onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" style={{ ...btn(true), opacity: busy ? 0.6 : 1 }} disabled={busy}>{client ? "Save" : "Add client"}</button>
        </div>
      </form>
    </Modal>
  );
}

const STATUS: Record<string, string> = { active: "Active", on_hold: "On hold", completed: "Completed", cancelled: "Cancelled" };

function Details({ id, slug, isAdmin, onEdit, onGone }: { id: string; slug: string; isAdmin: boolean; onEdit: (c: ClientRecord) => void; onGone: () => void }) {
  const q = useClient(id);
  const { remove } = useClientActions();
  const [asking, setAsking] = useState(false);
  // Step 3c: the statement needs Finance and the money roles (the API checks both again).
  const statement = useAuthStore((s) => (s.firm?.enabledFeatures ?? []).includes("FINANCE") && ["admin", "accounts"].includes(s.user?.role ?? ""));
  if (q.isError) return <div role="alert" style={errorBox}>{messageOf(q.error)}</div>;
  if (!q.data) return <div style={{ color: C.muted, fontSize: 13 }}>Loading…</div>;
  const c = q.data;
  const rows: Array<[string, string]> = [["Phone", c.phone], ["Email", c.email], ["Address", c.address], ["State", GST_STATES[c.stateCode] ?? ""], ["GSTIN", c.gstin], ["Notes", c.notes]];
  const del = () => {
    setAsking(false);
    remove.mutate(id, { onSuccess: () => { toast("Client deleted", "success"); onGone(); }, onError: (e) => toast(messageOf(e), "error") });
  };
  return (
    <div style={{ display: "grid", gap: 18 }}>
      <div>
        <div style={{ fontSize: 18, fontWeight: 600, color: C.text }}>{c.name}</div>
        {c.company && <div style={{ fontSize: 13, color: C.muted, marginTop: 2 }}>{c.company}</div>}
      </div>
      <dl style={{ margin: 0, display: "grid", gap: 12 }}>
        {rows.map(([k, v]) => (
          <div key={k}><dt style={label}>{k}</dt><dd style={{ margin: 0, fontSize: 13, color: v ? C.text : C.muted, whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{v || "Not entered"}</dd></div>
        ))}
      </dl>
      <div>
        <div style={label}>Projects</div>
        {c.projects.length === 0 && <div style={{ fontSize: 13, color: C.muted }}>No projects yet.</div>}
        {c.projects.map((p) => (
          <Link key={p.id} href={`/${slug}/projects/${p.id}`} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "10px 0", borderBottom: `1px solid ${C.line}`, color: C.text, fontSize: 13, textDecoration: "none" }}>
            <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{p.name}{p.code && <span style={{ color: C.muted }}> · {p.code}</span>}</span>
            <span style={{ color: C.muted, whiteSpace: "nowrap" }}>{STATUS[p.status] ?? p.status}</span>
          </Link>
        ))}
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" style={btn(true)} onClick={() => onEdit(c)}>Edit</button>
        {statement && c.projects.length > 0 && <Link href={`/${slug}/finance/statement?client=${encodeURIComponent(`c:${c.id}`)}`} style={{ ...btn(false), display: "inline-flex", alignItems: "center", textDecoration: "none" }}>Statement</Link>}
        {isAdmin && c.projects.length === 0 && c.leads === 0 && <button type="button" style={{ ...btn(false), color: C.red }} onClick={() => setAsking(true)} disabled={remove.isPending}>Delete</button>}
      </div>
      <ConfirmDialog isOpen={asking} title={`Delete ${c.name}?`} description="The client has no projects. This cannot be undone." confirmLabel="Delete" isDestructive onConfirm={del} onCancel={() => setAsking(false)} />
    </div>
  );
}

export function ClientsPage({ firmSlug }: { firmSlug: string }) {
  const firm = useAuthStore((s) => s.firm);
  const isAdmin = useAuthStore((s) => s.user?.role === "admin");
  const q = useClients(firm?.id ?? "");
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState<{ client: ClientRecord | null } | null>(null);
  const needle = search.trim().toLowerCase();
  const all = q.data ?? [];
  const shown = all.filter((c) => !needle || `${c.name} ${c.company} ${c.phone} ${c.email} ${c.gstin}`.toLowerCase().includes(needle));

  return (
    <div style={page}>
      <div className="m-wrap" style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 700, color: C.text, margin: 0 }}>Clients</h1>
          <div style={{ fontSize: 13, color: C.muted, marginTop: 4 }}>Contact and tax details of the people and companies you work for.</div>
        </div>
        <button type="button" style={{ ...btn(true), display: "inline-flex", alignItems: "center", gap: 6 }} onClick={() => setForm({ client: null })}><Plus size={15} /> Add client</button>
      </div>

      <div style={{ position: "relative", maxWidth: 380 }}>
        <Search size={14} aria-hidden="true" style={{ position: "absolute", left: 11, top: 12, color: C.muted }} />
        <input type="search" aria-label="Search clients" placeholder="Search by name, phone, email or GSTIN" style={{ ...input, paddingLeft: 32 }} value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      {q.isError ? <div role="alert" style={errorBox}>{messageOf(q.error)} <button type="button" style={btn(false)} onClick={() => q.refetch()}>Try again</button></div>
        : q.isPending ? <div style={{ ...card, padding: 24, color: C.muted, fontSize: 13 }}>Loading clients…</div>
        : all.length === 0 ? <div style={card}><EmptyState icon={Users} title="No clients yet" description="Add the people and companies you work for. A won lead becomes a client by itself." action={{ label: "Add client", onClick: () => setForm({ client: null }) }} /></div>
        : (
          <div style={{ ...card, overflowX: "auto" }}>
            <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr>{["Client", "Phone", "Email", "State", "Projects"].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
              <tbody>
                {shown.length === 0 && <tr><td colSpan={5} style={{ ...td, textAlign: "center", color: C.muted }}>No client matches “{search.trim()}”.</td></tr>}
                {shown.map((c) => (
                  <tr key={c.id}>
                    <td style={td}>
                      <button type="button" onClick={() => setOpenId(c.id)} style={{ background: "none", border: 0, padding: 0, cursor: "pointer", color: C.text, fontSize: 14, fontWeight: 600, textAlign: "left", minHeight: 24 }}>{c.name}</button>
                      {c.company && <div style={{ color: C.muted, fontSize: 12, marginTop: 2 }}>{c.company}</div>}
                    </td>
                    <td style={td} data-label="Phone">{c.phone || "–"}</td>
                    <td style={td} data-label="Email">{c.email || "–"}</td>
                    <td style={td} data-label="State">{GST_STATES[c.stateCode] ?? "–"}</td>
                    <td style={td} data-label="Projects">{c.projects ? `${c.projects}${c.liveProjects ? ` (${c.liveProjects} live)` : ""}` : "None"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

      <Drawer open={!!openId} onClose={() => { if (!form) setOpenId(null); }} title="Client">
        {openId && <Details key={openId} id={openId} slug={firmSlug} isAdmin={isAdmin} onEdit={(client) => setForm({ client })} onGone={() => setOpenId(null)} />}
      </Drawer>
      {form && <ClientForm client={form.client} onClose={() => setForm(null)} onSaved={setOpenId} />}
    </div>
  );
}
