"use client";

import { SiteReportsPanel } from "@/components/events/SiteReportsPanel";
import type { Project } from "@/lib/store/types";

/** Site reports of one project, from the database (this tab is not mounted today; kept as a thin wrapper over the shared panel). */
export function SiteReportsTab({ project }: { project: Project }) {
  return <SiteReportsPanel projectId={project.id} />;
}
