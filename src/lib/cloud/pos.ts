"use client";

import {
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  query,
  runTransaction,
  serverTimestamp,
  where,
  writeBatch,
  type Firestore,
  type QuerySnapshot,
  type Unsubscribe,
} from "firebase/firestore";
import { getFirebaseDb, isFirebaseConfigured } from "@/lib/firebase/client";
import { todayBusinessDate } from "@/lib/utils";
import { OWN_SOURCE_ID, PALACE_PAY } from "@/lib/sources";
import { canDeletePalaceBills } from "@/lib/roles";
import { dbOrThrow, oCol, oDoc, rawDocs, watchCollection, type RawDoc } from "./core";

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
  /** Counter chosen on the phone that settled this bill */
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

export const OPEN_STATUSES = ["OPEN", "KOT_SENT", "READY", "BILLED"];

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
export async function loadOpenCloudOrders() {
  const snap = await getDocsFromServer(openOrdersQuery(dbOrThrow()));
  return snap.docs.map(toOrder);
}

export async function getCloudOrder(orderId: string): Promise<CloudOrder | null> {
  const snap = await getDoc(oDoc(dbOrThrow(), "orders", orderId));
  if (!snap.exists()) return null;
  return toOrder(snap);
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
  db: Firestore,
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
          variants: (item.variants || []).map((v) => ({
            id: v.id,
            name: v.name,
            priceDelta: v.priceDelta,
            active: true,
          })),
        },
        { merge: true }
      );
    }
  }
}

/** Fill an empty cloud menu from this PC. A menu already there is never replaced. */
export async function uploadCloudMenu(categories: MenuUpload) {
  const db = dbOrThrow();
  if (!categories.some((c) => c.items.length)) throw new Error("Menu is empty");
  const existing = await getDocsFromServer(oCol(db, "menuItems"));
  if (!existing.empty) {
    throw new Error("Firebase already has a menu. Edit items here and they sync on their own");
  }
  const batch = writeBatch(db);
  addMenuToBatch(batch, db, categories);
  await batch.commit();
}

/**
 * First-time setup only. Each part (tables, menu, bill header) is copied from
 * this PC when Firebase has none of it. Anything already in Firebase is the
 * shared copy every device uses, so an older copy on one PC never replaces it.
 */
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
      sortOrder: number;
      active?: boolean;
    }>;
  }>;
  categories: MenuUpload;
  settings?: Record<string, string>;
}) {
  const db = dbOrThrow();
  const [meta, areas, items] = await Promise.all([
    getDocFromServer(oDoc(db, "meta", "outlet")),
    getDocsFromServer(oCol(db, "areas")),
    getDocsFromServer(oCol(db, "menuItems")),
  ]);
  const batch = writeBatch(db);
  const uploaded: string[] = [];

  if (!meta.exists()) {
    batch.set(oDoc(db, "meta", "outlet"), {
      name: payload.settings?.["outlet.name"] || "Sama Mandi",
      address: payload.settings?.["outlet.address"] || "",
      contact: payload.settings?.["outlet.contact"] || "",
      updatedAt: serverTimestamp(),
      bootstrappedAt: serverTimestamp(),
    });
    uploaded.push("bill header");
  }

  if (areas.empty && payload.areas.length) {
    for (const area of payload.areas) {
      batch.set(oDoc(db, "areas", area.id), {
        name: area.name,
        sortOrder: area.sortOrder,
        active: area.active !== false,
        floor: area.floor || OWN_SOURCE_ID,
      });
      for (const table of area.tables) {
        batch.set(oDoc(db, "tables", table.id), {
          name: table.name,
          capacity: table.capacity,
          areaId: area.id,
          sortOrder: table.sortOrder,
          active: table.active !== false,
          status: "FREE",
          currentOrderId: null,
        });
      }
    }
    uploaded.push("tables");
  }

  if (items.empty && payload.categories.some((c) => c.items.length)) {
    addMenuToBatch(batch, db, payload.categories);
    uploaded.push("menu");
  }

  if (uploaded.length) await batch.commit();
  return { uploaded };
}

/**
 * Orders that belong to one local date. A paid bill counts on the day it was
 * paid, the same as the income report. Running orders count only today.
 */
export async function loadCloudDayOrders(
  businessDate = todayBusinessDate()
): Promise<CloudOrder[]> {
  const [year, month, day] = businessDate.split("-").map(Number);
  const start = new Date(year, month - 1, day, 0, 0, 0, 0).toISOString();
  const end = new Date(year, month - 1, day + 1, 0, 0, 0, 0).toISOString();
  const db = dbOrThrow();
  const isToday = businessDate === todayBusinessDate();
  const [createdSnap, settledSnap, open] = await Promise.all([
    getDocsFromServer(
      query(oCol(db, "orders"), where("createdAt", ">=", start), where("createdAt", "<", end))
    ),
    getDocsFromServer(
      query(oCol(db, "orders"), where("settledAt", ">=", start), where("settledAt", "<", end))
    ),
    isToday ? loadOpenCloudOrders() : Promise.resolve([] as CloudOrder[]),
  ]);
  const byId = new Map<string, CloudOrder>();
  for (const order of [...createdSnap.docs.map(toOrder), ...settledSnap.docs.map(toOrder), ...open]) {
    if (OPEN_STATUSES.includes(order.status)) {
      if (!isToday) continue;
    } else if (order.settledAt && (order.settledAt < start || order.settledAt >= end)) {
      continue;
    }
    byId.set(order.id, order);
  }
  return [...byId.values()];
}

/** Calls back whenever a bill is paid or deleted after this started. */
export function subscribeBillChanges(onChange: () => void): Unsubscribe | null {
  if (!isFirebaseConfigured()) return null;
  const db = getFirebaseDb();
  if (!db) return null;
  let last: string | null = null;
  return watchCollection(db, settledSinceQuery(db, 1), (snap) => {
    const key = snap.docs.map((d) => `${d.id}:${d.data().status}`).join(",");
    if (last !== null && key !== last) onChange();
    last = key;
  });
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
  return snap.docs.map(toOrder).filter((o) => o.status === "SETTLED");
}

export async function loadCloudSettledOrder(orderId: string): Promise<CloudOrder | null> {
  const snap = await getDocFromServer(oDoc(dbOrThrow(), "orders", orderId));
  if (!snap.exists() || snap.data().status !== "SETTLED") return null;
  return toOrder(snap);
}

/** menuItemId -> outlet, including hidden and deleted items on old bills. */
export async function loadCloudMenuSources() {
  const snap = await getDocs(oCol(dbOrThrow(), "menuItems"));
  const sources = new Map<string, string>();
  for (const d of snap.docs) {
    const source = d.data().source;
    if (source) sources.set(d.id, String(source));
  }
  return sources;
}

function buildAreas(areaDocs: RawDoc[], tableDocs: RawDoc[], orders: CloudOrder[]) {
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
  const areas = areaDocs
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
  onData: (areas: ReturnType<typeof buildAreas>, meta: { fromServer: boolean }) => void,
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

/** Kitchen tickets: running orders, and paid takeaways still being cooked. */
export function subscribeKitchenOrders(
  onData: (orders: CloudOrder[], meta: { fromServer: boolean }) => void,
  onError?: (err: Error) => void
): Unsubscribe | null {
  if (!isFirebaseConfigured()) return null;
  const db = getFirebaseDb();
  if (!db) return null;

  return watchLiveOrders(
    db,
    (orders, fromServer) => {
      const live = orders
        .filter(
          (order) =>
            ["KOT_SENT", "READY", "BILLED"].includes(order.status) ||
            (isLivePaidTakeaway(order) && !allKitchenReady(order))
        )
        .sort(byOrderNumber);
      onData(live, { fromServer });
    },
    onError
  );
}

/** Running kitchen orders, for printing their tickets. */
export function subscribeOpenKitchenOrders(
  onData: (orders: CloudOrder[], meta: { fromServer: boolean }) => void
): Unsubscribe | null {
  if (!isFirebaseConfigured()) return null;
  const db = getFirebaseDb();
  if (!db) return null;
  return watchCollection(db, openOrdersQuery(db), (snap) => {
    onData(
      snap.docs.map(toOrder).filter((o) => ["KOT_SENT", "READY", "BILLED"].includes(o.status)),
      { fromServer: !snap.metadata.fromCache }
    );
  });
}

/** Guest bills printed before payment, so the counter PC can print them. */
export function subscribeBilledOrders(
  onData: (orders: CloudOrder[], meta: { fromServer: boolean }) => void
): Unsubscribe | null {
  if (!isFirebaseConfigured()) return null;
  const db = getFirebaseDb();
  if (!db) return null;
  return watchCollection(db, openOrdersQuery(db), (snap) => {
    onData(
      snap.docs.map(toOrder).filter((o) => o.status === "BILLED").sort(byOrderNumber),
      { fromServer: !snap.metadata.fromCache }
    );
  });
}

/** Bills settled in the last day — used by desktop to auto-print when phone pays */
export function subscribeSettledOrders(
  onData: (orders: CloudOrder[], meta: { fromServer: boolean }) => void,
  onError?: (err: Error) => void
): Unsubscribe | null {
  if (!isFirebaseConfigured()) return null;
  const db = getFirebaseDb();
  if (!db) return null;

  return watchCollection(
    db,
    settledSinceQuery(db, 24 * 60),
    (snap) => {
      const orders = snap.docs
        .map(toOrder)
        .filter((o) => o.status === "SETTLED")
        .sort(byOrderNumber);
      onData(orders, { fromServer: !snap.metadata.fromCache });
    },
    (err) => onError?.(err)
  );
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
      // New items change the bill, so a printed guest bill must be printed again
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
  seenItemIds?: string[]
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
      settledAt: new Date().toISOString(),
      updatedAt: Date.now(),
    };
    tx.set(ref, stripUndefined(updated));
    return updated;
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

export async function setCloudBillPrinted(orderId: string, billPrinted: boolean) {
  const db = dbOrThrow();
  await runTransaction(db, async (tx) => {
    const ref = oDoc(db, "orders", orderId);
    const snap = await tx.get(ref);
    if (!snap.exists()) return;
    tx.update(ref, { billPrinted, updatedAt: Date.now() });
  });
}

/**
 * Reserve a bill for this PC's printer. Only one PC can win, so a bill is
 * never printed twice when two PCs are listening.
 */
export async function claimCloudBill(orderId: string) {
  const db = dbOrThrow();
  const ref = oDoc(db, "orders", orderId);
  return runTransaction(db, async (tx) => {
    const bill = (await tx.get(ref)).data();
    if (!bill || bill.billPrinted) return false;
    if (bill.status !== "SETTLED" && bill.status !== "BILLED") return false;
    tx.update(ref, { billPrinted: true });
    return true;
  });
}

/** Reserve kitchen ticket lines for this PC. Resolves with the ones it won. */
export async function claimCloudKot(orderId: string, itemIds: string[]) {
  const db = dbOrThrow();
  const ref = oDoc(db, "orders", orderId);
  const wanted = new Set(itemIds);
  return runTransaction(db, async (tx) => {
    const order = (await tx.get(ref)).data() as CloudOrder | undefined;
    if (!order || order.status === "CANCELLED" || order.status === "DELETED") return [];
    const won: CloudOrderItem[] = [];
    const items = (order.items || []).map((item) => {
      if (!wanted.has(item.id) || item.kotPrinted) return item;
      won.push(item);
      return { ...item, kotPrinted: true };
    });
    // `updatedAt` stays as it is, so the kitchen keeps its order
    if (won.length) tx.update(ref, { items });
    return won;
  });
}

/**
 * Take a settled bill out of sales on every device. The record stays in
 * Firebase, marked with who deleted it. Fails when offline.
 */
export async function deleteCloudBill(
  orderId: string,
  deletedBy: string,
  /** Set when a manager deletes. Their access is checked again here. */
  managerId?: string
) {
  const db = dbOrThrow();
  const ref = oDoc(db, "orders", orderId);
  await runTransaction(db, async (tx) => {
    const [snap, staffSnap] = await Promise.all([
      tx.get(ref),
      managerId ? tx.get(oDoc(db, "staff", managerId)) : null,
    ]);
    const bill = snap.data();
    if (bill?.status !== "SETTLED") {
      throw new Error("This bill is no longer in settled bills");
    }
    if (staffSnap) {
      const staff = staffSnap.data();
      if (!staff || staff.active === false || !canDeletePalaceBills(staff.role, staff.managerOutlet)) {
        throw new Error("Only the Sama Palace manager can delete these bills");
      }
      if (bill.payMethod !== PALACE_PAY) {
        throw new Error("You can only delete bills from Sama Palace tables");
      }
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
    const order = toOrder(snap);
    const paidTakeaway = order.type === "TAKEAWAY" && order.status === "SETTLED";
    if (!paidTakeaway && !OPEN_STATUSES.includes(order.status)) {
      throw new Error("This bill is already closed");
    }
    const items = (order.items || []).map((item) =>
      !itemId || item.id === itemId ? { ...item, ready: true } : item
    );
    if (paidTakeaway) {
      // The bill itself stays settled and untouched
      tx.update(ref, { items });
      return { ...order, items };
    }
    const lines = kitchenLines({ items });
    const allReady = (lines.length ? lines : items).every((item) => item.ready);
    const updated = {
      ...order,
      items,
      status:
        order.status === "BILLED"
          ? "BILLED"
          : allReady
            ? "READY"
            : order.status === "READY"
              ? "KOT_SENT"
              : order.status,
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

export async function cloudOutletReady() {
  if (!isFirebaseConfigured()) return false;
  const db = getFirebaseDb();
  if (!db) return false;
  const snap = await getDoc(oDoc(db, "meta", "outlet"));
  return snap.exists();
}
