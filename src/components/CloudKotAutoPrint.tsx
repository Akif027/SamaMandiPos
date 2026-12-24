"use client";

import { useEffect, useRef } from "react";
import { isFirebaseConfigured } from "@/lib/firebase/client";
import {
  subscribeKitchenOrders,
  type CloudOrder,
} from "@/lib/cloud/pos";
import { kitchenTicketHtml, printHtml } from "@/lib/print";
import { buildKitchenTicket } from "@/lib/escpos";
import {
  loadKotPrintedSeen,
  markKotItemsPrinted,
  saveKotPrintedSeen,
} from "@/lib/kotPrintSeen";

function notify(message: string, kind: "ok" | "bad" = "bad") {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent("sama-print-toast", { detail: { message, kind } })
  );
}

/**
 * Print kitchen tickets for new Firebase KOT items (phone + PC).
 * Skips only orders that were already open before this session started.
 */
export function CloudKotAutoPrint() {
  const readyRef = useRef(false);
  const bootAtRef = useRef(Date.now());
  const printingRef = useRef(false);
  const queueRef = useRef<CloudOrder[]>([]);
  const outletRef = useRef({
    name: "Sama Mandi",
    address: "",
    contact: "",
  });
  const printerRef = useRef("");
  const enabledRef = useRef(true);

  useEffect(() => {
    if (!isFirebaseConfigured()) return;
    if (typeof window === "undefined") return;
    const bridge = (
      window as Window & { samaDesktop?: { isDesktop?: boolean } }
    ).samaDesktop;
    if (!bridge?.isDesktop) return;

    bootAtRef.current = Date.now();

    const loadSettings = () => fetch("/api/settings")
      .then((r) => r.json())
      .then((data) => {
        const s = data.settings || {};
        enabledRef.current = s["printer.enabled"] !== "0";
        outletRef.current = {
          name: s["outlet.name"] || "Sama Mandi",
          address: s["outlet.address"] || "",
          contact: s["outlet.contact"] || "",
        };
        printerRef.current = s["printer.kitchen"] || "";
      })
      .catch(() => undefined);

    async function drainQueue() {
      if (printingRef.current) return;
      printingRef.current = true;
      try {
        // Read again each time, so a change in Settings applies straight away
        await loadSettings();
        while (queueRef.current.length) {
          const seen = loadKotPrintedSeen();
          const order = queueRef.current.shift()!;
          const freshIds = (order.items || [])
            .filter((i) => i.kotSent !== false)
            .map((i) => `${order.id}:${i.id}`)
            .filter((id) => !seen.has(id));

          if (!freshIds.length) continue;

          const items = (order.items || []).filter((i) =>
            freshIds.includes(`${order.id}:${i.id}`)
          );

          if (!enabledRef.current) {
            // Another PC prints; remember these so turning printing on later
            // does not print old tickets
            markKotItemsPrinted(
              order.id,
              items.map((i) => i.id)
            );
            continue;
          }

          const html = kitchenTicketHtml({
            outlet: outletRef.current,
            orderNumber: order.orderNumber,
            tokenNumber: order.tokenNumber,
            tableName: order.tableName,
            type: order.type,
            items,
            notes: order.notes,
          });

          const result = await printHtml(
            html,
            printerRef.current || undefined,
            true,
            buildKitchenTicket({
              outlet: outletRef.current,
              orderNumber: order.orderNumber,
              tokenNumber: order.tokenNumber,
              tableName: order.tableName,
              type: order.type,
              items,
              notes: order.notes,
            })
          );

          markKotItemsPrinted(
            order.id,
            items.map((i) => i.id)
          );

          if (result.ok) {
            notify(
              `Kitchen KOT #${order.orderNumber} printed`,
              "ok"
            );
          } else {
            notify(
              `Kitchen print failed: ${result.error || "unknown"}`,
              "bad"
            );
          }
        }
      } finally {
        printingRef.current = false;
      }
    }

    function enqueueNew(orders: CloudOrder[], treatRecentAsNew: boolean) {
      const seen = loadKotPrintedSeen();
      const bootAt = bootAtRef.current;
      for (const order of orders) {
        const isRecent =
          treatRecentAsNew && (order.updatedAt || 0) >= bootAt - 5000;
        const hasNew = (order.items || []).some((i) => {
          if (i.kotSent === false) return false;
          const key = `${order.id}:${i.id}`;
          if (seen.has(key)) return false;
          // On first snapshot: only print recent KOTs; older ones mark seen
          if (!treatRecentAsNew) return true;
          return isRecent;
        });

        if (!treatRecentAsNew) {
          // subsequent snapshots — any unseen item
          const unseen = (order.items || []).some(
            (i) =>
              i.kotSent !== false && !seen.has(`${order.id}:${i.id}`)
          );
          if (unseen) queueRef.current.push(order);
          continue;
        }

        if (hasNew && isRecent) {
          queueRef.current.push(order);
        } else {
          // Old open kitchen tickets — don't reprint after app restart
          for (const item of order.items || []) {
            seen.add(`${order.id}:${item.id}`);
          }
          saveKotPrintedSeen(seen);
        }
      }
    }

    const unsub = subscribeKitchenOrders((orders) => {
      if (!readyRef.current) {
        enqueueNew(orders, true);
        readyRef.current = true;
        setTimeout(() => void drainQueue(), 400);
        return;
      }

      enqueueNew(orders, false);
      setTimeout(() => void drainQueue(), 500);
    });

    return () => unsub?.();
  }, []);

  return null;
}
