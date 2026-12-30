import { cookies } from "next/headers";
import { prisma } from "./db";
import type { Role } from "./types";
import { canManage as roleCanManage } from "./roles";

export type SessionUser = {
  id: string;
  name: string;
  role: Role;
  phone?: string | null;
  managerOutlet?: string | null;
};

const COOKIE = "sama_session";

export async function getSession(): Promise<SessionUser | null> {
  const jar = await cookies();
  const raw = jar.get(COOKIE)?.value;
  if (!raw) return null;
  try {
    const data = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as SessionUser;
    const user = await prisma.user.findFirst({
      where: { id: data.id, active: true },
      select: { id: true, name: true, role: true, phone: true, managerOutlet: true },
    });
    if (!user) return null;
    return { ...user, role: user.role as Role };
  } catch {
    return null;
  }
}

export async function setSession(user: SessionUser) {
  const jar = await cookies();
  const value = Buffer.from(JSON.stringify(user)).toString("base64url");
  jar.set(COOKIE, value, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 16,
  });
}

export async function clearSession() {
  const jar = await cookies();
  jar.delete(COOKIE);
}

export function canManage(role: string) {
  return roleCanManage(role);
}
