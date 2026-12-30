"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { periodLabel, shiftPeriod, toDateKey, type Period } from "@/lib/dates";

const COLORS = ["#0d9488", "#f59e0b", "#3b82f6", "#ef4444", "#8b5cf6", "#22c55e", "#ec4899", "#64748b"];

export type Slice = { id: string; label: string; value: number; detail?: string };

function pieParts(slices: Slice[], total: number) {
  const point = (turn: number) => {
    const a = turn * 2 * Math.PI - Math.PI / 2;
    return `${100 + 96 * Math.cos(a)} ${100 + 96 * Math.sin(a)}`;
  };
  let start = 0;
  return slices.map((s, i) => {
    const share = s.value / total;
    const d = `M100 100 L${point(start)} A96 96 0 ${share > 0.5 ? 1 : 0} 1 ${point(start + share)} Z`;
    start += share;
    return { ...s, d, color: COLORS[i] };
  });
}

/** Pie chart with a legend. Beyond eight slices the smallest are grouped. */
export function PieChart({
  slices,
  format,
  empty,
}: {
  slices: Slice[];
  format: (n: number) => string;
  empty: string;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const sorted = slices.filter((s) => s.value > 0).sort((a, b) => b.value - a.value);
  const total = sorted.reduce((s, x) => s + x.value, 0);
  if (!total) return <div className="p-6 text-sm text-[var(--muted)]">{empty}</div>;

  const shown =
    sorted.length > COLORS.length
      ? [
          ...sorted.slice(0, COLORS.length - 1),
          {
            id: "__other",
            label: `Other (${sorted.length - COLORS.length + 1} items)`,
            value: sorted.slice(COLORS.length - 1).reduce((s, x) => s + x.value, 0),
          } as Slice,
        ]
      : sorted;

  const pct = (v: number) => `${((v / total) * 100).toFixed(1)}%`;
  const parts = pieParts(shown, total);

  return (
    <div className="flex flex-col items-center gap-6 p-4 md:flex-row md:items-center">
      <svg viewBox="0 0 200 200" className="h-64 w-64 shrink-0" role="img" aria-label="Pie chart">
        {parts.map((p) => {
          const props = {
            fill: p.color,
            opacity: hover && hover !== p.id ? 0.45 : 1,
            onMouseEnter: () => setHover(p.id),
            onMouseLeave: () => setHover(null),
          };
          const title = <title>{`${p.label}: ${format(p.value)} (${pct(p.value)})`}</title>;
          return parts.length === 1 ? (
            <circle key={p.id} cx={100} cy={100} r={96} {...props}>{title}</circle>
          ) : (
            <path key={p.id} d={p.d} stroke="var(--surface)" strokeWidth={1.5} {...props}>{title}</path>
          );
        })}
      </svg>
      <ul className="w-full min-w-0 flex-1 space-y-1">
        {parts.map((p) => (
          <li
            key={p.id}
            onMouseEnter={() => setHover(p.id)}
            onMouseLeave={() => setHover(null)}
            className={`flex items-center gap-3 rounded-lg px-2 py-1.5 ${hover === p.id ? "bg-[var(--soft)]" : ""}`}
          >
            <span className="h-3.5 w-3.5 shrink-0 rounded" style={{ backgroundColor: p.color }} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{p.label}</span>
              {p.detail && <span className="block text-xs text-[var(--muted)]">{p.detail}</span>}
            </span>
            <span className="font-semibold">{format(p.value)}</span>
            <span className="w-14 text-right text-sm text-[var(--muted)]">{pct(p.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function BarChart({
  bars,
  format,
  onPick,
}: {
  bars: Array<{ id: string; label: string; title: string; value: number; selected?: boolean }>;
  format: (n: number) => string;
  onPick: (id: string) => void;
}) {
  const max = Math.max(1, ...bars.map((b) => b.value));
  return (
    <div className="flex h-64 items-stretch gap-1 px-4 pb-3 pt-6 sm:gap-2">
      {bars.map((b) => (
        <button
          key={b.id}
          type="button"
          title={`${b.title}: ${format(b.value)}`}
          aria-label={`${b.title}: ${format(b.value)}`}
          onClick={() => onPick(b.id)}
          className="group flex min-w-0 flex-1 flex-col items-center gap-1"
        >
          <span className="flex w-full flex-1 items-end justify-center">
            <span
              className={`w-full max-w-12 rounded-t-md ${
                b.selected ? "bg-[var(--accent)]" : "bg-[var(--brand)] group-hover:opacity-75"
              }`}
              style={{ height: `${Math.max(b.value > 0 ? 2 : 0, (b.value / max) * 100)}%` }}
            />
          </span>
          <span className={`w-full truncate text-[10px] sm:text-xs ${b.selected ? "font-bold" : "text-[var(--muted)]"}`}>
            {b.label}
          </span>
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: Array<{ id: T; label: string }>;
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={`touch-btn px-4 ${value === o.id ? "bg-[var(--brand)] text-white" : "bg-white"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const PERIODS: Array<{ id: Period; label: string }> = [
  { id: "day", label: "Day" },
  { id: "week", label: "Week" },
  { id: "month", label: "Month" },
];

/** Day / week / month switch with arrows and a date box. */
export function PeriodPicker({
  period,
  date,
  onPeriod,
  onDate,
}: {
  period: Period;
  date: string;
  onPeriod: (p: Period) => void;
  onDate: (d: string) => void;
}) {
  const today = toDateKey(new Date());
  const next = shiftPeriod(period, date, 1);
  const arrow = "touch-btn flex w-11 items-center justify-center bg-white disabled:opacity-40";
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Segmented options={PERIODS} value={period} onChange={onPeriod} />
      <div className="flex flex-wrap items-center gap-1">
        <button type="button" aria-label={`Previous ${period}`} className={arrow} onClick={() => onDate(shiftPeriod(period, date, -1))}>
          <ChevronLeft size={18} />
        </button>
        <span className="min-w-40 px-2 text-center font-bold">{periodLabel(period, date)}</span>
        <button type="button" aria-label={`Next ${period}`} disabled={next > today} className={arrow} onClick={() => onDate(next)}>
          <ChevronRight size={18} />
        </button>
        <input
          type="date"
          aria-label="Go to date"
          value={date}
          max={today}
          onChange={(e) => {
            if (e.target.value && e.target.value <= today) onDate(e.target.value);
          }}
          className="ml-1 h-12 rounded-xl border border-[var(--line)] bg-white px-3"
        />
      </div>
    </div>
  );
}

export function StatCards({ cards }: { cards: Array<{ label: string; value: string; hint?: string }> }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {cards.map((c) => (
        <div key={c.label} className="card-surface p-4">
          <div className="text-sm text-[var(--muted)]">{c.label}</div>
          <div className="mt-1 text-2xl font-bold">{c.value}</div>
          {c.hint && <div className="mt-1 text-xs text-[var(--muted)]">{c.hint}</div>}
        </div>
      ))}
    </div>
  );
}
