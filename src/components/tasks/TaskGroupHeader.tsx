"use client";
/** Collapsible group header for the Tasks list when grouped by assignee or by project. */
import Link from "next/link";
import { ChevronDown, ChevronRight, FolderOpen, ExternalLink } from "lucide-react";
import { Avatar } from "@/components/shared/Avatar";

interface Props {
  name: string;
  count: number;
  collapsed: boolean;
  onToggle: () => void;
  avatarInitials?: string;
  avatarColor?: string;
  /** Unassigned group has no avatar. */
  unassigned?: boolean;
  /** Project groups: show a folder icon instead of an avatar. */
  project?: boolean;
  /** Project groups: link straight to that project's Task tab. */
  href?: string;
}

export function TaskGroupHeader({ name, count, collapsed, onToggle, avatarInitials, avatarColor, unassigned, project, href }: Props) {
  const Chevron = collapsed ? ChevronRight : ChevronDown;
  return (
    <div className="m-min0" style={{ position: "sticky", left: 0, minWidth: 800 }}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!collapsed}
        aria-label={`${collapsed ? "Expand" : "Collapse"} ${name}, ${count} tasks`}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          width: "100%",
          padding: "10px 20px",
          background: "rgba(0, 0, 0, 0.25)",
          border: "none",
          borderTop: "1px solid #2B2B2B",
          cursor: "pointer",
          color: "#F5F2EB",
          textAlign: "left",
        }}
      >
        <Chevron size={14} color="#8C877D" />
        {project ? (
          <FolderOpen size={15} color="#8C877D" />
        ) : (
          !unassigned && <Avatar name={name} color={avatarColor} initials={avatarInitials} size="sm" />
        )}
        <span style={{ fontSize: 13, fontWeight: 500, color: unassigned ? "#8C877D" : "#F5F2EB" }}>{name}</span>
        <span className="staff-mono" style={{ fontSize: 12, color: "#8C877D" }}>{count}</span>
      </button>
      {href && (
        <Link
          href={href}
          aria-label={`Open ${name} project tasks`}
          className="staff-pill"
          style={{ position: "absolute", right: 20, top: "50%", transform: "translateY(-50%)", gap: 4, fontSize: 11, textDecoration: "none" }}
        >
          Open project tasks <ExternalLink size={11} />
        </Link>
      )}
    </div>
  );
}
