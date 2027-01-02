import {
  collection,
  doc,
  getDoc,
  enableNetwork,
  getDocsFromServer,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  where,
  type Firestore,
  type Query,
  type QuerySnapshot,
  type Unsubscribe,
} from "firebase/firestore";
import { getFirebaseDb, isFirebaseConfigured, OUTLET_ID } from "./firebase";
import { OWN_SOURCE_ID } from "./sources";

// Order handling here mirrors src/lib/cloud/pos.ts. Keep the two in step.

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
  /** Counter PC that should print this line's kitchen ticket */
  kotStation?: string;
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
  /** Floor the table was on when the order started */
  floor?: string | null;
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
  /** Counter chosen on the phone that printed or settled this bill */
  printStation?: string | null;
  /** When a paid takeaway was handed to the customer */
  handedOverAt?: string | null;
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
      packagingFee?: number;
      subtotal?: number;
      taxAmount?: number;
      billPrinted?: boolean;
      customerName?: string | null;
      customerPhone?: string | null;
      createdAt?: string;
      items: CloudOrderItem[];
    }>;
  }>;
};

export type RawDoc = { id: string; data: Record<string, unknown> };

export function dbOrThrow() {
  if (!isFirebaseConfigured()) throw new Error("Firebase is not configured");
  const db = getFirebaseDb();
  if (!db) throw new Error("Firebase DB unavailable");
  return db;
}

export function oDoc(db: Firestore, ...parts: string[]) {
  // outlets/{outletId}/...
  return doc(db, "outlets", OUTLET_ID, ...(parts as [string, ...string[]]));
}

export function oCol(db: Firestore, ...parts: string[]) {
  return collection(db, "outlets", OUTLET_ID, ...(parts as [string, ...string[]]));
}

export function rawDocs(snap: QuerySnapshot): RawDoc[] {
  return snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
}

function todayBusinessDate() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

type NewItem = {
  menuItemId: string;
  variantId?: string;
  name: string;
  variantName?: string;
  unitPrice: number;
  quantity: number;
  source?: string | null;
  kotStation?: string;
  printKitchen?: boolean;
};

const OPEN_STATUSES = ["OPEN", "KOT_SENT", "READY", "BILLED"];

/** A paid takeaway nobody marks done leaves the live list after this long. */
export const PAID_TAKEAWAY_MINUTES = 60;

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

/** Item rates already include GST, so no tax is added on top. */
function recomputeTotals(input: {
  subtotal: number;
  discount: number;
  packagingFee: number;
}) {
  const subtotal = Number(input.subtotal.toFixed(2));
  // A discount can never be more than the items cost
  const discount = Math.min(Math.max(0, input.discount || 0), subtotal);
  const packagingFee = Math.max(0, input.packagingFee || 0);
  return {
    subtotal,
    discount,
    packagingFee,
    taxAmount: 0,
    total: Number((subtotal - discount + packagingFee).toFixed(2)),
  };
}

const sumLines = (items: CloudOrderItem[]) =>
  items.reduce((s, i) => s + (i.lineTotal || 0), 0);

function toOrder(d: { id: string; data: () => unknown }): CloudOrder {
  return { ...(d.data() as Omit<CloudOrder, "id">), id: d.id };
}

function isOpenDineIn(order: { type?: unknown; status?: unknown }) {
  return order.type === "DINE_IN" && OPEN_STATUSES.includes(String(order.status));
}

const kitchenLines = (order: { items?: CloudOrderItem[] }) =>
  (order.items || []).filter((i) => i.kotSent !== false && i.printKitchen !== false);

export function allKitchenReady(order: { items?: CloudOrderItem[] }) {
  const lines = kitchenLines(order);
  return lines.length > 0 && lines.every((i) => i.ready);
}

/**
 * Most takeaways are paid the moment they are ordered, while the food is
 * still cooking. They stay live until handed over or an hour has passed.
 * Worked out from `settledAt`, so takeaways from older app versions show too.
 */
export function isLivePaidTakeaway(order: CloudOrder, now = Date.now()) {
  if (order.type !== "TAKEAWAY" || order.status !== "SETTLED" || order.handedOverAt) {
    return false;
  }
  const paidAt = Date.parse(order.settledAt || "");
  return now - paidAt < PAID_TAKEAWAY_MINUTES * 60_000 && kitchenLines(order).length > 0;
}

function openOrdersQuery(db: Firestore) {
  return query(oCol(db, "orders"), where("status", "in", OPEN_STATUSES));
}

function settledSinceQuery(db: Firestore, minutes: number) {
  // createdAt and settledAt are UTC ISO strings, so string order is time order
  const since = new Date(Date.now() - minutes * 60_000).toISOString();
  return query(oCol(db, "orders"), where("settledAt", ">=", since));
}

/** Orders still running. Fails when offline, so a stale answer is never used. */
async function loadOpenCloudOrders() {
  const snap = await getDocsFromServer(openOrdersQuery(dbOrThrow()));
  return snap.docs.map(toOrder);
}

export async function cloudOutletReady() {
  if (!isFirebaseConfigured()) return false;
  const db = getFirebaseDb();
  if (!db) return false;
  const snap = await getDoc(oDoc(db, "meta", "outlet"));
  return snap.exists();
}

function buildMenu(catDocs: RawDoc[], itemDocs: RawDoc[]): CloudCategory[] {
  const items = itemDocs
    .map(({ id, data }) => ({
      id,
      name: String(data.name || ""),
      basePrice: Number(data.basePrice || 0),
      description: data.description ? String(data.description) : null,
      available: data.available !== false,
      archived: !!data.archived,
      isFavorite: !!data.isFavorite,
      categoryId: String(data.categoryId || ""),
      source: data.source ? String(data.source) : null,
      printKitchen: data.printKitchen !== false,
      sortOrder: Number(data.sortOrder || 0),
      variants: ((Array.isArray(data.variants) ? data.variants : []) as CloudMenuVariant[]).filter(
        (variant) => variant.active !== false
      ),
    }))
    .filter((i) => !i.archived && i.available);

  return catDocs
    .map(({ id, data }) => ({
      id,
      name: String(data.name || ""),
      color: String(data.color || "#0F766E"),
      sortOrder: Number(data.sortOrder || 0),
      active: data.active !== false,
      items: items
        .filter((i) => i.categoryId === id)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    }))
    .filter((c) => c.active)
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

/**
 * Keep a Firestore listener alive across a dropped connection.
 * An empty cache snapshot must not wipe the screen, and a failed listener
 * has to be started again when the internet returns.
 */
function watchCollection(
  db: Firestore,
  source: string | Query,
  onSnap: (snap: QuerySnapshot) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  let stopped = false;
  let unsub: Unsubscribe | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;

  const start = () => {
    if (stopped) return;
    unsub = onSnapshot(
      typeof source === "string" ? oCol(db, source) : source,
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

  // Android can freeze the connection while the app is in the background
  let hiddenAt = 0;
  const onVisible = () => {
    if (document.visibilityState === "hidden") hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > 30_000) onOnline();
  };

  if (typeof window !== "undefined") {
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
  }
  start();

  return () => {
    stopped = true;
    if (retry) clearTimeout(retry);
    unsub?.();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    }
  };
}

export function subscribeCloudMenu(
  onData: (categories: CloudCategory[]) => void,
  onError?: (err: Error) => void
): Unsubscribe | null {
  if (!isFirebaseConfigured()) return null;
  const db = getFirebaseDb();
  if (!db) return null;
  let cats: RawDoc[] | null = null;
  let items: RawDoc[] | null = null;
  const emit = () => {
    if (cats && items) onData(buildMenu(cats, items));
  };
  const c = watchCollection(db, "menuCategories", (s) => { cats = rawDocs(s); emit(); }, onError);
  const i = watchCollection(db, "menuItems", (s) => { items = rawDocs(s); emit(); }, onError);
  return () => { c(); i(); };
}

/** Bill header saved on the PC, once a PC has shared it. */
export function subscribeCloudHeader(
  onChange: (header: { name: string; address: string; contact: string }) => void
): Unsubscribe | null {
  const db = getFirebaseDb();
  if (!db) return null;
  return onSnapshot(
    oDoc(db, "meta", "outlet"),
    (snap) => {
      const d = snap.data();
      if (!d?.headerUpdatedAt) return;
      onChange({
        name: String(d.name || "Sama Mandi"),
        address: String(d.address || ""),
        contact: String(d.contact || ""),
      });
    },
    () => undefined
  );
}

function buildAreas(areaDocs: RawDoc[], tableDocs: RawDoc[], orders: CloudOrder[]): FloorArea[] {
  const openByTable = new Map<string, CloudOrder>();
  const orphans: CloudOrder[] = [];
  const tableById = new Map(tableDocs.map((t) => [t.id, t]));
  const areaById = new Map(areaDocs.map((a) => [a.id, a]));
  const busyAreas = new Set<string>();

  for (const order of orders) {
    if (!isOpenDineIn(order)) continue;
    const table = order.tableId ? tableById.get(order.tableId) : undefined;
    const areaId = String(table?.data.areaId || "");
    if (!table || !areaById.has(areaId)) {
      orphans.push(order);
      continue;
    }
    busyAreas.add(areaId);
    const prev = openByTable.get(table.id);
    // The oldest bill holds the table, so the tile does not flip between two
    if (!prev || (order.orderNumber || 0) < (prev.orderNumber || 0)) {
      openByTable.set(table.id, order);
    }
  }

  const tile = (id: string, name: string, capacity: number, running?: CloudOrder) => ({
    id,
    name,
    capacity,
    // Only a running bill makes a table busy. A leftover status is ignored.
    status: running ? "OCCUPIED" : "FREE",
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
            packagingFee: running.packagingFee,
            subtotal: running.subtotal,
            taxAmount: running.taxAmount,
            billPrinted: running.billPrinted,
            customerName: running.customerName,
            customerPhone: running.customerPhone,
            createdAt: running.createdAt,
            items: running.items || [],
          },
        ]
      : [],
  });
  const bySort = (a: RawDoc, b: RawDoc) =>
    Number(a.data.sortOrder || 0) - Number(b.data.sortOrder || 0) ||
    String(a.data.name || "").localeCompare(String(b.data.name || ""));

  // A table taken off the floor stays visible until its bill is settled
  const areas: FloorArea[] = areaDocs
    .filter((a) => a.data.active !== false || busyAreas.has(a.id))
    .sort(bySort)
    .map((area) => ({
      id: area.id,
      name: String(area.data.name || ""),
      floor: String(area.data.floor || OWN_SOURCE_ID),
      tables: tableDocs
        .filter(
          (t) =>
            t.data.areaId === area.id &&
            (openByTable.has(t.id) || (area.data.active !== false && t.data.active !== false))
        )
        .sort(bySort)
        .map((table) =>
          tile(
            table.id,
            String(table.data.name || ""),
            Number(table.data.capacity || 4),
            openByTable.get(table.id)
          )
        ),
    }));

  for (const floor of new Set(orphans.map((o) => o.floor || OWN_SOURCE_ID))) {
    areas.push({
      id: `other-${floor}`,
      name: "Removed tables",
      floor,
      tables: orphans
        .filter((o) => (o.floor || OWN_SOURCE_ID) === floor)
        .map((o) => tile(o.tableId || o.id, o.tableName || "Table", 0, o)),
    });
  }
  return areas;
}

const byOrderNumber = (a: CloudOrder, b: CloudOrder) =>
  (a.orderNumber || 0) - (b.orderNumber || 0);

/**
 * Running orders plus bills paid recently. Reading only these keeps the app
 * fast and inside Firebase's free daily limit as history grows.
 */
function watchLiveOrders(
  db: Firestore,
  onSnap: (orders: CloudOrder[], fromServer: boolean) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  let open: QuerySnapshot | null = null;
  let paid: QuerySnapshot | null = null;
  const emit = () => {
    if (!open || !paid) return;
    const byId = new Map<string, CloudOrder>();
    // The two listeners update separately. A paid bill wins over its open copy.
    for (const d of [...open.docs, ...paid.docs]) byId.set(d.id, toOrder(d));
    onSnap([...byId.values()], !open.metadata.fromCache && !paid.metadata.fromCache);
  };
  const unsubOpen = watchCollection(db, openOrdersQuery(db), (s) => { open = s; emit(); }, onError);
  const unsubPaid = watchCollection(
    db,
    settledSinceQuery(db, PAID_TAKEAWAY_MINUTES),
    (s) => { paid = s; emit(); },
    onError
  );
  // Paid takeaways age out even when nothing else changes
  const timer = setInterval(emit, 60_000);
  return () => {
    clearInterval(timer);
    unsubOpen();
    unsubPaid();
  };
}

export function subscribeCloudFloor(
  onData: (areas: FloorArea[], meta: { fromServer: boolean }) => void,
  onTakeaways?: (orders: CloudOrder[]) => void,
  onError?: (err: Error) => void,
  onPaidTakeaways?: (orders: CloudOrder[]) => void
): Unsubscribe | null {
  if (!isFirebaseConfigured()) return null;
  const db = getFirebaseDb();
  if (!db) return null;

  let areas: RawDoc[] | null = null;
  let tables: RawDoc[] | null = null;
  let orders: CloudOrder[] | null = null;
  let fromServer = false;

  // Wait for all three, so running tables never flash as free
  const emit = () => {
    if (areas && tables && orders) onData(buildAreas(areas, tables, orders), { fromServer });
  };

  const unsubAreas = watchCollection(db, "areas", (snap) => { areas = rawDocs(snap); emit(); }, onError);
  const unsubTables = watchCollection(db, "tables", (snap) => { tables = rawDocs(snap); emit(); }, onError);
  const unsubOrders = watchLiveOrders(
    db,
    (live, server) => {
      orders = live.filter((o) => OPEN_STATUSES.includes(o.status));
      fromServer = server;
      onTakeaways?.(orders.filter((o) => o.type === "TAKEAWAY").sort(byOrderNumber));
      onPaidTakeaways?.(live.filter((o) => isLivePaidTakeaway(o)).sort(byOrderNumber));
      emit();
    },
    onError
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

function toLines(rows: NewItem[], sendKot: boolean): CloudOrderItem[] {
  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  return rows.map((row, index) => {
    const quantity = Math.max(1, row.quantity || 1);
    return {
      id: `item_${stamp}_${index}`,
      menuItemId: row.menuItemId,
      source: row.source || null,
      variantId: row.variantId || null,
      name: row.name,
      variantName: row.variantName || null,
      unitPrice: row.unitPrice,
      quantity,
      lineTotal: Number((row.unitPrice * quantity).toFixed(2)),
      kotSent: sendKot,
      ...(sendKot && row.kotStation ? { kotStation: row.kotStation } : {}),
      printKitchen: row.printKitchen !== false,
      ready: false,
    };
  });
}

/**
 * Start an order. The number, the order and the claim on its table are saved
 * together, so two devices can never open two bills on one table.
 */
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
  items: NewItem[];
  /** Dine-in pay settles without a kitchen ticket. */
  sendKot?: boolean;
}) {
  const db = dbOrThrow();
  const tableId = input.type === "DINE_IN" ? input.tableId || "" : "";
  if (input.type === "DINE_IN" && !tableId) throw new Error("Select a table");
  if (tableId) {
    // Older app versions open bills without claiming the table
    const open = await loadOpenCloudOrders();
    if (open.some((o) => o.tableId === tableId && isOpenDineIn(o))) {
      throw new Error("This table already has an open order");
    }
  }

  const sendKot = input.sendKot !== false;
  const items = toLines(input.items, sendKot);
  const id = `ord_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const orderCounter = oDoc(db, "counters", "order");
  const tokenCounter =
    input.type === "TAKEAWAY" ? oDoc(db, "counters", `token-${todayBusinessDate()}`) : null;
  const tableRef = tableId ? oDoc(db, "tables", tableId) : null;

  return runTransaction(db, async (tx) => {
    const [counterSnap, tokenSnap, tableSnap] = await Promise.all([
      tx.get(orderCounter),
      tokenCounter ? tx.get(tokenCounter) : null,
      tableRef ? tx.get(tableRef) : null,
    ]);

    let tableName = input.tableName || null;
    let floor: string | null = null;
    if (tableSnap) {
      const table = tableSnap.data();
      if (!table || table.active === false || !table.areaId) {
        throw new Error("This table was removed from the layout");
      }
      const claimed = table.currentOrderId ? String(table.currentOrderId) : "";
      const [areaSnap, claimedSnap] = await Promise.all([
        tx.get(oDoc(db, "areas", String(table.areaId))),
        claimed ? tx.get(oDoc(db, "orders", claimed)) : null,
      ]);
      const area = areaSnap.data();
      if (!area || area.active === false) throw new Error("This table was removed from the layout");
      const other = claimedSnap?.data();
      if (other && other.tableId === tableId && isOpenDineIn(other)) {
        throw new Error("This table already has an open order");
      }
      tableName = String(table.name || tableName || "");
      floor = String(area.floor || OWN_SOURCE_ID);
    }

    const orderNumber = Number(counterSnap.data()?.value || 0) + 1;
    const tokenNumber = tokenSnap ? Number(tokenSnap.data()?.value || 0) + 1 : null;
    const order: CloudOrder = {
      id,
      orderNumber,
      tokenNumber,
      type: input.type,
      status: sendKot ? "KOT_SENT" : "OPEN",
      tableId: tableId || null,
      tableName,
      floor,
      customerName: input.customerName || null,
      customerPhone: input.customerPhone || null,
      notes: input.notes || null,
      ...recomputeTotals({
        subtotal: sumLines(items),
        discount: input.discount || 0,
        packagingFee: input.type === "TAKEAWAY" ? input.packagingFee ?? 10 : 0,
      }),
      items,
      createdAt: new Date().toISOString(),
      updatedAt: Date.now(),
      cashierName: input.cashierName || null,
    };

    tx.set(orderCounter, { value: orderNumber, updatedAt: Date.now() }, { merge: true });
    if (tokenCounter) {
      tx.set(tokenCounter, { value: tokenNumber, updatedAt: Date.now() }, { merge: true });
    }
    if (tableRef) tx.update(tableRef, { currentOrderId: id, status: "FREE" });
    tx.set(oDoc(db, "orders", id), stripUndefined(order));
    return order;
  });
}

export async function addItemsToCloudOrder(
  orderId: string,
  newItems: NewItem[],
  packagingFee?: number,
  newDiscount?: number,
  sendKot = true,
  customer?: { name?: string; phone?: string }
) {
  const db = dbOrThrow();
  const ref = oDoc(db, "orders", orderId);
  const extras = toLines(newItems, sendKot);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error("Order not found");
    const order = toOrder(snap);
    if (!OPEN_STATUSES.includes(order.status)) {
      throw new Error("This bill is already closed");
    }

    const items = [...(order.items || []), ...extras];
    const updated: CloudOrder = {
      ...order,
      customerName: customer?.name?.trim() || order.customerName || null,
      customerPhone: customer?.phone?.trim() || order.customerPhone || null,
      items,
      ...recomputeTotals({
        subtotal: sumLines(items),
        discount: newDiscount ?? (order.discount || 0),
        packagingFee: packagingFee ?? (order.packagingFee || 0),
      }),
      status: sendKot ? "KOT_SENT" : order.status,
      billPrinted: false,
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
    const order = toOrder(snap);
    if (!OPEN_STATUSES.includes(order.status)) {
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
          discount: 0,
          taxAmount: 0,
          total: 0,
          status: "CANCELLED",
          cancelledAt: new Date().toISOString(),
          updatedAt: Date.now(),
        })
      );
      return { cleared: true as const, order: null };
    }

    const updated = {
      ...order,
      items,
      ...recomputeTotals({
        subtotal: sumLines(items),
        discount: order.discount || 0,
        packagingFee: order.packagingFee || 0,
      }),
      // Removing the last item still cooking leaves the order ready
      status:
        order.status === "BILLED"
          ? allKitchenReady({ items })
            ? "READY"
            : "KOT_SENT"
          : order.status === "KOT_SENT" && allKitchenReady({ items })
            ? "READY"
            : order.status,
      billPrinted: false,
      updatedAt: Date.now(),
    };
    tx.set(ref, stripUndefined(updated));
    return { cleared: false as const, order: updated };
  });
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
  const taken = (await loadOpenCloudOrders()).find(
    (o) => o.tableId === toTableId && isOpenDineIn(o)
  );
  if (taken) throw new Error(takenMessage(String(taken.tableName || "")));

  const ref = oDoc(db, "orders", orderId);
  const fromRef = oDoc(db, "tables", fromTableId);
  const toRef = oDoc(db, "tables", toTableId);
  return runTransaction(db, async (tx) => {
    const [snap, fromSnap, toSnap] = await Promise.all([
      tx.get(ref),
      tx.get(fromRef),
      tx.get(toRef),
    ]);
    if (!snap.exists()) throw new Error("Order not found");
    const order = toOrder(snap);
    if (!isOpenDineIn(order)) throw new Error("This bill is already closed");
    if (order.tableId !== fromTableId) {
      throw new Error(`This order was already shifted to ${order.tableName || "another table"}`);
    }

    const target = toSnap.data();
    if (!target || target.active === false || !target.areaId) {
      throw new Error("That table is no longer available");
    }
    const targetName = String(target.name || "");

    const fromAreaId = String(fromSnap.data()?.areaId || "");
    const [fromArea, toArea] = await Promise.all([
      fromAreaId ? tx.get(oDoc(db, "areas", fromAreaId)) : null,
      tx.get(oDoc(db, "areas", String(target.areaId))),
    ]);
    if (!toArea.exists() || toArea.data().active === false) {
      throw new Error("That table is no longer available");
    }
    const fromFloor = String(fromArea?.data()?.floor || order.floor || OWN_SOURCE_ID);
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
    tx.update(toRef, { currentOrderId: orderId, status: "FREE" });
    if (fromSnap.data()?.currentOrderId === orderId) {
      tx.update(fromRef, { currentOrderId: null, status: "FREE" });
    }
    return { ...order, tableId: toTableId, tableName: targetName };
  });
}

export async function settleCloudOrder(
  orderId: string,
  payMethod: string,
  packagingFee?: number,
  newDiscount?: number,
  billPrinted = false,
  customer?: { name?: string; phone?: string },
  /** Lines the cashier saw. If another device changed them, nothing is settled. */
  seenItemIds?: string[],
  /** Counter PC that should print this bill */
  printStation?: string
) {
  const db = dbOrThrow();
  const ref = oDoc(db, "orders", orderId);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error("Order not found");
    const order = toOrder(snap);
    if (!OPEN_STATUSES.includes(order.status)) {
      throw new Error("This bill is already settled");
    }
    const items = order.items || [];
    if (seenItemIds) {
      const seen = new Set(seenItemIds);
      if (items.length !== seen.size || items.some((i) => !seen.has(i.id))) {
        throw new Error("This bill was just changed on another device. Check the total and pay again");
      }
    }
    const updated = {
      ...order,
      customerName: customer?.name?.trim() || order.customerName || null,
      customerPhone: customer?.phone?.trim() || order.customerPhone || null,
      ...recomputeTotals({
        subtotal: sumLines(items),
        discount: newDiscount ?? (order.discount || 0),
        packagingFee: packagingFee ?? (order.packagingFee || 0),
      }),
      status: "SETTLED",
      payMethod,
      billPrinted: billPrinted || !!order.billPrinted,
      printStation: printStation || undefined,
      settledAt: new Date().toISOString(),
      updatedAt: Date.now(),
    };
    tx.set(ref, stripUndefined(updated));
    return updated;
  });
}

/** Take a paid takeaway off the live list on every device. */
export async function handOverCloudTakeaway(orderId: string) {
  const db = dbOrThrow();
  const ref = oDoc(db, "orders", orderId);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error("Order not found");
    tx.update(ref, { handedOverAt: new Date().toISOString() });
  });
}

/** Print the guest bill without taking payment. The table stays open until Settle. */
export async function markCloudOrderBilled(
  orderId: string,
  opts: {
    discount?: number;
    packagingFee?: number;
    billPrinted?: boolean;
    printStation?: string;
    customer?: { name?: string; phone?: string };
    seenItemIds?: string[];
  } = {}
) {
  const db = dbOrThrow();
  const ref = oDoc(db, "orders", orderId);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error("Order not found");
    const order = toOrder(snap);
    if (!OPEN_STATUSES.includes(order.status)) {
      throw new Error("This bill is already settled");
    }
    const items = order.items || [];
    if (opts.seenItemIds) {
      const seen = new Set(opts.seenItemIds);
      if (items.length !== seen.size || items.some((i) => !seen.has(i.id))) {
        throw new Error("This bill was just changed on another device. Check the total and print again");
      }
    }
    const updated = {
      ...order,
      customerName: opts.customer?.name?.trim() || order.customerName || null,
      customerPhone: opts.customer?.phone?.trim() || order.customerPhone || null,
      ...recomputeTotals({
        subtotal: sumLines(items),
        discount: opts.discount ?? (order.discount || 0),
        packagingFee: opts.packagingFee ?? (order.packagingFee || 0),
      }),
      status: "BILLED",
      billPrinted: !!opts.billPrinted,
      printStation: opts.printStation || order.printStation || undefined,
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
