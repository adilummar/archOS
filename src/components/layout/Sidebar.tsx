"use client";
/**
 * Sidebar — Arch OS Obsidian navigation rail.
 * Authoritative Reference: arch-os-staff-attendance.html & user design screenshot
 * - 64px width, full height (100vh), continuous rail flush with top and bottom.
 * - Border-right: 1px solid #1D1D1D, background #0B0B0B.
 * - Icon buttons: 40x40px, rounded 10px, centered grid.
 * - Active item: background #16241C, icon #6FC08F.
 * - Inactive item: color #8C8C8C.
 * - Navigation sequence:
 *   1. Menu (···) — toggles overflow module drawer/popover
 *   2. Home (Dashboard)
 *   3. Projects
 *   4. Tasks
 *   5. Staff (Staff, Attendance & Leave)
 *   6. Alert Centre (the real one for firms with ALERTS; a "coming soon" page otherwise)
 *   7. Spacer (flex: 1)
 *   8. Settings (pinned bottom)
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuthStore } from "../../lib/store/auth.store";
import type { Role } from "../../lib/store/types";
import { MobileNav, type MobileNavItem } from "./MobileNav";
import {
  Users,
  UserCheck,
  Calendar,
  Clock,
  Briefcase,
  Target,
  FileText,
  FileQuestion,
  GitPullRequest,
  Receipt,
  Layers,
  X,
  Settings,
  ClipboardList,
} from "lucide-react";

interface NavItem {
  id: string;
  label: string;
  href: string;
  icon: React.ReactNode;
  allowedRoles?: Role[];
  requiredFeature?: string;
}

export function Sidebar({
  firmSlug,
  mobileOpen = false,
  onCloseMobile,
  onOpenMyWork,
}: {
  firmSlug: string;
  collapsed?: boolean;
  onToggle?: () => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  /** Staff only: opens the My Work slide-over (rendered by the app layout). */
  onOpenMyWork?: () => void;
}) {
  const pathname = usePathname();
  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const [showMoreMenu, setShowMoreMenu] = useState(false);

  // The Modules panel closes with Escape (DASH-02); outside clicks hit the full-screen backdrop below.
  useEffect(() => {
    if (!showMoreMenu) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setShowMoreMenu(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [showMoreMenu]);

  const enabledFeatures = firm?.enabledFeatures ?? [];
  const userRole = user?.role as Role | undefined;

  const isFeatureAllowed = (feature?: string) => {
    if (!feature) return true;
    // "CRM|FINANCE": either module shows it.
    return feature.split("|").some((f) => enabledFeatures.includes(f));
  };

  const isRoleAllowed = (allowedRoles?: Role[]) => {
    if (!allowedRoles || allowedRoles.length === 0) return true;
    if (!userRole) return false;
    return allowedRoles.includes(userRole);
  };

  // Secondary items in overflow menu (toggled by the top ··· button)
  const secondaryItems: NavItem[] = [
    {
      id: "attendance",
      label: "Attendance",
      href: `/${firmSlug}/attendance`,
      icon: <UserCheck size={18} strokeWidth={1.8} />,
      requiredFeature: "ATTENDANCE",
      allowedRoles: ["admin", "team_lead", "staff", "accounts"],
    },
    {
      id: "leave",
      label: "Leave Requests",
      href: `/${firmSlug}/leave`,
      icon: <Calendar size={18} strokeWidth={1.8} />,
      requiredFeature: "LEAVE",
      allowedRoles: ["admin", "team_lead", "staff"],
    },
    {
      id: "meetings",
      label: "Meetings",
      href: `/${firmSlug}/meetings`,
      icon: <Users size={18} strokeWidth={1.8} />,
      requiredFeature: "MEETINGS",
      allowedRoles: ["admin", "team_lead"],
    },
    {
      id: "finance",
      label: "Finance",
      href: `/${firmSlug}/finance`,
      icon: <Receipt size={18} strokeWidth={1.8} />,
      requiredFeature: "FINANCE",
      allowedRoles: ["admin", "accounts"],
    },
    {
      id: "crm",
      label: "Leads",
      href: `/${firmSlug}/crm`,
      icon: <Target size={18} strokeWidth={1.8} />,
      requiredFeature: "CRM",
      allowedRoles: ["admin", "team_lead", "staff", "accounts"],
    },
    {
      id: "clients",
      label: "Clients",
      href: `/${firmSlug}/clients`,
      icon: <Briefcase size={18} strokeWidth={1.8} />,
      requiredFeature: "CRM|FINANCE",
      allowedRoles: ["admin", "accounts"],
    },
    {
      id: "site-reports",
      label: "Site Reports",
      href: `/${firmSlug}/site-reports`,
      icon: <FileText size={18} strokeWidth={1.8} />,
      requiredFeature: "SITE_REPORTS",
      allowedRoles: ["admin", "team_lead", "staff"],
    },
    {
      id: "rfi",
      label: "RFIs",
      href: `/${firmSlug}/rfi`,
      icon: <FileQuestion size={18} strokeWidth={1.8} />,
      requiredFeature: "RFI",
      allowedRoles: ["admin", "team_lead", "staff"],
    },
    {
      id: "change-requests",
      label: "Change Requests",
      href: `/${firmSlug}/change-requests`,
      icon: <GitPullRequest size={18} strokeWidth={1.8} />,
      requiredFeature: "CHANGE_REQUESTS",
      allowedRoles: ["admin", "team_lead"],
    },
    {
      id: "variation-orders",
      label: "Variation Orders",
      href: `/${firmSlug}/variation-orders`,
      icon: <Layers size={18} strokeWidth={1.8} />,
      requiredFeature: "VARIATION_ORDERS",
      allowedRoles: ["admin", "team_lead", "accounts"],
    },
  ];

  const visibleSecondary = secondaryItems.filter(
    (item) => isFeatureAllowed(item.requiredFeature) && isRoleAllowed(item.allowedRoles)
  );

  // Active state determinations matching authoritative design
  const isHomeActive = pathname === `/${firmSlug}/dashboard` || pathname === `/${firmSlug}`;
  const isProjectsActive = pathname.startsWith(`/${firmSlug}/projects`);
  const isTasksActive = pathname.startsWith(`/${firmSlug}/tasks`) && !pathname.includes("view=inbox");
  const isStaffActive =
    pathname.startsWith(`/${firmSlug}/staff`) ||
    pathname.startsWith(`/${firmSlug}/attendance`) ||
    pathname.startsWith(`/${firmSlug}/leave`);
  const isNotificationsActive = pathname.startsWith(`/${firmSlug}/notifications`);
  const isSettingsActive = pathname.startsWith(`/${firmSlug}/settings`);

  // Phone drawer: the same destinations and the same role / feature rules as the rail below.
  const at = (segment: string) => `/${firmSlug}/${segment}`;
  const canSee = (feature: string, roles: Role[]) => isFeatureAllowed(feature) && isRoleAllowed(roles);
  const mobileMain: MobileNavItem[] = [
    ...(isFeatureAllowed("DASHBOARD") ? [{ id: "home", label: "Home", href: at("dashboard"), active: isHomeActive, icon: <svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" /></svg> }] : []),
    ...(user?.role === "staff" && onOpenMyWork ? [{ id: "my-work", label: "My Work", onSelect: onOpenMyWork, icon: <ClipboardList size={20} strokeWidth={1.8} /> }] : []),
    ...(user?.role === "team_lead" ? [{ id: "my-desk", label: "My Desk", href: at("my-desk"), active: pathname.startsWith(at("my-desk")), icon: <ClipboardList size={20} strokeWidth={1.8} /> }] : []),
    ...(canSee("PROJECTS", ["admin", "team_lead", "staff"]) ? [{ id: "projects", label: "Projects", href: at("projects"), active: isProjectsActive, icon: <svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5z" /><path d="M3 13l9 5 9-5" /></svg> }] : []),
    ...(canSee("TASKS", ["admin", "team_lead", "staff"]) ? [{ id: "tasks", label: userRole === "staff" ? "Tasks" : "Tasks and approvals", href: at("tasks"), active: isTasksActive, icon: <svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="8" width="18" height="9" rx="4" /></svg> }] : []),
    ...(canSee("STAFF", ["admin", "team_lead", "accounts"]) ? [{ id: "team", label: "Team", href: at("staff"), active: pathname.startsWith(at("staff")), icon: <svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" /></svg> }] : []),
    { id: "alerts", label: enabledFeatures.includes("ALERTS") ? "Alert Centre" : "Alert Centre (coming soon)", href: at("notifications"), active: isNotificationsActive, icon: <svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></svg> },
    ...(user?.role === "admin" || user?.role === "team_lead" ? [{ id: "settings", label: "Settings", href: at("settings"), active: isSettingsActive, icon: <Settings size={20} strokeWidth={1.8} /> }] : []),
  ];
  const mobileModules: MobileNavItem[] = visibleSecondary.map((i) => ({ id: i.id, label: i.label, href: i.href, icon: i.icon, active: pathname.startsWith(i.href) }));

  const sidebarContent = (
    <nav
      aria-label="Main"
      className="rail"
      style={{
        position: "relative",
        width: 64,
        height: "100vh",
        margin: 0,
        borderRight: "1px solid #1D1D1D",
        borderLeft: 0,
        borderTop: 0,
        borderBottom: 0,
        borderRadius: 0,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        padding: "20px 0",
        gap: 8,
        boxSizing: "border-box",
        background: "var(--color-bg-sidebar)",
        zIndex: 40,
        flexShrink: 0,
      }}
    >
      {/* 1. Menu (···) — Toggles secondary navigation modules */}
      <div style={{ position: "relative" }}>
        <button
          type="button"
          aria-label="All modules"
          aria-expanded={showMoreMenu}
          aria-haspopup="true"
          title="All modules"
          onClick={() => setShowMoreMenu((v) => !v)}
          className={showMoreMenu ? "on" : ""}
          style={{
            width: 40,
            height: 40,
            border: 0,
            background: showMoreMenu ? "#16241C" : "transparent",
            color: showMoreMenu ? "#6FC08F" : "#8C8C8C",
            borderRadius: 10,
            display: "grid",
            placeItems: "center",
            cursor: "pointer",
            transition: "all 150ms ease",
          }}
        >
          <svg className="ic" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="2.5" />
          </svg>
        </button>

        {showMoreMenu && (
          <>
            <div
              style={{ position: "fixed", inset: 0, zIndex: 49 }}
              onClick={() => setShowMoreMenu(false)}
            />
            <div
              role="dialog"
              aria-label="Modules"
              style={{
                position: "absolute",
                left: "calc(100% + 14px)",
                top: -8,
                width: 220,
                background: "linear-gradient(160deg, #222220 0%, #161615 100%)",
                border: "1px solid #2B2B2B",
                borderRadius: 12,
                padding: "8px 6px",
                display: "flex",
                flexDirection: "column",
                gap: 4,
                zIndex: 50,
                boxShadow: "0 12px 36px rgba(0, 0, 0, 0.75)",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "4px 10px 8px",
                  borderBottom: "1px solid #2B2B2B",
                  fontSize: 11,
                  fontWeight: 600,
                  textTransform: "uppercase",
                  letterSpacing: "0.06em",
                  color: "#8C8C8C",
                }}
              >
                <span>Modules</span>
                <button
                  type="button"
                  aria-label="Close modules"
                  title="Close"
                  onClick={() => setShowMoreMenu(false)}
                  style={{
                    background: "none",
                    border: 0,
                    color: "#8C8C8C",
                    cursor: "pointer",
                    padding: 6,
                    margin: -6,
                    display: "grid",
                    placeItems: "center",
                  }}
                >
                  <X size={14} />
                </button>
              </div>

              {visibleSecondary.map((sItem) => {
                const isSecActive = pathname.startsWith(sItem.href);
                return (
                  <Link
                    key={sItem.id}
                    href={sItem.href}
                    onClick={() => {
                      setShowMoreMenu(false);
                      onCloseMobile?.();
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      padding: "8px 12px",
                      borderRadius: 8,
                      fontSize: 13,
                      fontFamily: "var(--font-sans)",
                      color: isSecActive ? "#6FC08F" : "var(--color-text-head)",
                      background: isSecActive ? "#16241C" : "transparent",
                      textDecoration: "none",
                      transition: "background 150ms ease, color 150ms ease",
                    }}
                    onMouseEnter={(e) => {
                      if (!isSecActive) {
                        e.currentTarget.style.background = "rgba(255, 255, 255, 0.06)";
                      }
                    }}
                    onMouseLeave={(e) => {
                      if (!isSecActive) {
                        e.currentTarget.style.background = "transparent";
                      }
                    }}
                  >
                    <span style={{ color: isSecActive ? "#6FC08F" : "#8C8C8C" }}>{sItem.icon}</span>
                    <span>{sItem.label}</span>
                  </Link>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* 2. Home (Dashboard) */}
      {isFeatureAllowed("DASHBOARD") && (
        <Link
          href={`/${firmSlug}/dashboard`}
          aria-label="Home"
          title="Home"
          className={isHomeActive ? "on" : ""}
          onClick={onCloseMobile}
          style={{
            width: 40,
            height: 40,
            border: 0,
            borderRadius: 10,
            display: "grid",
            placeItems: "center",
            textDecoration: "none",
            background: isHomeActive ? "#16241C" : "transparent",
            color: isHomeActive ? "#6FC08F" : "#8C8C8C",
            transition: "all 150ms ease",
          }}
        >
          <svg className="ic" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
          </svg>
        </Link>
      )}

      {/* My Work — Staff only: slide-over with the person's own work (never rendered for Admin / Team Lead / Accounts) */}
      {user?.role === "staff" && onOpenMyWork && (
        <button
          type="button"
          aria-label="My Work"
          title="My Work"
          data-testid="mywork-open"
          onClick={() => { onCloseMobile?.(); onOpenMyWork(); }}
          style={{ width: 40, height: 40, border: 0, borderRadius: 10, display: "grid", placeItems: "center", background: "transparent", color: "#8C8C8C", cursor: "pointer", transition: "all 150ms ease" }}
        >
          <ClipboardList size={20} strokeWidth={1.8} />
        </button>
      )}

      {/* My Desk — Team Lead only: what is waiting on me, my own tasks, my projects (page: /my-desk) */}
      {user?.role === "team_lead" && (
        <Link
          href={`/${firmSlug}/my-desk`}
          aria-label="My Desk"
          title="My Desk"
          data-testid="mydesk-open"
          className={pathname.startsWith(`/${firmSlug}/my-desk`) ? "on" : ""}
          onClick={onCloseMobile}
          style={{
            width: 40,
            height: 40,
            border: 0,
            borderRadius: 10,
            display: "grid",
            placeItems: "center",
            textDecoration: "none",
            background: pathname.startsWith(`/${firmSlug}/my-desk`) ? "#16241C" : "transparent",
            color: pathname.startsWith(`/${firmSlug}/my-desk`) ? "#6FC08F" : "#8C8C8C",
            transition: "all 150ms ease",
          }}
        >
          <ClipboardList size={20} strokeWidth={1.8} />
        </Link>
      )}

      {/* 3. Projects */}
      {isFeatureAllowed("PROJECTS") && isRoleAllowed(["admin", "team_lead", "staff"]) && (
        <Link
          href={`/${firmSlug}/projects`}
          aria-label="Projects"
          title="Projects"
          className={isProjectsActive ? "on" : ""}
          onClick={onCloseMobile}
          style={{
            width: 40,
            height: 40,
            border: 0,
            borderRadius: 10,
            display: "grid",
            placeItems: "center",
            textDecoration: "none",
            background: isProjectsActive ? "#16241C" : "transparent",
            color: isProjectsActive ? "#6FC08F" : "#8C8C8C",
            transition: "all 150ms ease",
          }}
        >
          <svg className="ic" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 3l9 5-9 5-9-5z" />
            <path d="M3 13l9 5 9-5" />
          </svg>
        </Link>
      )}

      {/* 4. Tasks */}
      {isFeatureAllowed("TASKS") && isRoleAllowed(["admin", "team_lead", "staff"]) && (
        <Link
          href={`/${firmSlug}/tasks`}
          aria-label="Tasks"
          title={userRole === "staff" ? "Tasks" : "Tasks and approvals"}
          className={isTasksActive ? "on" : ""}
          onClick={onCloseMobile}
          style={{
            width: 40,
            height: 40,
            border: 0,
            borderRadius: 10,
            display: "grid",
            placeItems: "center",
            textDecoration: "none",
            background: isTasksActive ? "#16241C" : "transparent",
            color: isTasksActive ? "#6FC08F" : "#8C8C8C",
            transition: "all 150ms ease",
          }}
        >
          <svg className="ic" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="8" width="18" height="9" rx="4" />
          </svg>
        </Link>
      )}

      {/* 5. Staff */}
      {isFeatureAllowed("STAFF") && isRoleAllowed(["admin", "team_lead", "accounts"]) && (
        <Link
          href={`/${firmSlug}/staff`}
          aria-label="Team"
          title="Team"
          className={isStaffActive ? "on" : ""}
          onClick={onCloseMobile}
          style={{
            width: 40,
            height: 40,
            border: 0,
            borderRadius: 10,
            display: "grid",
            placeItems: "center",
            textDecoration: "none",
            background: isStaffActive ? "#16241C" : "transparent",
            color: isStaffActive ? "#6FC08F" : "#8C8C8C",
            transition: "all 150ms ease",
          }}
        >
          <svg className="ic" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="8" r="4" />
            <path d="M4 21c0-4 4-6 8-6s8 2 8 6" />
          </svg>
        </Link>
      )}

      {/* 6. Alert Centre ("coming soon" page for firms without the ALERTS feature) */}
      <Link
        href={`/${firmSlug}/notifications`}
        aria-label="Alert Centre"
        title={firm?.enabledFeatures?.includes("ALERTS") ? "Alert Centre" : "Alert Centre (coming soon)"}
        className={isNotificationsActive ? "on" : ""}
        onClick={onCloseMobile}
        style={{
          width: 40,
          height: 40,
          border: 0,
          borderRadius: 10,
          display: "grid",
          placeItems: "center",
          textDecoration: "none",
          background: isNotificationsActive ? "#16241C" : "transparent",
          color: isNotificationsActive ? "#6FC08F" : "#8C8C8C",
          transition: "all 150ms ease",
        }}
      >
        <svg className="ic" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="M3 7l9 6 9-6" />
        </svg>
      </Link>

      {/* 7. Flexible Spacer */}
      <div style={{ flex: 1 }} />

      {/* 8. Pinned Settings Item (Authorized roles) */}
      {(user?.role === "admin" || user?.role === "team_lead") && (
        <Link
          href={`/${firmSlug}/settings`}
          aria-label="Settings"
          title="Settings"
          className={isSettingsActive ? "on" : ""}
          onClick={onCloseMobile}
          style={{
            width: 40,
            height: 40,
            border: 0,
            borderRadius: 10,
            display: "grid",
            placeItems: "center",
            textDecoration: "none",
            background: isSettingsActive ? "#16241C" : "transparent",
            color: isSettingsActive ? "#6FC08F" : "#8C8C8C",
            transition: "all 150ms ease",
          }}
        >
          <Settings size={20} strokeWidth={1.8} />
        </Link>
      )}
    </nav>
  );

  return (
    <>
      {/* Desktop fixed sidebar */}
      <div className="hidden md:block" style={{ width: 64, flexShrink: 0 }}>
        <div style={{ position: "fixed", top: 0, left: 0, bottom: 0, zIndex: showMoreMenu ? 70 : 40, width: 64 }}>
          {sidebarContent}
        </div>
      </div>

      {/* Mobile drawer overlay */}
      {mobileOpen && (
        <div className="md:hidden" style={{ position: "fixed", inset: 0, zIndex: 60, display: "flex" }}>
          <div
            style={{ position: "fixed", inset: 0, background: "rgba(0, 0, 0, 0.7)" }}
            onClick={onCloseMobile}
          />
          <div style={{ position: "relative", zIndex: 61 }}>
            <MobileNav firmName={firm?.name ?? "Arch OS"} main={mobileMain} modules={mobileModules} onClose={() => onCloseMobile?.()} />
          </div>
        </div>
      )}
    </>
  );
}

export default Sidebar;
