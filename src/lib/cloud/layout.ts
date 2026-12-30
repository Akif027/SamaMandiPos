"use client";

import { getDocsFromServer, query, where, type Transaction, type Firestore, type Unsubscribe } from "firebase/firestore";
import { getFirebaseDb, isFirebaseConfigured } from "@/lib/firebase/client";
import { OWN_SOURCE_ID, PALACE_FLOOR } from "@/lib/sources";
import { cloudTransaction, dbOrThrow, newId, oCol, oDoc, rawDocs, watchCollection, type RawDoc } from "./core";
import { loadOpenCloudOrders, OPEN_STATUSES } from "./pos";

/**
 * The floor layout lives only in Firebase. Every change touches just the one
 * area or table being edited, so a PC with an old copy can never wipe tables
 * added on another PC.
 */

export type LayoutTable = {
  id: string;
  name: string;
  capacity: number;
  sortOrder: number;
  active: boolean;
  removedWithArea: boolean;
};
export type LayoutArea = {
  id: string;
  name: string;
  floor: string;
  sortOrder: number;
  active: boolean;
  tables: LayoutTable[];
};

export type LayoutChange =
  | { action: "addArea"; name: string; floor?: string }
  | { action: "updateArea"; id: string; name: string; floor?: string }
  | { action: "deleteArea"; id: string }
  | { action: "restoreArea"; id: string; tableIds: string[] }
  | { action: "addTables"; areaId: string; count: number; prefix: string; capacity: number }
  | { action: "updateTable"; id: string; name: string; capacity: number }
  | { action: "deleteTable"; id: string }
  | { action: "restoreTable"; id: string };

const floorOf = (value: unknown) => (value === PALACE_FLOOR ? PALACE_FLOOR : OWN_SOURCE_ID);
const same = (a: unknown, b: unknown) =>
  String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

function seats(value: unknown) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= 1 && n <= 50 ? n : null;
}

function toTable({ id, data }: RawDoc): LayoutTable {
  return {
    id,
    name: String(data.name || ""),
    capacity: Number(data.capacity || 4),
    sortOrder: Number(data.sortOrder || 0),
    active: data.active !== false,
    removedWithArea: data.removedWithArea === true,
  };
}

const bySort = (a: { sortOrder: number; name: string }, b: { sortOrder: number; name: string }) =>
  a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, undefined, { numeric: true });

/** Every area and table, including removed ones so they can be restored. */
export function subscribeCloudLayout(
  onData: (areas: LayoutArea[]) => void,
  onError?: (err: Error) => void
): Unsubscribe | null {
  if (!isFirebaseConfigured()) return null;
  const db = getFirebaseDb();
  if (!db) return null;
  let areas: RawDoc[] | null = null;
  let tables: RawDoc[] | null = null;
  const emit = () => {
    if (!areas || !tables) return;
    const all = tables;
    onData(
      areas
        .map(({ id, data }) => ({
          id,
          name: String(data.name || ""),
          floor: floorOf(data.floor),
          sortOrder: Number(data.sortOrder || 0),
          active: data.active !== false,
          tables: all.filter((t) => t.data.areaId === id).map(toTable).sort(bySort),
        }))
        .sort(bySort)
    );
  };
  const a = watchCollection(db, "areas", (s) => { areas = rawDocs(s); emit(); }, onError);
  const t = watchCollection(db, "tables", (s) => { tables = rawDocs(s); emit(); }, onError);
  return () => { a(); t(); };
}

async function tablesIn(areaId: string) {
  return rawDocs(
    await getDocsFromServer(query(oCol(dbOrThrow(), "tables"), where("areaId", "==", areaId)))
  );
}

async function readArea(tx: Transaction, db: Firestore, id: string, allowRemoved = false) {
  const data = (await tx.get(oDoc(db, "areas", id))).data();
  if (!data || (!allowRemoved && data.active === false)) {
    throw new Error("This area was already deleted on another PC");
  }
  return data;
}

async function readTable(tx: Transaction, db: Firestore, id: string, allowRemoved = false) {
  const data = (await tx.get(oDoc(db, "tables", id))).data();
  if (!data || (!allowRemoved && data.active === false)) {
    throw new Error("This table was already deleted on another PC");
  }
  return data;
}

/** Ids of bills running on these tables, read inside the transaction. */
async function runningOrders(
  tx: Transaction,
  db: Firestore,
  tables: RawDoc[],
  known: Map<string, string[]>
) {
  const result = new Map<string, string[]>();
  await Promise.all(
    tables.map(async (t) => {
      const ids = new Set(known.get(t.id) || []);
      if (t.data.currentOrderId) ids.add(String(t.data.currentOrderId));
      const snaps = await Promise.all([...ids].map((id) => tx.get(oDoc(db, "orders", id))));
      const open = snaps
        .filter((s) => s.data()?.tableId === t.id && OPEN_STATUSES.includes(String(s.data()?.status)))
        .map((s) => s.id);
      if (open.length) result.set(t.id, open);
    })
  );
  return result;
}

async function knownOpenOrders() {
  const map = new Map<string, string[]>();
  for (const o of await loadOpenCloudOrders()) {
    if (o.tableId) map.set(o.tableId, [...(map.get(o.tableId) || []), o.id]);
  }
  return map;
}

async function readAreaTables(tx: Transaction, db: Firestore, listed: RawDoc[]) {
  const snaps = await Promise.all(listed.map((t) => tx.get(oDoc(db, "tables", t.id))));
  return snaps
    .filter((s) => s.exists())
    .map((s) => ({ id: s.id, data: s.data() as Record<string, unknown> }));
}

function requireName(value: string, what: string) {
  const name = String(value || "").trim();
  if (!name) throw new Error(`${what} name required`);
  return name;
}

/** Apply one layout change. Resolves with the id of a newly added area. */
export async function changeCloudLayout(change: LayoutChange): Promise<string | void> {
  const db = dbOrThrow();

  switch (change.action) {
    case "addArea": {
      const name = requireName(change.name, "Area");
      const floor = floorOf(change.floor);
      const areas = rawDocs(await getDocsFromServer(oCol(db, "areas")));
      if (areas.some((a) => a.data.active !== false && floorOf(a.data.floor) === floor && same(a.data.name, name))) {
        throw new Error(`An area named ${name} already exists`);
      }
      const id = newId(db, "areas");
      const sortOrder = Math.max(0, ...areas.map((a) => Number(a.data.sortOrder || 0))) + 1;
      await cloudTransaction(async (tx) => {
        tx.set(oDoc(db, "areas", id), { name, floor, sortOrder, active: true });
      });
      return id;
    }

    case "updateArea": {
      const name = requireName(change.name, "Area");
      const [listed, known] = await Promise.all([tablesIn(change.id), knownOpenOrders()]);
      await cloudTransaction(async (tx) => {
        const area = await readArea(tx, db, change.id);
        const floor = change.floor ? floorOf(change.floor) : floorOf(area.floor);
        if (floor !== floorOf(area.floor)) {
          // The floor decides who takes the payment for a bill
          const busy = await runningOrders(tx, db, await readAreaTables(tx, db, listed), known);
          if (busy.size) throw new Error("Settle the running bills in this area before moving it");
        }
        tx.update(oDoc(db, "areas", change.id), { name, floor, updatedAt: Date.now() });
      });
      return;
    }

    case "deleteArea": {
      const [listed, known] = await Promise.all([tablesIn(change.id), knownOpenOrders()]);
      await cloudTransaction(async (tx) => {
        await readArea(tx, db, change.id);
        const tables = (await readAreaTables(tx, db, listed)).filter((t) => t.data.active !== false);
        const busy = await runningOrders(tx, db, tables, known);
        const held = tables.find((t) => busy.has(t.id));
        if (held) throw new Error(`Settle the bill on ${held.data.name} before deleting this area`);
        // Kept in Firebase so past bills still show where they were served
        for (const t of tables) {
          tx.update(oDoc(db, "tables", t.id), { active: false, status: "FREE", removedWithArea: true });
        }
        tx.update(oDoc(db, "areas", change.id), { active: false, updatedAt: Date.now() });
      });
      return;
    }

    case "restoreArea": {
      const listed = (await tablesIn(change.id)).filter((t) => change.tableIds.includes(t.id));
      await cloudTransaction(async (tx) => {
        await readArea(tx, db, change.id, true);
        const tables = await readAreaTables(tx, db, listed);
        tx.update(oDoc(db, "areas", change.id), { active: true, updatedAt: Date.now() });
        for (const t of tables) {
          tx.update(oDoc(db, "tables", t.id), { active: true, status: "FREE", removedWithArea: false });
        }
      });
      return;
    }

    case "addTables": {
      const count = Math.min(Math.max(Math.round(Number(change.count)) || 0, 1), 50);
      const prefix = String(change.prefix || "T").trim() || "T";
      const capacity = seats(change.capacity);
      if (!capacity) throw new Error("Seats must be between 1 and 50");
      const listed = await tablesIn(change.areaId);
      const ids = Array.from({ length: count }, () => newId(db, "tables"));
      await cloudTransaction(async (tx) => {
        await readArea(tx, db, change.areaId);
        const existing = await readAreaTables(tx, db, listed);
        const names = existing
          .filter((t) => t.data.active !== false)
          .map((t) => String(t.data.name || "").toLowerCase());
        const taken = new Set(names);
        const start = prefix.toLowerCase();
        // Carry on after the highest number already using this prefix
        let next =
          Math.max(
            0,
            ...names
              .filter((n) => n.startsWith(start) && /^\d+$/.test(n.slice(start.length)))
              .map((n) => Number(n.slice(start.length)))
          ) + 1;
        let sortOrder = Math.max(0, ...existing.map((t) => Number(t.data.sortOrder || 0)));
        for (const id of ids) {
          while (taken.has(`${start}${next}`)) next += 1;
          taken.add(`${start}${next}`);
          tx.set(oDoc(db, "tables", id), {
            name: `${prefix}${next}`,
            capacity,
            areaId: change.areaId,
            sortOrder: ++sortOrder,
            active: true,
            status: "FREE",
            currentOrderId: null,
          });
        }
      });
      return;
    }

    case "updateTable": {
      const name = requireName(change.name, "Table");
      const capacity = seats(change.capacity);
      if (!capacity) throw new Error("Seats must be between 1 and 50");
      const known = await knownOpenOrders();
      const current = (await getDocsFromServer(oCol(db, "tables"))).docs.map((d) => ({
        id: d.id,
        data: d.data() as Record<string, unknown>,
      }));
      await cloudTransaction(async (tx) => {
        const table = await readTable(tx, db, change.id);
        const clash = current.some(
          (t) => t.id !== change.id && t.data.areaId === table.areaId && t.data.active !== false && same(t.data.name, name)
        );
        if (clash) throw new Error(`${name} already exists in this area`);
        const busy = await runningOrders(tx, db, [{ id: change.id, data: table }], known);
        tx.update(oDoc(db, "tables", change.id), { name, capacity });
        // A running bill follows the new name
        for (const orderId of busy.get(change.id) || []) {
          tx.update(oDoc(db, "orders", orderId), { tableName: name });
        }
      });
      return;
    }

    case "deleteTable": {
      const known = await knownOpenOrders();
      await cloudTransaction(async (tx) => {
        const table = await readTable(tx, db, change.id);
        const busy = await runningOrders(tx, db, [{ id: change.id, data: table }], known);
        if (busy.size) throw new Error("Settle this table's bill before deleting it");
        tx.update(oDoc(db, "tables", change.id), { active: false, status: "FREE", removedWithArea: false });
      });
      return;
    }

    case "restoreTable": {
      const all = rawDocs(await getDocsFromServer(oCol(db, "tables")));
      await cloudTransaction(async (tx) => {
        const table = await readTable(tx, db, change.id, true);
        await readArea(tx, db, String(table.areaId));
        const clash = all.some(
          (t) => t.id !== change.id && t.data.areaId === table.areaId && t.data.active !== false && same(t.data.name, table.name)
        );
        if (clash) throw new Error(`${table.name} already exists in this area`);
        tx.update(oDoc(db, "tables", change.id), { active: true, status: "FREE", removedWithArea: false });
      });
      return;
    }
  }
}
