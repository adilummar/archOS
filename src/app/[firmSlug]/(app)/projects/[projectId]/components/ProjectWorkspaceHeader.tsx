"use client";

import React from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import type { Project } from "@/lib/store/types";

export type WorkspaceTabId = "description" | "overview" | "task";

interface ProjectWorkspaceHeaderProps {
  project: Project & {
    client?: { name: string; company?: string } | null;
    teamLead?: { id: string; name: string; avatarInitials: string; avatarColor: string } | null;
    staffMembers?: Array<{
      user: { id: string; name: string; avatarInitials: string; avatarColor: string; role: string };
    }>;
  };
  firmSlug: string;
  activeTab: WorkspaceTabId;
  onTabChange: (tabId: WorkspaceTabId) => void;
}

const TABS: Array<{ id: WorkspaceTabId; label: string }> = [
  { id: "description", label: "Description" },
  { id: "overview", label: "Overview" },
  { id: "task", label: "Task" },
];

export function ProjectWorkspaceHeader({
  project,
  firmSlug,
  activeTab,
  onTabChange,
}: ProjectWorkspaceHeaderProps) {
  const clientName = project.client?.name || project.clientName || "Direct Client";
  const location = project.location || "Location not specified";

  const handleKeyDown = (e: React.KeyboardEvent, index: number) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      const nextTab = TABS[(index + 1) % TABS.length].id;
      onTabChange(nextTab);
      const nextBtn = document.getElementById(`tab-${nextTab}`);
      nextBtn?.focus();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      const prevTab = TABS[(index - 1 + TABS.length) % TABS.length].id;
      onTabChange(prevTab);
      const prevBtn = document.getElementById(`tab-${prevTab}`);
      prevBtn?.focus();
    }
  };

  return (
    <header
      style={{
        backgroundColor: "#080808",
        borderBottom: "1px solid rgba(255, 255, 255, 0.08)",
        padding: "24px 32px 0 32px",
        fontFamily: "var(--font-sans)",
      }}
      className="pw-header"
    >
      {/* ── Top Bar: Breadcrumb + Brand Mark ── */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 16,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
          <Link
            href={`/${firmSlug}/projects`}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              color: "#9E9891",
              textDecoration: "none",
              fontWeight: 400,
              transition: "color 0.15s ease",
            }}
            onMouseEnter={(e) => (e.currentTarget.style.color = "#FFFFFF")}
            onMouseLeave={(e) => (e.currentTarget.style.color = "#9E9891")}
          >
            <ArrowLeft size={14} strokeWidth={1.8} />
            <span>Projects</span>
          </Link>
          <span style={{ color: "rgba(255, 255, 255, 0.2)" }}>/</span>
          <span style={{ color: "#FFFFFF", fontWeight: 500 }}>{project.name}</span>
        </div>

        <div
          style={{
            fontFamily: "var(--font-sans)",
            fontSize: "22px",
            fontWeight: 300,
            letterSpacing: "-0.01em",
            color: "#BDB8B2",
            userSelect: "none",
            textTransform: "lowercase",
          }}
        >
          arch os
        </div>
      </div>

      {/* ── Title Row: Project Identity + Tabs ── */}
      <div
        style={{
          display: "flex",
          alignItems: "flex-end",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 20,
        }}
      >
        {/* Project Name and Meta */}
        <div style={{ paddingBottom: 16 }}>
          <h1
            style={{
              fontSize: 32,
              fontWeight: 400,
              color: "#FFFFFF",
              margin: "0 0 6px 0",
              lineHeight: 1.15,
              letterSpacing: "-0.01em",
            }}
          >
            {project.name}
          </h1>
          <div
            style={{
              fontSize: 13,
              color: "#CFCAC4",
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <span>{clientName}</span>
            <span style={{ color: "rgba(255, 255, 255, 0.2)" }}>·</span>
            <span>{location}</span>
          </div>
        </div>

        {/* Tab Strip */}
        <nav
          role="tablist"
          aria-label="Project Workspace Tabs"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 4,
          }}
        >
          {TABS.map((tab, idx) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                id={`tab-${tab.id}`}
                role="tab"
                aria-selected={isActive}
                aria-controls={`tabpanel-${tab.id}`}
                tabIndex={isActive ? 0 : -1}
                onClick={() => onTabChange(tab.id)}
                onKeyDown={(e) => handleKeyDown(e, idx)}
                style={{
                  background: "transparent",
                  border: "none",
                  borderBottom: `2px solid ${isActive ? "#6FDC95" : "transparent"}`,
                  color: isActive ? "#FFFFFF" : "#CFCAC4",
                  fontSize: 13,
                  fontWeight: isActive ? 500 : 400,
                  padding: "10px 18px",
                  cursor: "pointer",
                  transition: "all 0.15s ease",
                  outline: "none",
                  marginBottom: -1,
                  whiteSpace: "nowrap",
                }}
                onMouseEnter={(e) => {
                  if (!isActive) e.currentTarget.style.color = "#FFFFFF";
                }}
                onMouseLeave={(e) => {
                  if (!isActive) e.currentTarget.style.color = "#CFCAC4";
                }}
                onFocus={(e) => {
                  if (!isActive) e.currentTarget.style.color = "#FFFFFF";
                }}
                onBlur={(e) => {
                  if (!isActive) e.currentTarget.style.color = "#CFCAC4";
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
