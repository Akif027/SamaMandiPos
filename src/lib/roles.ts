import type { Role } from "./types";

export const ALL_ROLES: Role[] = ["OWNER", "MANAGER", "WAITER", "CASHIER"];

export function canManage(role: string) {
  return role === "OWNER" || role === "MANAGER";
}

export function canManageStaff(role: string) {
  return role === "OWNER";
}

/** Deleting a paid bill hides money that was taken, so only the Owner can */
export function canDeleteBills(role: string) {
  return role === "OWNER";
}

export function canEditMenu(role: string) {
  return role === "OWNER" || role === "MANAGER";
}

export function canViewInventory(role: string) {
  return role === "OWNER" || role === "MANAGER";
}

/** Full reports: all sales, income, stock and closing the day. */
export function canViewReports(role: string) {
  return role === "OWNER";
}

/** Managers see only the Sama Palace part of the reports. */
export function canViewPalaceReports(role: string) {
  return role === "OWNER" || role === "MANAGER";
}

/** Printing a settled bill again from the tables screen. */
export function canReprintBills(role: string) {
  return role === "OWNER" || role === "MANAGER" || role === "CASHIER";
}

export function canTrackPay(role: string) {
  return role === "OWNER";
}

export function canUseNotes(role: string) {
  return role === "OWNER" || role === "MANAGER";
}

export function canUsePos(role: string) {
  return ALL_ROLES.includes(role as Role);
}

export function canUseKitchen(role: string) {
  return ALL_ROLES.includes(role as Role);
}

export function navForRole(role: string) {
  return [
    { href: "/pos", label: "POS", show: canUsePos(role) },
    { href: "/palace", label: "Sama Palace", show: canUsePos(role) },
    { href: "/menu", label: "Menu", show: canEditMenu(role) },
    { href: "/kitchen", label: "Kitchen", show: canUseKitchen(role) },
    { href: "/inventory", label: "Inventory", show: canViewInventory(role) },
    { href: "/reports", label: "Reports", show: canViewPalaceReports(role) },
    { href: "/salary", label: "Salary", show: canTrackPay(role) },
    { href: "/pending-payment", label: "Pending Payment", show: canTrackPay(role) },
    { href: "/notes", label: "Notes", show: canUseNotes(role) },
    { href: "/settings", label: "Settings", show: canManage(role) },
  ].filter((item) => item.show);
}

export function normalizePhone(input: string) {
  const digits = input.replace(/\D/g, "");
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
  if (input.trim().startsWith("+") && digits.length >= 10) return `+${digits}`;
  return digits ? `+${digits}` : "";
}
