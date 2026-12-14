import { redirect } from "next/navigation";

/**
 * The firm's bare web address (/<slug>), which is what Super Admin shows as the "Workspace URL" when a firm is created.
 * There is no page of its own here, so it used to answer 404 (reported 2026-12-14 after a new firm's onboarding).
 * Send it to the dashboard: the middleware sends a signed-out visitor on to /<slug>/login, and the firm layout sends a firm
 * that has not finished onboarding to /<slug>/onboarding.
 */
export default async function FirmRoot({ params }: { params: Promise<{ firmSlug: string }> }) {
  const { firmSlug } = await params;
  redirect(`/${encodeURIComponent(firmSlug)}/dashboard`);
}
