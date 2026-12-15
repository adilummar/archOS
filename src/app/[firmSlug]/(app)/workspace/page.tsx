import { redirect } from "next/navigation";

/**
 * The separate Team Workspace page is retired. Everything Staff did here now lives on the Staff dashboard (workday and task timers,
 * assigned work queue, client revisions, stale-session declaration) and the Attendance page (correction requests). Old bookmarks and
 * links keep working: every role lands on the dashboard.
 */
export default async function WorkspaceRedirect({ params }: { params: Promise<{ firmSlug: string }> }) {
  const { firmSlug } = await params;
  redirect(`/${firmSlug}/dashboard`);
}
