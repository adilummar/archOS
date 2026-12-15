import { useState, useEffect } from "react";

/**
 * Format total seconds into HH:MM:SS format
 */
export function formatSeconds(totalSecs: number): string {
  const safeSecs = Math.max(0, Math.floor(totalSecs));
  const h = Math.floor(safeSecs / 3600).toString().padStart(2, "0");
  const m = Math.floor((safeSecs % 3600) / 60).toString().padStart(2, "0");
  const s = (safeSecs % 60).toString().padStart(2, "0");
  return `${h}:${m}:${s}`;
}

/**
 * Calculate total active work seconds across multiple work intervals,
 * excluding breaks and interim departures.
 */
export function calculateActiveWorkSeconds(session: any, isWorking: boolean): number {
  if (!session) return 0;

  // Closed intervals sum
  const closedIntervalsSecs = (session.workIntervals || [])
    .filter((i: any) => i.status !== "active")
    .reduce((sum: number, i: any) => sum + (i.durationMinutes ?? 0) * 60, 0);

  // Active interval current shift duration
  const activeInterval = (session.workIntervals || []).find((i: any) => i.status === "active");

  let currentShiftSecs = 0;
  if (isWorking && activeInterval?.checkInTime) {
    currentShiftSecs = Math.max(0, Math.floor((Date.now() - new Date(activeInterval.checkInTime).getTime()) / 1000));
  }

  return closedIntervalsSecs + currentShiftSecs;
}

/**
 * Calculate total wall-clock elapsed seconds from daily checkInTime to now (or checkOutTime).
 */
export function calculateElapsedSeconds(session: any): number {
  if (!session?.checkInTime) return 0;
  if (session.checkOutTime) {
    const end = new Date(session.checkOutTime).getTime();
    const start = new Date(session.checkInTime).getTime();
    return Math.max(0, Math.floor((end - start) / 1000));
  }
  return Math.max(0, Math.floor((Date.now() - new Date(session.checkInTime).getTime()) / 1000));
}

/**
 * Reusable React hook for live ticking attendance active work time and elapsed time.
 */
export function useLiveAttendanceTime(session: any) {
  const isWorking = session?.status === "working";

  const [activeSecs, setActiveSecs] = useState(() => calculateActiveWorkSeconds(session, isWorking));
  const [elapsedSecs, setElapsedSecs] = useState(() => calculateElapsedSeconds(session));

  useEffect(() => {
    const tick = () => {
      setActiveSecs(calculateActiveWorkSeconds(session, isWorking));
      setElapsedSecs(calculateElapsedSeconds(session));
    };

    tick();
    if (isWorking || (session?.checkInTime && !session.checkOutTime)) {
      const id = setInterval(tick, 1000);
      return () => clearInterval(id);
    }
  }, [session, isWorking]);

  return {
    activeSecs,
    elapsedSecs,
    activeFormatted: formatSeconds(activeSecs),
    elapsedFormatted: formatSeconds(elapsedSecs),
  };
}

