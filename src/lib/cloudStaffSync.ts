import { prisma } from "./db";
import { ALL_ROLES, hasStaffOutlet, isManagerOutlet } from "./roles";
import type { Role } from "./types";

/**
 * Staff logins are shared through Firebase. This PC keeps a copy in its own
 * database so signing in still works offline. The copy is refreshed from the
 * server side, so a browser can never hand this PC a login of its own.
 */

const API_KEY = process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "";
const PROJECT_ID = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "";
const APP_ID = process.env.NEXT_PUBLIC_FIREBASE_APP_ID || "";
const OUTLET_ID = process.env.NEXT_PUBLIC_OUTLET_ID || "sama-mandi-main";
const OUTLET = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/outlets/${OUTLET_ID}`;
const BASE = `${OUTLET}/staff`;

export const staffCloudEnabled = Boolean(API_KEY && PROJECT_ID && APP_ID && !API_KEY.includes("YOUR_"));

export type SharedStaff = {
  id: string;
  name: string;
  phone: string;
  role: Role;
  /** SAMA_MANDI or SAMA_PALACE for any staff member; empty until the Owner picks one */
  managerOutlet: string;
  active: boolean;
  pinHash: string;
};

export class StaffSyncError extends Error {
  constructor() {
    super("Could not reach Firebase, so nothing was changed. Check the internet and try again");
  }
}

type RestValue = { stringValue?: string; booleanValue?: boolean; integerValue?: string; doubleValue?: number };
type RestDoc = { name: string; fields?: Record<string, RestValue> };

async function call(url: string, init: RequestInit = {}, timeout = 8000) {
  try {
    const res = await fetch(url, {
      ...init,
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(timeout),
    });
    if (!res.ok) throw new Error(String(res.status));
    return (await res.json()) as RestDoc & { documents?: RestDoc[]; nextPageToken?: string };
  } catch {
    throw new StaffSyncError();
  }
}

function fromRest(d: RestDoc): SharedStaff {
  const f = d.fields || {};
  const text = (k: string) => f[k]?.stringValue || "";
  const role = text("role") as Role;
  const outlet = text("managerOutlet");
  return {
    id: decodeURIComponent(d.name.split("/").pop() || ""),
    name: text("name"),
    phone: text("phone"),
    role,
    managerOutlet: hasStaffOutlet(role) && isManagerOutlet(outlet) ? outlet : "",
    active: f.active?.booleanValue !== false,
    pinHash: text("pinHash"),
  };
}

export async function fetchSharedStaff(timeout = 8000) {
  const all: SharedStaff[] = [];
  let token = "";
  do {
    const page = await call(
      `${BASE}?pageSize=300${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`,
      {},
      timeout
    );
    all.push(...(page.documents || []).map(fromRest));
    token = page.nextPageToken || "";
  } while (token);
  return all;
}

export async function saveSharedStaff(staff: SharedStaff) {
  const fields: Record<string, RestValue> = {
    id: { stringValue: staff.id },
    name: { stringValue: staff.name },
    phone: { stringValue: staff.phone },
    role: { stringValue: staff.role },
    managerOutlet: { stringValue: staff.managerOutlet },
    active: { booleanValue: staff.active },
    pinHash: { stringValue: staff.pinHash },
  };
  const mask = Object.keys(fields).map((k) => `updateMask.fieldPaths=${k}`).join("&");
  await call(`${BASE}/${encodeURIComponent(staff.id)}?${mask}`, {
    method: "PATCH",
    body: JSON.stringify({ fields }),
  });
}

export async function deleteSharedStaff(id: string) {
  await call(`${BASE}/${encodeURIComponent(id)}`, { method: "DELETE" });
}

async function mirror(shared: SharedStaff[]) {
  // Without an owner in Firebase the list is not set up yet, so leave this PC alone
  if (!shared.some((s) => s.role === "OWNER" && s.active && s.pinHash)) return;
  const valid = shared.filter((s) => s.id && s.pinHash && ALL_ROLES.includes(s.role));
  // One login per phone number; an active one wins over a disabled one
  const owner = new Map<string, string>();
  for (const s of [...valid].sort((a, b) => Number(a.active) - Number(b.active))) {
    if (s.phone) owner.set(s.phone, s.id);
  }
  const usable = valid.map((s) =>
    s.phone && owner.get(s.phone) !== s.id ? { ...s, phone: "", active: false } : s
  );
  const ids = new Set(shared.map((s) => s.id));
  const local = await prisma.user.findMany();
  const byId = new Map(local.map((u) => [u.id, u]));

  await prisma.$transaction(async (tx) => {
    for (const user of local) {
      // Deleted on another PC. An owner known only here keeps access.
      if (!ids.has(user.id) && user.role !== "OWNER" && user.phone) {
        await tx.user.update({ where: { id: user.id }, data: { active: false, phone: null } });
      }
    }
    const changed = usable.filter((s) => {
      const u = byId.get(s.id);
      return (
        !u ||
        u.name !== (s.name || u.name) ||
        u.phone !== (s.phone || null) ||
        u.role !== s.role ||
        u.managerOutlet !== (s.managerOutlet || null) ||
        u.active !== s.active ||
        u.pin !== s.pinHash
      );
    });
    // Free the numbers first, so two people can swap phones
    const phones = changed.map((s) => s.phone).filter(Boolean);
    if (phones.length) {
      await tx.user.updateMany({
        where: { phone: { in: phones }, id: { notIn: [...ids] } },
        data: { phone: null, active: false },
      });
      await tx.user.updateMany({ where: { phone: { in: phones } }, data: { phone: null } });
    }
    for (const s of changed) {
      const data = {
        name: s.name || byId.get(s.id)?.name || "Staff",
        phone: s.phone || null,
        role: s.role,
        managerOutlet: s.managerOutlet || null,
        active: s.active,
        pin: s.pinHash,
      };
      await tx.user.upsert({ where: { id: s.id }, update: data, create: { id: s.id, ...data } });
    }
  });
}

let running: Promise<SharedStaff[]> | null = null;

/** Refresh this PC's staff list from Firebase. Throws when offline. */
export async function pullSharedStaff(timeout = 8000, fresh = false): Promise<SharedStaff[]> {
  if (fresh && running) await running.catch(() => undefined);
  running ??= fetchSharedStaff(timeout)
    .then(async (shared) => {
      await mirror(shared);
      return shared;
    })
    .finally(() => {
      running = null;
    });
  return running;
}

/** Copy the bill header shared from another PC. Printers stay per PC. */
export async function pullSharedHeader() {
  const f = (await call(`${OUTLET}/meta/outlet`)).fields || {};
  // Only a header saved by an app version that shares it is copied over
  if (!f.headerUpdatedAt) return;
  const values: Record<string, string> = {
    "outlet.name": f.name?.stringValue || "Sama Mandi",
    "outlet.address": f.address?.stringValue || "",
    "outlet.contact": f.contact?.stringValue || "",
  };
  for (const [key, value] of Object.entries(values)) {
    await prisma.setting.upsert({ where: { key }, update: { value }, create: { key, value } });
  }
}
