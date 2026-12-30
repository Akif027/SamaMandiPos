"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { formatMoney } from "@/lib/print";
import { reprintBill } from "@/lib/reprintBill";
import { formatCurrency, todayBusinessDate } from "@/lib/utils";
import { isFirebaseConfigured } from "@/lib/firebase/client";
import {
  deleteCloudBill,
  loadCloudDayOrders,
  loadCloudMenuSources,
  subscribeBillChanges,
} from "@/lib/cloud/pos";
import {
  buildDayReport,
  palaceOnlyReport,
  type DaySummary,
  type ItemSale,
  type PalaceBill,
  type SettledBill,
  type SourceSales,
} from "@/lib/dayReport";
import { OWN_SOURCE_ID, PALACE_FLOOR } from "@/lib/sources";
import { downloadSalesPdf } from "@/lib/salesPdf";
import { SourceTag } from "@/components/SourceTag";
import { Download, Printer, Trash2 } from "lucide-react";

const useCloud = isFirebaseConfigured();

type Report = {
  summary: DaySummary;
  sources: SourceSales[];
  topItems: ItemSale[];
  bills: SettledBill[];
  palace: { due: number; bills: PalaceBill[] };
};

/** Bills live in Firebase when it is configured — build the report from there. */
async function loadCloudReport(businessDate: string, palaceOnly: boolean): Promise<Report> {
  const [orders, menuSources] = await Promise.all([
    loadCloudDayOrders(businessDate),
    loadCloudMenuSources(),
  ]);
  const report = buildDayReport(
    orders.map((o) => ({
      ...o,
      items: o.items || [],
      payments: [{ method: o.payMethod || "CASH", amount: o.total }],
    })),
    menuSources
  );
  return palaceOnly ? palaceOnlyReport(report) : report;
}

function postJson(url: string, body: unknown) {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function ReportsPanel({
  userName,
  userId,
  canDeleteBills,
  canCloseDay,
  palaceOnly = false,
}: {
  userName: string;
  /** The signed-in manager, checked again before they delete a bill */
  userId?: string;
  canDeleteBills: boolean;
  canCloseDay: boolean;
  /** Managers see only the Sama Palace sections */
  palaceOnly?: boolean;
}) {
  const today = todayBusinessDate();
  const [businessDate, setBusinessDate] = useState(today);
  const [report, setReport] = useState<Report | null>(null);
  const [closed, setClosed] = useState<unknown>(null);
  const [message, setMessage] = useState("");
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [printingId, setPrintingId] = useState<string | null>(null);
  const [printNote, setPrintNote] = useState<{ id: string; ok: boolean; text: string } | null>(null);
  const viewingToday = businessDate === today;
  const loadId = useRef(0);
  const busyRef = useRef(false);
  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  const load = useCallback(async () => {
    const id = ++loadId.current;
    try {
      const res = await fetch(`/api/reports/day-end?date=${businessDate}`);
      if (!res.ok) throw new Error("Could not load report");
      const data = await res.json();
      const next: Report = useCloud ? await loadCloudReport(businessDate, palaceOnly) : data;
      if (id !== loadId.current) return null;
      setClosed(data.closed);
      setReport(next);
      setLoadError("");
      return { ...next, businessDate: String(data.businessDate) };
    } catch (error) {
      if (id !== loadId.current) return null;
      setLoadError(
        error instanceof Error ? error.message : "Could not load report"
      );
      setTimeout(() => {
        if (id === loadId.current) void load();
      }, 4000);
      return null;
    }
  }, [businessDate, palaceOnly]);

  useEffect(() => {
    void load();
    const retry = () => void load();
    window.addEventListener("online", retry);
    // Bills paid on any device show up without reopening the page
    const unsub =
      useCloud && businessDate === todayBusinessDate()
        ? subscribeBillChanges(() => {
            // Never interrupt a load that closing the day is waiting on
            if (!busyRef.current) retry();
          })
        : null;
    return () => {
      window.removeEventListener("online", retry);
      unsub?.();
    };
  }, [load, businessDate]);

  /** Save the sales list for one outlet, or for all of them. */
  async function downloadPdf(outletId?: string) {
    setBusy(true);
    setMessage("");
    try {
      // Re-read first so bills settled since the page opened are included
      const latest = await load();
      if (!latest) return;
      await downloadSalesPdf(
        latest.sources.filter((s) => !outletId || s.id === outletId),
        latest.businessDate
      );
    } catch {
      setMessage("Could not create the PDF. Please try again");
    } finally {
      setBusy(false);
    }
  }

  /** Remove a settled bill (a mistake or a test) from today's sales. */
  async function deleteBill(bill: SettledBill | PalaceBill) {
    const label = `bill #${bill.orderNumber ?? "-"} (${bill.table}, ${formatMoney(bill.total)})`;
    if (!window.confirm(`Delete ${label}? It will be removed from this day's sales.`)) return;
    setBusy(true);
    setMessage("");
    try {
      if (useCloud) {
        if (palaceOnly && !userId) throw new Error("Please sign in again");
        await deleteCloudBill(bill.id, userName, palaceOnly ? userId : undefined);
      } else {
        const res = await postJson("/api/orders", {
          action: "deleteBill",
          orderId: bill.id,
        });
        if (!res.ok) throw new Error((await res.json()).error);
      }
      const latest = await load();
      // A closed day has its totals saved, so save them again without this bill
      if (closed) {
        const res =
          latest &&
          (await postJson(
            "/api/reports/day-end",
            useCloud
              ? { cloudSummary: latest.summary, businessDate }
              : { businessDate }
          ));
        if (!res?.ok) {
          setMessage(`Deleted ${label}, but the closed day total was not updated`);
          return;
        }
      }
      setMessage(`Deleted ${label}`);
    } catch (error) {
      setMessage(
        `Could not delete ${label}. ${error instanceof Error ? error.message : "Please try again"}`
      );
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function printBill(id: string) {
    setPrintingId(id);
    setPrintNote(null);
    try {
      await reprintBill(id);
      setPrintNote({ id, ok: true, text: "Sent to printer" });
    } catch (error) {
      setPrintNote({
        id,
        ok: false,
        text: error instanceof Error ? error.message : "Bill print failed",
      });
    } finally {
      setPrintingId(null);
    }
  }

  const printButton = (id: string) => (
    <button
      type="button"
      disabled={!!printingId}
      onClick={() => void printBill(id)}
      className="touch-btn flex items-center gap-2 bg-[#e8f3f1] px-3 text-sm text-[var(--brand-dark)] disabled:opacity-60"
    >
      <Printer size={16} />
      {printingId === id ? "Printing…" : "Print bill"}
    </button>
  );

  const deleteButton = (bill: SettledBill | PalaceBill) =>
    canDeleteBills && (
      <button
        type="button"
        disabled={busy}
        onClick={() => void deleteBill(bill)}
        className="touch-btn flex items-center gap-2 border border-[var(--line)] bg-white px-3 text-sm text-[var(--danger)] disabled:opacity-60"
      >
        <Trash2 size={16} />
        Delete
      </button>
    );

  // Shown on the bill itself, since the list can be far below the top message
  const printStatus = (id: string) =>
    printNote?.id === id && (
      <div
        role="status"
        className={`mt-1 text-xs font-semibold ${
          printNote.ok ? "text-[var(--brand-dark)]" : "text-[var(--danger)]"
        }`}
      >
        {printNote.text}
      </div>
    );

  async function closeDay() {
    setBusy(true);
    setMessage("");
    try {
      // Re-read first so bills settled since the page opened are included
      const latest = await load();
      if (!latest) return;
      const res = await fetch("/api/reports/day-end", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(useCloud ? { cloudSummary: latest.summary } : {}),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage(data.error || "Could not close day");
        return;
      }
      setMessage("Day end closed successfully");
      await load();
    } finally {
      setBusy(false);
    }
  }

  const errorBanner = loadError && (
    <div className="rounded-xl bg-red-50 px-3 py-2 text-sm text-[var(--danger)]">
      {loadError}
    </div>
  );

  const header = (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold">
          {palaceOnly ? "Sama Palace report" : "Day-end report"}
        </h1>
        <p className="text-sm text-[var(--muted)]">
          Bills stay saved. Pick a date to see that day and download the PDF again.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="date"
          value={businessDate}
          max={today}
          onChange={(e) => {
            if (e.target.value) {
              setReport(null);
              setBusinessDate(e.target.value);
            }
          }}
          className="h-12 rounded-xl border border-[var(--line)] bg-white px-3"
        />
        {!viewingToday && (
          <button
            type="button"
            onClick={() => {
              setReport(null);
              setBusinessDate(today);
            }}
            className="touch-btn border border-[var(--line)] bg-white px-4"
          >
            Today
          </button>
        )}
        {viewingToday && canCloseDay && (
          <button
            disabled={busy || !!closed || !report}
            onClick={() => void closeDay()}
            className={`touch-btn px-5 ${
              closed
                ? "bg-gray-200 text-gray-500"
                : "bg-[var(--brand)] text-white"
            }`}
          >
            {closed ? "Day already closed" : "Close day"}
          </button>
        )}
      </div>
    </div>
  );

  if (!report) {
    return (
      <div className="mx-auto max-w-[1100px] space-y-4">
        {header}
        {errorBanner || (
          <div className="p-6 text-[var(--muted)]">Loading reports…</div>
        )}
      </div>
    );
  }

  const { summary, sources, topItems, bills, palace } = report;
  const cards = palaceOnly
    ? [
        { label: "To collect from Sama Palace", value: formatCurrency(palace.due) },
        { label: "Sama Palace table bills", value: String(palace.bills.length) },
        { label: "To give Sama Palace", value: formatCurrency(sources[0]?.net || 0) },
      ]
    : [
    { label: "Total sales", value: formatCurrency(summary.totalSales) },
    { label: "Orders", value: String(summary.orderCount) },
    { label: "Cash", value: formatCurrency(summary.cash) },
    { label: "UPI", value: formatCurrency(summary.upi) },
    { label: "Card", value: formatCurrency(summary.card) },
    { label: "Due from Sama Palace", value: formatCurrency(summary.palaceDue) },
    { label: "Discounts", value: formatCurrency(summary.discount) },
  ];

  return (
    <div className="mx-auto max-w-[1100px] space-y-4">
      {header}

      {errorBanner}
      {message && (
        <div className="rounded-xl bg-[#e8f3f1] px-3 py-2 text-sm text-[var(--brand-dark)]">
          {message}
        </div>
      )}
      {!viewingToday && !!closed && (
        <div className="rounded-xl bg-[#e8f3f1] px-3 py-2 text-sm text-[var(--brand-dark)]">
          This day was closed. You can still open it and download the PDF.
        </div>
      )}

      {(summary.open > 0 || summary.cancelled > 0) && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm">
          Open orders: <strong>{summary.open}</strong> · Cancelled:{" "}
          <strong>{summary.cancelled}</strong>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((c) => (
          <div key={c.label} className="card-surface p-4">
            <div className="text-sm text-[var(--muted)]">{c.label}</div>
            <div className="mt-1 text-2xl font-bold">{c.value}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">
            {palaceOnly ? "Sama Palace item sales" : "Sales by outlet"}
          </h2>
          <p className="text-sm text-[var(--muted)]">
            Settled bills only. Item rates include GST. Bill discounts are split
            by each outlet&apos;s share of the bill.
          </p>
        </div>
        {!palaceOnly && (
          <button
            disabled={busy}
            onClick={() => void downloadPdf()}
            className="touch-btn flex items-center gap-2 border border-[var(--line)] bg-white px-4 disabled:opacity-60"
          >
            <Download size={16} />
            All outlets PDF
          </button>
        )}
      </div>
      <div className={palaceOnly ? "max-w-md" : "grid items-start gap-3 lg:grid-cols-3"}>
        {sources.map((s) => (
          <OutletCard
            key={s.id}
            sales={s}
            busy={busy}
            onDownload={() => void downloadPdf(s.id)}
          />
        ))}
      </div>

      <div className="card-surface overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--line)] px-4 py-3">
          <div className="space-y-1">
            <SourceTag source={PALACE_FLOOR} />
            <div className="font-bold">Collect from Sama Palace</div>
            <div className="text-sm text-[var(--muted)]">
              Bills on Sama Palace tables. Sama Palace took the money and keeps
              its own items; the rest is yours.
            </div>
            {palaceOnly && canDeleteBills && (
              <div className="text-sm text-[var(--muted)]">
                Delete a bill entered by mistake to take it out of the report.
              </div>
            )}
          </div>
          <div className="text-right">
            <div className="text-sm text-[var(--muted)]">To collect</div>
            <div className="text-2xl font-bold">{formatMoney(palace.due)}</div>
          </div>
        </div>
        {palace.bills.length === 0 ? (
          <div className="p-6 text-sm text-[var(--muted)]">
            No Sama Palace table bills {viewingToday ? "today" : "on this day"}
          </div>
        ) : (
          palace.bills.map((bill) => (
            <div
              key={bill.id}
              className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] px-4 py-3"
            >
              <div className="min-w-48 flex-1">
                <div className="font-semibold">
                  #{bill.orderNumber ?? "-"} · {bill.table}
                </div>
                <div className="text-xs text-[var(--muted)]">
                  {bill.time &&
                    new Date(bill.time).toLocaleTimeString("en-IN", {
                      hour: "numeric",
                      minute: "2-digit",
                    })}{" "}
                  · Bill {formatMoney(bill.total)}
                  {bill.palaceItems > 0 &&
                    ` · Sama Palace items ${formatMoney(bill.palaceItems)}`}
                </div>
                <div className="text-sm text-[var(--muted)]">{bill.items}</div>
                {palaceOnly && printStatus(bill.id)}
              </div>
              <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
                <div className="font-bold">{formatMoney(bill.due)}</div>
                {palaceOnly && printButton(bill.id)}
                {palaceOnly && deleteButton(bill)}
              </div>
            </div>
          ))
        )}
      </div>

      {!palaceOnly && (
        <div className="card-surface overflow-hidden">
          <div className="border-b border-[var(--line)] px-4 py-3">
            <div className="font-bold">
              {viewingToday ? "Settled bills today" : `Settled bills · ${businessDate}`}
            </div>
            {canDeleteBills && (
              <div className="text-sm text-[var(--muted)]">
                Delete a test or mistaken bill to take it out of sales and PDFs
              </div>
            )}
          </div>
          {bills.length === 0 ? (
            <div className="p-6 text-sm text-[var(--muted)]">No settled bills yet</div>
          ) : (
            bills.map((bill) => (
              <div
                key={bill.id}
                className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] px-4 py-3"
              >
                <div className="min-w-48 flex-1">
                  <div className="font-semibold">
                    #{bill.orderNumber ?? "-"} · {bill.table}
                  </div>
                  <div className="text-xs text-[var(--muted)]">
                    {bill.time &&
                      new Date(bill.time).toLocaleTimeString("en-IN", {
                        hour: "numeric",
                        minute: "2-digit",
                      })}{" "}
                    · {bill.payMethod}
                  </div>
                  <div className="text-sm text-[var(--muted)]">{bill.items}</div>
                  {printStatus(bill.id)}
                </div>
                <div className="ml-auto flex shrink-0 items-center gap-3">
                  <div className="font-bold">{formatMoney(bill.total)}</div>
                  {printButton(bill.id)}
                  {deleteButton(bill)}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      <div className="card-surface overflow-hidden">
        <div className="border-b border-[var(--line)] px-4 py-3 font-bold">
          {viewingToday ? "Top selling items today" : `Top selling items · ${businessDate}`}
        </div>
        {topItems.length === 0 ? (
          <div className="p-6 text-sm text-[var(--muted)]">No settled sales yet</div>
        ) : (
          topItems.map((item, idx) => (
            <div
              key={`${item.source}:${item.name}`}
              className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#e8f3f1] text-sm font-bold text-[var(--brand-dark)]">
                  {idx + 1}
                </div>
                <div>
                  <div className="font-semibold">
                    {item.name} <SourceTag source={item.source} />
                  </div>
                  <div className="text-xs text-[var(--muted)]">{item.qty} sold</div>
                </div>
              </div>
              <div className="font-bold">{formatCurrency(item.amount)}</div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function OutletCard({
  sales,
  busy,
  onDownload,
}: {
  sales: SourceSales;
  busy: boolean;
  onDownload: () => void;
}) {
  const own = sales.id === OWN_SOURCE_ID;
  const rows = [
    { label: "Item sales", value: sales.itemSales },
    { label: "Discount share", value: -sales.discount, hide: !sales.discount },
    // Only on bills settled before GST was folded into the item rates
    { label: "GST added", value: sales.tax, hide: !sales.tax },
    { label: "Packaging", value: sales.packaging, hide: !sales.packaging },
    { label: "Total", value: sales.total },
  ].filter((r) => !r.hide);

  return (
    <div className="card-surface overflow-hidden">
      <div className="space-y-1 border-b border-[var(--line)] p-4">
        <SourceTag source={sales.id} />
        <div className="text-sm text-[var(--muted)]">
          {own ? "My sales" : `To give ${sales.name}`}
        </div>
        <div className="text-2xl font-bold">{formatMoney(sales.net)}</div>
        <button
          disabled={busy}
          onClick={onDownload}
          className="touch-btn mt-2 flex w-full items-center justify-center gap-2 bg-[var(--brand)] px-4 text-sm text-white disabled:opacity-60"
        >
          <Download size={16} />
          Download PDF
        </button>
      </div>
      <div className="space-y-1 border-b border-[var(--line)] px-4 py-3 text-sm">
        {rows.map((r) => (
          <div key={r.label} className="flex justify-between gap-3">
            <span className="text-[var(--muted)]">{r.label}</span>
            <span className="font-semibold">{formatMoney(r.value)}</span>
          </div>
        ))}
      </div>
      <div className="space-y-1 px-4 py-3 text-sm">
        {sales.items.length === 0 ? (
          <div className="text-[var(--muted)]">No items sold</div>
        ) : (
          sales.items.map((item) => (
            <div key={item.name} className="flex justify-between gap-3">
              <span>
                {item.qty} × {item.name}
              </span>
              <span>{formatMoney(item.amount)}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
