import { isFirebaseConfigured } from "@/lib/firebase/client";
import { loadCloudSettledOrder, loadCloudSettledOrders } from "@/lib/cloud/pos";
import { addDays, toDateKey } from "@/lib/dates";
import { buildBillTicket } from "@/lib/escpos";
import { paymentQrRaster } from "@/lib/paymentQr";
import { counterBillHtmlWithQr, printHtml } from "@/lib/print";
import {
  RECENT_BILL_LIMIT,
  recentSince,
  toPrintableBill,
  type PrintableBill,
} from "@/lib/recentBills";
import { PALACE_PAY } from "@/lib/sources";

const useCloud = isFirebaseConfigured();

async function getJson(url: string) {
  const res = await fetch(url);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not load the bill");
  return body;
}

export async function loadRecentBills(palace: boolean): Promise<PrintableBill[]> {
  if (!useCloud) {
    return (await getJson(`/api/bills?floor=${palace ? "palace" : "own"}`)).bills;
  }
  const today = toDateKey(new Date());
  const since = recentSince().toISOString();
  const orders = await loadCloudSettledOrders(addDays(today, -1), today);
  return orders
    .map(toPrintableBill)
    .filter((b) => (b.payMethod === PALACE_PAY) === palace && (b.paidAt || "") >= since)
    .sort((a, b) => (b.paidAt || "").localeCompare(a.paidAt || ""))
    .slice(0, RECENT_BILL_LIMIT);
}

async function loadBill(id: string): Promise<PrintableBill> {
  if (!useCloud) return (await getJson(`/api/bills?id=${encodeURIComponent(id)}`)).bill;
  const order = await loadCloudSettledOrder(id);
  if (!order) throw new Error("This bill is no longer in settled bills");
  return toPrintableBill(order);
}

/** Print a settled bill again on this PC, with its original date and time. */
export async function reprintBill(id: string) {
  const [bill, { settings: s = {} }] = await Promise.all([
    loadBill(id),
    getJson("/api/settings"),
  ]);
  if (useCloud && s["printer.enabled"] === "0") {
    throw new Error("Printing is turned off on this PC. Turn it on in Settings or print from the counter PC");
  }
  const input = {
    ...bill,
    outlet: {
      name: s["outlet.name"] || "Sama Mandi",
      address: s["outlet.address"] || "",
      contact: s["outlet.contact"] || "",
    },
  };
  const result = await printHtml(
    await counterBillHtmlWithQr(input),
    s["printer.counter"] || undefined,
    true,
    buildBillTicket({ ...input, qrRaster: await paymentQrRaster() })
  );
  if (!result.ok) throw new Error(result.error || "Bill print failed");
}
