"use client";

import { useCallback, useEffect, useState } from "react";
import { formatCurrency } from "@/lib/utils";
import { Check, RefreshCw } from "lucide-react";
import { SourceTag } from "@/components/SourceTag";
import { cloudError } from "@/lib/cloud/core";
import { isFirebaseConfigured } from "@/lib/firebase/client";
import {
  markCloudItemReady,
  subscribeKitchenOrders,
  type CloudOrder,
} from "@/lib/cloud/pos";

type Order = {
  id: string;
  orderNumber: number;
  tokenNumber?: number | null;
  type: string;
  status: string;
  createdAt?: string;
  notes?: string | null;
  customerName?: string | null;
  table?: { name: string } | null;
  tableName?: string | null;
  items: Array<{
    id: string;
    name: string;
    source?: string | null;
    variantName?: string | null;
    quantity: number;
    notes?: string | null;
    ready: boolean;
    lineTotal: number;
  }>;
};

const useCloud = isFirebaseConfigured();

function normalizeCloud(order: CloudOrder): Order {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    tokenNumber: order.tokenNumber,
    type: order.type,
    status: order.status,
    createdAt: order.createdAt,
    notes: order.notes,
    customerName: order.customerName,
    table: order.tableName ? { name: order.tableName } : null,
    items: (order.items || [])
      .filter((i) => i.kotSent !== false && i.printKitchen !== false)
      .map((i) => ({
      id: i.id,
      name: i.name,
      source: i.source,
      variantName: i.variantName,
      quantity: i.quantity,
      notes: i.notes,
      ready: !!i.ready,
      lineTotal: i.lineTotal,
    })),
  };
}

export function KitchenBoard() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const loadLocal = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/orders?kitchen=1");
      const data = await res.json();
      setOrders(data.orders || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!useCloud) {
      void loadLocal();
      const t = setInterval(() => void loadLocal(), 5000);
      return () => clearInterval(t);
    }

    const unsub = subscribeKitchenOrders(
      (cloudOrders) => {
        setOrders(
          cloudOrders.map(normalizeCloud).filter((order) => order.items.length)
        );
        setLoading(false);
        setError("");
      },
      (err) => setError(`Live sync: ${err.message}`)
    );
    return () => unsub?.();
  }, [loadLocal]);

  async function markCloud(orderId: string, itemId?: string) {
    try {
      await markCloudItemReady(orderId, itemId);
      setError("");
    } catch (err) {
      setError(cloudError(err, "Could not mark this ready"));
    }
  }

  async function markItem(orderId: string, itemId: string) {
    if (useCloud) {
      await markCloud(orderId, itemId);
      return;
    }
    await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "markReady", orderId, itemId }),
    });
    await loadLocal();
  }

  async function markAll(orderId: string) {
    const order = orders.find((o) => o.id === orderId);
    if (!order) return;
    if (useCloud) {
      await markCloud(orderId);
      return;
    }
    for (const item of order.items.filter((i) => !i.ready)) {
      await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "markReady", orderId, itemId: item.id }),
      });
    }
    await loadLocal();
  }

  return (
    <div className="mx-auto max-w-[1400px]">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Kitchen</h1>
          <p className="text-sm text-[var(--muted)]">
            {useCloud
              ? "Live Firebase KOTs — updates from phone & PC instantly"
              : "Local kitchen board (enable Firebase for multi-device live sync)"}
          </p>
        </div>
        <button
          onClick={() => void (useCloud ? undefined : loadLocal())}
          className="touch-btn flex items-center gap-2 border border-[var(--line)] bg-white px-3"
          disabled={loading || useCloud}
        >
          <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
          {useCloud ? "Live" : "Refresh"}
        </button>
      </div>

      {error && (
        <div role="alert" className="mb-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-[var(--danger)]">
          {error}
        </div>
      )}

      {orders.length === 0 ? (
        <div className="card-surface flex h-48 items-center justify-center text-[var(--muted)]">
          No active kitchen tickets
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {orders.map((order) => (
            <div key={order.id} className="card-surface overflow-hidden">
              <div className="flex items-center justify-between border-b border-[var(--line)] bg-[#f8faf9] px-4 py-3">
                <div>
                  <div className="font-bold">
                    #{order.orderNumber}
                    {order.tokenNumber ? ` · Token ${order.tokenNumber}` : ""}
                  </div>
                  <div className="text-xs text-[var(--muted)]">
                    {order.type === "TAKEAWAY"
                      ? `TAKEAWAY${order.customerName ? ` · ${order.customerName}` : ""}`
                      : `Table ${order.table?.name || order.tableName || "-"}`}
                    {order.status === "READY" ? " · READY" : ""}
                    {order.status === "SETTLED" ? " · PAID" : ""}
                    {order.createdAt
                      ? ` · ${new Date(order.createdAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`
                      : ""}
                  </div>
                </div>
                <button
                  onClick={() => void markAll(order.id)}
                  className="touch-btn bg-[var(--brand)] px-3 text-sm text-white"
                >
                  All ready
                </button>
              </div>
              <div className="divide-y divide-[var(--line)]">
                {order.items.map((item) => (
                  <div
                    key={item.id}
                    className={`flex items-center justify-between gap-3 px-4 py-3 ${
                      item.ready ? "bg-[#ecfdf5] opacity-70" : ""
                    }`}
                  >
                    <div>
                      <div className="font-semibold">
                        {item.quantity} × {item.name}
                        {item.variantName ? ` (${item.variantName})` : ""}{" "}
                        <SourceTag source={item.source} />
                      </div>
                      <div className="text-xs text-[var(--muted)]">
                        {formatCurrency(item.lineTotal)}
                      </div>
                    </div>
                    {!item.ready && (
                      <button
                        onClick={() => void markItem(order.id, item.id)}
                        className="touch-btn flex items-center gap-1 border border-[var(--line)] bg-white px-3 text-sm"
                      >
                        <Check size={16} />
                        Ready
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
