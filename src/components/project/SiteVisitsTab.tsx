"use client";

import React, { useState } from "react";
import { format, parseISO } from "date-fns";
import { Plus, MapPin, Check, X, ClipboardList, Camera } from "lucide-react";
import { useSitereportStore } from "@/lib/store/sitereport.store";
import { useFirmStore } from "@/lib/store/firm.store";
import { useAuthStore } from "@/lib/store/auth.store";
import { toast } from "@/lib/store/toast.store";
import type { Project } from "@/lib/store/types";

interface SiteVisitsTabProps {
  project: Project;
}

export function SiteVisitsTab({ project }: SiteVisitsTabProps) {
  const reports = useSitereportStore((s) => s.reports);
  const addReport = useSitereportStore((s) => s.add);
  const users = useFirmStore((s) => s.users);
  const user = useAuthStore((s) => s.user);

  const [isLogVisitOpen, setIsLogVisitOpen] = useState(false);
  const [date, setDate] = useState(format(new Date(), "yyyy-MM-dd"));
  const [workDone, setWorkDone] = useState("");
  const [issues, setIssues] = useState("");
  const [workerCount, setWorkerCount] = useState(5);
  const [weather, setWeather] = useState("sunny");

  const projectReports = reports.filter((r) => r.projectId === project.id);

  // Issues found on site from reports
  const openIssues = projectReports
    .filter((r) => !!r.mistakesOrIssues && r.mistakesOrIssues.trim().length > 0)
    .map((r) => ({
      id: r.id,
      text: r.mistakesOrIssues!,
      date: r.date,
      severity: r.mistakesOrIssues!.toLowerCase().includes("urgent") || r.mistakesOrIssues!.toLowerCase().includes("stop") ? "High" : "Low",
    }));

  const handleLogVisit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!workDone.trim()) {
      toast("Please enter the site visit purpose / work observed", "error");
      return;
    }

    addReport({
      firmId: project.firmId,
      projectId: project.id,
      date,
      weather,
      workCompleted: workDone.trim(),
      mistakesOrIssues: issues.trim() || undefined,
      workersPresent: Number(workerCount) || undefined,
      reportedById: user?.id || "",
    });

    toast("Site visit logged successfully", "success");
    setIsLogVisitOpen(false);
    setWorkDone("");
    setIssues("");
  };

  const leadUser = users.find((u) => u.id === project.teamLeadId);
  const leadInitials = leadUser
    ? leadUser.name
        .split(" ")
        .map((n) => n[0])
        .join("")
        .slice(0, 2)
        .toUpperCase()
    : "—";

  return (
    <div style={{ marginTop: 20 }}>
      {/* Notice Banner: Deferred Module Preview */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "10px 16px",
          background: "#141414",
          border: "1px solid #2B2B2B",
          borderRadius: 8,
          marginBottom: 16,
          fontSize: 12,
          color: "#8c8c8c",
        }}
      >
        <span>
          <strong style={{ color: "#e0a030" }}>Deferred Module Preview:</strong> Site Reports and Visit Logs are recorded locally in the current environment. Production cloud synchronization will be integrated in an upcoming update.
        </span>
      </div>

      <section
        className="pw-g-2col"
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1.5fr",
          gap: 16,
          alignItems: "start",
        }}
      >
        {/* Left Column: Next Site Visit & Open Site Issues */}
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {/* Next Site Visit Card */}
          <div className="pw-card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div className="pw-lbl">Next site visit</div>
              <span className="pw-chip pw-c-prog">Scheduled</span>
            </div>

            <div style={{ display: "flex", gap: 14, alignItems: "center", marginTop: 16 }}>
              <div className="pw-dt">
                {format(new Date(), "dd")}
                <span>{format(new Date(), "MMM")}</span>
              </div>
              <div>
                <div style={{ fontSize: 15, color: "#FFFFFF", fontWeight: 500 }}>
                  {project.location || "Site Inspection"}
                </div>
                <div className="pw-sub">10:00 AM · {project.name} Site</div>
              </div>
            </div>

            <div className="pw-lbl" style={{ marginTop: 20 }}>
              Purpose
            </div>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 12,
                marginTop: 12,
                fontSize: 14,
                color: "#EEEEEE",
              }}
            >
              <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                <div className="pw-chk" />
                <span>Verify site boundaries and set-outs</span>
              </div>
              <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                <div className="pw-chk" />
                <span>Photograph current progress and structural works</span>
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 20 }}>
              <div className="pw-av">{leadInitials}</div>
              <span className="pw-sub">Attending: {leadUser?.name || "Architect"}</span>
            </div>
          </div>

          {/* Open Site Issues Card */}
          <div className="pw-card" style={{ padding: 0, overflow: "hidden" }}>
            <div className="pw-hd">
              <div className="pw-lbl">Open site issues</div>
              <span className="pw-sub">{openIssues.length} open</span>
            </div>

            {openIssues.length === 0 ? (
              <div style={{ padding: "20px 18px", color: "#8c8c8c", fontSize: 13 }}>
                No open site issues reported.
              </div>
            ) : (
              openIssues.slice(0, 5).map((iss) => (
                <div key={iss.id} className="pw-row">
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 13,
                        color: "#FFFFFF",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {iss.text}
                    </div>
                    <div className="pw-sub">Visit {format(parseISO(iss.date), "dd MMM yyyy")}</div>
                  </div>
                  <span
                    className={`pw-chip ${iss.severity === "High" ? "pw-c-od" : "pw-c-up"}`}
                  >
                    {iss.severity}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right Column: Visit Log */}
        <div className="pw-card" style={{ padding: 0, overflow: "hidden" }}>
          <div className="pw-hd">
            <div>
              <div style={{ fontSize: 18, color: "#FFFFFF", fontWeight: 500 }}>Visit log</div>
              <div className="pw-sub">All visits to date</div>
            </div>
            <button
              type="button"
              className="pw-add"
              onClick={() => setIsLogVisitOpen(true)}
            >
              <Plus size={16} strokeWidth={2.5} />
              Log visit
            </button>
          </div>

          {/* Table Header */}
          <div
            className="pw-row"
            style={{
              fontSize: 11,
              color: "#8c8c8c",
              textTransform: "uppercase",
              letterSpacing: ".07em",
              padding: "10px 18px",
            }}
          >
            <div style={{ width: 90 }}>Date</div>
            <div style={{ flex: 1 }}>Purpose / Notes</div>
            <div style={{ width: 60 }}>By</div>
            <div style={{ width: 90, textAlign: "right" }}>Report</div>
          </div>

          {projectReports.length === 0 ? (
            <div style={{ padding: "36px 18px", textAlign: "center", color: "#8c8c8c", fontSize: 13 }}>
              No site visits logged yet. Click &ldquo;Log visit&rdquo; to record a site visit.
            </div>
          ) : (
            projectReports.map((r) => {
              const d = parseISO(r.date);
              const dateStr = format(d, "dd MMM yyyy");
              const reporter = users.find((u) => u.id === r.reportedById);
              const initials = reporter
                ? reporter.name
                    .split(" ")
                    .map((n) => n[0])
                    .join("")
                    .slice(0, 2)
                    .toUpperCase()
                : "—";

              return (
                <div key={r.id} className="pw-row">
                  <div style={{ width: 90, fontSize: 13, color: "#cfcfcf" }}>{dateStr}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 13,
                        color: "#FFFFFF",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {r.workCompleted}
                    </div>
                  </div>
                  <div style={{ width: 60 }}>
                    <div className="pw-av">{initials}</div>
                  </div>
                  <div style={{ width: 90, textAlign: "right" }}>
                    <span className="pw-chip pw-c-done">Filed</span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Log Visit Modal */}
      {isLogVisitOpen && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0, 0, 0, 0.75)",
            backdropFilter: "blur(4px)",
            display: "grid",
            placeItems: "center",
            zIndex: 1000,
            padding: 16,
          }}
        >
          <div
            className="pw-card"
            style={{
              width: "100%",
              maxWidth: 480,
              background: "#141414",
              border: "1px solid #2B2B2B",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 16,
              }}
            >
              <h3 style={{ margin: 0, fontSize: 18, color: "#FFFFFF", fontWeight: 500 }}>
                Log Site Visit
              </h3>
              <button
                type="button"
                onClick={() => setIsLogVisitOpen(false)}
                style={{ background: "none", border: 0, color: "#8c8c8c", cursor: "pointer" }}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleLogVisit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div>
                <label className="pw-lbl" style={{ display: "block", marginBottom: 6 }}>
                  Visit Date
                </label>
                <input
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  style={{
                    width: "100%",
                    background: "#0D0D0D",
                    border: "1px solid #2B2B2B",
                    borderRadius: 8,
                    padding: "8px 12px",
                    color: "#FFFFFF",
                    fontSize: 14,
                  }}
                />
              </div>

              <div>
                <label className="pw-lbl" style={{ display: "block", marginBottom: 6 }}>
                  Purpose &amp; Work Observed
                </label>
                <textarea
                  required
                  rows={3}
                  value={workDone}
                  onChange={(e) => setWorkDone(e.target.value)}
                  placeholder="e.g. Initial site survey, boundary checks, foundation inspection..."
                  style={{
                    width: "100%",
                    background: "#0D0D0D",
                    border: "1px solid #2B2B2B",
                    borderRadius: 8,
                    padding: "8px 12px",
                    color: "#FFFFFF",
                    fontSize: 14,
                    resize: "vertical",
                  }}
                />
              </div>

              <div>
                <label className="pw-lbl" style={{ display: "block", marginBottom: 6 }}>
                  Site Issues / Delays (Optional)
                </label>
                <input
                  type="text"
                  value={issues}
                  onChange={(e) => setIssues(e.target.value)}
                  placeholder="e.g. Setback mismatch, waiting for structural drawings..."
                  style={{
                    width: "100%",
                    background: "#0D0D0D",
                    border: "1px solid #2B2B2B",
                    borderRadius: 8,
                    padding: "8px 12px",
                    color: "#FFFFFF",
                    fontSize: 14,
                  }}
                />
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 10 }}>
                <button
                  type="button"
                  className="pw-fil"
                  onClick={() => setIsLogVisitOpen(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="pw-add">
                  Save Visit
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
