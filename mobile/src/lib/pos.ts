import {
  collection,
  doc,
  getDoc,
  enableNetwork,
  getDocs,
  getDocsFromServer,
  onSnapshot,
  query,
  runTransaction,
  type QuerySnapshot,
  setDoc,
  where,
  type Unsubscribe,
} from "firebase/firestore";
import { getFirebaseDb, isFirebaseConfigured, OUTLET_ID } from "./firebase";
import { OWN_SOURCE_ID } from "./sources";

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
  kotPrinted?: boolean;
  printKitchen?: boolean;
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
  billPrinted?: boolean;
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
  printKitchen?: boolean;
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
  /** SAMA_MANDI, or SAMA_PALACE for tables inside Sama Palace */
  floor: string;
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
  let catSnap;
  let itemSnap;
  try {
    [catSnap, itemSnap] = await Promise.all([
      getDocsFromServer(oCol(db, "menuCategories")),
      getDocsFromServer(oCol(db, "menuItems")),
    ]);
  } catch {
    [catSnap, itemSnap] = await Promise.all([
      getDocs(oCol(db, "menuCategories")),
      getDocs(oCol(db, "menuItems")),
    ]);
  }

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
        printKitchen: data.printKitchen !== false,
        sortOrder: Number(data.sortOrder || 0),
        variants: (Array.isArray(data.variants) ? data.variants : []).filter(
          (variant) => variant.active !== false
        ),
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
      floor: String(area.data.floor || OWN_SOURCE_ID),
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

function watchCollection(
  db: NonNullable<ReturnType<typeof getFirebaseDb>>,
  name: string,
  onSnap: (snap: QuerySnapshot) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  let stopped = false;
  let unsub: Unsubscribe | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;

  const start = () => {
    if (stopped) return;
    unsub = onSnapshot(
      oCol(db, name),
      { includeMetadataChanges: true },
      (snap) => {
        if (snap.metadata.fromCache && snap.empty) return;
        onSnap(snap);
      },
      (err) => {
        onError?.(err);
        unsub = null;
        if (!stopped) retry = setTimeout(start, 2000);
      }
    );
  };

  const onOnline = () => {
    if (stopped) return;
    if (retry) clearTimeout(retry);
    void enableNetwork(db).catch(() => undefined);
    unsub?.();
    unsub = null;
    start();
  };

  if (typeof window !== "undefined") window.addEventListener("online", onOnline);
  start();

  return () => {
    stopped = true;
    if (retry) clearTimeout(retry);
    unsub?.();
    if (typeof window !== "undefined") window.removeEventListener("online", onOnline);
  };
}

export function subscribeCloudFloor(
  onData: (areas: FloorArea[]) => void,
  onTakeaways?: (orders: CloudOrder[]) => void,
  onError?: (err: Error) => void
): Unsubscribe | null {
  if (!isFirebaseConfigured()) return null;
  const db = getFirebaseDb();
  if (!db) return null;

  let areas: Array<{ id: string; data: Record<string, unknown> }> = [];
  let tables: Array<{ id: string; data: Record<string, unknown> }> = [];
  let orders: CloudOrder[] = [];

  const emit = () => onData(buildAreas(areas, tables, orders));

  const unsubAreas = watchCollection(
    db,
    "areas",
    (snap) => {
      areas = snap.docs.map((d) => ({
        id: d.id,
        data: d.data() as Record<string, unknown>,
      }));
      emit();
    },
    (err) => onError?.(err)
  );

  const unsubTables = watchCollection(
    db,
    "tables",
    (snap) => {
      tables = snap.docs.map((d) => ({
        id: d.id,
        data: d.data() as Record<string, unknown>,
      }));
      emit();
    },
    (err) => onError?.(err)
  );

  const unsubOrders = watchCollection(
    db,
    "orders",
    (snap) => {
      orders = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<CloudOrder, "id">),
        }))
        .filter((o) =>
          ["OPEN", "KOT_SENT", "READY", "BILLED"].includes(o.status)
        );
      onTakeaways?.(
        orders
          .filter((o) => o.type === "TAKEAWAY")
          .sort((a, b) => (a.orderNumber || 0) - (b.orderNumber || 0))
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
    printKitchen?: boolean;
  }>;
  /** Dine-in pay settles without a kitchen ticket. */
  sendKot?: boolean;
}) {
  const db = dbOrThrow();
  if (input.type === "DINE_IN" && input.tableId) {
    const openSnap = await getDocs(
      query(oCol(db, "orders"), where("tableId", "==", input.tableId))
    );
    const taken = openSnap.docs.some((d) => {
      const data = d.data();
      return (
        data.type === "DINE_IN" &&
        ["OPEN", "KOT_SENT", "READY", "BILLED"].includes(String(data.status))
      );
    });
    if (taken) throw new Error("This table already has an open order");
  }
  const orderNumber = await nextCounter("order");
  const tokenNumber =
    input.type === "TAKEAWAY"
      ? await nextCounter(`token-${todayBusinessDate()}`)
      : null;

  const sendKot = input.sendKot !== false;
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
      kotSent: sendKot,
      printKitchen: row.printKitchen !== false,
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
    status: sendKot ? "KOT_SENT" : "OPEN",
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
    printKitchen?: boolean;
  }>,
  packagingFee?: number,
  sendKot = true
) {
  const db = dbOrThrow();
  const ref = oDoc(db, "orders", orderId);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error("Order not found");
    const order = { id: snap.id, ...(snap.data() as Omit<CloudOrder, "id">) };
    if (["SETTLED", "CANCELLED", "DELETED"].includes(order.status)) {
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
        kotSent: sendKot,
        printKitchen: row.printKitchen !== false,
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
      status: sendKot ? "KOT_SENT" : order.status,
      updatedAt: Date.now(),
    };
    tx.set(ref, stripUndefined(updated));
    return { order: updated, added: extras };
  });
}

export async function removeCloudOrderItem(orderId: string, itemId: string) {
  const db = dbOrThrow();
  const ref = oDoc(db, "orders", orderId);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error("Order not found");
    const order = { id: snap.id, ...(snap.data() as Omit<CloudOrder, "id">) };
    if (["SETTLED", "CANCELLED", "DELETED"].includes(order.status)) {
      throw new Error("This bill is already closed");
    }
    const items = (order.items || []).filter((i) => i.id !== itemId);

    if (!items.length) {
      tx.set(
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
    tx.set(ref, stripUndefined(updated));
    return { cleared: false as const, order: updated };
  });
}

const OPEN_STATUSES = ["OPEN", "KOT_SENT", "READY", "BILLED"];

function isOpenDineIn(order: { type?: unknown; status?: unknown }) {
  return order.type === "DINE_IN" && OPEN_STATUSES.includes(String(order.status));
}

/**
 * Move a running order to a free table on the same floor. Items, status and
 * `updatedAt` stay as they are, so the kitchen keeps its place in the queue
 * and no ticket is printed again.
 * Keep in sync with src/lib/cloud/pos.ts.
 */
export async function shiftCloudOrder(
  orderId: string,
  fromTableId: string,
  toTableId: string
) {
  const db = dbOrThrow();
  if (fromTableId === toTableId) throw new Error("Pick a different table");

  const takenMessage = (name: string) => `${name || "That table"} was just taken. Pick another table.`;
  // Transactions cannot run queries, so look for a running order first
  const targetSnap = await getDocsFromServer(
    query(oCol(db, "orders"), where("tableId", "==", toTableId))
  );
  const taken = targetSnap.docs.find((d) => isOpenDineIn(d.data()));
  if (taken) throw new Error(takenMessage(String(taken.data().tableName || "")));

  const ref = oDoc(db, "orders", orderId);
  const toRef = oDoc(db, "tables", toTableId);
  return runTransaction(db, async (tx) => {
    const [snap, fromSnap, toSnap] = await Promise.all([
      tx.get(ref),
      tx.get(oDoc(db, "tables", fromTableId)),
      tx.get(toRef),
    ]);
    if (!snap.exists()) throw new Error("Order not found");
    const order = { id: snap.id, ...(snap.data() as Omit<CloudOrder, "id">) };
    if (!isOpenDineIn(order)) throw new Error("This bill is already closed");
    if (order.tableId !== fromTableId) {
      throw new Error(`This order was already shifted to ${order.tableName || "another table"}`);
    }

    const target = toSnap.data();
    if (!target || target.active === false || !target.areaId) {
      throw new Error("That table is no longer available");
    }
    const targetName = String(target.name || "");
    if (String(target.status || "FREE") !== "FREE") throw new Error(takenMessage(targetName));

    const fromAreaId = String(fromSnap.data()?.areaId || "");
    const [fromArea, toArea] = await Promise.all([
      fromAreaId ? tx.get(oDoc(db, "areas", fromAreaId)) : null,
      tx.get(oDoc(db, "areas", String(target.areaId))),
    ]);
    if (!toArea.exists() || toArea.data().active === false) {
      throw new Error("That table is no longer available");
    }
    const fromFloor = String(fromArea?.data()?.floor || OWN_SOURCE_ID);
    const toFloor = String(toArea.data().floor || OWN_SOURCE_ID);
    if (fromFloor !== toFloor) {
      throw new Error("Orders cannot shift between Sama Mandi and Sama Palace tables");
    }

    // Writing currentOrderId below makes two shifts onto one table collide,
    // and the one that retries sees the other order here
    const claimed = target.currentOrderId ? String(target.currentOrderId) : "";
    if (claimed && claimed !== orderId) {
      const other = (await tx.get(oDoc(db, "orders", claimed))).data();
      if (other && other.tableId === toTableId && isOpenDineIn(other)) {
        throw new Error(takenMessage(targetName));
      }
    }

    tx.update(ref, { tableId: toTableId, tableName: targetName });
    tx.set(toRef, { currentOrderId: orderId }, { merge: true });
    return { ...order, tableId: toTableId, tableName: targetName };
  });
}

export async function settleCloudOrder(
  orderId: string,
  payMethod: string,
  packagingFee?: number,
  billPrinted = false,
  customer?: { name?: string; phone?: string }
) {
  const db = dbOrThrow();
  const ref = oDoc(db, "orders", orderId);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error("Order not found");
    const order = { id: snap.id, ...(snap.data() as Omit<CloudOrder, "id">) };
    if (!["OPEN", "KOT_SENT", "READY", "BILLED"].includes(order.status)) {
      throw new Error("This bill is already settled");
    }
    const subtotal = (order.items || []).reduce((s, i) => s + i.lineTotal, 0);
    const packaging = packagingFee ?? (order.packagingFee || 0);
    const { taxAmount, total } = recomputeTotals({
      subtotal,
      discount: order.discount || 0,
      packagingFee: packaging,
    });
    const updated = {
      ...order,
      customerName: customer?.name?.trim() || order.customerName || null,
      customerPhone: customer?.phone?.trim() || order.customerPhone || null,
      subtotal,
      taxAmount,
      packagingFee: packaging,
      total,
      status: "SETTLED",
      payMethod,
      billPrinted,
      settledAt: new Date().toISOString(),
      updatedAt: Date.now(),
    };
    tx.set(ref, stripUndefined(updated));
    return updated;
  });
}

export async function markCloudKotPrinted(orderId: string, itemIds: string[]) {
  if (!itemIds.length) return;
  const db = dbOrThrow();
  const ref = oDoc(db, "orders", orderId);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return;
    const order = snap.data() as Omit<CloudOrder, "id">;
    const ids = new Set(itemIds);
    const items = (order.items || []).map((item) =>
      ids.has(item.id) ? { ...item, kotPrinted: true } : item
    );
    tx.set(ref, { items, updatedAt: Date.now() }, { merge: true });
  });
}

export async function setCloudBillPrinted(orderId: string, billPrinted: boolean) {
  const db = dbOrThrow();
  await setDoc(
    oDoc(db, "orders", orderId),
    { billPrinted, updatedAt: Date.now() },
    { merge: true }
  );
}
