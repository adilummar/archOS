"use client";
/**
 * Site reports page: site visits and site reports across the caller's projects (Admin all, Team Lead their projects). Access stays limited to
 * Admin and Team Lead by site-reports/layout.tsx; the SITE_REPORTS flag is enforced by the app layout (redirect) and the API.
 */
import { useState } from "react";
import { useParams } from "next/navigation";
import { EventPanel } from "@/components/events/EventPanel";
import { LinkedReports, SiteReportsPanel } from "@/components/events/SiteReportsPanel";

export default function SiteReportsPage() {
  const params = useParams<{ firmSlug: string }>();
  const [view, setView] = useState<"visits" | "reports">("visits");
  const tab = (v: "visits" | "reports", text: string) => (
    <button type="button" onClick={() => setView(v)} aria-pressed={view === v}
      style={{ minHeight: 34, padding: "0 16px", borderRadius: 99, fontSize: 13, fontWeight: 600, cursor: "pointer", background: view === v ? "rgba(111,220,149,0.12)" : "transparent", color: view === v ? "#6FDC95" : "#CFCAC4", border: `1px solid ${view === v ? "#6FDC95" : "#2B2B2B"}` }}>{text}</button>
  );
  return (
    <div style={{ padding: "24px clamp(16px, 3vw, 40px)", maxWidth: 1100, margin: "0 auto" }}>
      <div style={{ marginBottom: 16 }}>
        <h1 style={{ fontSize: 22, fontWeight: 700, color: "#F5F2EB", margin: 0 }}>Site visits and reports</h1>
        <div style={{ fontSize: 13, color: "#8C877D", marginTop: 4 }}>Scheduled, held and cancelled site visits, and the daily site reports of your projects.</div>
      </div>
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>{tab("visits", "Site visits")}{tab("reports", "Site reports")}</div>
      {view === "visits"
        ? <EventPanel kind="siteVisit" firmSlug={params.firmSlug} renderExtra={(visit) => <LinkedReports visit={visit} />} />
        : <SiteReportsPanel />}
    </div>
  );
}
