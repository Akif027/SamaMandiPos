"use client";

import { useEffect, useState } from "react";
import { formatCurrency, todayBusinessDate } from "@/lib/utils";
import { formatDay, fromDateKey, periodLabel, periodRange, shiftPeriod, type Period } from "@/lib/dates";
import { buildIncomeReport, INCOME_SPAN, incomeRange, type IncomeRow } from "@/lib/incomeReport";
import { isFirebaseConfigured } from "@/lib/firebase/client";
import { loadCloudSettledOrders } from "@/lib/cloud/pos";
import { BarChart, PeriodPicker, PieChart, StatCards } from "@/components/ReportCharts";

const useCloud = isFirebaseConfigured();

async function loadIncome(period: Period, anchor: string): Promise<IncomeRow[]> {
  if (!useCloud) {
    const res = await fetch(`/api/reports/income?period=${period}&date=${anchor}`);
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || "Could not load income");
    return body.rows;
  }
  const { from, to } = incomeRange(period, anchor);
  const [orders, menuRes] = await Promise.all([
    loadCloudSettledOrders(from, to),
    fetch("/api/menu?all=1"),
  ]);
  const menu = (await menuRes.json()) as {
    categories?: Array<{ items: Array<{ id: string; source: string }> }>;
  };
  const menuSources = new Map(
    (menu.categories || []).flatMap((c) => c.items.map((i) => [i.id, i.source] as const))
  );
  return buildIncomeReport(
    orders.map((o) => ({
      ...o,
      items: o.items || [],
      payments: [{ method: o.payMethod || "CASH", amount: o.total }],
    })),
    menuSources,
    period,
    anchor
  );
}

function shortLabel(period: Period, from: string) {
  const d = fromDateKey(from);
  if (period === "month") return d.toLocaleDateString("en-IN", { month: "short" });
  if (period === "week") return formatDay(from, false);
  return String(d.getDate());
}

export function IncomeReport() {
  const today = todayBusinessDate();
  const [period, setPeriod] = useState<Period>("day");
  const [date, setDate] = useState(today);
  // Last period in the chart. Picking a bar inside it keeps the chart still.
  const [anchor, setAnchor] = useState(today);
  const [data, setData] = useState<{ key: string; rows: IncomeRow[] } | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const key = `${period}:${anchor}`;

  useEffect(() => {
    let alive = true;
    loadIncome(period, anchor)
      .then((rows) => {
        if (!alive) return;
        setData({ key: `${period}:${anchor}`, rows });
        setError("");
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error && e.message ? e.message : "Could not load income");
      });
    return () => {
      alive = false;
    };
  }, [period, anchor, attempt]);

  const rows = data?.key === key ? data.rows : null;
  const selected = periodRange(period, date).from;
  const index = rows ? rows.findIndex((r) => r.from === selected) : -1;
  const row = rows?.[index];
  const prev = rows?.[index - 1];

  function go(next: string) {
    setDate(next);
    setError("");
    const range = incomeRange(period, anchor);
    // Keep one earlier period loaded for the comparison
    if (next < shiftPeriod(period, range.from, 1) || next > range.to) setAnchor(next);
  }

  const total = rows?.reduce((s, r) => s + r.income, 0) || 0;
  const change = row && prev && prev.income > 0 ? ((row.income - prev.income) / prev.income) * 100 : null;
  const span = INCOME_SPAN[period];
  const active = rows?.filter((r) => r.orders > 0).length || 0;

  return (
    <div className="space-y-4">
      <PeriodPicker
        period={period}
        date={date}
        onPeriod={(p) => {
          setPeriod(p);
          setAnchor(date);
          setError("");
        }}
        onDate={go}
      />
      {error && (
        <div className="flex items-center justify-between gap-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-[var(--danger)]">
          {error}
          <button
            type="button"
            className="font-bold underline"
            onClick={() => {
              setError("");
              setAttempt((a) => a + 1);
            }}
          >
            Try again
          </button>
        </div>
      )}
      {!rows || !row ? (
        !error && <div className="p-6 text-[var(--muted)]">Loading income…</div>
      ) : (
        <>
          <StatCards
            cards={[
              {
                label: "Total income",
                value: formatCurrency(row.income),
                hint:
                  change === null
                    ? prev
                      ? `No income in the previous ${period}`
                      : undefined
                    : `${change >= 0 ? "▲" : "▼"} ${Math.abs(change).toFixed(1)}% vs previous ${period}`,
              },
              { label: "Sama Mandi's share", value: formatCurrency(row.own), hint: "Without other outlets' items" },
              { label: "Orders", value: String(row.orders) },
              { label: "Average bill", value: formatCurrency(row.orders ? row.income / row.orders : 0) },
            ]}
          />

          <div className="card-surface overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-3">
              <div>
                <div className="font-bold">Income over {span} {period}s</div>
                <div className="text-sm text-[var(--muted)]">
                  Settled bills, counted on the day they were paid. Tap a bar to open it.
                </div>
              </div>
              <div className="text-right">
                <div className="text-xl font-bold">{formatCurrency(total)}</div>
                {active > 0 && (
                  <div className="text-xs text-[var(--muted)]">
                    {formatCurrency(total / active)} average per {period} with sales
                  </div>
                )}
              </div>
            </div>
            <BarChart
              bars={rows.map((r) => ({
                id: r.from,
                label: shortLabel(period, r.from),
                title: periodLabel(period, r.from),
                value: r.income,
                selected: r.from === selected,
              }))}
              format={formatCurrency}
              onPick={setDate}
            />
          </div>

          <div className="card-surface overflow-hidden">
            <div className="border-b border-[var(--line)] px-4 py-3 font-bold">
              Payment methods · {periodLabel(period, date)}
            </div>
            <PieChart
              slices={[
                { id: "cash", label: "Cash", value: row.cash },
                { id: "upi", label: "UPI", value: row.upi },
                { id: "card", label: "Card", value: row.card },
                { id: "palace", label: "Due from Sama Palace", value: row.palaceDue },
              ]}
              format={formatCurrency}
              empty={`No settled bills in this ${period}`}
            />
          </div>

          <div className="card-surface overflow-x-auto [contain:inline-size]">
            <table className="w-full whitespace-nowrap text-right text-sm">
              <thead className="border-b border-[var(--line)] text-xs uppercase text-[var(--muted)]">
                <tr>
                  <th className="px-4 py-3 text-left">{period}</th>
                  {["Orders", "Cash", "UPI", "Card", "Sama Palace due", "My share", "Income"].map((h) => (
                    <th key={h} className="px-3 py-3 last:pr-4">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...rows].reverse().map((r) => (
                  <tr
                    key={r.from}
                    onClick={() => setDate(r.from)}
                    className={`cursor-pointer border-b border-[var(--line)] last:border-0 ${
                      r.from === selected ? "bg-[var(--soft)]" : "hover:bg-[var(--soft-2)]"
                    }`}
                  >
                    <td className="px-4 py-3 text-left font-semibold">{periodLabel(period, r.from)}</td>
                    <td className="px-3 py-3">{r.orders}</td>
                    <td className="px-3 py-3">{formatCurrency(r.cash)}</td>
                    <td className="px-3 py-3">{formatCurrency(r.upi)}</td>
                    <td className="px-3 py-3">{formatCurrency(r.card)}</td>
                    <td className="px-3 py-3">{formatCurrency(r.palaceDue)}</td>
                    <td className="px-3 py-3">{formatCurrency(r.own)}</td>
                    <td className="px-3 py-3 pr-4 font-bold">{formatCurrency(r.income)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
