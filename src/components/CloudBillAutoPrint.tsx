"use client";

import { useEffect, useRef } from "react";
import { isFirebaseConfigured } from "@/lib/firebase/client";
import {
  subscribeSettledOrders,
  type CloudOrder,
} from "@/lib/cloud/pos";
import { counterBillHtml, printHtml } from "@/lib/print";
import { buildBillTicket } from "@/lib/escpos";
import {
  loadBillPrintedSeen,
  markBillPrinted,
  saveBillPrintedSeen,
} from "@/lib/kotPrintSeen";

/**
 * When phone (or another device) settles an order in Firebase, print the
 * counter bill on the Windows printer — APK has no printer of its own.
 */
export function CloudBillAutoPrint() {
  const readyRef = useRef(false);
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
        printerRef.current = s["printer.counter"] || "";
      })
      .catch(() => undefined);

    async function drainQueue() {
      if (printingRef.current) return;
      printingRef.current = true;
      try {
        // Read again each time, so a change in Settings applies straight away
        await loadSettings();
        while (queueRef.current.length) {
          const seen = loadBillPrintedSeen();
          const order = queueRef.current.shift()!;
          if (seen.has(order.id)) continue;
          if (!enabledRef.current) {
            markBillPrinted(order.id); // another PC prints it
            continue;
          }

          const html = counterBillHtml({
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
            })
          );
          markBillPrinted(order.id);

          if (!result.ok) {
            console.warn("Auto bill print failed:", result.error);
          }
        }
      } finally {
        printingRef.current = false;
      }
    }

    const unsub = subscribeSettledOrders((orders) => {
      if (!readyRef.current) {
        const seen = loadBillPrintedSeen();
        for (const order of orders) seen.add(order.id);
        saveBillPrintedSeen(seen);
        readyRef.current = true;
        return;
      }

      const seen = loadBillPrintedSeen();
      for (const order of orders) {
        if (!seen.has(order.id)) queueRef.current.push(order);
      }
      setTimeout(() => void drainQueue(), 600);
    });

    return () => unsub?.();
  }, []);

  return null;
}
