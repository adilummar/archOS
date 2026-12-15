/**
 * StatusBadge — renders any status/type in the system through a single component.
 * Authoritative Obsidian specification:
 * - Pill radius 99px.
 * - Always paired with a readable text label.
 * - Colors: Free (#8FC0FF), Good (#9FE8B5), High (#FFC38A), Over (#FF9A8F).
 */

import { statusLabel } from "@/lib/status-label";

type StatusVariant =
  // Task
  | "future" | "assigned" | "submitted_for_review" | "todo" | "in_progress" | "review" | "approved" | "done" | "blocked"
  // Approval
  | "pending" | "revision_requested" | "rejected"
  // Project
  | "active" | "on_hold" | "completed" | "cancelled"
  // File
  | "informational" | "final" | "contractor_view" | "superseded"
  // Leave
  | "leave_pending" | "leave_approved" | "leave_rejected"
  // Invoice
  | "draft" | "sent" | "partially_paid" | "paid" | "overdue"
  // RFI
  | "open" | "responded" | "closed"
  // Punch list
  | "resolved_by_contractor" | "confirmed_by_architect"
  // Priority
  | "low" | "normal" | "high"
  // VO
  | "draft_vo" | "pending_client" | "vo_approved" | "vo_rejected"
  // CRM Lead
  | "new" | "contacted" | "proposal_sent" | "negotiation" | "won" | "lost"
  // Generic
  | string;

interface StatusConfig {
  label: string;
  color: string;
  bg: string;
  border?: string;
  dot?: boolean;
}

const STATUS_MAP: Record<string, StatusConfig> = {
  // Task statuses
  future:                 { label: "Future",          color: "var(--color-text-secondary, #CFCAC4)", bg: "rgba(255, 255, 255, 0.08)" },
  assigned:               { label: "Assigned",        color: "var(--color-status-free-text, #8FC0FF)", bg: "var(--color-status-free-muted, rgba(111,168,255,0.14))" },
  submitted_for_review:   { label: "In Review",       color: "var(--color-status-high-text, #FFC38A)", bg: "var(--color-status-high-muted, rgba(255,166,77,0.14))" },
  todo:                   { label: "To Do",           color: "var(--color-text-secondary, #CFCAC4)", bg: "rgba(255, 255, 255, 0.08)" },
  in_progress:            { label: "In Progress",     color: "var(--color-status-free-text, #8FC0FF)", bg: "var(--color-status-free-muted, rgba(111,168,255,0.14))" },
  review:                 { label: "In Review",       color: "var(--color-status-high-text, #FFC38A)", bg: "var(--color-status-high-muted, rgba(255,166,77,0.14))" },
  approved:               { label: "Approved",        color: "var(--color-status-good-text, #9FE8B5)", bg: "var(--color-status-good-muted, rgba(111,220,149,0.14))" },
  done:                   { label: "Done",            color: "var(--color-status-good-text, #9FE8B5)", bg: "var(--color-status-good-muted, rgba(111,220,149,0.14))" },
  blocked:                { label: "Blocked",         color: "var(--color-status-over-text, #FF9A8F)", bg: "var(--color-status-over-muted, rgba(255,107,94,0.14))" },

  // Approval
  pending:                { label: "Pending",          color: "var(--color-status-high-text, #FFC38A)", bg: "var(--color-status-high-muted, rgba(255,166,77,0.14))" },
  revision_requested:     { label: "Rework Required", color: "var(--color-status-high-text, #FFC38A)", bg: "var(--color-status-high-muted, rgba(255,166,77,0.14))" },
  rejected:               { label: "Rejected",         color: "var(--color-status-over-text, #FF9A8F)", bg: "var(--color-status-over-muted, rgba(255,107,94,0.14))" },

  // Project
  active:                 { label: "Active",           color: "var(--color-status-good-text, #9FE8B5)", bg: "var(--color-status-good-muted, rgba(111,220,149,0.14))" },
  on_hold:                { label: "On Hold",          color: "var(--color-status-high-text, #FFC38A)", bg: "var(--color-status-high-muted, rgba(255,166,77,0.14))" },
  completed:              { label: "Completed",        color: "var(--color-text-secondary, #CFCAC4)", bg: "rgba(255, 255, 255, 0.08)" },
  cancelled:              { label: "Cancelled",        color: "var(--color-status-over-text, #FF9A8F)", bg: "var(--color-status-over-muted, rgba(255,107,94,0.14))" },

  // File
  informational:          { label: "For Discussion",   color: "var(--color-status-free-text, #8FC0FF)", bg: "var(--color-status-free-muted, rgba(111,168,255,0.14))" },
  final:                  { label: "Final",            color: "var(--color-status-good-text, #9FE8B5)", bg: "var(--color-status-good-muted, rgba(111,220,149,0.14))" },
  contractor_view:        { label: "Contractor",       color: "var(--color-text-tile, #F3F1EE)",      bg: "rgba(255, 255, 255, 0.12)" },
  superseded:             { label: "Superseded",       color: "var(--color-text-muted, #8A8580)",      bg: "rgba(255, 255, 255, 0.06)" },

  // Attendance
  present:                { label: "Present",          color: "var(--color-status-good-text, #9FE8B5)", bg: "var(--color-status-good-muted, rgba(111,220,149,0.14))" },
  late:                   { label: "Late",             color: "var(--color-status-high-text, #FFC38A)", bg: "var(--color-status-high-muted, rgba(255,166,77,0.14))" },
  absent:                 { label: "Absent",           color: "var(--color-status-over-text, #FF9A8F)", bg: "var(--color-status-over-muted, rgba(255,107,94,0.14))" },
  on_leave:               { label: "On Leave",         color: "var(--color-text-secondary, #CFCAC4)", bg: "rgba(255, 255, 255, 0.08)" },

  // Leave
  leave_pending:          { label: "Pending",          color: "var(--color-status-high-text, #FFC38A)", bg: "var(--color-status-high-muted, rgba(255,166,77,0.14))" },
  leave_approved:         { label: "Approved",         color: "var(--color-status-good-text, #9FE8B5)", bg: "var(--color-status-good-muted, rgba(111,220,149,0.14))" },
  leave_rejected:         { label: "Rejected",         color: "var(--color-status-over-text, #FF9A8F)", bg: "var(--color-status-over-muted, rgba(255,107,94,0.14))" },

  // Invoice
  draft:                  { label: "Draft",            color: "var(--color-text-secondary, #CFCAC4)", bg: "rgba(255, 255, 255, 0.08)" },
  sent:                   { label: "Sent",             color: "var(--color-status-free-text, #8FC0FF)", bg: "var(--color-status-free-muted, rgba(111,168,255,0.14))" },
  partially_paid:         { label: "Part Paid",        color: "var(--color-status-high-text, #FFC38A)", bg: "var(--color-status-high-muted, rgba(255,166,77,0.14))" },
  paid:                   { label: "Paid",             color: "var(--color-status-good-text, #9FE8B5)", bg: "var(--color-status-good-muted, rgba(111,220,149,0.14))" },
  overdue:                { label: "Overdue",          color: "var(--color-status-overdue, #FF8A3D)", bg: "rgba(255, 138, 61, 0.14)" },

  // RFI
  open:                   { label: "Open",             color: "var(--color-status-high-text, #FFC38A)", bg: "var(--color-status-high-muted, rgba(255,166,77,0.14))" },
  responded:              { label: "Responded",        color: "var(--color-status-good-text, #9FE8B5)", bg: "var(--color-status-good-muted, rgba(111,220,149,0.14))" },
  closed:                 { label: "Closed",           color: "var(--color-text-secondary, #CFCAC4)", bg: "rgba(255, 255, 255, 0.08)" },

  // Punch list
  resolved_by_contractor: { label: "Resolved",         color: "var(--color-status-free-text, #8FC0FF)", bg: "var(--color-status-free-muted, rgba(111,168,255,0.14))" },
  confirmed_by_architect: { label: "Confirmed",        color: "var(--color-status-good-text, #9FE8B5)", bg: "var(--color-status-good-muted, rgba(111,220,149,0.14))" },

  // Priority
  low:                    { label: "Low",              color: "var(--color-text-muted, #8A8580)",      bg: "rgba(255, 255, 255, 0.06)" },
  normal:                 { label: "Normal",           color: "var(--color-status-free-text, #8FC0FF)", bg: "var(--color-status-free-muted, rgba(111,168,255,0.14))" },
  high:                   { label: "High",             color: "var(--color-status-high-text, #FFC38A)", bg: "var(--color-status-high-muted, rgba(255,166,77,0.14))" },

  // VO
  draft_vo:               { label: "Draft",            color: "var(--color-text-secondary, #CFCAC4)", bg: "rgba(255, 255, 255, 0.08)" },
  pending_client:         { label: "Pending Client",   color: "var(--color-status-high-text, #FFC38A)", bg: "var(--color-status-high-muted, rgba(255,166,77,0.14))" },
  vo_approved:            { label: "Approved",         color: "var(--color-status-good-text, #9FE8B5)", bg: "var(--color-status-good-muted, rgba(111,220,149,0.14))" },
  vo_rejected:            { label: "Rejected",         color: "var(--color-status-over-text, #FF9A8F)", bg: "var(--color-status-over-muted, rgba(255,107,94,0.14))" },

  // CRM
  new:                    { label: "New",              color: "var(--color-text-secondary, #CFCAC4)", bg: "rgba(255, 255, 255, 0.08)" },
  contacted:              { label: "Contacted",        color: "var(--color-status-free-text, #8FC0FF)", bg: "var(--color-status-free-muted, rgba(111,168,255,0.14))" },
  proposal_sent:          { label: "Proposal Sent",    color: "var(--color-status-high-text, #FFC38A)", bg: "var(--color-status-high-muted, rgba(255,166,77,0.14))" },
  negotiation:            { label: "Negotiation",      color: "var(--color-status-high-text, #FFC38A)", bg: "var(--color-status-high-muted, rgba(255,166,77,0.14))" },
  won:                    { label: "Won",              color: "var(--color-status-good-text, #9FE8B5)", bg: "var(--color-status-good-muted, rgba(111,220,149,0.14))" },
  lost:                   { label: "Lost",             color: "var(--color-status-over-text, #FF9A8F)", bg: "var(--color-status-over-muted, rgba(255,107,94,0.14))" },
};

const FALLBACK: StatusConfig = {
  label: "Unknown",
  color: "var(--color-text-secondary, #CFCAC4)",
  bg: "rgba(255, 255, 255, 0.08)",
};

interface StatusBadgeProps {
  status: StatusVariant;
  /** Override display label (defaults to STATUS_MAP label or prettified key). */
  label?: string;
  /** sm = compact text/padding, md = default, lg = larger */
  size?: "sm" | "md" | "lg";
  /** Show a filled dot indicator before the text. */
  dot?: boolean;
  className?: string;
}

export function StatusBadge({
  status,
  label,
  size = "md",
  dot = false,
  className = "",
}: StatusBadgeProps) {
  const cfg = STATUS_MAP[status] ?? STATUS_MAP[status.toLowerCase()] ?? FALLBACK;
  const displayLabel = label ?? (cfg.label || statusLabel(status));

  const fontSize = size === "sm" ? "11px" : size === "lg" ? "13px" : "12px";
  const padding  = size === "sm" ? "3px 8px" : size === "lg" ? "5px 12px" : "3px 10px";

  return (
    <span
      className={className}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        fontSize,
        fontWeight: 500,
        lineHeight: 1.3,
        letterSpacing: "0.01em",
        padding,
        borderRadius: "var(--radius-pill, 99px)",
        color: cfg.color,
        background: cfg.bg,
        border: `1px solid rgba(255, 255, 255, 0.06)`,
        whiteSpace: "nowrap",
      }}
    >
      {dot && (
        <span
          style={{
            width: 6,
            height: 6,
            borderRadius: "50%",
            background: cfg.color,
            flexShrink: 0,
          }}
        />
      )}
      {displayLabel}
    </span>
  );
}
