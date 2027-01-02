"use client";

import { useState } from "react";
import { Check, Printer, X } from "lucide-react";
import { formatCurrency } from "@/lib/utils";
import { cloudError } from "@/lib/cloud/core";
import {
  allKitchenReady,
  handOverCloudTakeaway,
  PAID_TAKEAWAY_MINUTES,
  type CloudOrder,
} from "@/lib/cloud/pos";
import { reprintBill } from "@/lib/reprintBill";
import { payMethodLabel } from "@/lib/sources";

const token = (o: CloudOrder) => `Token ${o.tokenNumber || o.orderNumber}`;
const time = (iso?: string) =>
  iso ? new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }) : "";
const isReady = (o: CloudOrder) => o.status === "READY" || allKitchenReady(o);

const tile = "touch-btn flex min-h-[88px] flex-col items-center justify-center border-2 px-2";
const cooking = "border-[#93c5fd] bg-[#dbeafe] text-[#1e40af]";
const ready = "border-[#6ee7b7] bg-[#d1fae5] text-[#065f46]";

/** Takeaways in progress: unpaid ones, and paid ones not handed over yet. */
export function LiveTakeaways({
  open,
  paid,
  canReprint,
  onOpen,
  onSettle,
}: {
  open: CloudOrder[];
  paid: CloudOrder[];
  canReprint: boolean;
  onOpen: (order: CloudOrder) => void;
  onSettle?: (order: CloudOrder) => void;
}) {
  const [viewId, setViewId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const viewing = paid.find((o) => o.id === viewId);

  async function run(work: () => Promise<void>, done: string) {
    setBusy(true);
    setNote("");
    try {
      await work();
      setNote(done);
    } catch (error) {
      setNote(cloudError(error, "Something went wrong. Please try again"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-[var(--muted)]">
        Live takeaways{open.length + paid.length ? ` (${open.length + paid.length})` : ""}
      </h2>
      {open.length + paid.length === 0 ? (
        <p className="text-sm text-[var(--muted)]">No takeaways in progress</p>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
          {[...open, ...paid].map((order) => {
            const isPaid = order.status === "SETTLED";
            return (
              <div
                key={order.id}
                className={`${tile} ${isReady(order) ? ready : cooking}`}
              >
                <button
                  onClick={() => {
                    if (!isPaid) return onOpen(order);
                    setNote("");
                    setViewId(order.id);
                  }}
                  className="flex w-full flex-1 flex-col items-center justify-center"
                >
                  <div className="text-base font-bold">{token(order)}</div>
                  <div className="text-[11px] opacity-80">
                    #{order.orderNumber}
                    {order.customerName ? ` · ${order.customerName}` : ""}
                  </div>
                  <div className="mt-1 text-[11px] font-bold">
                    {formatCurrency(order.total)} · {isPaid ? "Paid" : "Unpaid"}
                  </div>
                  <div className="text-[10px] opacity-80">
                    {isReady(order) ? "Ready" : "Preparing"}
                    {order.createdAt ? ` · ${time(order.createdAt)}` : ""}
                  </div>
                </button>
                {!isPaid && onSettle && (
                  <button
                    type="button"
                    onClick={() => onSettle(order)}
                    className="touch-btn mt-1 rounded-full bg-[var(--accent)] px-3 py-1 text-[11px] font-bold text-white"
                  >
                    Settle
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {viewing && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="paid-takeaway-title"
            className="card-surface flex max-h-[90vh] w-full max-w-md flex-col gap-3 p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="paid-takeaway-title" className="text-lg font-bold">
                  {token(viewing)} · #{viewing.orderNumber}
                </h3>
                <p className="text-sm text-[var(--muted)]">
                  Paid by {payMethodLabel(viewing.payMethod)} at {time(viewing.settledAt)}
                </p>
                {(viewing.customerName || viewing.customerPhone) && (
                  <p className="text-sm font-semibold">
                    {[viewing.customerName, viewing.customerPhone].filter(Boolean).join(" · ")}
                  </p>
                )}
              </div>
              <button onClick={() => setViewId(null)} className="p-2" aria-label="Close">
                <X size={20} />
              </button>
            </div>
            <ul className="pos-scroll min-h-0 flex-1 divide-y divide-[var(--line)] overflow-y-auto">
              {(viewing.items || []).map((item) => (
                <li key={item.id} className="flex justify-between gap-3 py-2 text-sm">
                  <span>
                    {item.quantity} × {item.name}
                    {item.variantName ? ` (${item.variantName})` : ""}
                    {item.ready && item.printKitchen !== false && (
                      <span className="ml-2 text-xs font-bold text-[var(--brand-dark)]">Ready</span>
                    )}
                  </span>
                  <span className="font-semibold">{formatCurrency(item.lineTotal)}</span>
                </li>
              ))}
            </ul>
            <div className="flex justify-between border-t border-[var(--line)] pt-2 text-lg font-bold">
              <span>Total</span>
              <span>{formatCurrency(viewing.total)}</span>
            </div>
            <p className="text-xs text-[var(--muted)]">
              Paid takeaways leave this list on their own after {PAID_TAKEAWAY_MINUTES} minutes.
            </p>
            {note && (
              <p role="status" className="text-sm font-semibold">
                {note}
              </p>
            )}
            <div className="flex gap-2">
              {canReprint && (
                <button
                  disabled={busy}
                  onClick={() => void run(() => reprintBill(viewing.id), "Sent to printer")}
                  className="touch-btn flex flex-1 items-center justify-center gap-2 border border-[var(--line)] bg-white disabled:opacity-50"
                >
                  <Printer size={18} />
                  Print bill
                </button>
              )}
              <button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await handOverCloudTakeaway(viewing.id);
                    setViewId(null);
                  }, "")
                }
                className="touch-btn flex flex-1 items-center justify-center gap-2 bg-[var(--brand)] text-white disabled:opacity-50"
              >
                <Check size={18} />
                Handed over
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
