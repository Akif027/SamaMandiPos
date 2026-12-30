/** Bills the tables screen offers for printing again. */
export const RECENT_BILL_HOURS = 12;
export const RECENT_BILL_LIMIT = 15;

export type PrintableBill = {
  id: string;
  orderNumber: number;
  tokenNumber: number | null;
  type: string;
  tableName: string | null;
  customerName: string | null;
  customerPhone: string | null;
  items: Array<{
    name: string;
    variantName: string | null;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
  subtotal: number;
  discount: number;
  taxAmount: number;
  packagingFee: number;
  total: number;
  payMethod: string;
  paidAt: string | null;
};

type StoredOrder = {
  id: string;
  orderNumber: number;
  tokenNumber?: number | null;
  type: string;
  tableName?: string | null;
  table?: { name: string } | null;
  customerName?: string | null;
  customerPhone?: string | null;
  items?: Array<{
    name: string;
    variantName?: string | null;
    quantity: number;
    unitPrice: number;
    lineTotal?: number;
  }>;
  subtotal?: number;
  discount?: number;
  taxAmount?: number;
  packagingFee?: number;
  total: number;
  payMethod?: string | null;
  payments?: Array<{ method: string }>;
  settledAt?: string | Date | null;
  createdAt?: string | Date | null;
};

export function toPrintableBill(o: StoredOrder): PrintableBill {
  const items = (o.items || []).map((i) => ({
    name: i.name,
    variantName: i.variantName || null,
    quantity: i.quantity,
    unitPrice: i.unitPrice,
    lineTotal: i.lineTotal ?? i.unitPrice * i.quantity,
  }));
  const paid = o.settledAt || o.createdAt;
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    tokenNumber: o.tokenNumber ?? null,
    type: o.type,
    tableName: o.tableName || o.table?.name || null,
    customerName: o.customerName || null,
    customerPhone: o.customerPhone || null,
    items,
    subtotal: o.subtotal ?? items.reduce((s, i) => s + i.lineTotal, 0),
    discount: o.discount || 0,
    taxAmount: o.taxAmount || 0,
    packagingFee: o.packagingFee || 0,
    total: o.total,
    payMethod: o.payMethod || o.payments?.map((p) => p.method).join(" + ") || "CASH",
    paidAt: paid ? new Date(paid).toISOString() : null,
  };
}

export function recentSince(now = Date.now()) {
  return new Date(now - RECENT_BILL_HOURS * 60 * 60 * 1000);
}
