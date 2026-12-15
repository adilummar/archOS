"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FolderPlus, CheckSquare, ChevronRight, Plus, CalendarPlus, MapPin } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";

interface AttendanceTimerTileProps {
  firmSlug: string;
  firmId?: string;
  userId?: string;
  role?: string;
}

export function AttendanceTimerTile({
  firmSlug,
  role,
}: AttendanceTimerTileProps) {
  const router = useRouter();
  // Quick Actions for Admin / Team Lead / Accounts. Staff never render this tile: their dashboard shows the timers and the work queue instead.
  const enabledFeatures = useAuthStore((s) => s.firm?.enabledFeatures);

  // "+" menu: schedule a meeting / site visit. Admin and Team Lead only (the API allows nobody else), and only for the features
  // the firm has switched on (MEETINGS / SITE_REPORTS), the same gating as the sidebar entries.
  const canSchedule = role === "admin" || role === "team_lead";
  const plusItems = canSchedule
    ? [
        { key: "meeting", label: "Schedule Meeting", hint: "Plan a project meeting.", Icon: CalendarPlus, feature: "MEETINGS", href: `/${firmSlug}/meetings?new=1` },
        { key: "site-visit", label: "Schedule Site Visit", hint: "Plan a visit to a project site.", Icon: MapPin, feature: "SITE_REPORTS", href: `/${firmSlug}/site-reports?new=1` },
      ].filter((i) => enabledFeatures?.includes(i.feature))
    : [];
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  return (
    <article
      className="m-dash-quick t-accent col-span-1 flex flex-col justify-between"
      style={{
        padding: "18px 20px",
        minHeight: 236,
        boxSizing: "border-box",
      }}
    >
      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <div
            style={{
              fontFamily: "var(--font-sans), Poppins, sans-serif",
              fontSize: 16,
              fontWeight: 600,
              color: "#FFFFFF",
              letterSpacing: "-0.01em",
              lineHeight: 1.2,
            }}
          >
            Quick Actions
          </div>
          <div
            style={{
              fontSize: 11.5,
              color: "rgba(255, 255, 255, 0.72)",
              marginTop: 4,
              lineHeight: 1.3,
            }}
          >
            Create or access key areas quickly.
          </div>
        </div>

        {plusItems.length > 0 && (
          <div ref={menuRef} style={{ position: "relative", flexShrink: 0 }}>
            <button
              type="button"
              aria-label="Schedule a meeting or site visit"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              data-testid="quick-actions-plus"
              onClick={() => setMenuOpen((o) => !o)}
              style={{
                width: 32,
                height: 32,
                borderRadius: 8,
                display: "grid",
                placeItems: "center",
                cursor: "pointer",
                color: "#FFFFFF",
                background: menuOpen ? "rgba(255, 255, 255, 0.24)" : "rgba(255, 255, 255, 0.14)",
                border: "1px solid rgba(255, 255, 255, 0.22)",
                transition: "background 0.15s ease",
              }}
            >
              <Plus size={18} strokeWidth={2.2} style={{ transform: menuOpen ? "rotate(45deg)" : "none", transition: "transform 0.15s ease" }} />
            </button>

            {menuOpen && (
              <div
                role="menu"
                data-testid="quick-actions-plus-menu"
                style={{
                  position: "absolute",
                  top: 38,
                  right: 0,
                  zIndex: 20,
                  width: 236,
                  padding: 6,
                  borderRadius: 10,
                  background: "#16372A",
                  border: "1px solid rgba(255, 255, 255, 0.18)",
                  boxShadow: "0 12px 28px rgba(0, 0, 0, 0.45)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 2,
                }}
              >
                {plusItems.map(({ key, label, hint, Icon, href }) => (
                  <button
                    key={key}
                    type="button"
                    role="menuitem"
                    data-testid={`quick-actions-${key}`}
                    onClick={() => {
                      setMenuOpen(false);
                      router.push(href);
                    }}
                    className="hover:bg-white/10 focus-visible:bg-white/10"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      padding: "8px 10px",
                      borderRadius: 7,
                      background: "transparent",
                      border: "none",
                      cursor: "pointer",
                      textAlign: "left",
                      color: "#FFFFFF",
                      outline: "none",
                    }}
                  >
                    <Icon size={17} color="#9FE8B5" strokeWidth={2} style={{ flexShrink: 0 }} />
                    <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                      <span style={{ fontSize: 13, fontWeight: 500, lineHeight: 1.2 }}>{label}</span>
                      <span style={{ fontSize: 11, color: "rgba(255, 255, 255, 0.68)", lineHeight: 1.2 }}>{hint}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Action Rows */}
      <div style={{ display: "flex", flexDirection: "column", gap: 9, marginTop: "auto" }}>
        {/* Action 1: Create Project (Admin / Team Lead) or My Workspace (Staff) */}
        <button
          type="button"
          onClick={() => router.push(`/${firmSlug}/projects?new=1`)}
          style={{
            width: "100%",
            display: "flex",
            alignItems: "center",
            gap: 12,
            padding: "10px 12px",
            borderRadius: 8,
            background: "rgba(0, 0, 0, 0.16)",
            border: "1px solid rgba(255, 255, 255, 0.1)",
            cursor: "pointer",
            textAlign: "left",
            color: "#FFFFFF",
            transition: "all 0.15s ease",
            outline: "none",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = "rgba(255, 255, 255, 0.14)";
            e.currentTarget.style.borderColor = "rgba(255, 255, 255, 0.22)";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = "rgba(0, 0, 0, 0.16)";
            e.currentTarget.style.borderColor = "rgba(255, 255, 255, 0.1)";
          }}
          onFocus={(e) => {
            e.currentTarget.style.background = "rgba(255, 255, 255, 0.14)";
            e.currentTarget.style.borderColor = "rgba(255, 255, 255, 0.25)";
          }}
          onBlur={(e) => {
            e.currentTarget.style.background = "rgba(0, 0, 0, 0.16)";
            e.currentTarget.style.borderColor = "rgba(255, 255, 255, 0.1)";
          }}
        >
          <div
            style={{
              width: 36,
              height: 36,
              borderRadius: 8,
              background: "rgba(255, 255, 255, 0.14)",
              display: "grid",
              placeItems: "center",
              flexShrink: 0,
            }}
          >
            <FolderPlus size={18} color="#9FE8B5" strokeWidth={2} />
          </div>
          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
            <div
              style={{
                fontFamily: "var(--font-sans), Poppins, sans-serif",
                fontSize: 13,
                fontWeight: 500,
                color: "#FFFFFF",
                lineHeight: 1.2,
              }}
            >
              Create Project
            </div>
            <div
              style={{
                fontSize: 11,
                color: "rgba(255, 255, 255, 0.72)",
                lineHeight: 1.2,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              Start a new architecture project.
            </div>
          </div>
          <ChevronRight
            size={16}
            color="rgba(255, 255, 255, 0.55)"
            strokeWidth={2}
            style={{ flexShrink: 0 }}
          />
        </button>

        {/* Action 2: Create Task */}
        <button
          type="button"
          onClick={() => router.push(`/${firmSlug}/tasks?new=1`)}
          style={{
            width: "100%",
            display: "flex",
            alignItems: "center",
            gap: 12,
            padding: "10px 12px",
            borderRadius: 8,
            background: "rgba(0, 0, 0, 0.16)",
            border: "1px solid rgba(255, 255, 255, 0.1)",
            cursor: "pointer",
            textAlign: "left",
            color: "#FFFFFF",
            transition: "all 0.15s ease",
            outline: "none",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = "rgba(255, 255, 255, 0.14)";
            e.currentTarget.style.borderColor = "rgba(255, 255, 255, 0.22)";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = "rgba(0, 0, 0, 0.16)";
            e.currentTarget.style.borderColor = "rgba(255, 255, 255, 0.1)";
          }}
          onFocus={(e) => {
            e.currentTarget.style.background = "rgba(255, 255, 255, 0.14)";
            e.currentTarget.style.borderColor = "rgba(255, 255, 255, 0.25)";
          }}
          onBlur={(e) => {
            e.currentTarget.style.background = "rgba(0, 0, 0, 0.16)";
            e.currentTarget.style.borderColor = "rgba(255, 255, 255, 0.1)";
          }}
        >
          <div
            style={{
              width: 36,
              height: 36,
              borderRadius: 8,
              background: "rgba(255, 255, 255, 0.14)",
              display: "grid",
              placeItems: "center",
              flexShrink: 0,
            }}
          >
            <CheckSquare size={18} color="#9FE8B5" strokeWidth={2} />
          </div>
          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
            <div
              style={{
                fontFamily: "var(--font-sans), Poppins, sans-serif",
                fontSize: 13,
                fontWeight: 500,
                color: "#FFFFFF",
                lineHeight: 1.2,
              }}
            >
              Create Task
            </div>
            <div
              style={{
                fontSize: 11,
                color: "rgba(255, 255, 255, 0.72)",
                lineHeight: 1.2,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              Add work to an existing project.
            </div>
          </div>
          <ChevronRight
            size={16}
            color="rgba(255, 255, 255, 0.55)"
            strokeWidth={2}
            style={{ flexShrink: 0 }}
          />
        </button>
      </div>
    </article>
  );
}

export const QuickActionsTile = AttendanceTimerTile;
