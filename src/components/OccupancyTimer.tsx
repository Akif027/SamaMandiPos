"use client";

import { useEffect, useState } from "react";
import { formatOccupancy } from "@/lib/occupancyClock";

/** Live clock for a table that has items. Hidden until the first item is added. */
export function OccupancyTimer({
  startedAt,
  itemCount,
}: {
  startedAt?: string | Date | null;
  itemCount: number;
}) {
  const [now, setNow] = useState(() => Date.now());
  const running = Boolean(startedAt) && itemCount > 0;

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running, startedAt]);

  if (!running) return null;
  const label = formatOccupancy(startedAt, now);
  if (!label) return null;
  return (
    <div className="mt-0.5 font-mono text-[11px] font-bold tabular-nums tracking-wide">
      {label}
    </div>
  );
}
