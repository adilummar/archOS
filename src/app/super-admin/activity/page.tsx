"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AUDIT_LABELS, AUDIT_WARN } from "@/lib/platform-audit-labels";
import { Pager, SearchBox } from "@/components/super-admin/ListControls";

interface AuditRow {
  id: string;
  adminEmail: string;
  action: string;
  firmId: string | null;
  firmName: string | null;
  detail: string;
  ip: string | null;
  createdAt: string;
}

export default function ActivityPage() {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");

  const load = useCallback(async (p: number, query: string) => {
    try {
      const res = await fetch(`/api/v1/platform/audit?page=${p}${query ? `&q=${encodeURIComponent(query)}` : ""}`);
      if (!res.ok) throw new Error();
      const { data } = await res.json();
      setRows(data.rows);
      setTotal(data.total);
      setPageSize(data.pageSize);
      setState("ready");
    } catch {
      setState("error");
    }
  }, []);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- state is set after the request answers
  useEffect(() => { void load(page, q); }, [load, page, q]);

  return (
    <div className="max-w-5xl">
      <h1 className="text-2xl font-bold mb-2">Activity</h1>
      <p className="text-muted mb-4">Everything done in this portal. Entries cannot be edited or deleted, and stay after a firm is removed.</p>
      <div className="mb-4"><SearchBox value={q} onSearch={(v) => { setPage(1); setQ(v); }} placeholder="Search by what, firm, details or person" /></div>

      {state === "error" && <div className="mb-4 p-3 bg-danger/10 text-danger rounded border border-danger/20">Could not load the activity. <button className="underline" onClick={() => load(page, q)}>Try again</button></div>}
      {state === "loading" && <p className="text-muted">Loading…</p>}
      {state === "ready" && rows.length === 0 && <p className="text-muted">{q ? "Nothing matches your search." : "Nothing recorded yet."}</p>}

      {rows.length > 0 && (
        <div className="bg-surface border border-border rounded-lg overflow-x-auto">
          <table className="m-cards w-full text-left">
            <thead className="bg-canvas border-b border-border text-muted">
              <tr>
                <th className="p-4 font-medium">When</th>
                <th className="p-4 font-medium">What</th>
                <th className="p-4 font-medium">Firm</th>
                <th className="p-4 font-medium">Details</th>
                <th className="p-4 font-medium">By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => (
                <tr key={r.id} className="align-top">
                  <td data-label="When" className="p-4 text-muted whitespace-nowrap">{new Date(r.createdAt).toLocaleString()}</td>
                  <td data-label="What" className={`p-4 font-medium ${AUDIT_WARN.has(r.action) ? "text-danger" : "text-primary"}`}>{AUDIT_LABELS[r.action] ?? r.action}</td>
                  <td data-label="Firm" className="p-4 text-muted">
                    {r.firmId && r.action !== "firm_deleted" ? <Link href={`/super-admin/firms/${r.firmId}`} className="text-accent hover:underline">{r.firmName}</Link> : r.firmName ?? "-"}
                  </td>
                  <td data-label="Details" className="p-4 text-muted break-words">{r.detail || "-"}</td>
                  <td data-label="By" className="p-4 text-muted break-words">{r.adminEmail}{r.ip ? <span className="block text-xs">{r.ip}</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {state === "ready" && <Pager page={page} pageSize={pageSize} total={total} onPage={setPage} />}
    </div>
  );
}
