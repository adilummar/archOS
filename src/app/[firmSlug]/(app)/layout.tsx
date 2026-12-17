import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { platformPrisma } from "@/lib/platform-db";
import { getSession, sessionVersionOf } from "@/lib/session";
import { firmHasModuleFor } from "@/lib/module-routes";
import { canUseCrm } from "@/lib/crm-access";
import { AppShell } from "./AppShell";

/**
 * Server guard for every firm page, before anything renders (audit ISO-01, ISO-03):
 * - a signed-in user who opens another firm's address goes to the same page of their own firm, so the other firm's name never shows;
 * - on a full page load, a page of a module the firm does not have goes to the dashboard;
 * - the Leads page is only for Admins and the people an Admin gave access to (ROLE-05); proposals keep their own guard.
 * Signed-out, outdated or deactivated sessions are left to the client shell, which already sends them to the sign-in page.
 */
export default async function FirmAppLayout({ children, params }: { children: React.ReactNode; params: Promise<{ firmSlug: string }> }) {
  const { firmSlug } = await params;
  const pathname = (await headers()).get("x-pathname") ?? `/${firmSlug}`;
  const session = await getSession().catch(() => null);
  if (session?.userId) {
    const user = await platformPrisma.user.findUnique({
      where: { id: session.userId },
      select: { status: true, sessionVersion: true, role: true, crmAccess: true, firm: { select: { slug: true, enabledFeatures: true, onboardingState: true } } },
    });
    if (user && user.status === "active" && user.sessionVersion === sessionVersionOf(session)) {
      if (user.firm.slug !== firmSlug) {
        const rest = pathname.startsWith(`/${firmSlug}/`) ? pathname.slice(firmSlug.length + 1) : "/dashboard";
        redirect(`/${user.firm.slug}${rest}`);
      }
      const onDashboard = pathname === `/${firmSlug}` || pathname.startsWith(`/${firmSlug}/dashboard`);
      if (!onDashboard && user.firm.onboardingState === "COMPLETED" && !firmHasModuleFor(pathname, user.firm.enabledFeatures)) {
        redirect(`/${firmSlug}/dashboard`);
      }
      const onLeads = pathname === `/${firmSlug}/crm` || pathname === `/${firmSlug}/crm/`;
      if (onLeads && !canUseCrm(user.role, user.crmAccess)) redirect(`/${firmSlug}/dashboard`);
    }
  }
  return <AppShell>{children}</AppShell>;
}
