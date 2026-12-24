"use client";

import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from "firebase/firestore";
import { getFirebaseDb, isFirebaseConfigured, OUTLET_ID } from "@/lib/firebase/client";
import { todayBusinessDate } from "@/lib/utils";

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
  settledAt?: string;
  updatedAt?: number;
  cashierName?: string | null;
  payMethod?: string | null;
};

export type CloudTable = {
  id: string;
  name: string;
  capacity: number;
  status: string;
  areaId: string;
  sortOrder: number;
  active: boolean;
  currentOrderId?: string | null;
};

export type CloudArea = {
  id: string;
  name: string;
  sortOrder: number;
  active: boolean;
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
  // outlets/{outletId}/...
  return doc(db, "outlets", OUTLET_ID, ...(parts as [string, ...string[]]));
}

function oCol(db: ReturnType<typeof dbOrThrow>, ...parts: string[]) {
  return collection(db, "outlets", OUTLET_ID, ...(parts as [string, ...string[]]));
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

type MenuUpload = Array<{
  id: string;
  name: string;
  color: string;
  sortOrder: number;
  active?: boolean;
  items: Array<{
    id: string;
    name: string;
    basePrice: number;
    description?: string | null;
    available: boolean;
    archived?: boolean;
    isFavorite: boolean;
    source?: string | null;
    sortOrder?: number;
    variants: Array<{ id: string; name: string; priceDelta: number; active?: boolean }>;
  }>;
}>;

function addMenuToBatch(
  batch: ReturnType<typeof writeBatch>,
  db: ReturnType<typeof dbOrThrow>,
  categories: MenuUpload
) {
  for (const cat of categories) {
    batch.set(
      oDoc(db, "menuCategories", cat.id),
      {
        name: cat.name,
        color: cat.color,
        sortOrder: cat.sortOrder,
        active: cat.active !== false,
      },
      { merge: true }
    );
    for (const item of cat.items) {
      batch.set(
        oDoc(db, "menuItems", item.id),
        {
          name: item.name,
          basePrice: item.basePrice,
          description: item.description || null,
          available: item.available !== false,
          archived: !!item.archived,
          isFavorite: !!item.isFavorite,
          categoryId: cat.id,
          source: item.source || null,
          sortOrder: item.sortOrder || 0,
          variants: item.variants || [],
        },
        { merge: true }
      );
    }
  }
}

/**
 * Make the cloud menu match the PC menu. Cloud items that no longer exist on
 * the PC are archived, so items deleted while offline also leave the POS.
 */
export async function uploadCloudMenu(categories: MenuUpload) {
  const db = dbOrThrow();
  const ids = new Set(categories.flatMap((c) => c.items.map((i) => i.id)));
  if (!ids.size) throw new Error("Menu is empty");

  const [cloudItems, cloudCategories] = await Promise.all([
    getDocs(oCol(db, "menuItems")),
    getDocs(oCol(db, "menuCategories")),
  ]);
  const categoryIds = new Set(categories.map((c) => c.id));
  const batch = writeBatch(db);
  addMenuToBatch(batch, db, categories);
  for (const d of cloudCategories.docs) {
    if (!categoryIds.has(d.id)) batch.set(d.ref, { active: false }, { merge: true });
  }
  for (const d of cloudItems.docs) {
    if (!ids.has(d.id)) {
      batch.set(d.ref, { archived: true, available: false }, { merge: true });
    }
  }
  await batch.commit();
}

export async function bootstrapOutletToFirebase(payload: {
  areas: Array<{
    id: string;
    name: string;
    sortOrder: number;
    active?: boolean;
    tables: Array<{
      id: string;
      name: string;
      capacity: number;
      status: string;
      sortOrder: number;
      active?: boolean;
    }>;
  }>;
  categories: MenuUpload;
  settings?: Record<string, string>;
}) {
  const db = dbOrThrow();
  const batch = writeBatch(db);

  batch.set(
    oDoc(db, "meta", "outlet"),
    {
      name: payload.settings?.["outlet.name"] || "Sama Mandi",
      address: payload.settings?.["outlet.address"] || "",
      contact: payload.settings?.["outlet.contact"] || "",
      updatedAt: serverTimestamp(),
      bootstrappedAt: serverTimestamp(),
    },
    { merge: true }
  );

  for (const area of payload.areas) {
    batch.set(
      oDoc(db, "areas", area.id),
      {
        name: area.name,
        sortOrder: area.sortOrder,
        active: area.active !== false,
      },
      { merge: true }
    );
    for (const table of area.tables) {
      // Status is left alone, so re-uploading never frees a table that is running
      batch.set(
        oDoc(db, "tables", table.id),
        {
          name: table.name,
          capacity: table.capacity,
          areaId: area.id,
          sortOrder: table.sortOrder,
          active: table.active !== false,
        },
        { merge: true }
      );
    }
  }

  addMenuToBatch(batch, db, payload.categories);

  await batch.commit();
  return { ok: true };
}

/** Create or update one item in the cloud menu. */
export async function saveCloudMenuItem(item: CloudMenuItem) {
  await setDoc(
    oDoc(dbOrThrow(), "menuItems", item.id),
    {
      name: item.name,
      basePrice: item.basePrice,
      description: item.description || null,
      available: item.available,
      archived: !!item.archived,
      isFavorite: item.isFavorite,
      categoryId: item.categoryId,
      source: item.source || null,
      variants: item.variants,
    },
    { merge: true }
  );
}

/** Take a deleted item off the POS and phones. */
export async function archiveCloudMenuItem(itemId: string) {
  await setDoc(
    oDoc(dbOrThrow(), "menuItems", itemId),
    { archived: true, available: false },
    { merge: true }
  );
}

/** Every order created today (local time), whatever its status. */
export async function loadCloudDayOrders(): Promise<CloudOrder[]> {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  // createdAt is a UTC ISO string, so string order is time order
  const snap = await getDocs(
    query(
      oCol(dbOrThrow(), "orders"),
      where("createdAt", ">=", start.toISOString())
    )
  );
  return snap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<CloudOrder, "id">),
  }));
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
) {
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

const OPEN_STATUSES = ["OPEN", "KOT_SENT", "READY", "BILLED"];

/** Tables with a bill still running, so the layout editor will not remove them. */
export async function loadBusyTableIds() {
  const snap = await getDocs(oCol(dbOrThrow(), "orders"));
  const ids = new Set<string>();
  for (const d of snap.docs) {
    const order = d.data();
    if (order.tableId && OPEN_STATUSES.includes(order.status)) ids.add(order.tableId);
  }
  return [...ids];
}

/** Takeaways that are sent but not paid yet, oldest first. */
export async function loadOpenTakeaways(): Promise<CloudOrder[]> {
  const snap = await getDocs(oCol(dbOrThrow(), "orders"));
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<CloudOrder, "id">) }))
    .filter((o) => o.type === "TAKEAWAY" && OPEN_STATUSES.includes(o.status))
    .sort((a, b) => (a.orderNumber || 0) - (b.orderNumber || 0));
}

/**
 * Copy the floor layout to Firebase so every phone and PC shows the same tables.
 * Existing tables keep their status, and tables or areas no longer on the PC
 * are hidden rather than deleted.
 */
export async function syncCloudFloor(
  areas: Array<{
    id: string;
    name: string;
    sortOrder?: number;
    tables: Array<{ id: string; name: string; capacity: number; sortOrder?: number }>;
  }>
) {
  const db = dbOrThrow();
  const [cloudAreas, cloudTables] = await Promise.all([
    getDocs(oCol(db, "areas")),
    getDocs(oCol(db, "tables")),
  ]);
  const areaIds = new Set(areas.map((a) => a.id));
  const tableIds = new Set(areas.flatMap((a) => a.tables.map((t) => t.id)));
  const known = new Set(cloudTables.docs.map((d) => d.id));
  const batch = writeBatch(db);

  areas.forEach((area, index) => {
    batch.set(
      oDoc(db, "areas", area.id),
      { name: area.name, sortOrder: area.sortOrder || index + 1, active: true },
      { merge: true }
    );
    area.tables.forEach((table, i) => {
      batch.set(
        oDoc(db, "tables", table.id),
        {
          name: table.name,
          capacity: table.capacity,
          areaId: area.id,
          sortOrder: table.sortOrder || i + 1,
          active: true,
          ...(known.has(table.id) ? {} : { status: "FREE", currentOrderId: null }),
        },
        { merge: true }
      );
    });
  });
  for (const d of cloudAreas.docs) {
    if (!areaIds.has(d.id)) batch.set(d.ref, { active: false }, { merge: true });
  }
  for (const d of cloudTables.docs) {
    if (!tableIds.has(d.id)) batch.set(d.ref, { active: false }, { merge: true });
  }
  await batch.commit();
}

export function subscribeCloudFloor(
  onData: (areas: ReturnType<typeof buildAreas>) => void,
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

  const unsubAreas = onSnapshot(
    oCol(db, "areas"),
    (snap) => {
      areas = snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
      emit();
    },
    (err) => onError?.(err)
  );

  const unsubTables = onSnapshot(
    oCol(db, "tables"),
    (snap) => {
      tables = snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
      emit();
    },
    (err) => onError?.(err)
  );

  // Listen to all orders and filter client-side — avoids silent Firestore `in`
  // query / index failures that can leave the PC floor stuck while phone updates.
  const unsubOrders = onSnapshot(
    oCol(db, "orders"),
    (snap) => {
      const open = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<CloudOrder, "id">) }))
        .filter((o) => OPEN_STATUSES.includes(o.status));
      orders = open;
      onTakeaways?.(
        open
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

export function subscribeKitchenOrders(
  onData: (orders: CloudOrder[]) => void,
  onError?: (err: Error) => void
): Unsubscribe | null {
  if (!isFirebaseConfigured()) return null;
  const db = getFirebaseDb();
  if (!db) return null;

  return onSnapshot(
    oCol(db, "orders"),
    (snap) => {
      const orders = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<CloudOrder, "id">) }))
        .filter((o) => ["KOT_SENT", "READY"].includes(o.status))
        .sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
      onData(orders);
    },
    (err) => onError?.(err)
  );
}

/** Live settled bills — used by desktop to auto-print when phone pays */
export function subscribeSettledOrders(
  onData: (orders: CloudOrder[]) => void,
  onError?: (err: Error) => void
): Unsubscribe | null {
  if (!isFirebaseConfigured()) return null;
  const db = getFirebaseDb();
  if (!db) return null;

  return onSnapshot(
    oCol(db, "orders"),
    (snap) => {
      const orders = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<CloudOrder, "id">) }))
        .filter((o) => o.status === "SETTLED")
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      onData(orders);
    },
    (err) => onError?.(err)
  );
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
  packagingFee?: number,
  newDiscount?: number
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
  const discount = newDiscount ?? (order.discount || 0);
  const { taxAmount, total } = recomputeTotals({
    subtotal,
    discount,
    packagingFee: packaging,
  });

  const updated: CloudOrder = {
    ...order,
    items,
    subtotal,
    discount,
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
  packagingFee?: number,
  newDiscount?: number
) {
  const db = dbOrThrow();
  const ref = oDoc(db, "orders", orderId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error("Order not found");
  const order = { id: snap.id, ...(snap.data() as Omit<CloudOrder, "id">) };
  const subtotal = (order.items || []).reduce((s, i) => s + i.lineTotal, 0);
  const packaging = packagingFee ?? (order.packagingFee || 0);
  const discount = newDiscount ?? (order.discount || 0);
  const { taxAmount, total } = recomputeTotals({
    subtotal,
    discount,
    packagingFee: packaging,
  });
  const updated = {
    ...order,
    subtotal,
    discount,
    taxAmount,
    packagingFee: packaging,
    total,
    status: "SETTLED",
    payMethod,
    settledAt: new Date().toISOString(),
    updatedAt: Date.now(),
  };
  await setDoc(ref, stripUndefined(updated));
  return updated;
}

/**
 * Take a settled bill out of sales on every device. The record stays in
 * Firebase, marked with who deleted it. Fails when offline.
 */
export async function deleteCloudBill(orderId: string, deletedBy: string) {
  const db = dbOrThrow();
  const ref = oDoc(db, "orders", orderId);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (snap.data()?.status !== "SETTLED") {
      throw new Error("This bill is no longer in settled bills");
    }
    tx.update(ref, {
      status: "DELETED",
      deletedBy,
      deletedAt: new Date().toISOString(),
      updatedAt: Date.now(),
    });
  });
}

export async function markCloudItemReady(orderId: string, itemId?: string) {
  const db = dbOrThrow();
  const ref = oDoc(db, "orders", orderId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error("Order not found");
  const order = { id: snap.id, ...(snap.data() as Omit<CloudOrder, "id">) };
  const items = (order.items || []).map((item) =>
    !itemId || item.id === itemId ? { ...item, ready: true } : item
  );
  const allReady = items.every((i) => i.ready);
  const updated = {
    ...order,
    items,
    status: allReady ? "READY" : order.status,
    updatedAt: Date.now(),
  };
  await setDoc(ref, stripUndefined(updated));
  return updated;
}

export async function cloudOutletReady() {
  if (!isFirebaseConfigured()) return false;
  const db = getFirebaseDb();
  if (!db) return false;
  const snap = await getDoc(oDoc(db, "meta", "outlet"));
  return snap.exists();
}

