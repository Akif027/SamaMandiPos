"use client";

import { useEffect, useRef } from "react";
import { isFirebaseConfigured } from "@/lib/firebase/client";
import {
  claimCloudKot,
  subscribeOpenKitchenOrders,
  subscribeSettledOrders,
  type CloudOrder,
} from "@/lib/cloud/pos";
import { kitchenTicketHtml, printHtml } from "@/lib/print";
import { buildKitchenTicket } from "@/lib/escpos";
import {
  isFirstPrintSession,
  loadKotPrintedSeen,
  markKotItemsPrinted,
  saveKotPrintedSeen,
} from "@/lib/kotPrintSeen";
import { groupKitchenByOutlet, needsKitchenPrint } from "@/lib/kitchenPrint";
import { printsKotHere, readPrintStation, type PrintStation } from "@/lib/printStation";

function notify(message: string, kind: "ok" | "bad" = "bad") {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent("sama-print-toast", { detail: { message, kind } })
  );
}

// Shared across pages. Each page mounts its own copy, and a ticket being
// printed while the cashier changes page must not print twice or get lost.
const queueRef = { current: [] as CloudOrder[] };
const printingRef = { current: false };
let settledBaselined = false;
let firstSession: boolean | null = null;

/**
 * Print kitchen tickets for new Firebase KOT items (phone + PC).
 * Skips only orders that were already open before this session started.
 */
export function CloudKotAutoPrint() {
  const readyRef = useRef(false);
  const bootAtRef = useRef(0);
  const outletRef = useRef({
    name: "Sama Mandi",
    address: "",
    contact: "",
  });
  const printerRef = useRef("");
  const enabledRef = useRef(true);
  const stationRef = useRef<PrintStation>("ALL");

  useEffect(() => {
    if (!isFirebaseConfigured()) return;
    if (typeof window === "undefined") return;
    const bridge = (
      window as Window & { samaDesktop?: { isDesktop?: boolean } }
    ).samaDesktop;
    if (!bridge?.isDesktop) return;

    bootAtRef.current = Date.now();
    readyRef.current = false;
    firstSession ??= isFirstPrintSession("kot");

    const loadSettings = () => fetch("/api/settings")
      .then((r) => r.json())
      .then((data) => {
        const s = data.settings;
        if (!s) return false;
        enabledRef.current = s["printer.enabled"] !== "0";
        stationRef.current = readPrintStation(s["printer.station"]);
        outletRef.current = {
          name: s["outlet.name"] || "Sama Mandi",
          address: s["outlet.address"] || "",
          contact: s["outlet.contact"] || "",
        };
        printerRef.current = s["printer.kitchen"] || "";
        return true;
      })
      .catch(() => false);

    const retryLater = () => setTimeout(() => void drainQueue(), 5000);

    async function drainQueue() {
      if (printingRef.current || !queueRef.current.length) return;
      printingRef.current = true;
      try {
        // Read again each time, so a change in Settings applies straight away
        if (!(await loadSettings())) {
          retryLater();
          return;
        }
        while (queueRef.current.length) {
          const seen = loadKotPrintedSeen();
          const order = queueRef.current.shift()!;
          const fresh = (order.items || []).filter(
            (i) => i.kotSent !== false && !i.kotPrinted && !seen.has(`${order.id}:${i.id}`)
          );
          const skipped = fresh.filter((i) => !needsKitchenPrint(i));
          if (skipped.length) {
            markKotItemsPrinted(
              order.id,
              skipped.map((i) => i.id)
            );
            for (const item of skipped) seen.add(`${order.id}:${item.id}`);
          }

          const freshIds = fresh
            .filter((i) => needsKitchenPrint(i))
            .map((i) => `${order.id}:${i.id}`);

          if (!freshIds.length) continue;

          const pending = (order.items || []).filter((i) =>
            freshIds.includes(`${order.id}:${i.id}`)
          );
          const wanted = pending.filter(
            (i) => enabledRef.current && printsKotHere(stationRef.current, i, order)
          );
          const elsewhere = pending.filter((i) => !wanted.includes(i));

          if (elsewhere.length) {
            // Another PC prints; remember these so turning printing on later
            // does not print old tickets
            markKotItemsPrinted(
              order.id,
              elsewhere.map((i) => i.id)
            );
          }
          if (!wanted.length) continue;

          const wantedIds = wanted.map((i) => i.id);
          let items: typeof wanted;
          try {
            items = await claimCloudKot(order.id, wantedIds);
          } catch {
            queueRef.current.unshift(order);
            retryLater();
            return;
          }
          markKotItemsPrinted(order.id, wantedIds);
          if (!items.length) continue;

          const groups = groupKitchenByOutlet(items);
          let printed = 0;
          let lastError = "";
          for (const group of groups) {
            const html = kitchenTicketHtml({
              outlet: outletRef.current,
              orderNumber: order.orderNumber,
              tokenNumber: order.tokenNumber,
              tableName: order.tableName,
              customerName: order.customerName,
              customerPhone: order.customerPhone,
              type: order.type,
              items: group.items,
              notes: order.notes,
              kitchenName: group.kitchenName,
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
                customerName: order.customerName,
                customerPhone: order.customerPhone,
                type: order.type,
                items: group.items,
                notes: order.notes,
                kitchenName: group.kitchenName,
              })
            );
            if (result.ok) printed += 1;
            else lastError = result.error || "unknown";
          }

          if (printed) {
            notify(
              printed > 1
                ? `Kitchen KOT #${order.orderNumber} printed · ${printed} tickets`
                : `Kitchen KOT #${order.orderNumber} printed`,
              "ok"
            );
          }
          if (lastError) {
            notify(
              `Kitchen print failed: ${lastError}`,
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
          if (!needsKitchenPrint(i) || i.kotPrinted) return false;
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
              needsKitchenPrint(i) &&
              !i.kotPrinted &&
              !seen.has(`${order.id}:${i.id}`)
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

    const unsub = subscribeOpenKitchenOrders((orders, meta) => {
      if (!meta.fromServer) return;
      if (!readyRef.current) {
        // First launch marks old kitchen tickets seen. Later reconnects
        // print only tickets this PC has not printed yet.
        enqueueNew(orders, !!firstSession);
        firstSession = false;
        readyRef.current = true;
        setTimeout(() => void drainQueue(), 400);
        return;
      }

      enqueueNew(orders, false);
      setTimeout(() => void drainQueue(), 500);
    });

    // Takeaway pay can settle before the kitchen list is seen. Print those tickets too.
    const unsubSettled = subscribeSettledOrders((orders, meta) => {
      if (!meta.fromServer) return;
      const takeaway = orders.filter((order) => order.type === "TAKEAWAY");
      if (!settledBaselined) {
        // Once per app start. Changing page later must not skip a new ticket.
        settledBaselined = true;
        const seen = loadKotPrintedSeen();
        for (const order of takeaway) {
          for (const item of order.items || []) seen.add(`${order.id}:${item.id}`);
        }
        saveKotPrintedSeen(seen);
        return;
      }
      enqueueNew(takeaway, false);
      if (queueRef.current.length) setTimeout(() => void drainQueue(), 500);
    });

    return () => {
      unsub?.();
      unsubSettled?.();
    };
  }, []);

  return null;
}
