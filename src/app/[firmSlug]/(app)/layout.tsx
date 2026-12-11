"use client";
/**
 * (firm-app) layout — wraps all firm portal pages with Sidebar + Topbar.
 * Redirects to login if no auth session.
 * Route group (app) ensures login page is NOT wrapped by this shell.
 * Task 2.3 + 2.4.
 */

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useParams, usePathname, useRouter } from "next/navigation";
import { Sidebar } from "@/components/layout/Sidebar";
import { Topbar } from "@/components/layout/Topbar";
import { ToastProvider } from "@/components/shared/Toast";
import { useAuthStore } from "@/lib/store/auth.store";
import { DBProvider } from "@/components/providers/DBProvider";
import { SampleDataBanner } from "@/components/shared/SampleDataBanner";
import { isSampleDataPage } from "@/lib/sample-data-pages";
import { clearTenantPersistedState } from "@/lib/reset-tenant-state";
import { SubscriptionBanner, SuspendedScreen } from "@/components/shared/SubscriptionBanner";

// Staff-only slide-over: its code is only downloaded the first time it is opened, and it is mounted only while open.
const MyWorkPanel = dynamic(() => import("@/components/my-work/MyWorkPanel").then((m) => m.MyWorkPanel), { ssr: false });

/** Map pathname segment → human readable page title */
function getPageTitle(pathname: string): string {
  const segments = pathname.split("/").filter(Boolean);
  // Remove firmSlug (first segment)
  const routeSegments = segments.slice(1);
  if (routeSegments.length === 0) return "Dashboard";

  const primary = routeSegments[0];
  if (primary === "dashboard") return "Dashboard";
  if (primary === "staff") {
    return routeSegments.length > 1 ? "Team Profile" : "Team Directory";
  }
  if (primary === "projects") {
    return routeSegments.length > 1 ? "Project Workspace" : "Projects";
  }
  if (primary === "tasks") return "Tasks & Approvals";
  if (primary === "my-desk") return "My Desk";
  if (primary === "notifications") return "Alert Centre";
  if (primary === "attendance") return "Attendance";
  if (primary === "settings") return "Settings";
  if (primary === "time") return "Time Tracker";
  if (primary === "leave") return "Leave";
  if (primary === "meetings") return "Meetings";
  if (primary === "rfi") return "RFIs";
  if (primary === "site-reports") return "Site Reports";
  if (primary === "crm") return "Leads";
  if (primary === "clients") return "Clients";
  if (primary === "finance") return "Finance";
  if (primary === "change-requests") return "Change Requests";
  if (primary === "variation-orders") return "Variation Orders";

  return primary.charAt(0).toUpperCase() + primary.slice(1);
}

export default function FirmAppLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const params = useParams<{ firmSlug: string }>();
  const pathname = usePathname();
  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [myWorkOpen, setMyWorkOpen] = useState(false);

  // Intercept uncompleted onboarding and unauthorized feature access
  useEffect(() => {
    if (!firm) return;
    if (firm.onboardingState !== "COMPLETED") {
      if (!pathname.includes("/onboarding")) {
        router.replace(`/${params.firmSlug}/onboarding`);
      }
      return;
    }

    // Map segments to feature keys
    const featureMap: Record<string, string> = {
      dashboard: "DASHBOARD",
      staff: "STAFF",
      projects: "PROJECTS",
      tasks: "TASKS",
      attendance: "ATTENDANCE",
      time: "TIME",
      leave: "LEAVE",
      meetings: "MEETINGS",
      rfi: "RFI",
      "site-reports": "SITE_REPORTS",
      crm: "CRM",
      clients: "CRM|FINANCE",
      finance: "FINANCE",
      "change-requests": "CHANGE_REQUESTS",
      "variation-orders": "VARIATION_ORDERS"
    };

    const segment = pathname.split("/").pop() ?? "";
    const requiredFeature = featureMap[segment];
    if (requiredFeature && !requiredFeature.split("|").some((f) => firm.enabledFeatures.includes(f))) {
      router.replace(`/${params.firmSlug}/dashboard`);
    }
  }, [firm, pathname, params.firmSlug, router]);

  // Client-side redirect removed to prevent race conditions on hard reload.

  if (!user || !firm) {
    // DBProvider MUST be mounted here too (perf audit F-02c): on a fresh tab the persisted
    // (sessionStorage) auth store is empty, and nothing else would ever call /api/auth/me.
    // It stays at child index 0 in both returns so React preserves it across the swap.
    return (
      <>
      <DBProvider firmSlug={params.firmSlug} />
      <div
        style={{
          minHeight: "100vh",
          background: "var(--color-bg-canvas)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <span
          style={{
            width: 24,
            height: 24,
            border: "2px solid var(--color-border-strong)",
            borderTopColor: "var(--color-accent)",
            borderRadius: "50%",
            animation: "spin 0.7s linear infinite",
            display: "block",
          }}
        />
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </div>
      </>
    );
  }

  if (firm.subscription?.state === "suspended") {
    const signOut = async () => {
      await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
      useAuthStore.getState().logout();
      clearTenantPersistedState();
      window.location.href = `/${params.firmSlug}/login`;
    };
    return (
      <>
        <DBProvider firmSlug={params.firmSlug} />
        <SuspendedScreen firm={firm} onSignOut={signOut} />
      </>
    );
  }

  const pageTitle = getPageTitle(pathname);

  return (
    <>
      {/* DB data bridge — fetches from PostgreSQL and hydrates Zustand (kept at index 0, see above) */}
      <DBProvider firmSlug={params.firmSlug} />
      <ToastProvider />
      <div className="m-shell flex h-screen overflow-hidden bg-[#080808]">
        <Sidebar
          firmSlug={params.firmSlug}
          collapsed={sidebarCollapsed}
          onToggle={() => setSidebarCollapsed((v) => !v)}
          mobileOpen={mobileOpen}
          onCloseMobile={() => setMobileOpen(false)}
          onOpenMyWork={user.role === "staff" ? () => setMyWorkOpen(true) : undefined}
        />
        <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden relative">
          <Topbar title={pageTitle} firmSlug={params.firmSlug} onToggleMobile={() => setMobileOpen(true)} />
          <main
            data-app-scroll
            className="flex-1 overflow-y-auto"
            style={{
              background: "var(--color-bg-canvas)",
            }}
          >
            <SubscriptionBanner firm={firm} isAdmin={user.role === "admin"} />
            {isSampleDataPage(pathname) && <SampleDataBanner />}
            {children}
          </main>
        </div>
      </div>
      {user.role === "staff" && myWorkOpen && <MyWorkPanel onClose={() => setMyWorkOpen(false)} />}
    </>
  );
}
