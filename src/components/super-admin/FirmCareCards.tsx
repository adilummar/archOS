"use client";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { FirmCare } from "@/services/platform-overview.service";
import { deletableFrom, mayDelete, ARCHIVE_DAYS } from "@/lib/firm-archive";
import { AUDIT_LABELS, AUDIT_WARN } from "@/lib/platform-audit-labels";
import { dayText, todayInIndia } from "@/lib/subscription";
import { ErrorBox, Field, inputClass, plainButton, platformRequest, primaryButton } from "./platform-ui";

const card = "bg-surface border border-border p-6 rounded-lg shadow-sm mb-6 max-md:p-4";
const dangerButton = "px-4 py-2 rounded font-medium bg-danger text-white hover:bg-danger/90 transition-colors disabled:opacity-50";
const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Please try again.");

function Item({ label, children }: { label: string; children: ReactNode }) {
  return <div><div className="text-sm text-secondary font-medium mb-1">{label}</div><div className="text-primary font-medium">{children}</div></div>;
}

/** Usage, and the Super Admin's own notes. */
export function FirmCareCard({ firmId }: { firmId: string }) {
  const [care, setCare] = useState<FirmCare | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const url = `/api/v1/platform/firms/${firmId}`;
  const load = useCallback(() => platformRequest<FirmCare>(`${url}/care`).then(setCare).catch((e) => setError(messageOf(e))), [url]);
  useEffect(() => { void load(); }, [load]);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try { await work(); await load(); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };
  const u = care?.usage;

  return (
    <>
      <section className={card}>
        <h2 className="text-lg font-bold mb-4">Usage</h2>
        {!u && !error && <p className="text-muted">Loading...</p>}
        {u && (
          <div className="grid grid-cols-4 gap-4 max-md:grid-cols-2">
            <Item label="Last used">{u.lastUsedOn ? dayText(u.lastUsedOn) : "Never"}</Item>
            <Item label="Active people">{u.people}</Item>
            <Item label="Projects">{u.projects}{u.completed > 0 && <span className="text-muted font-normal"> ({u.completed} completed)</span>}</Item>
            <Item label="Tasks">{u.tasks}</Item>
          </div>
        )}
        {u && <p className="text-xs text-muted mt-3">Last used is the last day somebody saved something or checked in. Only opening pages does not count.</p>}
      </section>

      <section className={card}>
        <h2 className="text-lg font-bold mb-1">Notes</h2>
        <p className="text-muted mb-4">Only you can see these. The firm never does.</p>
        <ErrorBox text={error} />
        <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await platformRequest(`${url}/notes`, "POST", { text }); setText(""); }); }}>
          <Field label="New note"><textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} rows={2} className={inputClass} placeholder="For example: called on Monday, wants to upgrade in January" /></Field>
          <button type="submit" disabled={busy || !text.trim()} className={`${primaryButton} mt-3`}>Add note</button>
        </form>
        {care && care.notes.length > 0 && (
          <ul className="divide-y divide-border mt-4">
            {care.notes.map((n) => (
              <li key={n.id} className="py-3 flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-primary whitespace-pre-line break-words">{n.text}</p>
                  <p className="text-xs text-muted mt-1">{dayText(todayInIndia(new Date(n.createdAt)))}, {n.createdBy}</p>
                </div>
                <button type="button" disabled={busy} onClick={() => { if (confirm("Delete this note?")) void run(() => platformRequest(`${url}/notes/${n.id}`, "DELETE")); }} className="text-muted hover:text-danger text-xs shrink-0 py-1">Delete</button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

interface AuditRow { id: string; action: string; detail: string; adminEmail: string; createdAt: string }

/** Everything done to this firm in the portal, newest first. Loaded when opened. */
export function FirmHistoryCard({ firmId }: { firmId: string }) {
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState("");
  const load = (after?: string) =>
    platformRequest<{ rows: AuditRow[]; nextCursor: string | null }>(`/api/v1/platform/audit?firmId=${encodeURIComponent(firmId)}${after ? `&cursor=${encodeURIComponent(after)}` : ""}`)
      .then((d) => { setRows((old) => (after && old ? [...old, ...d.rows] : d.rows)); setCursor(d.nextCursor); setError(""); })
      .catch((e) => setError(messageOf(e)));

  return (
    <details className={card} onToggle={(e) => { if (e.currentTarget.open) void load(); }}>
      <summary className="cursor-pointer text-lg font-bold">History</summary>
      <div className="mt-4">
        <ErrorBox text={error} />
        {!rows && !error && <p className="text-muted">Loading...</p>}
        {rows?.length === 0 && <p className="text-muted">Nothing recorded yet.</p>}
        {rows && rows.length > 0 && (
          <ul className="divide-y divide-border">
            {rows.map((r) => (
              <li key={r.id} className="py-3">
                <p className={`font-medium ${AUDIT_WARN.has(r.action) ? "text-danger" : "text-primary"}`}>{AUDIT_LABELS[r.action] ?? r.action}</p>
                {r.detail && <p className="text-muted break-words">{r.detail}</p>}
                <p className="text-xs text-muted mt-1">{new Date(r.createdAt).toLocaleString()}, {r.adminEmail}</p>
              </li>
            ))}
          </ul>
        )}
        {cursor && <button type="button" onClick={() => load(cursor)} className={`${plainButton} mt-3`}>Show older</button>}
      </div>
    </details>
  );
}

interface EndInfo { id: string; name: string; archivedAt: string | null }

/** Download the data, archive, restore, and (30 days after archiving) delete for good. */
export function FirmEndCard({ firm, onChanged }: { firm: EndInfo; onChanged: () => void }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const url = `/api/v1/platform/firms/${firm.id}`;

  const run = async (what: string, work: () => Promise<unknown>) => {
    setBusy(what);
    setError("");
    try { await work(); } catch (e) { setError(messageOf(e)); } finally { setBusy(""); }
  };
  const change = (what: string, method: string, body?: object) => run(what, async () => {
    await platformRequest(`${url}/archive`, method, body);
    setOpen(false);
    setTyped("");
    onChanged();
  });
  const download = () => run("download", async () => {
    const res = await fetch(`${url}/export`, { method: "POST" });
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "The download failed. Please try again.");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(await res.blob());
    link.download = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "archos-data.zip";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    onChanged();
  });
  const remove = () => run("delete", async () => {
    await platformRequest(url, "DELETE", { confirmName: typed });
    router.push("/super-admin/firms");
  });

  return (
    <section className={card}>
      <h2 className="text-lg font-bold mb-4">Data and closing</h2>
      <ErrorBox text={error} />
      <div className="flex items-center justify-between gap-4 m-wrap">
        <p className="text-muted">Everything this firm recorded, as spreadsheets in a ZIP file. No passwords. The download is recorded in the history.</p>
        <button type="button" disabled={!!busy} onClick={download} className={`${plainButton} shrink-0`}>{busy === "download" ? "Preparing..." : "Download data"}</button>
      </div>
      <hr className="border-border my-5" />

      {!firm.archivedAt && !open && (
        <div className="flex items-center justify-between gap-4 m-wrap">
          <p className="text-muted">Archive a firm that left. Nobody can sign in and it leaves your lists. Nothing is deleted, and you can restore it.</p>
          <button type="button" onClick={() => setOpen(true)} className="px-4 py-2 rounded font-medium border border-danger text-danger hover:bg-danger/10 transition-colors shrink-0">Archive firm</button>
        </div>
      )}
      {!firm.archivedAt && open && (
        <form onSubmit={(e) => { e.preventDefault(); void change("archive", "POST", { reason: typed }); }}>
          <p className="text-primary mb-3">Everyone in {firm.name} is signed out at once. After {ARCHIVE_DAYS} days you can delete the firm for good.</p>
          <Field label="Why is this firm leaving?"><input value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={200} autoFocus className={inputClass} /></Field>
          <div className="flex gap-2 mt-3">
            <button type="submit" disabled={!!busy || !typed.trim()} className={dangerButton}>{busy ? "Archiving..." : "Archive firm"}</button>
            <button type="button" onClick={() => { setOpen(false); setTyped(""); }} className={plainButton}>Cancel</button>
          </div>
        </form>
      )}

      {firm.archivedAt && (
        <>
          <div className="flex items-center justify-between gap-4 m-wrap">
            <p className="text-muted">Restoring puts the firm back on your lists, still suspended. Press Activate after that to let its people in.</p>
            <button type="button" disabled={!!busy} onClick={() => change("restore", "DELETE")} className={`${plainButton} shrink-0`}>{busy === "restore" ? "Restoring..." : "Restore firm"}</button>
          </div>
          <hr className="border-border my-5" />
          {!mayDelete(firm.archivedAt, todayInIndia()) ? (
            <p className="text-muted">It can be deleted for good from {dayText(deletableFrom(firm.archivedAt))}.</p>
          ) : (
            <form onSubmit={(e) => { e.preventDefault(); void remove(); }}>
              <p className="text-primary mb-3">Delete for good: projects, tasks, meetings, site visits, attendance and people. This cannot be undone. Invoices and the Activity log stay. Download the data first.</p>
              <Field label={`Type ${firm.name} to confirm`}><input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" className={inputClass} /></Field>
              <button type="submit" disabled={!!busy || typed !== firm.name} className={`${dangerButton} mt-3`}>{busy === "delete" ? "Deleting..." : "Delete for good"}</button>
            </form>
          )}
        </>
      )}
    </section>
  );
}
