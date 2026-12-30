"use client";

import { useEffect, useState } from "react";
import { formatCurrency, todayBusinessDate } from "@/lib/utils";
import { periodLabel, periodRange, type Period } from "@/lib/dates";
import { formatQty, type StockRow } from "@/lib/stockLedger";
import { PeriodPicker, PieChart, Segmented, StatCards } from "@/components/ReportCharts";

type Data = { key: string; rows: StockRow[]; days: Array<{ date: string; value: number; items: number }> };
type View = "stock" | "used";

export function StockReport() {
  const [period, setPeriod] = useState<Period>("week");
  const [date, setDate] = useState(todayBusinessDate());
  const [view, setView] = useState<View>("stock");
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const { from, to } = periodRange(period, date);
  const key = `${from}:${to}`;

  useEffect(() => {
    let alive = true;
    fetch(`/api/reports/stock?from=${from}&to=${to}`)
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body.error);
        if (!alive) return;
        setData({ key: `${from}:${to}`, rows: body.rows, days: body.days });
        setError("");
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error && e.message ? e.message : "Could not load stock report");
      });
    return () => {
      alive = false;
    };
  }, [from, to]);

  const current = data?.key === key ? data : null;
  const rows = current?.rows || [];
  const inHand = rows.filter((r) => r.active);
  const stockValue = inHand.reduce((s, r) => s + r.stockValue, 0);
  const usedValue = rows.reduce((s, r) => s + r.usedValue, 0);
  const usedRows = rows.filter((r) => r.used > 0);
  const showCorrected = rows.some((r) => r.corrected !== 0);

  const source = view === "stock" ? inHand : usedRows;
  const qty = (r: StockRow) => (view === "stock" ? Math.max(0, r.closing) : r.used);
  const value = (r: StockRow) => (view === "stock" ? r.stockValue : r.usedValue);
  const byQty = source.some((r) => qty(r) > 0) && !source.some((r) => value(r) > 0);
  const unpriced = byQty ? 0 : source.filter((r) => qty(r) > 0 && value(r) <= 0).length;
  const listed = [...rows].sort((a, b) => b.usedValue - a.usedValue || b.stockValue - a.stockValue);

  return (
    <div className="space-y-4">
      <PeriodPicker period={period} date={date} onPeriod={setPeriod} onDate={setDate} />
      {error && (
        <div className="rounded-xl bg-red-50 px-3 py-2 text-sm text-[var(--danger)]">{error}</div>
      )}
      {!current ? (
        !error && <div className="p-6 text-[var(--muted)]">Loading stock report…</div>
      ) : rows.length === 0 ? (
        <div className="card-surface p-6 text-sm text-[var(--muted)]">
          No stock items yet. Add them on the Inventory page to see this report.
        </div>
      ) : (
        <>
          <StatCards
            cards={[
              { label: "Value of stock in hand", value: formatCurrency(stockValue), hint: "At the end of this period" },
              { label: "Cost of stock used", value: formatCurrency(usedValue) },
              { label: "Items used", value: `${usedRows.length} of ${rows.length}` },
              {
                label: "Low or out of stock",
                value: String(inHand.filter((r) => r.closing <= r.lowStockAlert).length),
              },
            ]}
          />

          <div className="card-surface overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] px-4 py-3">
              <div>
                <div className="font-bold">{view === "stock" ? "Stock in hand" : "Stock used"}</div>
                <div className="text-sm text-[var(--muted)]">
                  {byQty
                    ? "Shown by quantity. Add a cost to each item to compare them by value."
                    : `Split by rupee value.${unpriced ? ` ${unpriced} item(s) without a cost are left out.` : ""}`}
                </div>
              </div>
              <div className="rounded-2xl bg-[var(--soft-2)] p-1">
                <Segmented
                  options={[
                    { id: "stock", label: "In hand" },
                    { id: "used", label: "Used" },
                  ]}
                  value={view}
                  onChange={setView}
                />
              </div>
            </div>
            <PieChart
              slices={source.map((r) => ({
                id: r.id,
                label: r.name,
                value: byQty ? qty(r) : value(r),
                detail: `${formatQty(qty(r))} ${r.unit}`,
              }))}
              format={byQty ? formatQty : formatCurrency}
              empty={view === "stock" ? "No stock in hand" : "No stock usage recorded in this period"}
            />
          </div>

          <div className="card-surface overflow-x-auto [contain:inline-size]">
            <div className="border-b border-[var(--line)] px-4 py-3 font-bold">Stock by item</div>
            <table className="w-full whitespace-nowrap text-right text-sm">
              <thead className="border-b border-[var(--line)] text-xs uppercase text-[var(--muted)]">
                <tr>
                  <th className="px-4 py-3 text-left">Item</th>
                  {["Opening", "Added", "Used", "Wasted", ...(showCorrected ? ["Corrected"] : []), "Closing", "Cost used", "Stock value"].map((h) => (
                    <th key={h} className="px-3 py-3 last:pr-4">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {listed.map((r) => (
                  <tr key={r.id} className="border-b border-[var(--line)] last:border-0">
                    <td className="px-4 py-3 text-left font-semibold">
                      {r.name} <span className="font-normal text-[var(--muted)]">({r.unit})</span>
                    </td>
                    <td className="px-3 py-3">{formatQty(r.opening)}</td>
                    <td className="px-3 py-3">{formatQty(r.added)}</td>
                    <td className="px-3 py-3 font-bold">{formatQty(r.used)}</td>
                    <td className="px-3 py-3">{formatQty(r.wasted)}</td>
                    {showCorrected && <td className="px-3 py-3">{formatQty(r.corrected)}</td>}
                    <td className="px-3 py-3">{formatQty(r.closing)}</td>
                    <td className="px-3 py-3">{formatCurrency(r.usedValue)}</td>
                    <td className="px-3 py-3 pr-4">{r.active ? formatCurrency(r.stockValue) : "Deleted"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {period !== "day" && current.days.length > 0 && (
            <div className="card-surface overflow-hidden">
              <div className="border-b border-[var(--line)] px-4 py-3 font-bold">Usage by day</div>
              {current.days.map((d) => (
                <button
                  key={d.date}
                  type="button"
                  onClick={() => {
                    setDate(d.date);
                    setPeriod("day");
                    setView("used");
                  }}
                  className="flex w-full items-center justify-between border-b border-[var(--line)] px-4 py-3 text-left last:border-0 hover:bg-[var(--soft-2)]"
                >
                  <span>
                    <span className="block font-semibold">{periodLabel("day", d.date)}</span>
                    <span className="block text-xs text-[var(--muted)]">{d.items} item(s) used</span>
                  </span>
                  <span className="font-bold">{formatCurrency(d.value)}</span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
