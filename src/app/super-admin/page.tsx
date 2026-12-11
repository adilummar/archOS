"use client";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import type { Overview } from "@/services/platform-overview.service";
import { ErrorBox, plainButton, platformRequest, stateBadge } from "@/components/super-admin/platform-ui";
import { rupees } from "@/lib/billing";
import { dayText, STATE_LABELS, type SubscriptionState } from "@/lib/subscription";

const STATES: SubscriptionState[] = ["active", "trial", "open", "grace", "read_only", "suspended"];

function Figure({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="bg-surface border border-border p-5 rounded-lg">
      <h2 className="text-muted text-xs font-medium mb-1">{label}</h2>
      <p className="text-xl font-bold text-primary break-words">{value}</p>
      {note && <p className="text-xs text-muted mt-1">{note}</p>}
    </div>
  );
}

function Panel({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="bg-surface border border-border rounded-lg p-6 mb-6 max-md:p-4">
      <h2 className="text-lg font-bold">{title}</h2>
      {note && <p className="text-muted mt-1">{note}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

const firmLink = "text-accent hover:underline font-medium break-words";

export default function SuperAdminDashboard() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    platformRequest<Overview>("/api/v1/platform/overview").then((d) => { setData(d); setError(""); }).catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  return (
    <div className="max-w-5xl">
      <h1 className="text-2xl font-bold mb-6">Dashboard</h1>
      <ErrorBox text={error} />
      {error && <button type="button" onClick={load} className={plainButton}>Try again</button>}
      {!data && !error && <p className="text-muted">Loading...</p>}
      {data && (
        <>
          <div className="grid grid-cols-4 gap-4 mb-6 max-lg:grid-cols-2">
            <Figure label="Firms" value={String(data.firms)} note={data.archived ? `${data.archived} archived` : undefined} />
            <Figure label="Monthly income" value={rupees(data.money.monthly)} note="Paid periods running today, before GST" />
            <Figure label="Received this month" value={rupees(data.money.received)} />
            <Figure label="Waiting for payment" value={rupees(data.money.unpaid)} note={`${data.money.unpaidCount} unpaid invoice${data.money.unpaidCount === 1 ? "" : "s"}`} />
          </div>

          <div className="flex flex-wrap gap-x-5 gap-y-3 mb-6" data-testid="state-counts">
            {STATES.filter((s) => data.counts[s]).map((s) => (
              <span key={s} className="flex items-center gap-2"><span className={stateBadge(s)}>{STATE_LABELS[s]}</span><span className="text-primary font-medium">{data.counts[s]}</span></span>
            ))}
          </div>

          <Panel title="Needs your attention" note="Trials and paid periods ending within 7 days, late payments, unpaid invoices and firms at their project limit.">
            {data.attention.length === 0 ? <p className="text-muted">Nothing right now.</p> : (
              <ul className="divide-y divide-border">
                {data.attention.map((a) => (
                  <li key={a.firmId} className="py-3 flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <Link href={`/super-admin/firms/${a.firmId}`} className={firmLink}>{a.name}</Link>
                      {a.lines.map((l) => <p key={l} className="text-muted">{l}</p>)}
                    </div>
                    <span className={`${stateBadge(a.state)} shrink-0`}>{STATE_LABELS[a.state]}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title="Quiet firms" note="Nobody in the firm saved anything or checked in for 14 days.">
            {data.quiet.length === 0 ? <p className="text-muted">Every firm is in use.</p> : (
              <ul className="divide-y divide-border">
                {data.quiet.map((q) => (
                  <li key={q.firmId} className="py-3 flex items-start justify-between gap-4">
                    <Link href={`/super-admin/firms/${q.firmId}`} className={`${firmLink} min-w-0`}>{q.name}</Link>
                    <span className="text-muted text-right shrink-0">{q.lastUsedOn ? `Last used ${dayText(q.lastUsedOn)}` : "Never used"}</span>
                  </li>
                ))}
              </ul>
            )}
            {data.quietMore > 0 && <p className="text-muted mt-3">And {data.quietMore} more.</p>}
          </Panel>
        </>
      )}
    </div>
  );
}
