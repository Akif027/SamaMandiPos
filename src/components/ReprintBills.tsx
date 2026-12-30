"use client";

import { useEffect, useState } from "react";
import { Printer, X } from "lucide-react";
import { formatMoney } from "@/lib/print";
import { loadRecentBills, reprintBill } from "@/lib/reprintBill";
import { RECENT_BILL_HOURS, type PrintableBill } from "@/lib/recentBills";
import { payMethodLabel } from "@/lib/sources";

/** Button on the tables screen that lists recent settled bills to print again. */
export function ReprintBills({ palace }: { palace: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="touch-btn flex items-center gap-2 bg-white px-4"
      >
        <Printer size={18} />
        Settled bills
      </button>
      {open && <BillsDialog palace={palace} onClose={() => setOpen(false)} />}
    </>
  );
}

function BillsDialog({ palace, onClose }: { palace: boolean; onClose: () => void }) {
  const [bills, setBills] = useState<PrintableBill[] | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [printing, setPrinting] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    loadRecentBills(palace)
      .then((list) => alive && setBills(list))
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Could not load bills"));
    return () => {
      alive = false;
    };
  }, [palace]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  async function print(bill: PrintableBill) {
    setPrinting(bill.id);
    setMessage("");
    setError("");
    try {
      await reprintBill(bill.id);
      setMessage(`Bill #${bill.orderNumber} sent to the printer`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Bill print failed");
    } finally {
      setPrinting(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="reprint-title"
        className="card-surface flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--line)] px-4 py-3">
          <div>
            <h2 id="reprint-title" className="text-lg font-bold">
              {palace ? "Sama Palace settled bills" : "Settled bills"}
            </h2>
            <p className="text-sm text-[var(--muted)]">
              Latest bills from the last {RECENT_BILL_HOURS} hours
            </p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="p-2">
            <X size={20} />
          </button>
        </div>
        {message && (
          <div role="status" className="bg-[#e8f3f1] px-4 py-2 text-sm text-[var(--brand-dark)]">
            {message}
          </div>
        )}
        {error && (
          <div role="alert" className="bg-red-50 px-4 py-2 text-sm text-[var(--danger)]">
            {error}
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!bills ? (
            !error && <div className="p-6 text-sm text-[var(--muted)]">Loading bills…</div>
          ) : bills.length === 0 ? (
            <div className="p-6 text-sm text-[var(--muted)]">No recent settled bills</div>
          ) : (
            bills.map((bill) => (
              <div
                key={bill.id}
                className="flex items-center justify-between gap-3 border-b border-[var(--line)] px-4 py-3 last:border-0"
              >
                <div className="min-w-0">
                  <div className="font-semibold">
                    #{bill.orderNumber} ·{" "}
                    {bill.type === "TAKEAWAY"
                      ? `Takeaway${bill.tokenNumber ? ` ${bill.tokenNumber}` : ""}`
                      : bill.tableName || "-"}{" "}
                    · {formatMoney(bill.total)}
                  </div>
                  <div className="text-xs text-[var(--muted)]">
                    {bill.paidAt &&
                      new Date(bill.paidAt).toLocaleTimeString("en-IN", {
                        hour: "numeric",
                        minute: "2-digit",
                      })}{" "}
                    · {payMethodLabel(bill.payMethod)}
                    {bill.customerName ? ` · ${bill.customerName}` : ""}
                  </div>
                  <div className="truncate text-sm text-[var(--muted)]">
                    {bill.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!!printing}
                  onClick={() => void print(bill)}
                  className="touch-btn flex shrink-0 items-center gap-2 bg-[#e8f3f1] px-3 text-[var(--brand-dark)] disabled:opacity-60"
                >
                  <Printer size={16} />
                  {printing === bill.id ? "Printing…" : "Print bill"}
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
