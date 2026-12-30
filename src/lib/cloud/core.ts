"use client";

import {
  collection,
  doc,
  enableNetwork,
  onSnapshot,
  runTransaction,
  type Firestore,
  type Query,
  type QuerySnapshot,
  type Transaction,
  type Unsubscribe,
} from "firebase/firestore";
import { getFirebaseDb, isFirebaseConfigured, OUTLET_ID } from "@/lib/firebase/client";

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

export function newId(db: Firestore, name: string) {
  return doc(oCol(db, name)).id;
}

export function rawDocs(snap: QuerySnapshot): RawDoc[] {
  return snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
}

/** Turn Firebase connection errors into something staff can act on. */
export function cloudError(error: unknown, fallback = "Could not save. Please try again") {
  const code = (error as { code?: string } | null)?.code || "";
  const message = error instanceof Error ? error.message : "";
  if (
    ["unavailable", "deadline-exceeded", "failed-precondition", "aborted"].includes(code) ||
    /offline|network|unavailable/i.test(message)
  ) {
    return "Could not reach Firebase. Check the internet and try again";
  }
  return message || fallback;
}

/**
 * Every layout, menu and staff change goes through a transaction. Unlike a
 * plain write it fails while offline, so a change is never queued silently
 * and applied hours later over someone else's work.
 */
export function cloudTransaction<T>(run: (tx: Transaction, db: Firestore) => Promise<T>) {
  const db = dbOrThrow();
  return runTransaction(db, (tx) => run(tx, db));
}

/**
 * Keep a Firestore listener alive across a dropped connection.
 * An empty cache snapshot must not wipe the screen, and a failed listener
 * has to be started again when the internet returns.
 */
export function watchCollection(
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

  if (typeof window !== "undefined") window.addEventListener("online", onOnline);
  start();

  return () => {
    stopped = true;
    if (retry) clearTimeout(retry);
    unsub?.();
    if (typeof window !== "undefined") window.removeEventListener("online", onOnline);
  };
}
