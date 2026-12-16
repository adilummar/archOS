"use client";
/**
 * Topbar — page title, ⌘K search trigger, notification bell, user dropdown.
 * Sticky at top of content area.
 */

import { useRouter, usePathname } from "next/navigation";
import Link from "next/link";
import { useAlertCount } from "@/hooks/useAlerts";
import { Bell, Search, LogOut, ChevronDown, User, Settings, ArrowLeft, Menu } from "lucide-react";
import { useAuthStore } from "../../lib/store/auth.store";
import { ROLE_LABEL } from "@/lib/staff-profile-shared";
import { clearTenantPersistedState } from "../../lib/reset-tenant-state";
import { Avatar } from "../shared/Avatar";
import { useState } from "react";

interface TopbarProps {
  title: string;
  firmSlug: string;
}

export function Topbar({ title, firmSlug, onToggleMobile }: TopbarProps & { onToggleMobile?: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const isDashboard = pathname === `/${firmSlug}/dashboard` || pathname === `/${firmSlug}`;

  // Bell: unread alerts addressed to me, only for firms with the Alert Centre (ALERTS). Without it the bell stays inactive.
  const alertsOn = !!firm?.enabledFeatures?.includes("ALERTS");
  const { data: alertCount } = useAlertCount(firm?.id ?? "", alertsOn);
  const unreadAlerts = alertsOn ? alertCount?.unread ?? 0 : 0;

  const handleLogout = async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch (err) {
      console.error("Logout error", err);
    }
    useAuthStore.getState().logout();
    clearTenantPersistedState();
    window.location.href = `/${firmSlug}/login`;
  };

  return (
    <header
      className="m-topbar"
      style={{
        height: 52,
        borderBottom: "1px solid #2B2B2B",
        background: "rgba(8, 8, 8, 0.95)",
        backdropFilter: "blur(12px)",
        WebkitBackdropFilter: "blur(12px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "0 20px 0 24px",
        position: "sticky",
        top: 0,
        zIndex: 50,
        flexShrink: 0,
      }}
    >
      {/* Page title and Back to Dashboard */}
      <div className="m-min0" style={{ display: "flex", alignItems: "center", gap: 12 }}>
        {/* Phones have no sidebar rail: this opens the navigation drawer */}
        <button
          type="button"
          className="m-only m-flex"
          aria-label="Open menu"
          data-testid="topbar-menu"
          onClick={onToggleMobile}
          style={{ width: 44, height: 44, flex: "none", alignItems: "center", justifyContent: "center", border: 0, borderRadius: 10, background: "transparent", color: "var(--color-text-head)", marginRight: -8 }}
        >
          <Menu size={22} strokeWidth={1.8} />
        </button>
        {!isDashboard && (
          <Link
            className="m-hide"
            href={`/${firmSlug}/dashboard`}
            title="Back to Dashboard"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "4px 10px",
              borderRadius: "6px",
              background: "rgba(255, 255, 255, 0.05)",
              border: "1px solid #2B2B2B",
              color: "var(--color-text-secondary)",
              fontSize: 12,
              fontWeight: 500,
              textDecoration: "none",
              transition: "all 150ms ease",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = "var(--color-text-primary)";
              e.currentTarget.style.background = "rgba(255, 255, 255, 0.1)";
              e.currentTarget.style.borderColor = "var(--color-border-strong)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = "var(--color-text-secondary)";
              e.currentTarget.style.background = "rgba(255, 255, 255, 0.05)";
              e.currentTarget.style.borderColor = "var(--color-border)";
            }}
          >
            <ArrowLeft size={13} strokeWidth={2} />
            <span className="hidden sm:inline">Dashboard</span>
          </Link>
        )}
        <h1
          className="m-ellipsis"
          style={{
            fontSize: "var(--text-base)",
            fontFamily: "var(--font-display)",
            fontWeight: 600,
            color: "var(--color-text-primary)",
            margin: 0,
            letterSpacing: "-0.01em",
          }}
        >
          {title}
        </h1>
      </div>

      {/* Right actions */}
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        {/* Search trigger */}
        <button
          id="topbar-search"
          className="m-hide"
          title="Search (⌘K)"
          onClick={() => {
            // Will be connected to CommandPalette in task 11.1
          }}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "5px 12px",
            borderRadius: "var(--radius-sm)",
            background: "var(--color-bg-card)",
            border: "1px solid var(--color-border)",
            color: "var(--color-text-muted)",
            fontSize: "var(--text-sm)",
            cursor: "pointer",
            transition: "all var(--duration-fast)",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.borderColor = "var(--color-border-strong)";
            e.currentTarget.style.color = "var(--color-text-secondary)";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.borderColor = "var(--color-border)";
            e.currentTarget.style.color = "var(--color-text-muted)";
          }}
        >
          <Search size={13} strokeWidth={1.5} />
          <span>Search</span>
          <span
            style={{
              fontSize: 10,
              fontFamily: "var(--font-mono)",
              padding: "1px 5px",
              borderRadius: 3,
              background: "var(--color-bg-input)",
              border: "1px solid var(--color-border)",
            }}
          >
            ⌘K
          </span>
        </button>

        {/* Notification bell */}
        <button
          id="topbar-notifications"
          title={alertsOn ? (unreadAlerts ? `Alert Centre: ${unreadAlerts} unread for you` : "Alert Centre") : "Notifications are not available yet"}
          aria-label={alertsOn ? (unreadAlerts ? `Alert Centre, ${unreadAlerts} unread for you` : "Alert Centre") : "Notifications (not available yet)"}
          aria-disabled={alertsOn ? undefined : "true"}
          onClick={alertsOn ? () => router.push(`/${firmSlug}/notifications`) : undefined}
          data-testid="topbar-bell"
          style={{
            position: "relative",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            width: 36,
            height: 36,
            borderRadius: "var(--radius-sm)",
            background: "transparent",
            border: "none",
            color: "var(--color-icon, #BDB8B2)",
            cursor: "pointer",
            transition: "all var(--duration-fast)",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = "var(--color-bg-card-hover)";
            e.currentTarget.style.color = "var(--color-text-primary)";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = "transparent";
            e.currentTarget.style.color = "var(--color-icon, #BDB8B2)";
          }}
        >
          <Bell size={17} strokeWidth={1.5} />
          {unreadAlerts > 0 && (
            <span data-testid="topbar-bell-count" aria-hidden="true" style={{ position: "absolute", top: 3, right: 2, minWidth: 16, height: 16, padding: "0 4px", borderRadius: 8,
              background: "var(--color-status-over-text)", color: "var(--color-bg-sidebar)", fontSize: 10, fontWeight: 800, lineHeight: "16px", textAlign: "center", boxSizing: "border-box" }}>
              {unreadAlerts > 99 ? "99+" : unreadAlerts}
            </span>
          )}
        </button>

        {/* User dropdown */}
        <div style={{ position: "relative" }}>
          <button
            id="topbar-user-menu"
            onClick={() => setUserMenuOpen((v) => !v)}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 7,
              padding: "4px 8px",
              borderRadius: "var(--radius-sm)",
              background: userMenuOpen ? "var(--color-bg-card-hover)" : "transparent",
              border: "none",
              cursor: "pointer",
              transition: "all var(--duration-fast)",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = "var(--color-bg-card-hover)";
            }}
            onMouseLeave={(e) => {
              if (!userMenuOpen) e.currentTarget.style.background = "transparent";
            }}
          >
            {user && (
              <Avatar
                name={user.name}
                color={user.avatarColor}
                initials={user.avatarInitials}
                size="sm"
              />
            )}
            <ChevronDown
              size={12}
              strokeWidth={2}
              style={{
                color: "var(--color-text-muted)",
                transform: userMenuOpen ? "rotate(180deg)" : "none",
                transition: "transform var(--duration-fast)",
              }}
            />
          </button>

          {userMenuOpen && (
            <>
              {/* Backdrop */}
              <div
                style={{
                  position: "fixed",
                  inset: 0,
                  zIndex: 51,
                }}
                onClick={() => setUserMenuOpen(false)}
              />
              {/* Dropdown */}
              <div
                style={{
                  position: "absolute",
                  top: "calc(100% + 6px)",
                  right: 0,
                  width: 200,
                  background: "var(--color-bg-elevated)",
                  border: "1px solid var(--color-border-strong)",
                  borderRadius: "var(--radius-md)",
                  boxShadow: "var(--shadow-elevated)",
                  zIndex: 52,
                  overflow: "hidden",
                  padding: "4px",
                }}
              >
                {/* User info */}
                <div
                  style={{
                    padding: "8px 12px 10px",
                    borderBottom: "1px solid var(--color-border)",
                    marginBottom: 4,
                  }}
                >
                  <p
                    style={{
                      fontSize: "var(--text-sm)",
                      fontWeight: 500,
                      color: "var(--color-text-primary)",
                      margin: "0 0 2px",
                    }}
                  >
                    {user?.name}
                  </p>
                  <p
                    style={{
                      fontSize: "var(--text-xs)",
                      color: "var(--color-text-muted)",
                      margin: 0,
                      textTransform: "capitalize",
                    }}
                  >
                    {[user?.role ? ROLE_LABEL[user.role] ?? user.role : "", user?.designation].filter(Boolean).join(" · ")}
                  </p>
                </div>
                {/* Profile item */}
                <button
                  id="topbar-profile"
                  onClick={() => {
                    setUserMenuOpen(false);
                    if (user?.id) router.push(`/${firmSlug}/staff/${user.id}`);
                  }}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    width: "100%",
                    padding: "7px 10px",
                    borderRadius: "var(--radius-sm)",
                    background: "transparent",
                    border: "none",
                    color: "var(--color-text-secondary)",
                    fontSize: "var(--text-sm)",
                    cursor: "pointer",
                    textAlign: "left",
                    transition: "all var(--duration-fast)",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = "var(--color-bg-card-hover)";
                    e.currentTarget.style.color = "var(--color-text-primary)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = "transparent";
                    e.currentTarget.style.color = "var(--color-text-secondary)";
                  }}
                >
                  <User size={13} strokeWidth={1.5} />
                  Profile
                </button>
                {/* Settings item */}
                {(user?.role === "admin" || user?.role === "team_lead") && (
                  <button
                    id="topbar-settings"
                    onClick={() => {
                      setUserMenuOpen(false);
                      router.push(`/${firmSlug}/settings`);
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      width: "100%",
                      padding: "7px 10px",
                      borderRadius: "var(--radius-sm)",
                      background: "transparent",
                      border: "none",
                      color: "var(--color-text-secondary)",
                      fontSize: "var(--text-sm)",
                      cursor: "pointer",
                      textAlign: "left",
                      transition: "all var(--duration-fast)",
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.background = "var(--color-bg-card-hover)";
                      e.currentTarget.style.color = "var(--color-text-primary)";
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background = "transparent";
                      e.currentTarget.style.color = "var(--color-text-secondary)";
                    }}
                  >
                    <Settings size={13} strokeWidth={1.5} />
                    Settings
                  </button>
                )}
                {/* Logout */}
                <button
                  id="topbar-logout"
                  onClick={handleLogout}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    width: "100%",
                    padding: "7px 10px",
                    borderRadius: "var(--radius-sm)",
                    background: "transparent",
                    border: "none",
                    color: "var(--color-text-muted)",
                    fontSize: "var(--text-sm)",
                    cursor: "pointer",
                    textAlign: "left",
                    transition: "all var(--duration-fast)",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = "rgba(240,80,48,0.08)";
                    e.currentTarget.style.color = "var(--color-accent)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = "transparent";
                    e.currentTarget.style.color = "var(--color-text-muted)";
                  }}
                >
                  <LogOut size={13} strokeWidth={1.5} />
                  Sign out
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
