"use client";

import {
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type Unsubscribe,
} from "firebase/firestore";
import { getFirebaseDb, isFirebaseConfigured, OUTLET_ID } from "@/lib/firebase/client";

/** Publish a full outlet snapshot so every device refreshes together */
export async function publishLiveSnapshot(payload: {
  areas?: unknown;
  kitchenOrders?: unknown;
  revision?: number;
}) {
  if (!isFirebaseConfigured()) return { ok: false as const, reason: "not-configured" };
  const db = getFirebaseDb();
  if (!db) return { ok: false as const, reason: "no-db" };

  await setDoc(
    doc(db, "outlets", OUTLET_ID, "live", "state"),
    {
      ...payload,
      updatedAt: serverTimestamp(),
      revision: payload.revision ?? Date.now(),
    },
    { merge: true }
  );
  return { ok: true as const };
}

/** Ping so other devices know something changed and should reload local/API data */
export async function bumpLiveRevision(reason = "update") {
  if (!isFirebaseConfigured()) return;
  const db = getFirebaseDb();
  if (!db) return;
  await setDoc(
    doc(db, "outlets", OUTLET_ID, "live", "state"),
    {
      revision: Date.now(),
      reason,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

export function subscribeLiveRevision(
  onChange: (revision: number) => void
): Unsubscribe | null {
  if (!isFirebaseConfigured()) return null;
  const db = getFirebaseDb();
  if (!db) return null;

  return onSnapshot(
    doc(db, "outlets", OUTLET_ID, "live", "state"),
    (snap) => {
      const data = snap.data();
      onChange(Number(data?.revision || Date.now()));
    },
    () => {
      // ignore listener errors (rules / offline)
    }
  );
}

export function subscribeKitchenSignal(
  onChange: () => void
): Unsubscribe | null {
  if (!isFirebaseConfigured()) return null;
  const db = getFirebaseDb();
  if (!db) return null;
  return onSnapshot(
    collection(db, "outlets", OUTLET_ID, "signals"),
    () => onChange(),
    () => undefined
  );
}
