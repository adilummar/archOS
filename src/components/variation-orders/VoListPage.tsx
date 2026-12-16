"use client";
/**
 * Extra work (variation orders, docs/FIRM_BUSINESS_PLAN.md step 6): the firm's list, and the section on a project's Payments tab.
 * Admin and Accounts only. The project's team sees approved extra work without money (TeamVoCard).
 */
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FilePlus2 } from "lucide-react";
import { toast } from "@/lib/store/toast.store";
import { VO_STATUS_LABEL, type VoStatus } from "@/lib/variation-orders";
import { btn, C, Footer, input, Modal, useSubmit } from "@/components/events/EventDialogs";
import { card, day, errorBox, Field, inr, messageOf, page, td, th } from "@/components/crm/crm-ui";
import { EmptyState } from "@/components/shared/EmptyState";
import { useCreateVariationOrder, useProjectVariationOrders, useVariationOrders, type VoRow } from "@/hooks/useVariationOrders";
import { VO_STATUS_COLOR } from "./VoPage";

const link = { color: C.blue, textDecoration: "none" } as const;
const days = (d: number) => (d ? `${d} day${d === 1 ? "" : "s"}` : "–");

function VoTable({ rows, firmSlug, showProject, empty }: { rows: VoRow[]; firmSlug: string; showProject: boolean; empty: string }) {
  return (
    <div style={{ ...card, overflowX: "auto" }}>
      <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead><tr>
          <th style={th}>Extra work</th>{showProject && <th style={th}>Project</th>}<th style={th}>Date</th>
          <th style={{ ...th, textAlign: "right" }}>Fee</th><th style={{ ...th, textAlign: "right" }}>Days</th><th style={th}>Status</th>
        </tr></thead>
        <tbody>
          {!rows.length && <tr><td colSpan={showProject ? 6 : 5} style={{ ...td, textAlign: "center", color: C.muted }}>{empty}</td></tr>}
          {rows.map((r) => (
            <tr key={r.id}>
              <td style={td}><Link href={`/${firmSlug}/variation-orders/${r.id}`} style={link}>{r.label}</Link><div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{r.title}</div></td>
              {showProject && <td style={td} data-label="Project">{r.projectName}</td>}
              <td style={td} data-label="Date">{day(r.voDate)}</td>
              <td style={{ ...td, textAlign: "right", whiteSpace: "nowrap" }} data-label="Fee">{r.fee ? inr(r.fee) : "–"}</td>
              <td style={{ ...td, textAlign: "right", whiteSpace: "nowrap" }} data-label="Days">{days(r.extraDays)}</td>
              <td style={td} data-label="Status"><span style={{ fontSize: 12, fontWeight: 600, color: VO_STATUS_COLOR[r.status] }}>{VO_STATUS_LABEL[r.status]}</span>{r.decidedOn && r.status !== "withdrawn" && <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{day(r.decidedOn)}</div>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function NewDialog({ projects, firmSlug, onClose }: { projects: Array<{ id: string; name: string }>; firmSlug: string; onClose: () => void }) {
  const router = useRouter();
  const create = useCreateVariationOrder();
  const [projectId, setProjectId] = useState("");
  const { busy, error, run } = useSubmit(async () => { const v = await create.mutateAsync(projectId); router.push(`/${firmSlug}/variation-orders/${v.id}`); }, onClose);
  return (
    <Modal title="New extra work" onClose={onClose} busy={busy}>
      <form onSubmit={run}>
        <Field label="Project" htmlFor="vo-project">
          <select id="vo-project" style={input} required value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">Choose…</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <Footer busy={busy} error={error} onClose={onClose} submitLabel="Start draft" />
      </form>
    </Modal>
  );
}

const FILTERS: Array<[VoStatus | "all" | "open", string]> = [["open", "Open"], ["approved", "Approved"], ["all", "All"]];

export function VoListPage({ firmSlug }: { firmSlug: string }) {
  const q = useVariationOrders();
  const [filter, setFilter] = useState<VoStatus | "all" | "open">("open");
  const [adding, setAdding] = useState(false);
  const d = q.data;
  const rows = !d ? [] : d.rows.filter((r) => (filter === "all" ? true : filter === "open" ? r.status === "draft" || r.status === "sent" : r.status === filter));
  return (
    <div style={page}>
      <header className="m-wrap" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 600, color: C.text }}>Extra work</h1>
          <p style={{ margin: "4px 0 0", fontSize: 13, color: C.muted }}>Variation orders: work outside the agreed scope, with its fee and days. Approved ones add to the fee and the payment schedule.</p>
        </div>
        {d && d.projects.length > 0 && <button type="button" style={btn(true)} onClick={() => setAdding(true)}>New extra work</button>}
      </header>
      {q.isError && !d && <div role="alert" style={errorBox}>{messageOf(q.error)}</div>}
      {!d && !q.isError && <div aria-busy="true" style={{ color: C.muted, fontSize: 13 }}>Loading…</div>}
      {d && !d.rows.length && <div style={card}><EmptyState icon={FilePlus2} title="No extra work yet" description="When a client asks for something outside the agreed scope, write it here, send it and record the client's answer." /></div>}
      {d && d.rows.length > 0 && (
        <>
          <div role="tablist" aria-label="Which extra work" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {FILTERS.map(([id, text]) => <button key={id} type="button" role="tab" aria-selected={filter === id} style={{ ...btn(filter === id), minHeight: 34, fontSize: 13 }} onClick={() => setFilter(id)}>{text}</button>)}
          </div>
          <VoTable rows={rows} firmSlug={firmSlug} showProject empty={filter === "open" ? "Nothing waiting: no drafts and nothing sent without an answer." : "None."} />
        </>
      )}
      {adding && d && <NewDialog projects={d.projects} firmSlug={firmSlug} onClose={() => setAdding(false)} />}
    </div>
  );
}

/** On the project's Payments tab (Admin and Accounts). */
export function ProjectVoSection({ projectId, firmSlug }: { projectId: string; firmSlug: string }) {
  const router = useRouter();
  const q = useProjectVariationOrders(projectId);
  const create = useCreateVariationOrder();
  const start = () => create.mutate(projectId, { onSuccess: (v) => router.push(`/${firmSlug}/variation-orders/${v.id}`), onError: (e) => toast(messageOf(e), "error") });
  return (
    <section style={{ display: "grid", gap: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: C.text }}>Extra work (variation orders)</h3>
        <button type="button" style={{ ...btn(false), minHeight: 30, padding: "0 10px", fontSize: 12 }} disabled={create.isPending} onClick={start}>New extra work</button>
      </div>
      {q.isError && <div role="alert" style={errorBox}>{messageOf(q.error)}</div>}
      {q.data && <VoTable rows={q.data.rows} firmSlug={firmSlug} showProject={false} empty="No extra work on this project." />}
    </section>
  );
}

/** For the project's team (no money): approved extra work and its days. Nothing when there is none. */
export function TeamVoCard({ projectId, enabled }: { projectId: string; enabled: boolean }) {
  const q = useProjectVariationOrders(projectId, enabled);
  const team = q.data?.team ?? [];
  if (!team.length) return null;
  return (
    <section style={{ ...card, padding: 16, display: "grid", gap: 8 }}>
      <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: C.text }}>Approved extra work</h3>
      <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gap: 6 }}>
        {team.map((t) => (
          <li key={t.id} style={{ fontSize: 13, color: C.text }}>
            <b>{t.label}</b> {t.title}
            <span style={{ color: C.muted }}>{` · approved ${day(t.decidedOn)}${t.extraDays ? ` · ${t.extraDays} extra day${t.extraDays === 1 ? "" : "s"}` : ""}`}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
