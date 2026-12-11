"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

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

const LABELS: Record<string, string> = {
  signed_in: "Signed in",
  sign_in_failed: "Sign-in failed",
  sign_in_blocked: "Sign-in blocked",
  password_changed: "Changed own password",
  two_step_enabled: "Two-step login on",
  two_step_disabled: "Two-step login off",
  recovery_code_used: "Recovery code used",
  firm_created: "Firm created",
  firm_updated: "Firm details changed",
  plan_changed: "Plan changed",
  project_limit_changed: "Project limit changed",
  plan_created: "Plan added",
  plan_updated: "Plan edited",
  features_changed: "Modules changed",
  firm_suspended: "Firm suspended",
  firm_activated: "Firm activated",
  firm_deleted: "Firm deleted",
  user_password_reset: "Password reset",
  subscription_changed: "Subscription changed",
  billing_details_changed: "Billing details changed",
  invoice_created: "Invoice created",
  invoice_paid: "Payment recorded",
  invoice_cancelled: "Invoice cancelled",
};
const WARN = new Set(["sign_in_failed", "sign_in_blocked", "two_step_disabled", "recovery_code_used", "firm_suspended", "firm_deleted", "invoice_cancelled"]);

export default function ActivityPage() {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");

  const load = useCallback(async (after: string | null) => {
    try {
      const res = await fetch(`/api/v1/platform/audit${after ? `?cursor=${encodeURIComponent(after)}` : ""}`);
      if (!res.ok) throw new Error();
      const { data } = await res.json();
      setRows((prev) => (after ? [...prev, ...data.rows] : data.rows));
      setCursor(data.nextCursor);
      setState("ready");
    } catch {
      setState("error");
    }
  }, []);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- state is set after the request answers
  useEffect(() => { void load(null); }, [load]);

  return (
    <div className="max-w-5xl">
      <h1 className="text-2xl font-bold mb-2">Activity</h1>
      <p className="text-muted mb-6">Everything done in this portal. Entries cannot be edited or deleted, and stay after a firm is removed.</p>

      {state === "error" && <div className="mb-4 p-3 bg-danger/10 text-danger rounded border border-danger/20">Could not load the activity. <button className="underline" onClick={() => load(null)}>Try again</button></div>}
      {state === "loading" && <p className="text-muted">Loading...</p>}
      {state === "ready" && rows.length === 0 && <p className="text-muted">Nothing recorded yet.</p>}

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
                  <td data-label="What" className={`p-4 font-medium ${WARN.has(r.action) ? "text-danger" : "text-primary"}`}>{LABELS[r.action] ?? r.action}</td>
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
      {cursor && state === "ready" && (
        <button onClick={() => load(cursor)} className="mt-4 px-4 py-2 border border-border rounded font-medium text-primary hover:bg-canvas transition-colors">Show older</button>
      )}
    </div>
  );
}
