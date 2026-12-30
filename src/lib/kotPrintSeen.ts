const SEEN_KEY = "sama_kot_printed_items";
const BILL_SEEN_KEY = "sama_bill_printed_orders";

function readSeen(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key) || sessionStorage.getItem(key);
    if (!raw) return new Set();
    return new Set(JSON.parse(raw) as string[]);
  } catch {
    return new Set();
  }
}

function writeSeen(key: string, seen: Set<string>) {
  try {
    // Keep the newest ids so a long-running PC does not grow this forever
    const ids = [...seen].slice(-4000);
    localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    // ignore
  }
}

/**
 * True only the first time this PC listens. Remembered separately, because an
 * empty history also happens when no bills were paid recently.
 */
export function isFirstPrintSession(kind: "kot" | "bill") {
  const key = `sama_${kind}_print_started`;
  try {
    if (localStorage.getItem(key)) return false;
    localStorage.setItem(key, "1");
  } catch {
    return true;
  }
  return (kind === "kot" ? loadKotPrintedSeen() : loadBillPrintedSeen()).size === 0;
}

export function loadKotPrintedSeen(): Set<string> {
  return readSeen(SEEN_KEY);
}

export function saveKotPrintedSeen(seen: Set<string>) {
  writeSeen(SEEN_KEY, seen);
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
  return readSeen(BILL_SEEN_KEY);
}

export function saveBillPrintedSeen(seen: Set<string>) {
  writeSeen(BILL_SEEN_KEY, seen);
}

export function markBillPrinted(orderId: string) {
  if (typeof window === "undefined" || !orderId) return;
  const seen = loadBillPrintedSeen();
  seen.add(orderId);
  saveBillPrintedSeen(seen);
}
