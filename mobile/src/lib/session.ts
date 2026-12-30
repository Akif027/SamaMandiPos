import type { CloudStaff } from "./staff";

const KEY = "sama_mobile_session";

export type MobileSession = {
  id: string;
  name: string;
  phone: string;
  role: string;
  /** Missing on logins saved by an older APK, until the live staff record arrives */
  outlet?: string;
};

export function loadSession(): MobileSession | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    return JSON.parse(raw) as MobileSession;
  } catch {
    return null;
  }
}

export function saveSession(staff: CloudStaff) {
  const session: MobileSession = {
    id: staff.id,
    name: staff.name,
    phone: staff.phone,
    role: staff.role,
    outlet: staff.outlet,
  };
  localStorage.setItem(KEY, JSON.stringify(session));
  return session;
}

export function clearSession() {
  localStorage.removeItem(KEY);
}
