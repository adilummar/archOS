"use client";

import { useAuthStore } from "@/lib/store/auth.store";
import { EventPanel } from "@/components/events/EventPanel";
import { LinkedReports, SiteReportsPanel } from "@/components/events/SiteReportsPanel";
import type { Project } from "@/lib/store/types";

interface SiteVisitsTabProps {
  project: Project;
}

/**
 * Project Site Visits tab: the project's site visits from the database (scheduled / held / cancelled), each with the site reports linked
 * to it, plus all the project's site reports below (a report may be linked to a visit or stand alone).
 */
export function SiteVisitsTab({ project }: SiteVisitsTabProps) {
  const firm = useAuthStore((s) => s.firm);
  return (
    <div>
      <EventPanel kind="siteVisit" projectId={project.id} firmSlug={firm?.slug ?? ""} renderExtra={(visit) => <LinkedReports visit={visit} />} />
      <div style={{ marginTop: 28 }}>
        <SiteReportsPanel projectId={project.id} />
      </div>
    </div>
  );
}
