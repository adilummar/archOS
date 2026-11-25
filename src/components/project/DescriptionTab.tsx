"use client";

import React, { useState, useRef, useEffect } from "react";
import { format, parseISO } from "date-fns";
import { Check, Edit2, Layers, AlertCircle } from "lucide-react";
import { useFirmStore } from "@/lib/store/firm.store";
import { useAuthStore } from "@/lib/store/auth.store";
import { ScopeOfWorkEditor } from "./ScopeOfWorkEditor";
import { EditKeyDetailsModal } from "./EditKeyDetailsModal";
import { EditProjectBriefModal, getInitialBriefDescription, getInitialKeyConstraints } from "./EditProjectBriefModal";
import { useCategories } from "@/hooks/useCategories";
import { isTaskCompleted } from "@/lib/task-utils";
import type { Project, ProjectStage, Task } from "@/lib/store/types";

interface DescriptionTabProps {
  project: Project;
  tasks: Task[];
  canEdit?: boolean;
}

export function DescriptionTab({ project, tasks = [], canEdit = true }: DescriptionTabProps) {
  const clients = useFirmStore((s) => s.clients);
  const user = useAuthStore((s) => s.user);
  const { data: allCategories = [] } = useCategories(project.firmId);
  const [isScopeEditorOpen, setIsScopeEditorOpen] = useState(false);
  const [isEditKeyDetailsOpen, setIsEditKeyDetailsOpen] = useState(false);
  const [isEditBriefOpen, setIsEditBriefOpen] = useState(false);

  // Smart scroll to Scope of Work Editor when Edit is clicked
  const scopeEditorRef = useRef<HTMLDivElement | null>(null);
  const wasScopeEditorOpenRef = useRef(false);

  useEffect(() => {
    if (isScopeEditorOpen && !wasScopeEditorOpenRef.current) {
      const timer = setTimeout(() => {
        if (scopeEditorRef.current) {
          const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
          scopeEditorRef.current.scrollIntoView({
            behavior: prefersReduced ? "auto" : "smooth",
            block: "start",
          });
          scopeEditorRef.current.focus({ preventScroll: true });
        }
      }, 50);
      return () => clearTimeout(timer);
    }
    wasScopeEditorOpenRef.current = isScopeEditorOpen;
  }, [isScopeEditorOpen]);

  const handleOpenScopeEditor = () => {
    if (!isScopeEditorOpen) {
      setIsScopeEditorOpen(true);
    } else if (scopeEditorRef.current) {
      const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      scopeEditorRef.current.scrollIntoView({
        behavior: prefersReduced ? "auto" : "smooth",
        block: "start",
      });
      scopeEditorRef.current.focus({ preventScroll: true });
    }
  };

  const client = clients.find((c) => c.id === project.clientId);
  const clientName = project.clientName || client?.name || "—";
  const location = project.location || "—";
  
  // Format dates safely
  const safeFormatDate = (val?: string | Date | null, formatStr: string = "dd MMM yyyy"): string => {
    if (!val) return "—";
    try {
      const d = typeof val === "string" ? parseISO(val) : new Date(val);
      if (isNaN(d.getTime())) return "—";
      return format(d, formatStr);
    } catch {
      return "—";
    }
  };

  const startDateStr = safeFormatDate(project.startDate);
  const handoverDateStr = safeFormatDate(project.expectedEndDate);

  const matchedCat = allCategories.find((c) => c.id === project.categoryId);

  // Safely extract category string if project.category is a relation object
  const categoryName =
    project.category?.name ||
    matchedCat?.name ||
    (typeof project.category === "object" && project.category !== null
      ? (project.category as any).name
      : typeof (project as any).category === "string"
      ? (project as any).category
      : null);

  // Additional details
  const projectType =
    categoryName ||
    (project as any).typology ||
    (project as any).projectType ||
    "Residential";

  const plotArea = project.plotArea || (project as any).builtUpArea || "—";
  const projectArea = project.projectArea || "—";
  
  const rawValue = typeof project.projectValue === "number" ? project.projectValue : Number(project.projectValue);
  const projectValueStr =
    !isNaN(rawValue) && rawValue > 0
      ? rawValue >= 10000000
        ? `₹${(rawValue / 10000000).toFixed(2)} Cr`
        : `₹${(rawValue / 100000).toFixed(1)} L`
      : null;

  const stages = project.stages || [];

  return (
    <div style={{ marginTop: 20 }}>
      <section
        className="pw-g-2col"
        style={{
          display: "grid",
          gridTemplateColumns: "1.5fr 1fr",
          gap: 16,
          alignItems: "start",
        }}
      >
        {/* Left Column: Key Details & Brief */}
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {/* Key Details Card */}
          <div className="pw-card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <div className="pw-lbl" style={{ margin: 0 }}>Key details</div>
              {canEdit && (
                <button
                  type="button"
                  className="pw-fil"
                  onClick={() => setIsEditKeyDetailsOpen(true)}
                  style={{ display: "flex", alignItems: "center", gap: 6 }}
                >
                  <Edit2 size={12} />
                  Edit
                </button>
              )}
            </div>
            <div className="pw-kv">
              <div>
                <div className="pw-lbl">Client</div>
                {clientName}
              </div>
              <div>
                <div className="pw-lbl">Location</div>
                {location}
              </div>
              <div>
                <div className="pw-lbl">Project type</div>
                {projectType}
              </div>
              <div>
                <div className="pw-lbl">Plot area</div>
                {plotArea}
              </div>
              <div>
                <div className="pw-lbl">Project area</div>
                {projectArea}
              </div>
              <div>
                <div className="pw-lbl">Start date</div>
                {startDateStr}
              </div>
              <div>
                <div className="pw-lbl">Target handover</div>
                {handoverDateStr}
              </div>
            </div>
          </div>

          {/* Project Brief Card */}
          <div className="pw-card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <div className="pw-lbl" style={{ margin: 0 }}>Project brief</div>
              {canEdit && (
                <button
                  type="button"
                  className="pw-fil"
                  onClick={() => setIsEditBriefOpen(true)}
                  style={{ display: "flex", alignItems: "center", gap: 6 }}
                >
                  <Edit2 size={12} />
                  Edit
                </button>
              )}
            </div>
            {getInitialBriefDescription(project) ? (
              <p className="pw-p" style={{ whiteSpace: "pre-wrap" }}>
                {getInitialBriefDescription(project)}
              </p>
            ) : !getInitialKeyConstraints(project) ? (
              <p className="pw-p" style={{ color: "var(--color-text-muted, #8c8c8c)", fontStyle: "italic" }}>
                No project brief provided yet.
              </p>
            ) : null}
            {Boolean(getInitialKeyConstraints(project)) && (
              <p className="pw-p" style={{ marginTop: getInitialBriefDescription(project) ? 14 : 0, whiteSpace: "pre-wrap" }}>
                {getInitialKeyConstraints(project)}
              </p>
            )}
          </div>
        </div>

        {/* Right Column: Scope of Work Card (in normal document flow) */}
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div className="pw-card" style={{ padding: 0, overflow: "hidden" }}>
            <div className="pw-hd">
              <div className="pw-lbl">Scope of work</div>
              {canEdit && (
                <button
                  type="button"
                  className="pw-fil"
                  onClick={handleOpenScopeEditor}
                  style={{ display: "flex", alignItems: "center", gap: 6 }}
                >
                  <Edit2 size={12} />
                  Edit
                </button>
              )}
            </div>

            {stages.length === 0 ? (
              <div
                style={{
                  padding: "36px 20px",
                  textAlign: "center",
                  color: "#8c8c8c",
                  fontSize: 13,
                }}
              >
                No stages or scope items defined yet.
                {canEdit && (
                  <div style={{ marginTop: 12 }}>
                    <button
                      type="button"
                      className="pw-fil on"
                      onClick={handleOpenScopeEditor}
                    >
                      Define Scope of Work
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column" }}>
                {stages.map((stage, idx) => {
                  const stageTasks = tasks.filter((t) => t.stageId === stage.id);
                  const isCompleted = stage.status === "completed";
                  const isCurrent = stage.id === project.currentStageId;

                  return (
                    <div
                      key={stage.id}
                      style={{
                        padding: "16px 20px",
                        borderTop: idx === 0 ? "none" : "1px solid #1d1d1d",
                        background: isCurrent ? "rgba(79, 154, 114, 0.04)" : "transparent",
                      }}
                    >
                      {/* Stage Group Header */}
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 12,
                          marginBottom: stageTasks.length > 0 ? 12 : 0,
                        }}
                      >
                        <div
                          className={`pw-chk ${isCompleted ? "d" : ""}`}
                          style={{
                            borderColor: isCompleted
                              ? "#4f9a72"
                              : isCurrent
                              ? "#e0a030"
                              : "#383838",
                            background: isCompleted ? "#4f9a72" : "transparent",
                          }}
                        >
                          {isCompleted ? (
                            <Check size={12} strokeWidth={3} color="#080808" />
                          ) : isCurrent ? (
                            <i
                              style={{
                                width: 8,
                                height: 8,
                                borderRadius: "50%",
                                background: "#e0a030",
                              }}
                            />
                          ) : null}
                        </div>
                        <span
                          style={{
                            fontSize: 15,
                            fontWeight: 500,
                            color: isCompleted ? "#cfcfcf" : "#ffffff",
                          }}
                        >
                          {stage.name}
                        </span>
                        {isCurrent && (
                          <span
                            className="pw-chip pw-c-prog"
                            style={{ fontSize: 10, padding: "2px 8px", marginLeft: "auto" }}
                          >
                            Current
                          </span>
                        )}
                        {isCompleted && (
                          <span
                            className="pw-chip pw-c-done"
                            style={{ fontSize: 10, padding: "2px 8px", marginLeft: "auto" }}
                          >
                            Done
                          </span>
                        )}
                      </div>

                      {/* Items under this stage */}
                      {stageTasks.length > 0 ? (
                        <div
                          style={{
                            paddingLeft: 32,
                            display: "flex",
                            flexDirection: "column",
                            gap: 8,
                          }}
                        >
                          {stageTasks.map((t) => {
                            const isTaskDone = isTaskCompleted(t.status);
                            return (
                              <div
                                key={t.id}
                                style={{
                                  fontSize: 13,
                                  color: isTaskDone ? "#8c8c8c" : "#cfcfcf",
                                  textDecoration: isTaskDone ? "line-through" : "none",
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 8,
                                }}
                              >
                                <span
                                  style={{
                                    width: 4,
                                    height: 4,
                                    borderRadius: "50%",
                                    background: isTaskDone ? "#4f9a72" : "#555",
                                    flexShrink: 0,
                                  }}
                                />
                                <span style={{ flex: 1 }}>{t.title}</span>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div
                          style={{
                            paddingLeft: 32,
                            fontSize: 12,
                            color: "#666",
                            fontStyle: "italic",
                          }}
                        >
                          No individual scope tasks recorded
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Scope of Work Inline Editor */}
      {isScopeEditorOpen && (
        <div
          ref={scopeEditorRef}
          id="scope-of-work-editor-section"
          tabIndex={-1}
          style={{
            scrollMarginTop: "90px",
            outline: "none",
          }}
        >
          <ScopeOfWorkEditor
            projectId={project.id}
            firmId={project.firmId}
            projectName={project.name}
            stages={stages}
            tasks={tasks}
            canEdit={canEdit}
            onClose={() => setIsScopeEditorOpen(false)}
          />
        </div>
      )}

      {/* Edit Key Details Modal */}
      {isEditKeyDetailsOpen && (
        <EditKeyDetailsModal
          isOpen={isEditKeyDetailsOpen}
          onClose={() => setIsEditKeyDetailsOpen(false)}
          project={project}
        />
      )}

      {/* Edit Project Brief Modal */}
      {isEditBriefOpen && (
        <EditProjectBriefModal
          isOpen={isEditBriefOpen}
          onClose={() => setIsEditBriefOpen(false)}
          project={project}
        />
      )}
    </div>
  );
}
