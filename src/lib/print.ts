import { otherSourceName, PALACE_PAY, payMethodLabel } from "./sources";
import { takeawayGuest } from "./takeawayGuest";

export type PrintTarget = "counter" | "kitchen";

export type OutletProfile = {
  name: string;
  address: string;
  contact: string;
};

type DesktopBridge = {
  isDesktop?: boolean;
  getPrinters?: () => Promise<Array<{ name: string; isDefault?: boolean }>>;
  printHtml?: (opts: {
    html: string;
    deviceName?: string;
    silent?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  printTcp?: (opts: {
    host: string;
    port: number;
    dataBase64: string;
  }) => Promise<{ ok: boolean; error?: string }>;
};

/** Saved as wifi:192.168.1.50:9100 when the printer is reached over Wi-Fi. */
export function parseWifiPrinter(value?: string) {
  const match = /^wifi:([^:\s]*):(\d{1,5})$/.exec(value || "");
  if (!match) return null;
  return { host: match[1], port: Number(match[2]) };
}

export function wifiPrinterValue(host: string, port: number) {
  return `wifi:${host.trim()}:${port || 9100}`;
}

function desktop(): DesktopBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as Window & { samaDesktop?: DesktopBridge }).samaDesktop;
}

export async function listPrinters() {
  const bridge = desktop();
  if (!bridge?.getPrinters) return [];
  try {
    return await bridge.getPrinters();
  } catch {
    return [];
  }
}

export async function printHtml(
  html: string,
  deviceName?: string,
  silent = true,
  ticket?: Uint8Array
) {
  const wifi = parseWifiPrinter(deviceName);
  if (wifi) {
    const bridge = desktop();
    if (!bridge?.printTcp) {
      return { ok: false, error: "Wi-Fi printing works in the desktop app" };
    }
    if (!ticket) return { ok: false, error: "Nothing to print" };
    const { toBase64 } = await import("./escpos");
    return bridge.printTcp({
      host: wifi.host,
      port: wifi.port,
      dataBase64: toBase64(ticket),
    });
  }

  const bridge = desktop();
  if (bridge?.printHtml) {
    return bridge.printHtml({
      html,
      deviceName: deviceName || undefined,
      silent,
    });
  }

  const frame = window.open("", "_blank", "width=420,height=640");
  if (!frame) return { ok: false, error: "Popup blocked" };
  frame.document.write(html);
  frame.document.close();
  frame.focus();
  frame.print();
  frame.close();
  return { ok: true };
}

export function formatMoney(amount: number) {
  return `₹${Number(amount || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function padReceiptNo(orderNumber: number, d = new Date()) {
  const year = d.getFullYear();
  return `INV-${year}-${String(orderNumber).padStart(4, "0")}`;
}

function nowParts(d = new Date()) {
  const date = d.toLocaleDateString("en-GB");
  const time = d.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return { date, time };
}

export function kitchenTicketHtml(input: {
  outlet?: OutletProfile;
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
  kitchenName?: string | null;
}) {
  const outlet = input.outlet || {
    name: "Sama Mandi",
    address: "",
    contact: "",
  };
  const { date, time } = nowParts();
  const guest = takeawayGuest(input);
  const lines = input.items
    .map((i) => {
      const from = input.kitchenName ? "" : otherSourceName(i.source);
      return `<div class="item"><span>${i.quantity} x ${escapeHtml(i.name)}${i.variantName ? ` (${escapeHtml(i.variantName)})` : ""}${from ? ` <strong>[${escapeHtml(from)}]</strong>` : ""}</span></div>`;
    })
    .join("");

  return `<!doctype html><html><head><meta charset="utf-8"><title>KOT</title>
${receiptCss()}
</head><body>
  <div class="center">
    <div class="title">${escapeHtml(outlet.name)}</div>
    ${outlet.address ? `<div class="sub">${escapeHtml(outlet.address)}</div>` : ""}
    ${outlet.contact ? `<div class="sub">CONTACT NO: ${escapeHtml(outlet.contact)}</div>` : ""}
    ${input.kitchenName ? `<div class="sub"><strong>${escapeHtml(input.kitchenName)}</strong></div>` : ""}
  </div>
  <div class="rule"></div>
  <div class="row"><span>Date: ${date}</span><span>Time: ${time}</span></div>
  <div class="row"><span>${input.type === "TAKEAWAY" ? "Takeaway" : `Table: ${escapeHtml(input.tableName || "-")}`}</span><span>KOT #${input.orderNumber}</span></div>
  ${input.tokenNumber ? `<div>Token: ${input.tokenNumber}</div>` : ""}
  ${guest.name ? `<div>Customer: ${escapeHtml(guest.name)}</div>` : ""}
  ${guest.phone ? `<div>Phone: ${escapeHtml(guest.phone)}</div>` : ""}
  <div class="rule"></div>
  <div class="items">${lines}</div>
  ${input.notes ? `<div class="rule"></div><div>Note: ${escapeHtml(input.notes)}</div>` : ""}
</body></html>`;
}

export function counterBillHtml(input: {
  outlet?: OutletProfile;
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
  /** When the bill was paid, for printing it again later */
  paidAt?: string | null;
}) {
  const outlet = input.outlet || {
    name: "Sama Mandi",
    address: "",
    contact: "",
  };
  const paidAt = input.paidAt ? new Date(input.paidAt) : new Date();
  const { date, time } = nowParts(paidAt);
  const receiptNo = padReceiptNo(input.orderNumber, paidAt);
  const isTakeaway = input.type === "TAKEAWAY";
  const guest = takeawayGuest(input);
  const customer = isTakeaway ? guest.name : input.customerName?.trim() || "Walk-in";
  const phone = isTakeaway ? guest.phone : "";

  const lines = input.items
    .map((i) => {
      const label = `${i.quantity} x ${escapeHtml(i.name)}${
        i.variantName ? ` (${escapeHtml(i.variantName)})` : ""
      }`;
      return `<div class="item"><span>${label}</span><span>${formatMoney(i.lineTotal)}</span></div>`;
    })
    .join("");

  return `<!doctype html><html><head><meta charset="utf-8"><title>Bill</title>
${receiptCss()}
</head><body>
  <div class="center">
    <div class="title">${escapeHtml(outlet.name)}</div>
    ${outlet.address ? `<div class="sub">${escapeHtml(outlet.address)}</div>` : ""}
    ${outlet.contact ? `<div class="sub">CONTACT NO: ${escapeHtml(outlet.contact)}</div>` : ""}
  </div>
  <div class="rule"></div>
  <div>Date: ${date}</div>
  <div>Time: ${time}</div>
  <div>${isTakeaway ? "<strong>TAKEAWAY</strong>" : `Table: ${escapeHtml(input.tableName || "-")}`}${input.tokenNumber ? ` · Token ${input.tokenNumber}` : ""}</div>
  <div class="rule"></div>
  <div>RECEIPT NO - ${escapeHtml(receiptNo)}</div>
  ${customer ? `<div>CUSTOMER - ${escapeHtml(customer)}</div>` : ""}
  ${phone ? `<div>CUSTOMER CONTACT - ${escapeHtml(phone)}</div>` : ""}
  <div>PAYMENT MODE - ${escapeHtml(payMethodLabel(input.payMethod).toLowerCase())}</div>
  <div class="rule"></div>
  <div class="items">${lines}</div>
  <div class="rule"></div>
  <div class="item"><span>SUBTOTAL</span><span>${formatMoney(input.subtotal)}</span></div>
  ${input.discount ? `<div class="item"><span>DISCOUNT</span><span>-${formatMoney(input.discount)}</span></div>` : ""}
  ${input.taxAmount ? `<div class="item"><span>GST</span><span>${formatMoney(input.taxAmount)}</span></div>` : ""}
  ${input.packagingFee ? `<div class="item"><span>PACKAGING</span><span>${formatMoney(input.packagingFee)}</span></div>` : ""}
  <div class="item total"><span>TOTAL</span><span>${formatMoney(input.total)}</span></div>
  <div class="center thanks">Thank you</div>
</body></html>`;
}

export async function counterBillHtmlWithQr(
  input: Parameters<typeof counterBillHtml>[0]
) {
  // Sama Palace takes the money on its tables, so our UPI QR stays off
  if (input.payMethod === PALACE_PAY) return counterBillHtml(input);
  const { billHtmlWithPaymentQr } = await import("./paymentQr");
  return billHtmlWithPaymentQr(counterBillHtml(input));
}

function receiptCss() {
  return `<style>
  @page { margin: 0; size: 80mm auto; }
  * { box-sizing: border-box; }
  body {
    font-family: Arial, Helvetica, sans-serif;
    margin: 0;
    padding: 10px 12px 16px;
    width: 72mm;
    color: #111;
    background: #fff;
    font-size: 12px;
    line-height: 1.35;
  }
  .center { text-align: center; }
  .title { font-size: 16px; font-weight: 700; margin-bottom: 4px; }
  .sub { font-size: 11px; color: #222; }
  .rule { border-top: 1px solid #222; margin: 8px 0; }
  .row { display: flex; justify-content: space-between; gap: 8px; }
  .items { margin: 2px 0; }
  .item { display: flex; justify-content: space-between; gap: 10px; padding: 3px 0; }
  .item span:first-child { flex: 1; text-align: left; }
  .item span:last-child { white-space: nowrap; text-align: right; }
  .total { font-size: 14px; font-weight: 700; margin-top: 4px; }
  .thanks { margin-top: 12px; font-size: 11px; }
  .qr { margin-top: 10px; }
  .qr img { width: 52mm; height: auto; }
</style>`;
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
