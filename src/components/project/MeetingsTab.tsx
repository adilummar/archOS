"use client";

import React, { useState } from "react";
import { format, parseISO, isPast } from "date-fns";
import { Plus, Calendar, Clock, MapPin, Video, Phone, Check, X } from "lucide-react";
import { useMeetingStore } from "@/lib/store/meeting.store";
import { useFirmStore } from "@/lib/store/firm.store";
import { useAuthStore } from "@/lib/store/auth.store";
import { toast } from "@/lib/store/toast.store";
import type { Project, MeetingMode } from "@/lib/store/types";

interface MeetingsTabProps {
  project: Project;
}

export function MeetingsTab({ project }: MeetingsTabProps) {
  const meetings = useMeetingStore((s) => s.meetings);
  const addMeeting = useMeetingStore((s) => s.add);
  const users = useFirmStore((s) => s.users);
  const user = useAuthStore((s) => s.user);

  const [isScheduleOpen, setIsScheduleOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(format(new Date(), "yyyy-MM-dd"));
  const [time, setTime] = useState("10:00");
  const [duration, setDuration] = useState(60);
  const [mode, setMode] = useState<MeetingMode>("in_person");
  const [location, setLocation] = useState("");

  const projectMeetings = meetings.filter((m) => m.projectId === project.id);
  
  const upcomingMeetings = projectMeetings
    .filter((m) => {
      try {
        return !isPast(parseISO(`${m.date}T${m.time}`));
      } catch {
        return true;
      }
    })
    .sort((a, b) => new Date(`${a.date}T${a.time}`).getTime() - new Date(`${b.date}T${b.time}`).getTime());

  const pastMeetings = projectMeetings
    .filter((m) => {
      try {
        return isPast(parseISO(`${m.date}T${m.time}`));
      } catch {
        return false;
      }
    })
    .sort((a, b) => new Date(`${b.date}T${b.time}`).getTime() - new Date(`${a.date}T${a.time}`).getTime());

  const handleSchedule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      toast("Please enter a meeting title", "error");
      return;
    }

    addMeeting({
      firmId: project.firmId,
      projectId: project.id,
      title: title.trim(),
      date,
      time,
      durationMinutes: duration,
      mode,
      location: location.trim() || undefined,
      attendeeIds: user ? [user.id] : [],
      createdById: user?.id || "",
      clientAttending: false,
      contractorIds: [],
    });

    toast("Meeting scheduled", "success");
    setIsScheduleOpen(false);
    setTitle("");
    setLocation("");
  };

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
          <strong style={{ color: "#e0a030" }}>Deferred Module Preview:</strong> Meetings and MOM are currently stored in local session cache. Backend synchronization is scheduled for future release.
        </span>
      </div>

      <section
        className="pw-g-2col"
        style={{
          display: "grid",
          gridTemplateColumns: "1.5fr 1fr",
          gap: 16,
          alignItems: "start",
        }}
      >
        {/* Left Column: Upcoming Meetings */}
        <div className="pw-card" style={{ padding: 0, overflow: "hidden" }}>
          <div className="pw-hd">
            <div>
              <div style={{ fontSize: 18, color: "#FFFFFF", fontWeight: 500 }}>
                Upcoming meetings
              </div>
              <div className="pw-sub">Next 30 days</div>
            </div>
            <button
              type="button"
              className="pw-add"
              onClick={() => setIsScheduleOpen(true)}
            >
              <Plus size={16} strokeWidth={2.5} />
              Schedule meeting
            </button>
          </div>

          {upcomingMeetings.length === 0 ? (
            <div style={{ padding: "36px 18px", textAlign: "center", color: "#8c8c8c", fontSize: 13 }}>
              No upcoming meetings scheduled.
            </div>
          ) : (
            upcomingMeetings.map((m) => {
              const d = parseISO(m.date);
              const dayStr = format(d, "dd");
              const monStr = format(d, "MMM");
              const creator = users.find((u) => u.id === m.createdById);
              const initials = creator
                ? creator.name
                    .split(" ")
                    .map((n) => n[0])
                    .join("")
                    .slice(0, 2)
                    .toUpperCase()
                : "—";

              return (
                <div key={m.id} className="pw-row">
                  <div className="pw-dt">
                    {dayStr}
                    <span>{monStr}</span>
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, color: "#FFFFFF", fontWeight: 500 }}>
                      {m.title}
                    </div>
                    <div className="pw-sub">
                      {m.time} · {m.location || m.mode.replace("_", " ")}
                    </div>
                  </div>
                  <span className="pw-chip pw-c-prog" style={{ textTransform: "capitalize" }}>
                    {m.mode.replace("_", " ")}
                  </span>
                  <div className="pw-av">{initials}</div>
                </div>
              );
            })
          )}
        </div>

        {/* Right Column: Open action items & Past meetings */}
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {/* Open action items */}
          <div className="pw-card" style={{ padding: 0, overflow: "hidden" }}>
            <div className="pw-hd">
              <div className="pw-lbl">Open action items</div>
              <span className="pw-sub">0 open</span>
            </div>
            <div style={{ padding: "20px 18px", color: "#8c8c8c", fontSize: 13 }}>
              No open action items recorded from past meetings.
            </div>
          </div>

          {/* Past meetings */}
          <div className="pw-card" style={{ padding: 0, overflow: "hidden" }}>
            <div className="pw-hd">
              <div className="pw-lbl">Past meetings</div>
            </div>
            {pastMeetings.length === 0 ? (
              <div style={{ padding: "20px 18px", color: "#8c8c8c", fontSize: 13 }}>
                No past meetings on file.
              </div>
            ) : (
              pastMeetings.slice(0, 5).map((m) => {
                const dateLabel = format(parseISO(m.date), "dd MMM yyyy");
                return (
                  <div key={m.id} className="pw-row">
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 14, color: "#FFFFFF" }}>{m.title}</div>
                      <div className="pw-sub">{dateLabel} · minutes recorded</div>
                    </div>
                    <button type="button" className="pw-fil">
                      Minutes
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </section>

      {/* Schedule Meeting Modal */}
      {isScheduleOpen && (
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
                Schedule Meeting
              </h3>
              <button
                type="button"
                onClick={() => setIsScheduleOpen(false)}
                style={{ background: "none", border: 0, color: "#8c8c8c", cursor: "pointer" }}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSchedule} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div>
                <label className="pw-lbl" style={{ display: "block", marginBottom: 6 }}>
                  Meeting Title
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Client review — Concept Stage"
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

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div>
                  <label className="pw-lbl" style={{ display: "block", marginBottom: 6 }}>
                    Date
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
                    Time
                  </label>
                  <input
                    type="time"
                    required
                    value={time}
                    onChange={(e) => setTime(e.target.value)}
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
              </div>

              <div>
                <label className="pw-lbl" style={{ display: "block", marginBottom: 6 }}>
                  Location / Video Link
                </label>
                <input
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Office / Ras Al Khaimah / Google Meet link"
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
                  onClick={() => setIsScheduleOpen(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="pw-add">
                  Schedule
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
