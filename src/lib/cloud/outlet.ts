"use client";

import { onSnapshot, serverTimestamp, type Unsubscribe } from "firebase/firestore";
import { getFirebaseDb, isFirebaseConfigured } from "@/lib/firebase/client";
import { cloudTransaction, oDoc, watchCollection } from "./core";

export type BillHeader = { name: string; address: string; contact: string };

export async function saveCloudHeader(header: BillHeader) {
  await cloudTransaction(async (tx, db) => {
    tx.set(
      oDoc(db, "meta", "outlet"),
      { ...header, headerUpdatedAt: Date.now(), updatedAt: serverTimestamp() },
      { merge: true }
    );
  });
}

/** Calls back when staff logins change on any device. */
export function subscribeStaffChanges(onChange: () => void): Unsubscribe | null {
  if (!isFirebaseConfigured()) return null;
  const db = getFirebaseDb();
  if (!db) return null;
  let last = "";
  return watchCollection(db, "staff", (snap) => {
    const key = snap.docs
      .map((d) => {
        const s = d.data();
        return [d.id, s.name, s.phone, s.role, s.managerOutlet, s.active, s.pinHash].join("|");
      })
      .join(",");
    if (key === last) return;
    last = key;
    onChange();
  });
}

export function subscribeCloudHeader(onChange: (header: BillHeader) => void): Unsubscribe | null {
  if (!isFirebaseConfigured()) return null;
  const db = getFirebaseDb();
  if (!db) return null;
  let last = 0;
  return onSnapshot(
    oDoc(db, "meta", "outlet"),
    (snap) => {
      const d = snap.data();
      const at = Number(d?.headerUpdatedAt || 0);
      if (!d || !at || at === last) return;
      last = at;
      onChange({
        name: String(d.name || "Sama Mandi"),
        address: String(d.address || ""),
        contact: String(d.contact || ""),
      });
    },
    () => undefined
  );
}
