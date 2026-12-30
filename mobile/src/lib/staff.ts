import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  where,
} from "firebase/firestore";
import bcrypt from "bcryptjs";
import { getFirebaseDb, isFirebaseConfigured, OUTLET_ID } from "./firebase";

export type CloudStaff = {
  id: string;
  name: string;
  phone: string;
  role: string;
  /** SAMA_MANDI or SAMA_PALACE, chosen by the Owner on the PC; empty when not set */
  outlet: string;
  active: boolean;
  pinHash?: string;
};

/** The shared field kept its old name from when only managers had an outlet. */
function staffOutlet(data: { role?: unknown; managerOutlet?: unknown }) {
  return data.role === "OWNER" ? "" : String(data.managerOutlet || "");
}

export function normalizePhone(input: string) {
  const digits = input.replace(/\D/g, "");
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
  if (input.trim().startsWith("+") && digits.length >= 10) return `+${digits}`;
  return digits ? `+${digits}` : "";
}

export async function findCloudStaffByPhone(
  phone: string
): Promise<CloudStaff | null> {
  if (!isFirebaseConfigured()) return null;
  const db = getFirebaseDb();
  if (!db) return null;

  const normalized = normalizePhone(phone);
  const digits = phone.replace(/\D/g, "");
  const candidates = Array.from(
    new Set([normalized, digits, `+${digits}`, phone.trim()].filter(Boolean))
  );

  for (const value of candidates) {
    const snap = await getDocs(
      query(
        collection(db, "outlets", OUTLET_ID, "staff"),
        where("phone", "==", value)
      )
    );
    const match = snap.docs.find((d) => d.data().active !== false);
    if (match) {
      const data = match.data();
      return {
        id: match.id,
        name: String(data.name || ""),
        phone: String(data.phone || ""),
        role: String(data.role || "WAITER"),
        outlet: staffOutlet(data),
        active: data.active !== false,
        pinHash: data.pinHash ? String(data.pinHash) : undefined,
      };
    }
  }
  return null;
}

/** Follows this login live. `null` means it was disabled or deleted on the PC. */
export function subscribeCloudStaff(
  staffId: string,
  onChange: (staff: CloudStaff | null) => void
) {
  const db = getFirebaseDb();
  if (!db) return () => undefined;
  return onSnapshot(
    doc(db, "outlets", OUTLET_ID, "staff", staffId),
    (snap) => {
      // Only the server can say a login is gone
      if (!snap.exists() && snap.metadata.fromCache) return;
      const data = snap.data();
      if (!data || data.active === false) return onChange(null);
      onChange({
        id: snap.id,
        name: String(data.name || ""),
        phone: String(data.phone || ""),
        role: String(data.role || "WAITER"),
        outlet: staffOutlet(data),
        active: true,
      });
    },
    () => undefined
  );
}

export async function loginWithPhonePin(phone: string, pin: string) {
  const staff = await findCloudStaffByPhone(phone);
  if (!staff) {
    throw new Error("No active staff found for this phone");
  }
  if (!staff.pinHash) {
    throw new Error(
      "Staff PIN not synced to Firebase. On PC: Settings → Upload outlet to Firebase"
    );
  }
  const ok = await bcrypt.compare(String(pin), staff.pinHash);
  if (!ok) throw new Error("Wrong PIN");
  return staff;
}
