"use client";

import { useState, useEffect } from "react";
import { formatSeconds, useLiveAttendanceTime } from "@/lib/attendance-timer";

export function ElapsedTimer({ startTime }: { startTime: Date | string }) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const start = new Date(startTime).getTime();
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - start) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [startTime]);

  return (
    <span style={{ fontVariantNumeric: "tabular-nums", letterSpacing: "0.02em" }}>
      {formatSeconds(elapsed)}
    </span>
  );
}

export function ActiveWorkTimer({
  session,
  isWorking,
}: {
  session: any;
  isWorking: boolean;
}) {
  const { activeFormatted } = useLiveAttendanceTime(session);

  return (
    <span style={{ fontVariantNumeric: "tabular-nums", letterSpacing: "0.02em" }}>
      {activeFormatted}
    </span>
  );
}
