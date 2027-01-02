"use client";

import { useEffect, useRef } from "react";
import { isFirebaseConfigured } from "@/lib/firebase/client";
import {
  claimCloudBill,
  subscribeBilledOrders,
  subscribeSettledOrders,
  type CloudOrder,
} from "@/lib/cloud/pos";
import { counterBillHtmlWithQr, printHtml } from "@/lib/print";
import { buildBillTicket } from "@/lib/escpos";
import { paymentQrRaster } from "@/lib/paymentQr";
import { printsBillHere, readPrintStation, type PrintStation } from "@/lib/printStation";
import {
  isFirstPrintSession,
  loadBillPrintedSeen,
  markBillPrinted,
  saveBillPrintedSeen,
} from "@/lib/kotPrintSeen";

// Shared across pages, so changing page mid-print neither repeats nor drops a bill
const queueRef = { current: [] as CloudOrder[] };
const printingRef = { current: false };
let billedBaselined = false;
const billedBootAt = { current: 0 };

/**
 * When a phone prints a guest bill or settles an order in Firebase, print the
 * counter bill on the Windows printer — APK has no printer of its own.
 */
export function CloudBillAutoPrint() {
  const readyRef = useRef(false);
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
    readyRef.current = false;
    billedBootAt.current = Date.now();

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
        printerRef.current = s["printer.counter"] || "";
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
          const seen = loadBillPrintedSeen();
          const order = queueRef.current.shift()!;
          const guestBill = order.status === "BILLED";
          if (order.billPrinted) continue;
          if (!guestBill && seen.has(order.id)) continue;
          if (!enabledRef.current || !printsBillHere(stationRef.current, order)) {
            markBillPrinted(order.id); // another PC prints it
            continue;
          }

          let mine: boolean;
          try {
            mine = await claimCloudBill(order.id);
          } catch {
            queueRef.current.unshift(order);
            retryLater();
            return;
          }
          markBillPrinted(order.id);
          if (!mine) continue;

          const html = await counterBillHtmlWithQr({
            outlet: outletRef.current,
            orderNumber: order.orderNumber,
            tokenNumber: order.tokenNumber,
            tableName: order.tableName,
            customerName: order.customerName,
            customerPhone: order.customerPhone,
            type: order.type,
            items: (order.items || []).map((i) => ({
              name: i.name,
              variantName: i.variantName,
              quantity: i.quantity,
              unitPrice: i.unitPrice,
              lineTotal: i.lineTotal ?? i.unitPrice * i.quantity,
            })),
            subtotal: order.subtotal,
            discount: order.discount,
            taxAmount: order.taxAmount,
            packagingFee: order.packagingFee,
            total: order.total,
            payMethod: order.payMethod || undefined,
          });

          const result = await printHtml(
            html,
            printerRef.current || undefined,
            true,
            buildBillTicket({
              outlet: outletRef.current,
              orderNumber: order.orderNumber,
              tokenNumber: order.tokenNumber,
              tableName: order.tableName,
              customerName: order.customerName,
              customerPhone: order.customerPhone,
              type: order.type,
              items: (order.items || []).map((i) => ({
                name: i.name,
                variantName: i.variantName,
                quantity: i.quantity,
                unitPrice: i.unitPrice,
                lineTotal: i.lineTotal ?? i.unitPrice * i.quantity,
              })),
              subtotal: order.subtotal,
              discount: order.discount,
              taxAmount: order.taxAmount,
              packagingFee: order.packagingFee,
              total: order.total,
              payMethod: order.payMethod || undefined,
              qrRaster: await paymentQrRaster(),
            })
          );

          if (!result.ok) {
            console.warn("Auto bill print failed:", result.error);
          }
        }
      } finally {
        printingRef.current = false;
      }
    }

    const unsub = subscribeSettledOrders((orders, meta) => {
      // Wait for the server. A dropped connection can deliver an empty cache
      // snapshot first, and treating that as "no bills yet" reprints every bill.
      if (!meta.fromServer) return;
      if (!readyRef.current) {
        const seen = loadBillPrintedSeen();
        // First launch has no history, so mark existing bills printed.
        // After that, a reconnect only prints bills this PC has not printed yet.
        if (isFirstPrintSession("bill")) {
          for (const order of orders) seen.add(order.id);
          saveBillPrintedSeen(seen);
        } else {
          for (const order of orders) {
            // Phone or this PC is printing the bill itself
            if (order.billPrinted || seen.has(order.id)) continue;
            queueRef.current.push(order);
          }
          setTimeout(() => void drainQueue(), 600);
        }
        readyRef.current = true;
        return;
      }

      const seen = loadBillPrintedSeen();
      for (const order of orders) {
        if (order.billPrinted || seen.has(order.id)) continue;
        queueRef.current.push(order);
      }
      setTimeout(() => void drainQueue(), 600);
    });

    const unsubBilled = subscribeBilledOrders((orders, meta) => {
      if (!meta.fromServer) return;
      const first = !billedBaselined;
      billedBaselined = true;
      for (const order of orders) {
        if (order.billPrinted) continue;
        // After a restart, only print guest bills from the last few seconds
        if (first && (order.updatedAt || 0) < billedBootAt.current - 5000) continue;
        queueRef.current.push(order);
      }
      if (queueRef.current.length) setTimeout(() => void drainQueue(), 600);
    });

    return () => {
      unsub?.();
      unsubBilled?.();
    };
  }, []);

  return null;
}
