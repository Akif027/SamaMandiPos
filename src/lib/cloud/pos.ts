"use client";

import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  enableNetwork,
  getDocs,
  getDocsFromServer,
  onSnapshot,
  query,
  type QuerySnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from "firebase/firestore";
import { getFirebaseDb, isFirebaseConfigured, OUTLET_ID } from "@/lib/firebase/client";
import { todayBusinessDate } from "@/lib/utils";
import { OWN_SOURCE_ID } from "@/lib/sources";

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
  /** False keeps the line on the bill and off the kitchen ticket. */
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
  settledAt?: string;
  updatedAt?: number;
  cashierName?: string | null;
  payMethod?: string | null;
  /** Set when the device that settled the bill is printing it itself. */
  billPrinted?: boolean;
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
  floor?: string;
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
    printKitchen?: boolean;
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
          printKitchen: item.printKitchen !== false,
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
    floor?: string;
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
        floor: area.floor || OWN_SOURCE_ID,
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
      printKitchen: item.printKitchen !== false,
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

/** Orders created on one local date, whatever their status. Defaults to today. */
export async function loadCloudDayOrders(
  businessDate = todayBusinessDate()
): Promise<CloudOrder[]> {
  const [year, month, day] = businessDate.split("-").map(Number);
  const start = new Date(year, month - 1, day, 0, 0, 0, 0);
  const end = new Date(year, month - 1, day + 1, 0, 0, 0, 0);
  // createdAt is a UTC ISO string, so string order is time order
  const db = dbOrThrow();
  const [createdSnap, settledSnap, openSnap] = await Promise.all([
    getDocsFromServer(
      query(
        oCol(db, "orders"),
        where("createdAt", ">=", start.toISOString()),
        where("createdAt", "<", end.toISOString())
      )
    ),
    getDocsFromServer(
      query(
        oCol(db, "orders"),
        where("settledAt", ">=", start.toISOString()),
        where("settledAt", "<", end.toISOString())
      )
    ),
    getDocsFromServer(
      query(
        oCol(db, "orders"),
        where("status", "in", ["OPEN", "KOT_SENT", "READY", "BILLED"])
      )
    ),
  ]);
  const byId = new Map<string, CloudOrder>();
  for (const snap of [createdSnap, settledSnap, openSnap]) {
    for (const d of snap.docs) {
      byId.set(d.id, { id: d.id, ...(d.data() as Omit<CloudOrder, "id">) });
    }
  }
  return [...byId.values()];
}

/** Bills settled from the start of `from` to the end of `to` (local dates). */
export async function loadCloudSettledOrders(from: string, to: string): Promise<CloudOrder[]> {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  const start = new Date(fy, fm - 1, fd).toISOString();
  const end = new Date(ty, tm - 1, td + 1).toISOString();
  const snap = await getDocsFromServer(
    query(oCol(dbOrThrow(), "orders"), where("settledAt", ">=", start), where("settledAt", "<", end))
  );
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<CloudOrder, "id">) }))
    .filter((o) => o.status === "SETTLED");
}

export async function loadCloudSettledOrder(orderId: string): Promise<CloudOrder | null> {
  const snap = await getDocFromServer(oDoc(dbOrThrow(), "orders", orderId));
  if (!snap.exists() || snap.data().status !== "SETTLED") return null;
  return { id: snap.id, ...(snap.data() as Omit<CloudOrder, "id">) };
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
    floor?: string;
    tables: Array<{ id: string; name: string; capacity: number; sortOrder?: number }>;
  }>
) {
  const db = dbOrThrow();
  const [cloudAreas, cloudTables, cloudOrders] = await Promise.all([
    getDocs(oCol(db, "areas")),
    getDocs(oCol(db, "tables")),
    getDocs(oCol(db, "orders")),
  ]);
  const busyTableIds = new Set<string>();
  for (const d of cloudOrders.docs) {
    const order = d.data();
    if (order.tableId && OPEN_STATUSES.includes(String(order.status || ""))) {
      busyTableIds.add(String(order.tableId));
    }
  }
  const areaIds = new Set(areas.map((a) => a.id));
  const tableIds = new Set(areas.flatMap((a) => a.tables.map((t) => t.id)));
  const known = new Set(cloudTables.docs.map((d) => d.id));
  const batch = writeBatch(db);

  areas.forEach((area, index) => {
    batch.set(
      oDoc(db, "areas", area.id),
      {
        name: area.name,
        sortOrder: area.sortOrder || index + 1,
        active: true,
        floor: area.floor || OWN_SOURCE_ID,
      },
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
    // A table with an unpaid bill stays on the floor so the order can still be settled.
    if (!tableIds.has(d.id) && !busyTableIds.has(d.id)) {
      batch.set(d.ref, { active: false }, { merge: true });
    }
  }
  await batch.commit();
}

/**
 * Keep a Firestore listener alive across a dropped connection.
 * An empty cache snapshot must not wipe the screen, and a failed listener
 * has to be started again when the internet returns.
 */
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
        // Offline cache can arrive empty and would wipe tables, menu, and bills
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

  const unsubAreas = watchCollection(
    db,
    "areas",
    (snap) => {
      areas = snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
      emit();
    },
    (err) => onError?.(err)
  );

  const unsubTables = watchCollection(
    db,
    "tables",
    (snap) => {
      tables = snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
      emit();
    },
    (err) => onError?.(err)
  );

  // Listen to all orders and filter client-side — avoids silent Firestore `in`
  // query / index failures that can leave the PC floor stuck while phone updates.
  const unsubOrders = watchCollection(
    db,
    "orders",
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
  onData: (orders: CloudOrder[], meta: { fromServer: boolean }) => void,
  onError?: (err: Error) => void
): Unsubscribe | null {
  if (!isFirebaseConfigured()) return null;
  const db = getFirebaseDb();
  if (!db) return null;

  let orders: CloudOrder[] = [];
  let tables = new Map<string, { active: boolean; areaId: string }>();
  let areas = new Map<string, { active: boolean }>();
  let ordersReady = false;
  let tablesReady = false;
  let areasReady = false;
  let fromServer = false;

  const emit = () => {
    if (!ordersReady || !tablesReady || !areasReady) return;
    const live = orders
      .filter((order) => {
        if (!["KOT_SENT", "READY"].includes(order.status)) return false;
        if (order.type !== "DINE_IN") return true;
        if (!order.tableId) return false;
        const table = tables.get(order.tableId);
        if (!table || !table.active) return false;
        const area = areas.get(table.areaId);
        return !area || area.active;
      })
      .sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
    onData(live, { fromServer });
  };

  const unsubOrders = watchCollection(
    db,
    "orders",
    (snap) => {
      orders = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CloudOrder, "id">) }));
      ordersReady = true;
      fromServer = !snap.metadata.fromCache;
      emit();
    },
    (err) => onError?.(err)
  );
  const unsubTables = watchCollection(
    db,
    "tables",
    (snap) => {
      tables = new Map(
        snap.docs.map((d) => [
          d.id,
          {
            active: d.data().active !== false,
            areaId: String(d.data().areaId || ""),
          },
        ])
      );
      tablesReady = true;
      emit();
    },
    (err) => onError?.(err)
  );
  const unsubAreas = watchCollection(
    db,
    "areas",
    (snap) => {
      areas = new Map(
        snap.docs.map((d) => [d.id, { active: d.data().active !== false }])
      );
      areasReady = true;
      emit();
    },
    (err) => onError?.(err)
  );

  return () => {
    unsubOrders();
    unsubTables();
    unsubAreas();
  };
}

/** Live settled bills — used by desktop to auto-print when phone pays */
export function subscribeSettledOrders(
  onData: (orders: CloudOrder[], meta: { fromServer: boolean }) => void,
  onError?: (err: Error) => void
): Unsubscribe | null {
  if (!isFirebaseConfigured()) return null;
  const db = getFirebaseDb();
  if (!db) return null;

  return watchCollection(
    db,
    "orders",
    (snap) => {
      const orders = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<CloudOrder, "id">) }))
        .filter((o) => o.status === "SETTLED")
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      onData(orders, { fromServer: !snap.metadata.fromCache });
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
  newDiscount?: number,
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

function isOpenDineIn(order: { type?: unknown; status?: unknown }) {
  return order.type === "DINE_IN" && OPEN_STATUSES.includes(String(order.status));
}

/**
 * Move a running order to a free table on the same floor. Items, status and
 * `updatedAt` stay as they are, so the kitchen keeps its place in the queue
 * and no ticket is printed again.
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
  newDiscount?: number,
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
    const discount = newDiscount ?? (order.discount || 0);
    const { taxAmount, total } = recomputeTotals({
      subtotal,
      discount,
      packagingFee: packaging,
    });
    const updated = {
      ...order,
      customerName: customer?.name?.trim() || order.customerName || null,
      customerPhone: customer?.phone?.trim() || order.customerPhone || null,
      subtotal,
      discount,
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
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error("Order not found");
    const order = { id: snap.id, ...(snap.data() as Omit<CloudOrder, "id">) };
    if (["SETTLED", "CANCELLED", "DELETED"].includes(order.status)) {
      throw new Error("This bill is already closed");
    }
    const items = (order.items || []).map((item) =>
      !itemId || item.id === itemId ? { ...item, ready: true } : item
    );
    const kitchenItems = items.filter((item) => item.kotSent !== false && item.printKitchen !== false);
    const allReady = (kitchenItems.length ? kitchenItems : items).every((item) => item.ready);
    const updated = {
      ...order,
      items,
      status: allReady ? "READY" : order.status === "READY" ? "KOT_SENT" : order.status,
      updatedAt: Date.now(),
    };
    tx.set(ref, stripUndefined(updated));
    return updated;
  });
}

export async function cloudOutletReady() {
  if (!isFirebaseConfigured()) return false;
  const db = getFirebaseDb();
  if (!db) return false;
  const snap = await getDoc(oDoc(db, "meta", "outlet"));
  return snap.exists();
}

