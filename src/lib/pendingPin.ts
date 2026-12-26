import { cookies } from "next/headers";
import { prisma } from "./db";

const COOKIE = "sama_pending";
const SETTING = "pendingPayment.pin";
export const DEFAULT_PENDING_PIN = "5246";

export async function pendingPin() {
  const row = await prisma.setting.findUnique({ where: { key: SETTING } });
  const pin = row?.value?.trim();
  return pin || DEFAULT_PENDING_PIN;
}

export async function isPendingUnlocked() {
  const jar = await cookies();
  return jar.get(COOKIE)?.value === "1";
}

export async function setPendingUnlocked() {
  const jar = await cookies();
  jar.set(COOKIE, "1", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 16,
  });
}

export async function clearPendingUnlock() {
  const jar = await cookies();
  jar.delete(COOKIE);
}
