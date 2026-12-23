const SEEN_KEY = "sama_kot_printed_items";
const BILL_SEEN_KEY = "sama_bill_printed_orders";

export function loadKotPrintedSeen(): Set<string> {
  try {
    const raw = sessionStorage.getItem(SEEN_KEY);
    if (!raw) return new Set();
    return new Set(JSON.parse(raw) as string[]);
  } catch {
    return new Set();
  }
}

export function saveKotPrintedSeen(seen: Set<string>) {
  try {
    sessionStorage.setItem(SEEN_KEY, JSON.stringify([...seen]));
  } catch {
    // ignore
  }
}

export function markKotItemsPrinted(
  orderId: string,
  itemIds: Array<string | undefined | null>
) {
  if (typeof window === "undefined") return;
  const seen = loadKotPrintedSeen();
  for (const id of itemIds) {
    if (id) seen.add(`${orderId}:${id}`);
  }
  saveKotPrintedSeen(seen);
}

export function loadBillPrintedSeen(): Set<string> {
  try {
    const raw = sessionStorage.getItem(BILL_SEEN_KEY);
    if (!raw) return new Set();
    return new Set(JSON.parse(raw) as string[]);
  } catch {
    return new Set();
  }
}

export function saveBillPrintedSeen(seen: Set<string>) {
  try {
    sessionStorage.setItem(BILL_SEEN_KEY, JSON.stringify([...seen]));
  } catch {
    // ignore
  }
}

export function markBillPrinted(orderId: string) {
  if (typeof window === "undefined" || !orderId) return;
  const seen = loadBillPrintedSeen();
  seen.add(orderId);
  saveBillPrintedSeen(seen);
}
