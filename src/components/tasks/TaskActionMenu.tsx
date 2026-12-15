"use client";

import React, { useState, useRef, useEffect, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { MoreVertical, Edit2, UserPlus, Ban, Trash2, Archive } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import type { Task, Project } from "@/lib/store/types";
import { taskHasReviewCycles } from "@/lib/task-utils";

interface TaskActionMenuProps {
  task: Task;
  project?: Project | null;
  onEdit?: () => void;
  onAssign?: () => void;
  onCancelTask?: () => void;
  onDeleteTask?: () => void;
  onArchiveTask?: () => void;
}

export function TaskActionMenu({
  task,
  project,
  onEdit,
  onAssign,
  onCancelTask,
  onDeleteTask,
  onArchiveTask,
}: TaskActionMenuProps) {
  const user = useAuthStore((s) => s.user);
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  // The menu is rendered in a portal with fixed coordinates so no scrolling / overflow-hidden ancestor (such as the
  // milestone task list) can clip it. It opens below the button, or above it when there is not enough room below.
  // Position is applied straight to the DOM node in a layout effect (hidden until placed), so it never flashes in
  // the wrong spot and needs no extra render.

  const isAdmin = user?.role === "admin" || (user as any)?.role === "super_admin";
  const isTeamLead =
    user?.role === "team_lead" &&
    (project?.teamLeadId === user?.id || (task as any)?.project?.teamLeadId === user?.id);
  const canManage = isAdmin || isTeamLead;

  // Close menu on outside click
  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || popRef.current?.contains(target)) return;
      setIsOpen(false);
    };
    const close = () => setIsOpen(false);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKey);
    // Fixed coordinates would drift away from the button, so close on any scroll or resize.
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [isOpen]);

  // Measure the rendered menu and place it (before paint, so it never flashes in the wrong spot).
  useLayoutEffect(() => {
    if (!isOpen) return;
    const btn = buttonRef.current;
    const pop = popRef.current;
    if (!btn || !pop) return;
    const r = btn.getBoundingClientRect();
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    const margin = 8;
    const gap = 4;
    const fitsBelow = r.bottom + gap + h <= window.innerHeight - margin;
    const top = fitsBelow ? r.bottom + gap : Math.max(margin, r.top - gap - h);
    const left = Math.min(Math.max(margin, r.right - w), window.innerWidth - w - margin);
    pop.style.top = `${top}px`;
    pop.style.left = `${left}px`;
    pop.style.visibility = "visible";
  }, [isOpen]);

  const isCompleted =
    task.status === "completed" || task.status === "approved" || task.status === "done";
  const isCancelled = task.status === "cancelled";
  const isAssigned = !!task.assigneeId;
  const hasHistory =
    taskHasReviewCycles(task) ||
    task.status === "in_progress" ||
    task.status === "submitted_for_review" ||
    task.status === "revision_requested";

  const canHardDelete = canManage && !isAssigned && !hasHistory && !isCompleted && !isCancelled;
  const canCancel = canManage && !isCompleted && !isCancelled;
  const canArchive = canManage && !task.isArchived;

  // If user cannot manage and has no actions, don't render menu button
  if (!canManage && !onEdit) {
    return null;
  }

  return (
    <div
      ref={menuRef}
      style={{ position: "relative", display: "inline-block" }}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        ref={buttonRef}
        type="button"
        title="Task actions"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={(e) => {
          e.stopPropagation();
          setIsOpen(!isOpen);
        }}
        style={{
          width: "28px",
          height: "28px",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: isOpen ? "rgba(255, 255, 255, 0.12)" : "transparent",
          border: "none",
          borderRadius: "6px",
          color: isOpen ? "#FFFFFF" : "#8A8580",
          cursor: "pointer",
          transition: "background 150ms ease, color 150ms ease",
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.color = "#FFFFFF";
          e.currentTarget.style.background = "rgba(255, 255, 255, 0.08)";
        }}
        onMouseLeave={(e) => {
          if (!isOpen) {
            e.currentTarget.style.color = "#8A8580";
            e.currentTarget.style.background = "transparent";
          }
        }}
      >
        <MoreVertical size={15} />
      </button>

      {isOpen && typeof document !== "undefined" && createPortal(
        <div
          ref={popRef}
          role="menu"
          onClick={(e) => e.stopPropagation()}
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            visibility: "hidden",
            zIndex: 10000,
            minWidth: "160px",
            background: "#161616",
            border: "1px solid rgba(255, 255, 255, 0.14)",
            borderRadius: "8px",
            boxShadow: "0 10px 25px rgba(0, 0, 0, 0.6)",
            padding: "4px",
            display: "flex",
            flexDirection: "column",
            gap: "2px",
            animation: "fadeIn 120ms ease-out",
          }}
        >
          {onEdit && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setIsOpen(false);
                onEdit();
              }}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                width: "100%",
                padding: "7px 10px",
                background: "transparent",
                border: "none",
                borderRadius: "5px",
                color: "#E2DED9",
                fontSize: "12px",
                fontWeight: 500,
                textAlign: "left",
                cursor: "pointer",
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(255, 255, 255, 0.08)")}
              onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
            >
              <Edit2 size={13} color="#CFCAC4" />
              <span>Edit Task</span>
            </button>
          )}

          {canManage && !isCompleted && !isCancelled && onAssign && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setIsOpen(false);
                onAssign();
              }}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                width: "100%",
                padding: "7px 10px",
                background: "transparent",
                border: "none",
                borderRadius: "5px",
                color: "#E2DED9",
                fontSize: "12px",
                fontWeight: 500,
                textAlign: "left",
                cursor: "pointer",
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(255, 255, 255, 0.08)")}
              onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
            >
              <UserPlus size={13} color="#8FC0FF" />
              <span>{isAssigned ? "Reassign" : "Assign Team Member"}</span>
            </button>
          )}

          {canManage && (canCancel || canArchive || canHardDelete) && (
            <div
              style={{
                height: "1px",
                background: "rgba(255, 255, 255, 0.08)",
                margin: "3px 0",
              }}
            />
          )}

          {canCancel && onCancelTask && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setIsOpen(false);
                onCancelTask();
              }}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                width: "100%",
                padding: "7px 10px",
                background: "transparent",
                border: "none",
                borderRadius: "5px",
                color: "#FFC38A",
                fontSize: "12px",
                fontWeight: 500,
                textAlign: "left",
                cursor: "pointer",
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(255, 166, 77, 0.12)")}
              onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
            >
              <Ban size={13} color="#FFC38A" />
              <span>Cancel Task</span>
            </button>
          )}

          {canArchive && onArchiveTask && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setIsOpen(false);
                onArchiveTask();
              }}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                width: "100%",
                padding: "7px 10px",
                background: "transparent",
                border: "none",
                borderRadius: "5px",
                color: "#CFCAC4",
                fontSize: "12px",
                fontWeight: 500,
                textAlign: "left",
                cursor: "pointer",
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(255, 255, 255, 0.08)")}
              onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
            >
              <Archive size={13} color="#CFCAC4" />
              <span>Archive Task</span>
            </button>
          )}

          {canHardDelete && onDeleteTask && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setIsOpen(false);
                onDeleteTask();
              }}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                width: "100%",
                padding: "7px 10px",
                background: "transparent",
                border: "none",
                borderRadius: "5px",
                color: "#FF9A8F",
                fontSize: "12px",
                fontWeight: 500,
                textAlign: "left",
                cursor: "pointer",
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(255, 107, 94, 0.14)")}
              onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
            >
              <Trash2 size={13} color="#FF9A8F" />
              <span>Delete Task</span>
            </button>
          )}
        </div>,
        document.body
      )}
    </div>
  );
}
