import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  runTransaction,
  setDoc,
  type Unsubscribe,
} from "firebase/firestore";
import { getFirebaseDb, isFirebaseConfigured, OUTLET_ID } from "./firebase";

export type CloudOrderItem = {
  id: string;
  menuItemId?: string | null;
  variantId?: string | null;
  name: string;
  source?: string | null;
  variantName?: string | null;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  notes?: string | null;
  kotSent?: boolean;
  ready?: boolean;
};

export type CloudOrder = {
  id: string;
  orderNumber: number;
  tokenNumber?: number | null;
  type: "DINE_IN" | "TAKEAWAY";
  status: string;
  tableId?: string | null;
  tableName?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  notes?: string | null;
  subtotal: number;
  discount: number;
  taxAmount: number;
  packagingFee: number;
  total: number;
  items: CloudOrderItem[];
  createdAt?: string;
  updatedAt?: number;
  cashierName?: string | null;
  payMethod?: string | null;
};

export type CloudMenuVariant = {
  id: string;
  name: string;
  priceDelta: number;
  active?: boolean;
};

export type CloudMenuItem = {
  id: string;
  name: string;
  basePrice: number;
  description?: string | null;
  available: boolean;
  archived?: boolean;
  isFavorite: boolean;
  categoryId: string;
  source?: string | null;
  sortOrder?: number;
  variants: CloudMenuVariant[];
};

export type CloudCategory = {
  id: string;
  name: string;
  color: string;
  sortOrder: number;
  active: boolean;
  items: CloudMenuItem[];
};

export type FloorArea = {
  id: string;
  name: string;
  tables: Array<{
    id: string;
    name: string;
    capacity: number;
    status: string;
    orders: Array<{
      id: string;
      total: number;
      status: string;
      orderNumber: number;
      tokenNumber?: number | null;
      type: string;
      discount: number;
      customerName?: string | null;
      customerPhone?: string | null;
      items: CloudOrderItem[];
    }>;
  }>;
};

function dbOrThrow() {
  if (!isFirebaseConfigured()) throw new Error("Firebase is not configured");
  const db = getFirebaseDb();
  if (!db) throw new Error("Firebase DB unavailable");
  return db;
}

/** Firestore rejects `undefined` fields — strip them before every write. */
function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((v) => stripUndefined(v)) as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      out[k] = stripUndefined(v);
    }
    return out as T;
  }
  return value;
}

function oDoc(db: ReturnType<typeof dbOrThrow>, ...parts: string[]) {
  return doc(db, "outlets", OUTLET_ID, ...(parts as [string, ...string[]]));
}

function oCol(db: ReturnType<typeof dbOrThrow>, ...parts: string[]) {
  return collection(db, "outlets", OUTLET_ID, ...(parts as [string, ...string[]]));
}

function todayBusinessDate() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Item rates already include GST, so no tax is added on top. */
function recomputeTotals(input: {
  subtotal: number;
  discount: number;
  packagingFee: number;
}) {
  const net = Math.max(0, input.subtotal - input.discount);
  return {
    taxAmount: 0,
    total: Number((net + input.packagingFee).toFixed(2)),
  };
}

async function nextCounter(name: string) {
  const db = dbOrThrow();
  const ref = oDoc(db, "counters", name);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const value = Number(snap.data()?.value || 0) + 1;
    tx.set(ref, { value, updatedAt: Date.now() }, { merge: true });
    return value;
  });
}

export async function cloudOutletReady() {
  if (!isFirebaseConfigured()) return false;
  const db = getFirebaseDb();
  if (!db) return false;
  const snap = await getDoc(oDoc(db, "meta", "outlet"));
  return snap.exists();
}

export async function loadCloudMenu(): Promise<CloudCategory[]> {
  const db = dbOrThrow();
  const [catSnap, itemSnap] = await Promise.all([
    getDocs(oCol(db, "menuCategories")),
    getDocs(oCol(db, "menuItems")),
  ]);

  const items = itemSnap.docs
    .map((d) => {
      const data = d.data();
      return {
        id: d.id,
        name: String(data.name || ""),
        basePrice: Number(data.basePrice || 0),
        description: data.description ?? null,
        available: data.available !== false,
        archived: !!data.archived,
        isFavorite: !!data.isFavorite,
        categoryId: String(data.categoryId || ""),
        source: data.source ? String(data.source) : null,
        sortOrder: Number(data.sortOrder || 0),
        variants: Array.isArray(data.variants) ? data.variants : [],
      } satisfies CloudMenuItem;
    })
    .filter((i) => !i.archived && i.available);

  return catSnap.docs
    .map((d) => {
      const data = d.data();
      return {
        id: d.id,
        name: String(data.name || ""),
        color: String(data.color || "#0F766E"),
        sortOrder: Number(data.sortOrder || 0),
        active: data.active !== false,
        items: items
          .filter((i) => i.categoryId === d.id)
          .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
      } satisfies CloudCategory;
    })
    .filter((c) => c.active)
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

function buildAreas(
  areaDocs: Array<{ id: string; data: Record<string, unknown> }>,
  tableDocs: Array<{ id: string; data: Record<string, unknown> }>,
  orders: CloudOrder[]
): FloorArea[] {
  const openByTable = new Map<string, CloudOrder>();
  for (const order of orders) {
    if (
      order.tableId &&
      ["OPEN", "KOT_SENT", "READY", "BILLED"].includes(order.status) &&
      order.type === "DINE_IN"
    ) {
      const prev = openByTable.get(order.tableId);
      if (!prev || (order.updatedAt || 0) > (prev.updatedAt || 0)) {
        openByTable.set(order.tableId, order);
      }
    }
  }

  return areaDocs
    .filter((a) => a.data.active !== false)
    .sort((a, b) => Number(a.data.sortOrder || 0) - Number(b.data.sortOrder || 0))
    .map((area) => ({
      id: area.id,
      name: String(area.data.name || ""),
      tables: tableDocs
        .filter((t) => t.data.areaId === area.id && t.data.active !== false)
        .sort((a, b) => Number(a.data.sortOrder || 0) - Number(b.data.sortOrder || 0))
        .map((table) => {
          const running = openByTable.get(table.id);
          return {
            id: table.id,
            name: String(table.data.name || ""),
            capacity: Number(table.data.capacity || 4),
            status: running ? "OCCUPIED" : String(table.data.status || "FREE"),
            orders: running
              ? [
                  {
                    id: running.id,
                    total: running.total,
                    status: running.status,
                    orderNumber: running.orderNumber,
                    tokenNumber: running.tokenNumber,
                    type: running.type,
                    discount: running.discount,
                    customerName: running.customerName,
                    customerPhone: running.customerPhone,
                    items: running.items,
                  },
                ]
              : [],
          };
        }),
    }));
}

export function subscribeCloudFloor(
  onData: (areas: FloorArea[]) => void,
  onError?: (err: Error) => void
): Unsubscribe | null {
  if (!isFirebaseConfigured()) return null;
  const db = getFirebaseDb();
  if (!db) return null;

  let areas: Array<{ id: string; data: Record<string, unknown> }> = [];
  let tables: Array<{ id: string; data: Record<string, unknown> }> = [];
  let orders: CloudOrder[] = [];

  const emit = () => onData(buildAreas(areas, tables, orders));

  const unsubAreas = onSnapshot(
    oCol(db, "areas"),
    (snap) => {
      areas = snap.docs.map((d) => ({
        id: d.id,
        data: d.data() as Record<string, unknown>,
      }));
      emit();
    },
    (err) => onError?.(err)
  );

  const unsubTables = onSnapshot(
    oCol(db, "tables"),
    (snap) => {
      tables = snap.docs.map((d) => ({
        id: d.id,
        data: d.data() as Record<string, unknown>,
      }));
      emit();
    },
    (err) => onError?.(err)
  );

  const unsubOrders = onSnapshot(
    oCol(db, "orders"),
    (snap) => {
      orders = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<CloudOrder, "id">),
        }))
        .filter((o) =>
          ["OPEN", "KOT_SENT", "READY", "BILLED"].includes(o.status)
        );
      emit();
    },
    (err) => onError?.(err)
  );

  return () => {
    unsubAreas();
    unsubTables();
    unsubOrders();
  };
}

export async function getCloudOrder(orderId: string): Promise<CloudOrder | null> {
  const db = dbOrThrow();
  const snap = await getDoc(oDoc(db, "orders", orderId));
  if (!snap.exists()) return null;
  return { id: snap.id, ...(snap.data() as Omit<CloudOrder, "id">) };
}

export async function createCloudOrder(input: {
  type: "DINE_IN" | "TAKEAWAY";
  tableId?: string;
  tableName?: string;
  customerName?: string;
  customerPhone?: string;
  notes?: string;
  discount?: number;
  packagingFee?: number;
  cashierName?: string;
  items: Array<{
    menuItemId: string;
    variantId?: string;
    name: string;
    variantName?: string;
    unitPrice: number;
    quantity: number;
    source?: string | null;
  }>;
}) {
  const db = dbOrThrow();
  const orderNumber = await nextCounter("order");
  const tokenNumber =
    input.type === "TAKEAWAY"
      ? await nextCounter(`token-${todayBusinessDate()}`)
      : null;

  const items: CloudOrderItem[] = input.items.map((row, index) => {
    const quantity = Math.max(1, row.quantity || 1);
    return {
      id: `item_${Date.now()}_${index}`,
      menuItemId: row.menuItemId,
      source: row.source || null,
      variantId: row.variantId || null,
      name: row.name,
      variantName: row.variantName || null,
      unitPrice: row.unitPrice,
      quantity,
      lineTotal: Number((row.unitPrice * quantity).toFixed(2)),
      kotSent: true,
      ready: false,
    };
  });

  const subtotal = items.reduce((s, i) => s + i.lineTotal, 0);
  const discount = input.discount || 0;
  const packagingFee = input.type === "TAKEAWAY" ? input.packagingFee ?? 10 : 0;
  const { taxAmount, total } = recomputeTotals({
    subtotal,
    discount,
    packagingFee,
  });

  const id = `ord_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const order: CloudOrder = {
    id,
    orderNumber,
    tokenNumber,
    type: input.type,
    status: "KOT_SENT",
    tableId: input.tableId || null,
    tableName: input.tableName || null,
    customerName: input.customerName || null,
    customerPhone: input.customerPhone || null,
    notes: input.notes || null,
    subtotal,
    discount,
    taxAmount,
    packagingFee,
    total,
    items,
    createdAt: new Date().toISOString(),
    updatedAt: Date.now(),
    cashierName: input.cashierName || null,
  };

  await setDoc(oDoc(db, "orders", id), stripUndefined(order));
  if (input.tableId) {
    await setDoc(
      oDoc(db, "tables", input.tableId),
      stripUndefined({
        status: "OCCUPIED",
        currentOrderId: id,
        name: input.tableName || undefined,
        updatedAt: Date.now(),
      }),
      { merge: true }
    );
  }
  return order;
}

export async function addItemsToCloudOrder(
  orderId: string,
  newItems: Array<{
    menuItemId: string;
    variantId?: string;
    name: string;
    variantName?: string;
    unitPrice: number;
    quantity: number;
    source?: string | null;
  }>,
  packagingFee?: number
) {
  const db = dbOrThrow();
  const ref = oDoc(db, "orders", orderId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error("Order not found");
  const order = { id: snap.id, ...(snap.data() as Omit<CloudOrder, "id">) };
  if (["SETTLED", "CANCELLED"].includes(order.status)) {
    throw new Error("Order not editable");
  }

  const extras: CloudOrderItem[] = newItems.map((row, index) => {
    const quantity = Math.max(1, row.quantity || 1);
    return {
      id: `item_${Date.now()}_${index}`,
      menuItemId: row.menuItemId,
      source: row.source || null,
      variantId: row.variantId || null,
      name: row.name,
      variantName: row.variantName || null,
      unitPrice: row.unitPrice,
      quantity,
      lineTotal: Number((row.unitPrice * quantity).toFixed(2)),
      kotSent: true,
      ready: false,
    };
  });

  const items = [...(order.items || []), ...extras];
  const subtotal = items.reduce((s, i) => s + i.lineTotal, 0);
  const packaging = packagingFee ?? (order.packagingFee || 0);
  const { taxAmount, total } = recomputeTotals({
    subtotal,
    discount: order.discount || 0,
    packagingFee: packaging,
  });

  const updated: CloudOrder = {
    ...order,
    items,
    subtotal,
    taxAmount,
    packagingFee: packaging,
    total,
    status: "KOT_SENT",
    updatedAt: Date.now(),
  };
  await setDoc(ref, stripUndefined(updated));
  return { order: updated, added: extras };
}

export async function removeCloudOrderItem(orderId: string, itemId: string) {
  const db = dbOrThrow();
  const ref = oDoc(db, "orders", orderId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error("Order not found");
  const order = { id: snap.id, ...(snap.data() as Omit<CloudOrder, "id">) };
  const items = (order.items || []).filter((i) => i.id !== itemId);

  if (!items.length) {
    await setDoc(
      ref,
      stripUndefined({
        ...order,
        items: [],
        subtotal: 0,
        taxAmount: 0,
        total: 0,
        status: "CANCELLED",
        updatedAt: Date.now(),
      })
    );
    if (order.tableId) {
      await setDoc(
        oDoc(db, "tables", order.tableId),
        { status: "FREE", currentOrderId: null, updatedAt: Date.now() },
        { merge: true }
      );
    }
    return { cleared: true as const, order: null };
  }

  const subtotal = items.reduce((s, i) => s + i.lineTotal, 0);
  const { taxAmount, total } = recomputeTotals({
    subtotal,
    discount: order.discount || 0,
    packagingFee: order.packagingFee || 0,
  });
  const updated = {
    ...order,
    items,
    subtotal,
    taxAmount,
    total,
    updatedAt: Date.now(),
  };
  await setDoc(ref, stripUndefined(updated));
  return { cleared: false as const, order: updated };
}

export async function settleCloudOrder(
  orderId: string,
  payMethod: string,
  packagingFee?: number
) {
  const db = dbOrThrow();
  const ref = oDoc(db, "orders", orderId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error("Order not found");
  const order = { id: snap.id, ...(snap.data() as Omit<CloudOrder, "id">) };
  const subtotal = (order.items || []).reduce((s, i) => s + i.lineTotal, 0);
  const packaging = packagingFee ?? (order.packagingFee || 0);
  const { taxAmount, total } = recomputeTotals({
    subtotal,
    discount: order.discount || 0,
    packagingFee: packaging,
  });
  const updated = {
    ...order,
    subtotal,
    taxAmount,
    packagingFee: packaging,
    total,
    status: "SETTLED",
    payMethod,
    settledAt: new Date().toISOString(),
    updatedAt: Date.now(),
  };
  await setDoc(ref, stripUndefined(updated));
  if (order.tableId) {
    await setDoc(
      oDoc(db, "tables", order.tableId),
      { status: "FREE", currentOrderId: null, updatedAt: Date.now() },
      { merge: true }
    );
  }
  return updated;
}
