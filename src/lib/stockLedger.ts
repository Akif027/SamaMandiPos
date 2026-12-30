/** Day-by-day stock, worked out from the saved stock movements. */
import { addDays, fromDateKey, toDateKey } from "./dates";

export type StockKind = "opening" | "added" | "used" | "wasted" | "corrected";

type Movement = {
  id: string;
  rawMaterialId: string;
  type: string;
  quantity: number;
  unitCost: number;
  note: string | null;
  orderId: string | null;
  purchaseId: string | null;
  createdAt: Date;
};

type Material = {
  id: string;
  name: string;
  unit: string;
  currentStock: number;
  lowStockAlert: number;
  costPerUnit: number;
  active: boolean;
};

export type StockRow = {
  id: string;
  name: string;
  unit: string;
  active: boolean;
  currentStock: number;
  lowStockAlert: number;
  costPerUnit: number;
  opening: number;
  added: number;
  used: number;
  wasted: number;
  corrected: number;
  closing: number;
  /** Rupee value of what was used */
  usedValue: number;
  /** Rupee value of the closing stock */
  stockValue: number;
};

export type StockEntry = {
  id: string;
  materialId: string;
  name: string;
  unit: string;
  kind: StockKind;
  quantity: number;
  note: string;
  time: string;
  editable: boolean;
};

export const roundQty = (n: number) => Math.round(n * 1000) / 1000 || 0;

export function formatQty(n: number) {
  return roundQty(n).toLocaleString("en-IN", { maximumFractionDigits: 3 });
}

export const KIND_LABEL: Record<StockKind, string> = {
  opening: "Opening stock",
  added: "Added",
  used: "Used",
  wasted: "Wasted",
  corrected: "Corrected",
};

export function stockKind(move: Pick<Movement, "type" | "quantity" | "note">): StockKind {
  switch (move.type) {
    case "OPENING":
      return "opening";
    case "PURCHASE":
    case "STOCK_IN":
      return "added";
    case "USAGE":
    case "SALE":
      return "used";
    case "WASTAGE":
      return "wasted";
    default:
      // Older versions saved "Add stock" as a plain adjustment
      return move.type === "ADJUSTMENT" && move.note === "ADJUSTMENT" && move.quantity > 0
        ? "added"
        : "corrected";
  }
}

/** Entries typed in by hand can be changed later. */
export function isEditableMove(move: Pick<Movement, "type" | "quantity" | "note" | "orderId" | "purchaseId">) {
  if (move.orderId || move.purchaseId) return false;
  const kind = stockKind(move);
  return kind === "added" || kind === "used" || kind === "wasted";
}

/** When to stamp an entry for `day`: now for today, else the same clock time on that day. */
export function stampForDay(day: string, now = new Date()) {
  if (day === toDateKey(now)) return now;
  const stamp = fromDateKey(day);
  stamp.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds());
  return stamp;
}

/**
 * Stock for each item between `from` and `to`, both included.
 * `moves` must hold every movement from the start of `from` onwards.
 */
export function buildStockLedger(
  materials: Material[],
  moves: Movement[],
  from: string,
  to: string
) {
  const start = fromDateKey(from).getTime();
  const end = fromDateKey(addDays(to, 1)).getTime();
  const byMaterial = new Map<string, Movement[]>();
  for (const move of moves) {
    const list = byMaterial.get(move.rawMaterialId) || [];
    list.push(move);
    byMaterial.set(move.rawMaterialId, list);
  }

  const rows: StockRow[] = [];
  const entries: StockEntry[] = [];

  for (const m of materials) {
    const list = byMaterial.get(m.id) || [];
    const row: StockRow = {
      id: m.id,
      name: m.name,
      unit: m.unit,
      active: m.active,
      currentStock: roundQty(m.currentStock),
      lowStockAlert: m.lowStockAlert,
      costPerUnit: m.costPerUnit,
      opening: 0,
      added: 0,
      used: 0,
      wasted: 0,
      corrected: 0,
      closing: m.currentStock,
      usedValue: 0,
      stockValue: 0,
    };
    let net = 0;
    let active = false;

    for (const move of list) {
      const kind = stockKind(move);
      // The starting stock counts from the beginning, so earlier days can be filled in
      if (kind === "opening") continue;
      const at = move.createdAt.getTime();
      if (at >= end) {
        row.closing -= move.quantity;
        continue;
      }
      if (at < start) continue;
      active = true;
      net += move.quantity;
      if (kind === "added") row.added += move.quantity;
      if (kind === "wasted") row.wasted -= move.quantity;
      if (kind === "corrected") row.corrected += move.quantity;
      if (kind === "used") {
        row.used -= move.quantity;
        row.usedValue -= move.quantity * (move.unitCost || m.costPerUnit);
      }
      entries.push({
        id: move.id,
        materialId: m.id,
        name: m.name,
        unit: m.unit,
        kind,
        quantity: roundQty(move.quantity),
        note: move.note && move.note !== move.type ? move.note : "",
        time: move.createdAt.toISOString(),
        editable: m.active && isEditableMove(move),
      });
    }

    // A deleted item only shows where it has history
    if (!m.active && !active) continue;

    row.opening = row.closing - net;
    row.stockValue = Math.max(0, row.closing) * m.costPerUnit;
    for (const key of ["opening", "added", "used", "wasted", "corrected", "closing"] as const) {
      row[key] = roundQty(row[key]);
    }
    rows.push(row);
  }

  entries.sort((a, b) => b.time.localeCompare(a.time));
  return { rows, entries };
}
