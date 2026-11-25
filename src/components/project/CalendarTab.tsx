"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { useMeetingStore } from "@/lib/store/meeting.store";
import { useSitereportStore } from "@/lib/store/sitereport.store";
import { useHolidays } from "@/hooks/useHolidays";
import { useLeaveRequests } from "@/hooks/useLeave";
import type { Project, Task } from "@/lib/store/types";

// ─── Constants & Configuration ───────────────────────────────────────────────

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
] as const;

const WEEKDAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

type EventType = "t" | "m" | "s" | "l" | "o";
type NoteType = "issue" | "update";

interface CalendarEvent {
  type: "t" | "m" | "s" | "l";
  title: string;
}

interface SiteNote {
  t: NoteType;
  x: string;
  w: string;
  r: number | boolean;
}

interface CalendarTabProps {
  project: Project;
  tasks?: Task[];
}

// Authoritative prototype reference events (sample project fidelity)
const PROTOTYPE_REFERENCE_EVENTS: Array<{ y: number; m: number; d: number; type: "t" | "m" | "s" | "l"; title: string }> = [
  { y: 2026, m: 8, d: 1, type: "t", title: "Kick-off documents" },
  { y: 2026, m: 8, d: 15, type: "m", title: "Project kick-off" },
  { y: 2026, m: 8, d: 22, type: "s", title: "Initial site survey" },
  { y: 2026, m: 9, d: 2, type: "t", title: "Site survey review" },
  { y: 2026, m: 9, d: 5, type: "m", title: "Client briefing" },
  { y: 2026, m: 9, d: 7, type: "l", title: "Leave · Aziz" },
  { y: 2026, m: 9, d: 8, type: "s", title: "Site visit" },
  { y: 2026, m: 9, d: 12, type: "m", title: "Design sync" },
  { y: 2026, m: 9, d: 12, type: "t", title: "Site Analysis" },
  { y: 2026, m: 9, d: 14, type: "s", title: "Site visit" },
  { y: 2026, m: 9, d: 15, type: "t", title: "Plan Development" },
  { y: 2026, m: 9, d: 15, type: "m", title: "Internal review" },
  { y: 2026, m: 9, d: 19, type: "l", title: "Leave · Team" },
  { y: 2026, m: 9, d: 21, type: "s", title: "Site visit" },
  { y: 2026, m: 9, d: 23, type: "t", title: "Task due" },
  { y: 2026, m: 9, d: 26, type: "m", title: "Team sync" },
  { y: 2026, m: 9, d: 27, type: "t", title: "Presentation due" },
  { y: 2026, m: 9, d: 27, type: "m", title: "Client review" },
  { y: 2026, m: 9, d: 27, type: "s", title: "Site visit" },
  { y: 2026, m: 9, d: 27, type: "l", title: "Leave · Aziz" },
  { y: 2026, m: 9, d: 28, type: "t", title: "Revise plans" },
  { y: 2026, m: 10, d: 3, type: "m", title: "Authority meeting" },
  { y: 2026, m: 10, d: 10, type: "s", title: "Site visit" },
  { y: 2026, m: 10, d: 12, type: "t", title: "Schematic start" },
];

const PROTOTYPE_OFFICE_LEAVE: Record<string, string> = {
  "2026-12-2": "National Day",
  "2026-12-02": "National Day",
  "2026-12-3": "National Day",
  "2026-12-03": "National Day",
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeDateKey(y: number, m: number, d: number): string {
  return `${y}-${m + 1}-${d}`;
}

function parseDateKey(key: string): { y: number; m: number; d: number } {
  const parts = key.split("-").map(Number);
  return { y: parts[0], m: parts[1] - 1, d: parts[2] };
}

// ─── CalendarTab Component ────────────────────────────────────────────────────

export function CalendarTab({ project, tasks = [] }: CalendarTabProps) {
  const user = useAuthStore((s) => s.user);
  const meetings = useMeetingStore((s) => s.meetings);
  const reports = useSitereportStore((s) => s.reports);
  const { data: holidaysData } = useHolidays(project.firmId);
  const { data: leavesData } = useLeaveRequests(project.firmId, { status: "approved" });

  // 1. Determine Project Start Month (Bounds requirement: earlier months disabled)
  const { startYear, startMonth } = useMemo(() => {
    if (project.startDate) {
      const parsed = new Date(project.startDate);
      if (!isNaN(parsed.getTime())) {
        return { startYear: parsed.getFullYear(), startMonth: parsed.getMonth() };
      }
    }
    // Fallback default from specification: September 2026 (y=2026, m=8)
    return { startYear: 2026, startMonth: 8 };
  }, [project.startDate]);

  // Today's Date
  const today = useMemo(() => {
    const now = new Date();
    return { y: now.getFullYear(), m: now.getMonth(), d: now.getDate() };
  }, []);

  const inRange = useCallback(
    (y: number, m: number) => y * 12 + m >= startYear * 12 + startMonth,
    [startYear, startMonth]
  );

  // Initialize displayed month: if today is in bounds, use today, otherwise start month
  const initialDisplayedMonth = useMemo(() => {
    if (inRange(today.y, today.m) && today.y <= startYear + 3) {
      return { y: today.y, m: today.m };
    }
    return { y: startYear, m: startMonth };
  }, [inRange, today, startYear, startMonth]);

  const [currentDate, setCurrentDate] = useState<{ y: number; m: number }>(initialDisplayedMonth);

  // Initial selected date
  const [selectedDateKey, setSelectedDateKey] = useState<string>(() => {
    if (inRange(today.y, today.m) && today.y <= startYear + 3) {
      return makeDateKey(today.y, today.m, today.d);
    }
    return makeDateKey(startYear, startMonth, 1);
  });

  const [activeFilter, setActiveFilter] = useState<"all" | EventType>("all");
  const [noteType, setNoteType] = useState<NoteType>("issue");
  const [noteText, setNoteText] = useState("");

  // 2. Site Notes State with Local Storage Persistence
  const storageKey = `archos_calendar_notes_${project.id}`;
  const [notesMap, setNotesMap] = useState<Record<string, SiteNote[]>>({});

  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKey) || localStorage.getItem("an");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Object.keys(parsed).length > 0) {
          setNotesMap(parsed);
          return;
        }
      }
    } catch {
      // ignore JSON parse error
    }

    // Default prototype seed note
    const defaultSeed: Record<string, SiteNote[]> = {
      "2026-10-14": [
        {
          t: "issue",
          x: "Boundary wall is offset from the drawing; needs re-measure.",
          w: "AZ",
          r: 0,
        },
        {
          t: "update",
          x: "Excavation marking completed on the north side.",
          w: "AZ",
          r: 0,
        },
      ],
    };
    setNotesMap(defaultSeed);
    try {
      localStorage.setItem(storageKey, JSON.stringify(defaultSeed));
    } catch {
      // ignore localStorage quota error
    }
  }, [storageKey]);

  const persistNotes = useCallback(
    (updated: Record<string, SiteNote[]>) => {
      setNotesMap(updated);
      try {
        localStorage.setItem(storageKey, JSON.stringify(updated));
      } catch (err) {
        console.error("Failed to persist calendar notes to localStorage:", err);
      }
    },
    [storageKey]
  );

  // 3. Build Unified Events Dictionary
  const { eventsByDate, holidaysByDate } = useMemo(() => {
    const events: Record<string, CalendarEvent[]> = {};
    const holidays: Record<string, string> = { ...PROTOTYPE_OFFICE_LEAVE };

    const addEvent = (key: string, ev: CalendarEvent) => {
      if (!events[key]) events[key] = [];
      // Prevent duplicate titles on same date
      if (!events[key].some((e) => e.type === ev.type && e.title === ev.title)) {
        events[key].push(ev);
      }
    };

    // A. Reference prototype sample events
    PROTOTYPE_REFERENCE_EVENTS.forEach((e) => {
      const k = makeDateKey(e.y, e.m, e.d);
      addEvent(k, { type: e.type, title: e.title });
    });

    // B. Live Project Tasks
    tasks.forEach((t) => {
      if (!t.dueDate || t.isArchived) return;
      const d = new Date(t.dueDate);
      if (isNaN(d.getTime())) return;
      const k = makeDateKey(d.getFullYear(), d.getMonth(), d.getDate());
      addEvent(k, { type: "t", title: t.title });
    });

    // C. Live Project Meetings
    const projectMeetings = meetings.filter((m) => m.projectId === project.id);
    projectMeetings.forEach((m) => {
      if (!m.date) return;
      const parts = m.date.split("-").map(Number);
      if (parts.length === 3) {
        const k = makeDateKey(parts[0], parts[1] - 1, parts[2]);
        addEvent(k, { type: "m", title: m.title });
      }
    });

    // D. Live Project Site Reports
    const projectReports = reports.filter((r) => r.projectId === project.id);
    projectReports.forEach((r) => {
      if (!r.date) return;
      const parts = r.date.split("-").map(Number);
      if (parts.length === 3) {
        const k = makeDateKey(parts[0], parts[1] - 1, parts[2]);
        addEvent(k, { type: "s", title: r.workCompleted || "Site visit" });
      }
    });

    // E. Live Approved Staff Leaves
    if (Array.isArray(leavesData)) {
      leavesData.forEach((l: any) => {
        if (!l.startDate || !l.endDate) return;
        const start = new Date(l.startDate);
        const end = new Date(l.endDate);
        if (isNaN(start.getTime()) || isNaN(end.getTime())) return;

        const staffName = l.user?.name || l.userName || "Team member";
        const cur = new Date(start);
        while (cur <= end) {
          const k = makeDateKey(cur.getFullYear(), cur.getMonth(), cur.getDate());
          addEvent(k, { type: "l", title: `Leave · ${staffName}` });
          cur.setDate(cur.getDate() + 1);
        }
      });
    }

    // F. Live Firm Holidays / Office Leaves
    if (holidaysData?.holidays) {
      holidaysData.holidays.forEach((h) => {
        if (!h.date) return;
        const parts = h.date.split("-").map(Number);
        if (parts.length === 3) {
          const k = makeDateKey(parts[0], parts[1] - 1, parts[2]);
          holidays[k] = h.name;
        }
      });
    }

    return { eventsByDate: events, holidaysByDate: holidays };
  }, [tasks, meetings, reports, leavesData, holidaysData, project.id]);

  // 4. Calendar Navigation Handlers
  const canGoPrev = currentDate.y * 12 + currentDate.m > startYear * 12 + startMonth;
  const canGoNext = currentDate.y < startYear + 3 || currentDate.m < 11;

  const handlePrevMonth = () => {
    if (!canGoPrev) return;
    setCurrentDate((prev) => {
      let y = prev.y;
      let m = prev.m - 1;
      if (m < 0) {
        m = 11;
        y--;
      }
      return { y, m };
    });
  };

  const handleNextMonth = () => {
    if (!canGoNext) return;
    setCurrentDate((prev) => {
      let y = prev.y;
      let m = prev.m + 1;
      if (m > 11) {
        m = 0;
        y++;
      }
      return { y, m };
    });
  };

  const handleSelectMonth = (m: number) => {
    if (!inRange(currentDate.y, m)) return;
    setCurrentDate((prev) => ({ ...prev, m }));
  };

  const handleSelectYear = (y: number) => {
    let m = currentDate.m;
    if (y === startYear && m < startMonth) {
      m = startMonth;
    }
    setCurrentDate({ y, m });
  };

  const handleToday = () => {
    if (inRange(today.y, today.m) && today.y <= startYear + 3) {
      setCurrentDate({ y: today.y, m: today.m });
      setSelectedDateKey(makeDateKey(today.y, today.m, today.d));
    } else {
      setCurrentDate({ y: startYear, m: startMonth });
      setSelectedDateKey(makeDateKey(startYear, startMonth, 1));
    }
  };

  const handleJumpToStart = () => {
    setCurrentDate({ y: startYear, m: startMonth });
    setSelectedDateKey(makeDateKey(startYear, startMonth, 1));
  };

  // 5. Site Notes Handlers
  const handleAddNote = (e: React.FormEvent) => {
    e.preventDefault();
    const text = noteText.trim();
    if (!text) return;

    const userInitials = user?.name
      ? user.name
          .split(" ")
          .map((n) => n[0])
          .join("")
          .slice(0, 2)
          .toUpperCase()
      : "AZ";

    const currentNotes = notesMap[selectedDateKey] || [];
    const newNote: SiteNote = {
      t: noteType,
      x: text,
      w: userInitials,
      r: 0,
    };

    const updated = {
      ...notesMap,
      [selectedDateKey]: [...currentNotes, newNote],
    };

    persistNotes(updated);
    setNoteText("");
  };

  const handleToggleResolve = (index: number) => {
    const currentNotes = [...(notesMap[selectedDateKey] || [])];
    if (!currentNotes[index]) return;

    const isResolved = Boolean(currentNotes[index].r);
    currentNotes[index] = {
      ...currentNotes[index],
      r: isResolved ? 0 : 1,
    };

    persistNotes({
      ...notesMap,
      [selectedDateKey]: currentNotes,
    });
  };

  const handleDeleteNote = (index: number) => {
    const currentNotes = [...(notesMap[selectedDateKey] || [])];
    currentNotes.splice(index, 1);

    const updated = { ...notesMap };
    if (currentNotes.length > 0) {
      updated[selectedDateKey] = currentNotes;
    } else {
      delete updated[selectedDateKey];
    }

    persistNotes(updated);
  };

  // 6. Day Panel Information for Currently Selected Date
  const selectedDateParts = useMemo(() => parseDateKey(selectedDateKey), [selectedDateKey]);
  const selectedDateObj = useMemo(
    () => new Date(selectedDateParts.y, selectedDateParts.m, selectedDateParts.d),
    [selectedDateParts]
  );

  const formattedSelectedLongDate = useMemo(() => {
    return selectedDateObj.toLocaleDateString("en-GB", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  }, [selectedDateObj]);

  const selectedDayAllEvents = eventsByDate[selectedDateKey] || [];
  const selectedDayHoliday = holidaysByDate[selectedDateKey];
  const isOfficeClosedOnSelected = Boolean(selectedDayHoliday);

  // Leave clash check: leave overlaps a task, meeting, or site visit
  const hasLeaveClash = useMemo(() => {
    const hasLeave = selectedDayAllEvents.some((e) => e.type === "l");
    const hasOther = selectedDayAllEvents.some((e) => e.type !== "l");
    return hasLeave && hasOther;
  }, [selectedDayAllEvents]);

  const selectedDayNotes = notesMap[selectedDateKey] || [];

  // Group events for the day panel
  const groupedEvents = useMemo(() => {
    return {
      t: selectedDayAllEvents.filter((e) => e.type === "t"),
      m: selectedDayAllEvents.filter((e) => e.type === "m"),
      s: selectedDayAllEvents.filter((e) => e.type === "s"),
      l: selectedDayAllEvents.filter((e) => e.type === "l"),
    };
  }, [selectedDayAllEvents]);

  // 7. Grid Matrix Calculation (Monday-first European layout)
  const firstDayOfWeek = (new Date(currentDate.y, currentDate.m, 1).getDay() + 6) % 7;
  const daysInCurrentMonth = new Date(currentDate.y, currentDate.m + 1, 0).getDate();

  // Dropdown options
  const monthOptions = MONTH_NAMES.map((name, idx) => ({
    value: idx,
    label: name,
    disabled: currentDate.y === startYear && idx < startMonth,
  }));

  const yearOptions = [0, 1, 2, 3].map((offset) => startYear + offset);

  // Filter button items
  const filterList: Array<{ id: "all" | EventType; label: string }> = [
    { id: "all", label: "All" },
    { id: "t", label: "Tasks" },
    { id: "m", label: "Meetings" },
    { id: "s", label: "Site visits" },
    { id: "l", label: "Leave" },
    { id: "o", label: "Office leave" },
  ];

  return (
    <div className="cal-tab">
      <div className="cal-grid-layout">
        {/* ─── Left Column (1.6fr): Calendar Grid Card ──────────────────────── */}
        <div className="cal-card">
          {/* Controls Header: Month Nav, Heading, Dropdowns, Today */}
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <button
              type="button"
              className="cal-nav"
              onClick={handlePrevMonth}
              disabled={!canGoPrev}
              aria-label="Previous month"
            >
              <ChevronLeft size={18} />
            </button>

            <div style={{ fontSize: 22, margin: "0 8px", fontWeight: 400, color: "#eeeeee" }}>
              {MONTH_NAMES[currentDate.m]} {currentDate.y}
            </div>

            <button
              type="button"
              className="cal-nav"
              onClick={handleNextMonth}
              disabled={!canGoNext}
              aria-label="Next month"
            >
              <ChevronRight size={18} />
            </button>

            <select
              className="cal-dd"
              value={currentDate.m}
              onChange={(e) => handleSelectMonth(Number(e.target.value))}
              aria-label="Select month"
            >
              {monthOptions.map((opt) => (
                <option key={opt.value} value={opt.value} disabled={opt.disabled}>
                  {opt.label}
                </option>
              ))}
            </select>

            <select
              className="cal-dd"
              value={currentDate.y}
              onChange={(e) => handleSelectYear(Number(e.target.value))}
              aria-label="Select year"
            >
              {yearOptions.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>

            <button type="button" className="cal-fil" onClick={handleToday}>
              Today
            </button>
          </div>

          {/* Type Filter Pills (Grid only, day panel always shows everything) */}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 14 }}>
            {filterList.map((f) => (
              <button
                key={f.id}
                type="button"
                className={`cal-fil ${activeFilter === f.id ? "on" : ""}`}
                onClick={() => setActiveFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>

          {/* Month Strip & Jump to Project Start Button */}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 14, alignItems: "center" }}>
            <span className="cal-sub" style={{ marginRight: 2 }}>{currentDate.y}</span>
            {MONTH_NAMES.map((name, idx) => {
              const isDisabled = currentDate.y === startYear && idx < startMonth;
              const isActive = idx === currentDate.m;
              const isStartMonth = currentDate.y === startYear && idx === startMonth;

              return (
                <button
                  key={name}
                  type="button"
                  className={`cal-fil ${isActive ? "on" : ""}`}
                  disabled={isDisabled}
                  onClick={() => handleSelectMonth(idx)}
                >
                  {name.slice(0, 3)}
                  {isStartMonth ? " · start" : ""}
                </button>
              );
            })}

            <button
              type="button"
              className="cal-fil"
              style={{ color: "#6fc08f", borderColor: "#2a4a39", marginLeft: "auto" }}
              onClick={handleJumpToStart}
            >
              Jump to project start · {MONTH_NAMES[startMonth].slice(0, 3)} {startYear}
            </button>
          </div>

          {/* Weekday Header + 7-Column Month Grid */}
          <div className="cal-cg">
            {/* Weekday Headers */}
            {WEEKDAY_NAMES.map((wd) => (
              <div key={wd} className="cal-hh">
                {wd}
              </div>
            ))}

            {/* Leading Empty Cells */}
            {Array.from({ length: firstDayOfWeek }).map((_, idx) => (
              <div key={`empty-${idx}`} className="cal-cc e" />
            ))}

            {/* Days of Current Month */}
            {Array.from({ length: daysInCurrentMonth }).map((_, idx) => {
              const dayNum = idx + 1;
              const dateKey = makeDateKey(currentDate.y, currentDate.m, dayNum);
              const allDayEvents = eventsByDate[dateKey] || [];
              const dayHoliday = holidaysByDate[dateKey];
              const isClosed = Boolean(dayHoliday);

              // Grid filtering logic
              const filteredEvents =
                activeFilter === "all"
                  ? allDayEvents
                  : activeFilter === "o"
                  ? []
                  : allDayEvents.filter((e) => e.type === activeFilter);

              const isWeekend = (firstDayOfWeek + idx) % 7 > 4;
              const isSelected = dateKey === selectedDateKey;
              const isToday =
                currentDate.y === today.y &&
                currentDate.m === today.m &&
                dayNum === today.d;

              const dayNotes = notesMap[dateKey] || [];
              const hasUnresolvedIssue = dayNotes.some((n) => n.t === "issue" && !n.r);
              const hasUpdate = dayNotes.some((n) => n.t === "update");

              const cellClasses = [
                "cal-cc",
                isWeekend ? "wk" : "",
                isClosed ? "off" : "",
                isSelected ? "sel" : "",
                isToday ? "td" : "",
              ]
                .filter(Boolean)
                .join(" ");

              return (
                <button
                  key={dateKey}
                  type="button"
                  className={cellClasses}
                  onClick={() => setSelectedDateKey(dateKey)}
                >
                  {/* Top row: day number left, note badge right */}
                  <div className="cal-dn">
                    <span>{dayNum}</span>
                    {dayNotes.length > 0 && (
                      <span className="cal-nt">
                        {hasUnresolvedIssue && <b className="cal-dot r" />}
                        {hasUpdate && <b className="cal-dot v" />}
                        {dayNotes.length}
                      </span>
                    )}
                  </div>

                  {/* Office Closed Event Pill */}
                  {isClosed && (activeFilter === "all" || activeFilter === "o") && (
                    <span className="cal-ev o">{dayHoliday}</span>
                  )}

                  {/* Up to 2 event pills */}
                  {filteredEvents.slice(0, 2).map((ev, evIdx) => (
                    <span key={evIdx} className={`cal-ev ${ev.type}`}>
                      {ev.title}
                    </span>
                  ))}

                  {/* +n more badge */}
                  {filteredEvents.length > 2 && (
                    <span className="cal-more">+{filteredEvents.length - 2} more</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* ─── Right Column (1fr): Day Panel + Site Notes ──────────────────── */}
        <div className="cal-col">
          {/* Day Panel Card */}
          <div className="cal-card p-0">
            {/* Header: Date, item count, leave clash tag */}
            <div className="cal-hd">
              <div>
                <div style={{ fontSize: 18, color: "#eeeeee", fontWeight: 400 }}>
                  {formattedSelectedLongDate}
                </div>
                <div className="cal-sub" style={{ marginTop: 2 }}>
                  {selectedDayAllEvents.length} item{selectedDayAllEvents.length === 1 ? "" : "s"}
                  {isOfficeClosedOnSelected ? " · office closed" : ""}
                </div>
              </div>
              {hasLeaveClash && (
                <span className="cal-chip cal-c-od">Leave clash</span>
              )}
            </div>

            {/* Tasks Section */}
            {groupedEvents.t.length > 0 && (
              <>
                <div className="cal-sh">
                  <i style={{ background: "#4f9a72" }} />
                  <span className="cal-lbl">TASKS · {groupedEvents.t.length}</span>
                </div>
                {groupedEvents.t.map((ev, i) => (
                  <div key={i} className="cal-row">
                    <div className="cal-fx">
                      <div style={{ color: "#eeeeee" }}>{ev.title}</div>
                      <div className="cal-sub">{project.name}</div>
                    </div>
                    <span className="cal-chip cal-c-done">Task</span>
                  </div>
                ))}
              </>
            )}

            {/* Meetings Section */}
            {groupedEvents.m.length > 0 && (
              <>
                <div className="cal-sh">
                  <i style={{ background: "#d8d8d8" }} />
                  <span className="cal-lbl">MEETINGS · {groupedEvents.m.length}</span>
                </div>
                {groupedEvents.m.map((ev, i) => (
                  <div key={i} className="cal-row">
                    <div className="cal-fx">
                      <div style={{ color: "#eeeeee" }}>{ev.title}</div>
                      <div className="cal-sub">{project.name}</div>
                    </div>
                    <span className="cal-chip cal-c-up">Meeting</span>
                  </div>
                ))}
              </>
            )}

            {/* Site Visits Section */}
            {groupedEvents.s.length > 0 && (
              <>
                <div className="cal-sh">
                  <i style={{ background: "#e0a030" }} />
                  <span className="cal-lbl">SITE VISITS · {groupedEvents.s.length}</span>
                </div>
                {groupedEvents.s.map((ev, i) => (
                  <div key={i} className="cal-row">
                    <div className="cal-fx">
                      <div style={{ color: "#eeeeee" }}>{ev.title}</div>
                      <div className="cal-sub">{project.name}</div>
                    </div>
                    <span className="cal-chip cal-c-prog">Site visit</span>
                  </div>
                ))}
              </>
            )}

            {/* Staff Leave Section */}
            {groupedEvents.l.length > 0 && (
              <>
                <div className="cal-sh">
                  <i style={{ background: "#7aa2d4" }} />
                  <span className="cal-lbl">TEAM LEAVE · {groupedEvents.l.length}</span>
                </div>
                {groupedEvents.l.map((ev, i) => (
                  <div key={i} className="cal-row">
                    <div className="cal-fx">
                      <div style={{ color: "#eeeeee" }}>{ev.title}</div>
                      <div className="cal-sub">{project.name}</div>
                    </div>
                    <span className="cal-chip cal-c-up">Team leave</span>
                  </div>
                ))}
              </>
            )}

            {/* Office Section (Always Present) */}
            <div className="cal-sh">
              <i style={{ background: "#777777" }} />
              <span className="cal-lbl">OFFICE</span>
            </div>
            <div className="cal-row">
              <div className="cal-fx">
                <div style={{ color: "#eeeeee" }}>
                  {isOfficeClosedOnSelected
                    ? `Office closed · ${selectedDayHoliday}`
                    : "Office open"}
                </div>
                <div className="cal-sub">
                  {isOfficeClosedOnSelected ? "Office leave" : "Regular working day"}
                </div>
              </div>
              <span className={`cal-chip ${isOfficeClosedOnSelected ? "cal-c-od" : "cal-c-done"}`}>
                {isOfficeClosedOnSelected ? "Closed" : "Open"}
              </span>
            </div>
          </div>

          {/* Site Notes Card */}
          <div className="cal-card p-0">
            {/* Header: Title, Date, Type Pills */}
            <div className="cal-hd">
              <div>
                <div style={{ fontSize: 18, color: "#eeeeee", fontWeight: 400 }}>Site notes</div>
                <div className="cal-sub" style={{ marginTop: 2 }}>
                  {selectedDateParts.d} {MONTH_NAMES[selectedDateParts.m].slice(0, 3)}{" "}
                  {selectedDateParts.y} · {project.name}
                </div>
              </div>

              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className={`cal-fil ${noteType === "issue" ? "on" : ""}`}
                  style={{
                    color: "#ff5a5f",
                    borderColor: noteType === "issue" ? "#ff5a5f" : "#2a2a2a",
                    background: noteType === "issue" ? "#2a1213" : "none",
                  }}
                  onClick={() => setNoteType("issue")}
                >
                  Site issue
                </button>

                <button
                  type="button"
                  className={`cal-fil ${noteType === "update" ? "on" : ""}`}
                  style={{
                    color: "#b9a4ff",
                    borderColor: noteType === "update" ? "#a78bfa" : "#2a2a2a",
                    background: noteType === "update" ? "#1b1630" : "none",
                  }}
                  onClick={() => setNoteType("update")}
                >
                  Site update
                </button>
              </div>
            </div>

            {/* Composer */}
            <form onSubmit={handleAddNote} style={{ padding: "0 18px 14px" }}>
              <textarea
                className="cal-in"
                placeholder="Add a short note for this date…"
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
              />
              <div style={{ textAlign: "right", marginTop: 10 }}>
                <button type="submit" className="cal-add">
                  Add note
                </button>
              </div>
            </form>

            {/* Notes List */}
            {selectedDayNotes.map((note, idx) => {
              const isResolved = Boolean(note.r);
              const isIssue = note.t === "issue";

              return (
                <div
                  key={idx}
                  className="cal-row"
                  style={{
                    alignItems: "flex-start",
                    boxShadow: `inset 3px 0 0 ${isIssue ? "#ff5a5f" : "#a78bfa"}`,
                  }}
                >
                  <span className="cal-av">{note.w || "AZ"}</span>

                  <div className="cal-fx">
                    <span className={`cal-chip ${isIssue ? "cal-c-is" : "cal-c-vi"}`}>
                      {isIssue ? "Site issue" : "Site update"}
                    </span>
                    <div
                      style={{
                        marginTop: 6,
                        color: isResolved ? "#8c8c8c" : "#eeeeee",
                        textDecoration: isResolved ? "line-through" : "none",
                        wordBreak: "break-word",
                        lineHeight: 1.5,
                      }}
                    >
                      {note.x}
                    </div>
                  </div>

                  {isIssue && (
                    <button
                      type="button"
                      className="cal-fil"
                      onClick={() => handleToggleResolve(idx)}
                    >
                      {isResolved ? "Reopen" : "Mark resolved"}
                    </button>
                  )}

                  <button
                    type="button"
                    className="cal-fil"
                    onClick={() => handleDeleteNote(idx)}
                    aria-label="Delete note"
                  >
                    ✕
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
