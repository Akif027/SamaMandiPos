"use client";

import {
  collection,
  doc,
  getDocs,
  runTransaction,
  setDoc,
  serverTimestamp,
  query,
  where,
} from "firebase/firestore";
import { getFirebaseDb, isFirebaseConfigured, OUTLET_ID } from "@/lib/firebase/client";
import type { Role } from "@/lib/types";

export type CloudStaff = {
  id: string;
  name: string;
  phone: string;
  role: Role;
  active: boolean;
  pinHash?: string;
};

export async function syncStaffToCloud(staff: {
  id: string;
  name: string;
  phone: string;
  role: string;
  active: boolean;
  pinHash: string;
}) {
  if (!isFirebaseConfigured() || !staff.phone) return;
  const db = getFirebaseDb();
  if (!db) return;
  await setDoc(
    doc(db, "outlets", OUTLET_ID, "staff", staff.id),
    {
      ...staff,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

/** Remove a login from Firebase so phones stop accepting it. Fails when offline. */
export async function deleteStaffFromCloud(staffId: string) {
  if (!isFirebaseConfigured()) return;
  const db = getFirebaseDb();
  if (!db) return;
  const ref = doc(db, "outlets", OUTLET_ID, "staff", staffId);
  // A transaction needs the server, so this never reports success while offline
  await runTransaction(db, async (tx) => {
    await tx.get(ref);
    tx.delete(ref);
  });
}

export async function syncAllStaffToCloud(
  staffList: Array<{
    id: string;
    name: string;
    phone: string;
    role: string;
    active: boolean;
    pinHash: string;
  }>
) {
  if (!isFirebaseConfigured()) return 0;
  let count = 0;
  for (const staff of staffList) {
    if (!staff.phone || !staff.pinHash) continue;
    await syncStaffToCloud(staff);
    count += 1;
  }
  return count;
}

export async function listCloudStaff(): Promise<CloudStaff[]> {
  if (!isFirebaseConfigured()) return [];
  const db = getFirebaseDb();
  if (!db) return [];
  const snap = await getDocs(
    query(
      collection(db, "outlets", OUTLET_ID, "staff"),
      where("active", "==", true)
    )
  );
  return snap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      name: String(data.name || ""),
      phone: String(data.phone || ""),
      role: data.role as Role,
      active: data.active !== false,
      pinHash: data.pinHash ? String(data.pinHash) : undefined,
    };
  });
}
