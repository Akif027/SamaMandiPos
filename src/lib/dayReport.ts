import {
  getSource,
  OWN_SOURCE_ID,
  PALACE_FLOOR,
  PALACE_PAY,
  payMethodLabel,
  SOURCES,
} from "./sources";

export type ReportOrder = {
  id: string;
  status: string;
  orderNumber?: number;
  type?: string;
  tableName?: string | null;
  table?: { name: string } | null;
  createdAt?: string | Date;
  settledAt?: string | Date | null;
  discount: number;
  taxAmount: number;
  packagingFee: number;
  total: number;
  payments: Array<{ method: string; amount: number }>;
  items: Array<{
    menuItemId?: string | null;
    source?: string | null;
    name: string;
    variantName?: string | null;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
};

export type DaySummary = {
  totalSales: number;
  orderCount: number;
  cash: number;
  upi: number;
  card: number;
  /** Sama Palace took the money for these bills and owes it to us */
  palaceDue: number;
  discount: number;
  cancelled: number;
  open: number;
};

export type ItemSale = {
  source: string;
  name: string;
  qty: number;
  amount: number;
};

/** One item on one settled bill */
export type SaleLine = {
  /** When the bill was paid, as an ISO string */
  time: string | null;
  orderNumber: number | null;
  /** Table name, or "Takeaway" */
  table: string;
  name: string;
  qty: number;
  price: number;
  amount: number;
};

export type SourceSales = {
  id: string;
  name: string;
  qty: number;
  /** Menu value of the items sold */
  itemSales: number;
  /** This outlet's share of bill discounts */
  discount: number;
  /** itemSales - discount: what the outlet earned (rates include GST) */
  net: number;
  tax: number;
  packaging: number;
  total: number;
  items: ItemSale[];
  /** Every item sold, in the order the bills were paid */
  lines: SaleLine[];
};

/** One settled bill, newest first in the report */
export type SettledBill = {
  id: string;
  time: string | null;
  orderNumber: number | null;
  table: string;
  payMethod: string;
  items: string;
  total: number;
};

/** One bill on a Sama Palace table, settled as owed by Sama Palace */
export type PalaceBill = {
  id: string;
  time: string | null;
  orderNumber: number | null;
  table: string;
  items: string;
  total: number;
  /** Sama Palace's own items on the bill, which they keep */
  palaceItems: number;
  /** What Sama Palace gives us for this bill */
  due: number;
};

const OPEN_STATUSES = ["OPEN", "KOT_SENT", "READY", "BILLED"];

const toPaise = (rupees: number) => Math.round((rupees || 0) * 100);

/** Split an amount in proportion to weights, with no paise lost to rounding. */
function allocate(amount: number, weights: number[]) {
  const sum = weights.reduce((s, w) => s + w, 0);
  if (!sum) return weights.map(() => 0);
  const shares = weights.map((w) => Math.floor((amount * w) / sum));
  const leftover = amount - shares.reduce((s, v) => s + v, 0);
  shares[weights.indexOf(Math.max(...weights))] += leftover;
  return shares;
}

/**
 * @param menuSources menuItemId -> outlet, used for bill lines saved without a
 * tag (older bills, or a phone still running an older APK).
 */
export function buildDayReport(
  orders: ReportOrder[],
  menuSources: Map<string, string>
) {
  const settled = orders.filter((o) => o.status === "SETTLED");
  const summary: DaySummary = {
    totalSales: settled.reduce((s, o) => s + o.total, 0),
    orderCount: settled.length,
    cash: 0,
    upi: 0,
    card: 0,
    palaceDue: 0,
    discount: settled.reduce((s, o) => s + o.discount, 0),
    cancelled: orders.filter((o) => o.status === "CANCELLED").length,
    open: orders.filter((o) => OPEN_STATUSES.includes(o.status)).length,
  };

  // All per-outlet money is accumulated in paise
  const totals = SOURCES.map(() => ({
    qty: 0,
    sales: 0,
    discount: 0,
    tax: 0,
    packaging: 0,
    lines: [] as SaleLine[],
  }));
  const itemSales = new Map<string, ItemSale>();
  const bills: SettledBill[] = [];
  const palaceBills: PalaceBill[] = [];
  const palaceIndex = SOURCES.findIndex((s) => s.id === PALACE_FLOOR);
  let palaceDue = 0;
  let palaceKept = 0;

  for (const order of settled) {
    // Sama Palace took the money, and keeps the part for its own items
    const palacePaid = order.payments.some((p) => p.method === PALACE_PAY);
    for (const p of order.payments) {
      if (p.method === "CASH") summary.cash += p.amount;
      if (p.method === "UPI") summary.upi += p.amount;
      if (p.method === "CARD") summary.card += p.amount;
    }

    const paidAt = order.settledAt || order.createdAt;
    const time = paidAt ? new Date(paidAt).toISOString() : null;
    const table =
      order.type === "TAKEAWAY"
        ? "Takeaway"
        : order.tableName || order.table?.name || "-";

    bills.push({
      id: order.id,
      time,
      orderNumber: order.orderNumber ?? null,
      table,
      payMethod: order.payments.map((p) => payMethodLabel(p.method)).join(" + "),
      items: order.items
        .map(
          (i) =>
            `${i.quantity} × ${i.name}${i.variantName ? ` (${i.variantName})` : ""}`
        )
        .join(", "),
      total: order.total,
    });

    const billSales = SOURCES.map(() => 0);
    for (const item of order.items) {
      const source = getSource(
        item.source || (item.menuItemId && menuSources.get(item.menuItemId))
      );
      const index = SOURCES.indexOf(source);
      const amount = toPaise(item.lineTotal);
      billSales[index] += amount;
      if (palacePaid && index === palaceIndex) continue;
      totals[index].qty += item.quantity;

      const name = item.variantName
        ? `${item.name} (${item.variantName})`
        : item.name;
      totals[index].lines.push({
        time,
        orderNumber: order.orderNumber ?? null,
        table,
        name,
        qty: item.quantity,
        price: item.unitPrice,
        amount: item.lineTotal,
      });

      const key = `${source.id}:${name}`;
      const row = itemSales.get(key) || {
        source: source.id,
        name,
        qty: 0,
        amount: 0,
      };
      row.qty += item.quantity;
      row.amount += amount;
      itemSales.set(key, row);
    }

    const subtotal = billSales.reduce((s, v) => s + v, 0);
    const discounts = allocate(
      Math.min(toPaise(order.discount), subtotal),
      billSales
    );
    const taxes = allocate(
      toPaise(order.taxAmount),
      billSales.map((v, i) => v - discounts[i])
    );
    totals.forEach((t, i) => {
      if (palacePaid && i === palaceIndex) return;
      t.sales += billSales[i];
      t.discount += discounts[i];
      t.tax += taxes[i];
      if (SOURCES[i].id === OWN_SOURCE_ID) {
        t.packaging += toPaise(order.packagingFee);
      }
    });

    if (palacePaid) {
      const kept =
        billSales[palaceIndex] - discounts[palaceIndex] + taxes[palaceIndex];
      const due = Math.max(0, toPaise(order.total) - kept);
      palaceKept += kept;
      palaceDue += due;
      palaceBills.push({
        id: order.id,
        time,
        orderNumber: order.orderNumber ?? null,
        table,
        items: bills[bills.length - 1].items,
        total: order.total,
        palaceItems: kept / 100,
        due: due / 100,
      });
    }
  }

  summary.palaceDue = palaceDue / 100;
  // Sama Palace's own items on its tables were never our sale
  summary.totalSales -= palaceKept / 100;

  const items = [...itemSales.values()]
    .map((i) => ({ ...i, amount: i.amount / 100 }))
    .sort((a, b) => b.amount - a.amount);

  const sources: SourceSales[] = SOURCES.map((s, i) => {
    const t = totals[i];
    const net = t.sales - t.discount;
    return {
      id: s.id,
      name: s.name,
      qty: t.qty,
      itemSales: t.sales / 100,
      discount: t.discount / 100,
      net: net / 100,
      tax: t.tax / 100,
      packaging: t.packaging / 100,
      total: (net + t.tax + t.packaging) / 100,
      items: items.filter((item) => item.source === s.id),
      lines: t.lines.sort(
        (a, b) =>
          (a.time || "").localeCompare(b.time || "") ||
          (a.orderNumber || 0) - (b.orderNumber || 0)
      ),
    };
  });

  bills.sort((a, b) => (b.time || "").localeCompare(a.time || ""));
  palaceBills.sort((a, b) => (a.time || "").localeCompare(b.time || ""));

  return {
    summary,
    sources,
    topItems: items.slice(0, 10),
    bills,
    palace: { due: palaceDue / 100, bills: palaceBills },
  };
}

/** Only what concerns Sama Palace: its items sold and the bills on its tables. */
export function palaceOnlyReport(report: ReturnType<typeof buildDayReport>) {
  const sources = report.sources.filter((s) => s.id === PALACE_FLOOR);
  return {
    summary: {
      totalSales: 0,
      orderCount: report.palace.bills.length,
      cash: 0,
      upi: 0,
      card: 0,
      palaceDue: report.palace.due,
      discount: 0,
      cancelled: 0,
      open: 0,
    } as DaySummary,
    sources,
    topItems: (sources[0]?.items || []).slice(0, 10),
    bills: [] as SettledBill[],
    palace: report.palace,
  };
}
