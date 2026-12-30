"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { addDays, fromDateKey, periodLabel, periodRange, shiftPeriod, toDateKey } from "@/lib/dates";

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const arrow = "touch-btn flex w-11 items-center justify-center bg-white disabled:opacity-40";

/** Day picker for inventory. Days with stock entries get a dot. */
export function StockCalendar({
  value,
  marked,
  onChange,
}: {
  value: string;
  /** Days with entries in the month of `value` */
  marked: string[];
  onChange: (day: string) => void;
}) {
  const today = toDateKey(new Date());
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(periodRange("month", value).from);
  const [otherDays, setOtherDays] = useState<string[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const sameMonth = month === periodRange("month", value).from;

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  useEffect(() => {
    if (!open || sameMonth) return;
    let alive = true;
    fetch(`/api/inventory?month=${month}`)
      .then((r) => r.json())
      .then((data) => {
        if (alive) setOtherDays(data.days || []);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [open, month, sameMonth]);

  function pick(day: string) {
    setOpen(false);
    onChange(day);
  }

  const first = fromDateKey(month);
  const blanks = (first.getDay() + 6) % 7;
  const count = fromDateKey(periodRange("month", month).to).getDate();
  const dots = new Set(sameMonth ? marked : otherDays);

  return (
    <div ref={box} className="relative flex items-center gap-1">
      <button type="button" aria-label="Previous day" className={arrow} onClick={() => pick(addDays(value, -1))}>
        <ChevronLeft size={18} />
      </button>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setMonth(periodRange("month", value).from);
          setOpen((o) => !o);
        }}
        className="touch-btn flex items-center gap-2 whitespace-nowrap bg-white px-3"
      >
        <CalendarDays size={18} className="text-[var(--brand-dark)]" />
        {value === today ? "Today, " : ""}
        {periodLabel("day", value)}
      </button>
      <button
        type="button"
        aria-label="Next day"
        disabled={value >= today}
        className={arrow}
        onClick={() => pick(addDays(value, 1))}
      >
        <ChevronRight size={18} />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Stock calendar"
          className="card-surface absolute right-0 top-14 z-40 w-[320px] max-w-[calc(100vw-1.5rem)] p-3 shadow-xl"
        >
          <div className="mb-2 flex items-center justify-between">
            <button type="button" aria-label="Previous month" className="rounded-lg p-2" onClick={() => setMonth(shiftPeriod("month", month, -1))}>
              <ChevronLeft size={18} />
            </button>
            <div className="font-bold">{periodLabel("month", month)}</div>
            <button
              type="button"
              aria-label="Next month"
              disabled={shiftPeriod("month", month, 1) > today}
              className="rounded-lg p-2 disabled:opacity-30"
              onClick={() => setMonth(shiftPeriod("month", month, 1))}
            >
              <ChevronRight size={18} />
            </button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center">
            {WEEKDAYS.map((d) => (
              <div key={d} className="py-1 text-xs font-bold text-[var(--muted)]">{d}</div>
            ))}
            {Array.from({ length: blanks }, (_, i) => <div key={`b${i}`} />)}
            {Array.from({ length: count }, (_, i) => {
              const day = addDays(month, i);
              const selected = day === value;
              return (
                <button
                  key={day}
                  type="button"
                  disabled={day > today}
                  aria-label={`${periodLabel("day", day)}${dots.has(day) ? ", has entries" : ""}`}
                  aria-pressed={selected}
                  onClick={() => pick(day)}
                  className={`relative h-10 rounded-lg text-sm disabled:opacity-30 ${
                    selected
                      ? "bg-[var(--brand)] text-white"
                      : `hover:bg-[var(--soft)] ${day === today ? "border border-[var(--brand-dark)]" : ""}`
                  }`}
                >
                  {i + 1}
                  {dots.has(day) && (
                    <span
                      className={`absolute bottom-1 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full ${
                        selected ? "bg-white" : "bg-[var(--brand-dark)]"
                      }`}
                      style={selected ? { backgroundColor: "#fff" } : undefined}
                    />
                  )}
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex items-center justify-between border-t border-[var(--line)] pt-2 text-xs text-[var(--muted)]">
            <span className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--brand-dark)]" />
              Has stock entries
            </span>
            <button type="button" onClick={() => pick(today)} className="rounded-lg px-2 py-1 font-bold text-[var(--brand-dark)]">
              Today
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
