"use client";
/**
 * Meetings page: every meeting in the caller's scope (Admin all, Team Lead their projects, Staff their projects; Accounts see counts only).
 * Scheduled / held / cancelled, overdue flagged. The feature flag (MEETINGS) is enforced by the app layout (redirect) and the API.
 */
import { useParams } from "next/navigation";
import { EventPanel } from "@/components/events/EventPanel";

export default function MeetingsPage() {
  const params = useParams<{ firmSlug: string }>();
  return (
    <div style={{ padding: "24px clamp(16px, 3vw, 40px)", maxWidth: 1100, margin: "0 auto" }}>
      <div style={{ marginBottom: 16 }}>
        <h1 style={{ fontSize: 22, fontWeight: 700, color: "#F5F2EB", margin: 0 }}>Meetings</h1>
        <div style={{ fontSize: 13, color: "#8C877D", marginTop: 4 }}>Scheduled, held and cancelled meetings across your projects.</div>
      </div>
      <EventPanel kind="meeting" firmSlug={params.firmSlug} />
    </div>
  );
}
