"use client";

import { useRouter } from "next/navigation";
import { FolderPlus, CheckSquare, ChevronRight } from "lucide-react";
import { StaffHeroTimers } from "./StaffHeroTimers";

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
  // Staff cannot create projects or tasks (enforced server-side too): they get navigation shortcuts instead.
  const isStaff = role === "staff";

  // Staff: the workday + active-task timers replace the quick-action shortcuts in this tile.
  if (isStaff) {
    return (
      <article className="t-accent col-span-1" style={{ padding: "14px", minHeight: 236, boxSizing: "border-box" }}>
        <StaffHeroTimers firmSlug={firmSlug} compact />
      </article>
    );
  }

  return (
    <article
      className="t-accent col-span-1 flex flex-col justify-between"
      style={{
        padding: "18px 20px",
        minHeight: 236,
        boxSizing: "border-box",
      }}
    >
      {/* Header */}
      <div>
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
          {isStaff ? "Jump to your work." : "Create or access key areas quickly."}
        </div>
      </div>

      {/* Action Rows */}
      <div style={{ display: "flex", flexDirection: "column", gap: 9, marginTop: "auto" }}>
        {/* Action 1: Create Project (Admin / Team Lead) or My Workspace (Staff) */}
        <button
          type="button"
          onClick={() => router.push(isStaff ? `/${firmSlug}/workspace` : `/${firmSlug}/projects?new=1`)}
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
            {isStaff ? <CheckSquare size={18} color="#9FE8B5" strokeWidth={2} /> : <FolderPlus size={18} color="#9FE8B5" strokeWidth={2} />}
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
              {isStaff ? "My Workspace" : "Create Project"}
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
              {isStaff ? "Timers, task queue and revisions." : "Start a new architecture project."}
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
          onClick={() => router.push(isStaff ? `/${firmSlug}/tasks` : `/${firmSlug}/tasks?new=1`)}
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
              {isStaff ? "My Tasks" : "Create Task"}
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
              {isStaff ? "See everything assigned to you." : "Add work to an existing project."}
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
