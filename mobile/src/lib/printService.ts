import { Capacitor } from "@capacitor/core";
import {
  buildBillTicket,
  buildKitchenTicket,
  toBase64,
  type TicketOutlet,
} from "./escpos";
import { EscPosPrinter } from "./escposPrinter";
import {
  billCounterName,
  loadBillCounter,
  loadPrinterSettings,
  type PrinterLink,
} from "./printerSettings";
import { paymentQrRaster } from "./paymentQr";
import { groupKitchenByOutlet } from "./kitchenPrint";

async function sendToPrinter(link: PrinterLink, data: Uint8Array) {
  if (link.type === "none") {
    throw new Error("No printer configured — open Printers in the app");
  }
  if (!Capacitor.isNativePlatform()) {
    throw new Error("Printing works on the Android APK only");
  }

  const dataBase64 = toBase64(data);
  if (link.type === "bluetooth") {
    await EscPosPrinter.printBluetooth({
      address: link.address,
      dataBase64,
    });
    return;
  }
  await EscPosPrinter.printTcp({
    host: link.host,
    port: link.port || 9100,
    dataBase64,
  });
}

function outletFromSettings(): TicketOutlet {
  const s = loadPrinterSettings();
  return {
    name: s.outletName || "Sama Mandi",
    address: s.outletAddress || undefined,
    contact: s.outletContact || undefined,
  };
}

export async function printKitchenFromPhone(input: {
  orderNumber: number;
  tokenNumber?: number | null;
  tableName?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  type: string;
  items: Array<{
    name: string;
    variantName?: string | null;
    quantity: number;
    source?: string | null;
  }>;
  notes?: string | null;
  /** Counter PC that prints the ticket when this phone has no printer of its own */
  counter?: string;
}) {
  const settings = loadPrinterSettings();
  if (settings.kitchen.type === "none") {
    return { printed: false as const, reason: `KOT sent to ${billCounterName(input.counter || loadBillCounter())} counter` };
  }
  const groups = groupKitchenByOutlet(input.items);
  const tickets = groups.length ? groups : [{ kitchenName: "", items: input.items }];
  for (const group of tickets) {
    const data = buildKitchenTicket({
      outlet: outletFromSettings(),
      ...input,
      items: group.items,
      kitchenName: group.kitchenName,
    });
    await sendToPrinter(settings.kitchen, data);
  }
  return { printed: true as const };
}

export async function printBillFromPhone(input: {
  orderNumber: number;
  tokenNumber?: number | null;
  tableName?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  type: string;
  items: Array<{
    name: string;
    variantName?: string | null;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
  subtotal: number;
  discount: number;
  taxAmount: number;
  packagingFee: number;
  total: number;
  payMethod?: string;
  /** Counter PC that prints the bill when this phone has no printer of its own */
  counter?: string;
}) {
  const settings = loadPrinterSettings();
  if (settings.counter.type === "none") {
    return { printed: false as const, reason: `bill sent to ${billCounterName(input.counter || loadBillCounter())} counter` };
  }
  const data = buildBillTicket({
    outlet: outletFromSettings(),
    ...input,
    qrRaster: await paymentQrRaster(),
  });
  await sendToPrinter(settings.counter, data);
  return { printed: true as const };
}

export async function testPrint(target: "kitchen" | "counter") {
  const settings = loadPrinterSettings();
  const link = target === "kitchen" ? settings.kitchen : settings.counter;
  if (link.type === "none") {
    throw new Error(
      target === "kitchen"
        ? "Set a kitchen printer first"
        : "Set a bill printer first"
    );
  }
  const data =
    target === "kitchen"
      ? buildKitchenTicket({
          outlet: outletFromSettings(),
          orderNumber: 0,
          type: "DINE_IN",
          tableName: "TEST",
          items: [{ name: "Printer test OK", quantity: 1 }],
        })
      : buildBillTicket({
          outlet: outletFromSettings(),
          orderNumber: 0,
          type: "TAKEAWAY",
          items: [
            {
              name: "Printer test OK",
              quantity: 1,
              unitPrice: 0,
              lineTotal: 0,
            },
          ],
          subtotal: 0,
          discount: 0,
          taxAmount: 0,
          packagingFee: 0,
          total: 0,
          payMethod: "TEST",
          qrRaster: await paymentQrRaster(),
        });
  await sendToPrinter(link, data);
}
