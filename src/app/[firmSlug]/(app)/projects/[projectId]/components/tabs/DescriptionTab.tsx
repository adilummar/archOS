"use client";

import { isReadOnlyProject } from "@/lib/project-usage";
import React, { useState, useEffect } from "react";
import { format, parseISO } from "date-fns";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { Pencil, Check, X, AlertCircle } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { canViewProjectFinance } from "@/lib/project-finance";
import { useUpdateProject } from "@/hooks/useProjects";
import type { Project, ProjectStage, Task } from "@/lib/store/types";
import { ScopeOfWorkEditor } from "@/components/project/ScopeOfWorkEditor";

interface DescriptionTabProps {
  project: Project & {
    client?: { name: string; company?: string } | null;
    stages?: ProjectStage[];
    tasks?: Task[];
  };
}

function formatDate(dateStr?: string | null) {
  if (!dateStr) return "—";
  try {
    return format(parseISO(dateStr), "dd MMM yyyy");
  } catch {
    return dateStr;
  }
}

export function DescriptionTab({ project }: DescriptionTabProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const updateProjectMutation = useUpdateProject(firm?.id || project.firmId);

  // Authorization check for editing scope and brief (Admin or designated Team Lead, disabled once the project is completed or cancelled)
  const canEditScope =
    !isReadOnlyProject(project.status) &&
    (user?.role === "admin" ||
      (user?.role === "team_lead" && project.teamLeadId === user?.id));
  const canEditBrief = canEditScope;

  const [isEditingScope, setIsEditingScope] = useState(false);

  const handleEditScope = () => {
    setIsEditingScope(true);
  };

  // Project Brief Edit State
  const [isEditingBrief, setIsEditingBrief] = useState(false);
  const [briefDraft, setBriefDraft] = useState(project.description ?? "");
  const [briefError, setBriefError] = useState<string | null>(null);

  // Sync draft when project.description updates from server
  useEffect(() => {
    if (!isEditingBrief) {
      setBriefDraft(project.description ?? "");
    }
  }, [project.description, isEditingBrief]);

  const handleSaveBrief = async () => {
    if (briefDraft.length > 5000) {
      setBriefError("Project brief must not exceed 5000 characters.");
      return;
    }

    setBriefError(null);

    try {
      await updateProjectMutation.mutateAsync({
        projectId: project.id,
        data: {
          description: briefDraft.trim(),
        },
      });
      setIsEditingBrief(false);
    } catch (err: any) {
      const msg = err?.message || "Failed to save project brief. Please try again.";
      setBriefError(msg);
    }
  };

  const handleCancelBrief = () => {
    setBriefDraft(project.description ?? "");
    setBriefError(null);
    setIsEditingBrief(false);
  };

  // Key Details values
  const clientName = project.client?.name || project.clientName || "—";
  const location = project.location || "—";
  const startDate = formatDate(project.startDate);
  const expectedEndDate = formatDate(project.expectedEndDate);
  const feeAgreed = project.feeAgreed
    ? `₹${(project.feeAgreed / 100000).toFixed(1)} L`
    : "—";

  const statusLabel =
    project.status === "active"
      ? "In Progress"
      : project.status === "on_hold"
      ? "On Hold"
      : project.status === "completed"
      ? "Completed"
      : project.status === "cancelled"
      ? "Cancelled"
      : project.status;

  const statusColor =
    project.status === "completed"
      ? "#6FDC95"
      : project.status === "on_hold"
      ? "#FFA64D"
      : project.status === "cancelled"
      ? "#FF9A8F"
      : "#6FA8FF";

  const statusBg =
    project.status === "completed"
      ? "rgba(111, 220, 149, 0.15)"
      : project.status === "on_hold"
      ? "rgba(255, 166, 77, 0.15)"
      : project.status === "cancelled"
      ? "rgba(255, 107, 94, 0.15)"
      : "rgba(111, 168, 255, 0.15)";

  // Snapshot-driven stages & tasks for Scope of Work
  const rawStages = project.stages || [];
  const rawTasks = project.tasks || [];
  const activeStages = rawStages.filter((s: any) => !s.isArchived);
  const activeTasks = rawTasks.filter((t: any) => !t.isArchived);
  const sortedStages = [...activeStages].sort((a, b) => a.order - b.order);

  return (
    <div
      id="tabpanel-description"
      role="tabpanel"
      aria-labelledby="tab-description"
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
        gap: 12,
        fontFamily: "var(--font-sans)",
      }}
      className="pw-grid-collapse"
    >
      {/* ── Left Column: Key Details & Project Brief ── */}
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {/* Key Details Card */}
        <div className="t" style={{ padding: 20 }}>
          <div
            style={{
              fontSize: 11,
              fontWeight: 500,
              textTransform: "uppercase",
              letterSpacing: "0.07em",
              color: "#CFCAC4",
              marginBottom: 16,
            }}
          >
            Key Details
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(2, 1fr)",
              rowGap: 16,
              columnGap: 20,
            }}
          >
            <div>
              <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.07em", color: "#9E9891", marginBottom: 4 }}>
                Client
              </div>
              <div style={{ fontSize: 14, color: "#FFFFFF", fontWeight: 500 }}>{clientName}</div>
            </div>

            <div>
              <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.07em", color: "#9E9891", marginBottom: 4 }}>
                Location
              </div>
              <div style={{ fontSize: 14, color: "#FFFFFF", fontWeight: 500 }}>{location}</div>
            </div>

            <div>
              <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.07em", color: "#9E9891", marginBottom: 4 }}>
                Start Date
              </div>
              <div style={{ fontSize: 14, color: "#FFFFFF", fontWeight: 500 }}>{startDate}</div>
            </div>

            <div>
              <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.07em", color: "#9E9891", marginBottom: 4 }}>
                Expected Completion
              </div>
              <div style={{ fontSize: 14, color: "#FFFFFF", fontWeight: 500 }}>{expectedEndDate}</div>
            </div>

            {/* Project money is Admin-only (the server also removes it from every other role's payload) */}
            {canViewProjectFinance(user?.role) && (
              <div>
                <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.07em", color: "#9E9891", marginBottom: 4 }}>
                  Fee Agreed
                </div>
                <div style={{ fontSize: 14, color: "#FFFFFF", fontWeight: 500 }}>{feeAgreed}</div>
              </div>
            )}

            <div>
              <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.07em", color: "#9E9891", marginBottom: 4 }}>
                Status
              </div>
              <div>
                <span
                  style={{
                    display: "inline-block",
                    fontSize: 11,
                    padding: "2px 10px",
                    borderRadius: 99,
                    backgroundColor: statusBg,
                    color: statusColor,
                    fontWeight: 500,
                  }}
                >
                  {statusLabel}
                </span>
              </div>
            </div>

            {project.status === "cancelled" && (project as any).cancellationReason && (
              <div style={{ gridColumn: "1 / -1", marginTop: 8, padding: "10px 14px", borderRadius: 6, background: "rgba(255, 107, 94, 0.08)", border: "1px solid rgba(255, 107, 94, 0.22)" }}>
                <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.07em", color: "#FF9A8F", marginBottom: 3, fontWeight: 500 }}>
                  Cancellation Reason
                </div>
                <div style={{ fontSize: 13, color: "#F3F1EE", lineHeight: 1.4 }}>
                  {(project as any).cancellationReason}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Project Brief Card with Edit Action */}
        <div className="t" style={{ padding: 20 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 12,
            }}
          >
            <div
              style={{
                fontSize: 11,
                fontWeight: 500,
                textTransform: "uppercase",
                letterSpacing: "0.07em",
                color: "#CFCAC4",
              }}
            >
              Project Brief
            </div>

            {canEditBrief && !isEditingBrief && (
              <button
                type="button"
                onClick={() => setIsEditingBrief(true)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  backgroundColor: "rgba(255, 255, 255, 0.12)",
                  border: "none",
                  color: "#FFFFFF",
                  fontSize: 11,
                  fontWeight: 500,
                  padding: "4px 12px",
                  borderRadius: 99,
                  cursor: "pointer",
                  transition: "opacity 0.15s ease",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.opacity = "0.85";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.opacity = "1";
                }}
              >
                <Pencil size={11} strokeWidth={1.8} />
                <span>Edit Brief</span>
              </button>
            )}
          </div>

          {isEditingBrief ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <textarea
                value={briefDraft}
                onChange={(e) => setBriefDraft(e.target.value)}
                disabled={updateProjectMutation.isPending}
                rows={5}
                placeholder="Enter project architectural brief and objectives..."
                style={{
                  width: "100%",
                  backgroundColor: "rgba(0, 0, 0, 0.35)",
                  border: "1px solid rgba(255, 255, 255, 0.08)",
                  borderRadius: 10,
                  padding: 12,
                  color: "#FFFFFF",
                  fontSize: 13,
                  lineHeight: 1.6,
                  fontFamily: "var(--font-sans)",
                  outline: "none",
                  resize: "vertical",
                  minHeight: 110,
                }}
              />

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  fontSize: 11,
                  color: briefDraft.length > 5000 ? "#FF6B5E" : "#9E9891",
                }}
              >
                <span>{briefDraft.length} / 5000 characters</span>
              </div>

              {briefError && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    color: "#FF9A8F",
                    fontSize: 12,
                    backgroundColor: "rgba(255, 107, 94, 0.15)",
                    border: "1px solid rgba(255, 107, 94, 0.3)",
                    padding: "8px 12px",
                    borderRadius: 8,
                  }}
                >
                  <AlertCircle size={14} />
                  <span>{briefError}</span>
                </div>
              )}

              <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4 }}>
                <button
                  type="button"
                  onClick={handleSaveBrief}
                  disabled={updateProjectMutation.isPending}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    backgroundColor: "linear-gradient(160deg, #2F7556 0%, #25563F 100%)",
                    background: "linear-gradient(160deg, #2F7556 0%, #25563F 100%)",
                    color: "#FFFFFF",
                    border: "none",
                    borderRadius: 99,
                    padding: "8px 18px",
                    fontSize: 12,
                    fontWeight: 500,
                    cursor: updateProjectMutation.isPending ? "not-allowed" : "pointer",
                    opacity: updateProjectMutation.isPending ? 0.7 : 1,
                    transition: "opacity 0.15s ease",
                  }}
                >
                  <Check size={13} strokeWidth={2.2} />
                  <span>{updateProjectMutation.isPending ? "Saving..." : "Save Brief"}</span>
                </button>

                <button
                  type="button"
                  onClick={handleCancelBrief}
                  disabled={updateProjectMutation.isPending}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    backgroundColor: "rgba(255, 255, 255, 0.08)",
                    color: "#CFCAC4",
                    border: "none",
                    borderRadius: 99,
                    padding: "8px 18px",
                    fontSize: 12,
                    fontWeight: 500,
                    cursor: updateProjectMutation.isPending ? "not-allowed" : "pointer",
                    transition: "opacity 0.15s ease",
                  }}
                  onMouseEnter={(e) => {
                    if (!updateProjectMutation.isPending) {
                      e.currentTarget.style.color = "#FFFFFF";
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (!updateProjectMutation.isPending) {
                      e.currentTarget.style.color = "#CFCAC4";
                    }
                  }}
                >
                  <X size={13} />
                  <span>Cancel</span>
                </button>
              </div>
            </div>
          ) : project.description ? (
            <p
              style={{
                fontSize: 13,
                lineHeight: 1.7,
                color: "#F3F1EE",
                margin: 0,
                maxWidth: "70ch",
                whiteSpace: "pre-wrap",
              }}
            >
              {project.description}
            </p>
          ) : (
            <p
              style={{
                fontSize: 13,
                lineHeight: 1.7,
                color: "#9E9891",
                margin: 0,
                fontStyle: "italic",
              }}
            >
              No project brief recorded.
            </p>
          )}
        </div>
      </div>

      {/* ── Right Column: Scope of Work ── */}
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {isEditingScope ? (
          <ScopeOfWorkEditor
            projectId={project.id}
            firmId={firm?.id || project.firmId}
            projectName={project.name}
            stages={rawStages}
            tasks={rawTasks}
            canEdit={canEditScope}
            onClose={() => setIsEditingScope(false)}
          />
        ) : (
          <div
            className="t"
            style={{
              padding: 20,
              display: "flex",
              flexDirection: "column",
            }}
          >
            {/* Card Header: Title & Edit Action */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 16,
              }}
            >
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 500,
                  textTransform: "uppercase",
                  letterSpacing: "0.08em",
                  color: "#CFCAC4",
                }}
              >
                Scope of Work
              </div>

              {canEditScope && (
                <button
                  type="button"
                  aria-label="Edit Scope of Work"
                  onClick={handleEditScope}
                  style={{
                    backgroundColor: "rgba(255, 255, 255, 0.12)",
                    border: "none",
                    color: "#FFFFFF",
                    fontSize: 11,
                    fontWeight: 500,
                    padding: "4px 14px",
                    borderRadius: 99,
                    cursor: "pointer",
                    transition: "opacity 0.15s ease",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.opacity = "0.85";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.opacity = "1";
                  }}
                >
                  Edit
                </button>
              )}
            </div>

            {/* Stages & Tasks List */}
            {sortedStages.length === 0 ? (
              <div
                style={{
                  fontSize: 13,
                  color: "#9E9891",
                  fontStyle: "italic",
                  padding: "12px 0",
                }}
              >
                No scope of work stages instantiated for this project.
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column" }}>
                {sortedStages.map((stage, idx) => {
                  const isLast = idx === sortedStages.length - 1;
                  const stageTasks = (
                    (stage as any).tasks ||
                    activeTasks.filter((t) => t.stageId === stage.id)
                  )
                    .filter((t: any) => !t.isArchived)
                    .sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0));

                  return (
                    <div
                      key={stage.id}
                      style={{
                        paddingTop: idx === 0 ? 0 : 16,
                        paddingBottom: isLast ? 0 : 16,
                        borderBottom: isLast ? "none" : "1px solid rgba(255, 255, 255, 0.06)",
                        display: "flex",
                        flexDirection: "column",
                        gap: 10,
                      }}
                    >
                      {/* Stage Header with Circle Icon */}
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 10,
                        }}
                      >
                        <div
                          style={{
                            width: 14,
                            height: 14,
                            borderRadius: "50%",
                            border: "1.5px solid rgba(255, 255, 255, 0.25)",
                            backgroundColor: "transparent",
                            flexShrink: 0,
                          }}
                        />
                        <span
                          style={{
                            fontSize: 13,
                            fontWeight: 500,
                            color: "#FFFFFF",
                            letterSpacing: "-0.01em",
                          }}
                        >
                          {stage.name}
                        </span>
                      </div>

                      {/* Task List under Stage */}
                      {stageTasks.length > 0 ? (
                        <div
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            gap: 8,
                            paddingLeft: 24,
                          }}
                        >
                          {stageTasks.map((task: any) => (
                            <div
                              key={task.id}
                              style={{
                                fontSize: 12,
                                color: "#CFCAC4",
                                lineHeight: 1.4,
                              }}
                            >
                              {task.title}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div
                          style={{
                            fontSize: 11,
                            color: "#9E9891",
                            fontStyle: "italic",
                            paddingLeft: 24,
                          }}
                        >
                          No tasks in this stage.
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
