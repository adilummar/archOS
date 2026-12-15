"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { statusLabel } from "@/lib/status-label";
import { isAtLimit } from "@/lib/project-usage";
import { STATE_LABELS, statusText, type SubscriptionStatus } from "@/lib/subscription";
import { plainButton, stateBadge } from "@/components/super-admin/platform-ui";
import { Pager, SearchBox } from "@/components/super-admin/ListControls";

function SubscriptionCell({ status }: { status: SubscriptionStatus }) {
  return (
    <>
      <span className={stateBadge(status.state)}>{STATE_LABELS[status.state]}</span>
      {status.state !== "open" && <div className="text-xs text-muted mt-1">{statusText(status)}</div>}
    </>
  );
}

export default function FirmsPage() {
  const [shown, setShown] = useState<any[]>([]);
  const [meta, setMeta] = useState({ total: 0, archivedCount: 0, page: 1, pageSize: 25 });
  const [showArchived, setShowArchived] = useState(false);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const router = useRouter();

  useEffect(() => {
    let current = true;
    const params = new URLSearchParams({ page: String(page), pageSize: "25", ...(q ? { q } : {}), ...(showArchived ? { archived: "1" } : {}) });
    fetch(`/api/v1/platform/firms?${params}`).then(r => {
      if (r.status === 401 || r.status === 403) {
        router.push("/super-admin/login");
        return null;
      }
      return r.ok ? r.json() : Promise.reject();
    }).then(d => {
      if (!current || !d) return;
      setShown(d.data);
      setMeta(d.meta);
      setState("ready");
    }).catch(() => { if (current) setState("error"); });
    return () => { current = false; };
  }, [router, q, page, showArchived]);

  const archived = { length: meta.archivedCount };

  return (
    <div className="max-w-5xl">
      <div className="flex items-center justify-between mb-6 m-wrap">
        <h1 className="text-2xl font-bold">{showArchived ? "Archived firms" : "Firms"}</h1>
        <div className="flex gap-2 flex-wrap">
          <SearchBox value={q} onSearch={(v) => { setPage(1); setQ(v); }} placeholder="Search name, web address or admin email" />
          {(archived.length > 0 || showArchived) && (
            <button type="button" onClick={() => { setPage(1); setShowArchived(!showArchived); }} className={plainButton}>{showArchived ? "Back to firms" : `Archived (${archived.length})`}</button>
          )}
          <Link href="/super-admin/firms/new" className="px-4 py-2 bg-accent text-white rounded font-medium hover:bg-accent-muted transition-colors">
            Create Firm
          </Link>
        </div>
      </div>

      <div className="bg-surface border border-border rounded-lg overflow-x-auto">
        <table className="m-cards w-full text-left">
          <thead className="bg-canvas border-b border-border text-muted">
            <tr>
              <th className="p-4 font-medium">Firm Name</th>
              <th className="p-4 font-medium">Slug</th>
              <th className="p-4 font-medium">Subscription</th>
              <th className="p-4 font-medium">Plan</th>
              <th className="p-4 font-medium">Live projects</th>
              <th className="p-4 font-medium">Initial Admin</th>
              <th className="p-4 font-medium">Onboarding</th>
              <th className="p-4 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {shown.map(f => (
              <tr key={f.id} className="hover:bg-canvas transition-colors">
                <td className="p-4 font-medium text-primary">{f.name}</td>
                <td data-label="Slug" className="p-4 text-muted">{f.slug}</td>
                <td data-label="Subscription" className="p-4">{f.archivedAt ? <span className="text-muted">Archived</span> : <SubscriptionCell status={f.subscription} />}</td>
                <td data-label="Plan" className="p-4 text-muted"><span className="px-2 py-1 bg-surface border border-border rounded text-xs uppercase tracking-wider font-medium">{f.planName}</span></td>
                <td data-label="Live projects" className={`p-4 ${isAtLimit({ live: f.liveProjects, limit: f.projectLimit }) ? "text-danger" : "text-muted"}`}>{f.liveProjects}{f.projectLimit !== null && ` of ${f.projectLimit}`}</td>
                <td data-label="Initial Admin" className="p-4 text-muted">{f.users?.[0]?.email || "None"}</td>
                <td data-label="Onboarding" className="p-4 text-muted">{statusLabel(f.onboardingState)}</td>
                <td data-label="Actions" className="p-4">
                  <Link href={`/super-admin/firms/${f.id}`} className="text-accent hover:underline font-medium">View</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {state === "error" && <p className="mt-4 text-danger">The firms could not be loaded. Try again.</p>}
      {state === "ready" && shown.length === 0 && <p className="mt-4 text-muted">{q ? "No firm matches your search." : showArchived ? "No archived firms." : "No firms yet."}</p>}
      <Pager page={meta.page} pageSize={meta.pageSize} total={meta.total} onPage={setPage} />
    </div>
  );
}
