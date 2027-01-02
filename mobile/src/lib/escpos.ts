/** Minimal ESC/POS ticket builder for 58/80mm thermal printers */
import { otherSourceName, PALACE_PAY, payMethodLabel } from "./sources";
import { takeawayGuest } from "./takeawayGuest";

function bytes(...parts: Array<number | number[] | Uint8Array>): Uint8Array {
  const chunks: number[] = [];
  for (const part of parts) {
    if (typeof part === "number") chunks.push(part & 0xff);
    else chunks.push(...Array.from(part));
  }
  return new Uint8Array(chunks);
}

function text(line: string): Uint8Array {
  // Prefer printable ASCII + common Latin; map ₹ and smart quotes for cheap printers
  const cleaned = line
    .replace(/₹/g, "Rs.")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\x09\x0A\x0D\x20-\x7E]/g, "?");
  const out = new Uint8Array(cleaned.length);
  for (let i = 0; i < cleaned.length; i++) out[i] = cleaned.charCodeAt(i);
  return out;
}

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

const INIT = bytes(ESC, 0x40);
const ALIGN_LEFT = bytes(ESC, 0x61, 0x00);
const ALIGN_CENTER = bytes(ESC, 0x61, 0x01);
const BOLD_ON = bytes(ESC, 0x45, 0x01);
const BOLD_OFF = bytes(ESC, 0x45, 0x00);
const SIZE_NORMAL = bytes(GS, 0x21, 0x00);
const SIZE_DOUBLE = bytes(GS, 0x21, 0x11);
const CUT = bytes(GS, 0x56, 0x00);
const FEED = bytes(LF, LF, LF);

function line(s: string): Uint8Array {
  return bytes(text(s), LF);
}

function rule(): Uint8Array {
  return line("--------------------------------");
}

function money(n: number) {
  return `Rs.${Number(n || 0).toFixed(2)}`;
}

export type TicketOutlet = {
  name: string;
  address?: string;
  contact?: string;
};

export function buildKitchenTicket(input: {
  outlet?: TicketOutlet;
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
}): Uint8Array {
  const outlet = input.outlet || { name: "Sama Mandi" };
  const now = new Date();
  const parts: Uint8Array[] = [
    INIT,
    ALIGN_CENTER,
    SIZE_DOUBLE,
    BOLD_ON,
    line(outlet.name || "Sama Mandi"),
    BOLD_OFF,
    SIZE_NORMAL,
  ];
  if (outlet.address) parts.push(line(outlet.address));
  if (outlet.contact) parts.push(line(`Tel: ${outlet.contact}`));
  if (input.kitchenName) parts.push(BOLD_ON, line(input.kitchenName), BOLD_OFF);
  parts.push(rule(), ALIGN_LEFT, BOLD_ON, line("KITCHEN KOT"), BOLD_OFF);
  parts.push(
    line(
      `Date: ${now.toLocaleDateString("en-GB")}  ${now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`
    )
  );
  parts.push(
    line(
      input.type === "TAKEAWAY"
        ? `Takeaway  KOT #${input.orderNumber}`
        : `Table: ${input.tableName || "-"}  KOT #${input.orderNumber}`
    )
  );
  if (input.tokenNumber) parts.push(line(`Token: ${input.tokenNumber}`));
  const guest = takeawayGuest(input);
  if (guest.name) parts.push(line(`Customer: ${guest.name}`));
  if (guest.phone) parts.push(line(`Phone: ${guest.phone}`));
  parts.push(rule());
  for (const item of input.items) {
    const label = `${item.quantity} x ${item.name}${
      item.variantName ? ` (${item.variantName})` : ""
    }`;
    parts.push(BOLD_ON, line(label), BOLD_OFF);
    const from = input.kitchenName ? "" : otherSourceName(item.source);
    if (from) parts.push(line(`  [${from}]`));
  }
  if (input.notes) {
    parts.push(rule(), line(`Note: ${input.notes}`));
  }
  parts.push(rule(), ALIGN_CENTER, line("***"), FEED, CUT);
  return bytes(...parts);
}

export function buildBillTicket(input: {
  outlet?: TicketOutlet;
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
  qrRaster?: Uint8Array | null;
}): Uint8Array {
  const outlet = input.outlet || { name: "Sama Mandi" };
  const now = new Date();
  const isTakeaway = input.type === "TAKEAWAY";
  const parts: Uint8Array[] = [
    INIT,
    ALIGN_CENTER,
    SIZE_DOUBLE,
    BOLD_ON,
    line(outlet.name || "Sama Mandi"),
    BOLD_OFF,
    SIZE_NORMAL,
  ];
  if (outlet.address) parts.push(line(outlet.address));
  if (outlet.contact) parts.push(line(`Tel: ${outlet.contact}`));
  parts.push(rule(), ALIGN_LEFT);
  parts.push(
    line(
      `Date: ${now.toLocaleDateString("en-GB")}  ${now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`
    )
  );
  parts.push(
    line(
      isTakeaway
        ? `TAKEAWAY${input.tokenNumber ? `  Token ${input.tokenNumber}` : ""}`
        : `Table: ${input.tableName || "-"}${input.tokenNumber ? `  Token ${input.tokenNumber}` : ""}`
    )
  );
  parts.push(line(`Bill #${input.orderNumber}`));
  const guest = takeawayGuest(input);
  const billName = isTakeaway ? guest.name : input.customerName?.trim() || "Walk-in";
  const billPhone = isTakeaway ? guest.phone : "";
  if (billName) parts.push(line(`Customer: ${billName}`));
  if (billPhone) parts.push(line(`Phone: ${billPhone}`));
  parts.push(line(`Pay: ${payMethodLabel(input.payMethod).toLowerCase()}`));
  parts.push(rule());
  for (const item of input.items) {
    const label = `${item.quantity} x ${item.name}${
      item.variantName ? ` (${item.variantName})` : ""
    }`;
    parts.push(line(label));
    parts.push(line(`  ${money(item.lineTotal)}`));
  }
  parts.push(rule());
  parts.push(line(`Subtotal    ${money(input.subtotal)}`));
  if (input.discount) parts.push(line(`Discount   -${money(input.discount)}`));
  if (input.taxAmount) parts.push(line(`GST         ${money(input.taxAmount)}`));
  if (input.packagingFee) {
    parts.push(line(`Packaging   ${money(input.packagingFee)}`));
  }
  parts.push(BOLD_ON, line(`TOTAL       ${money(input.total)}`), BOLD_OFF);
  parts.push(rule(), ALIGN_CENTER, line("Thank you"));
  // Sama Palace takes the money on its tables, so our UPI QR stays off
  if (input.qrRaster?.length && input.payMethod !== PALACE_PAY) {
    parts.push(bytes(LF), ALIGN_CENTER, input.qrRaster, bytes(LF));
  }
  parts.push(FEED, CUT);
  return bytes(...parts);
}

export function toBase64(data: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < data.length; i++) binary += String.fromCharCode(data[i]!);
  return btoa(binary);
}
