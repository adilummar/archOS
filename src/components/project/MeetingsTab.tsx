"use client";

import { useAuthStore } from "@/lib/store/auth.store";
import { EventPanel } from "@/components/events/EventPanel";
import type { Project } from "@/lib/store/types";

interface MeetingsTabProps {
  project: Project;
}

/** Project Meetings tab: the project's meetings from the database (scheduled / held / cancelled). */
export function MeetingsTab({ project }: MeetingsTabProps) {
  const firm = useAuthStore((s) => s.firm);
  return <EventPanel kind="meeting" projectId={project.id} firmSlug={firm?.slug ?? ""} />;
}
