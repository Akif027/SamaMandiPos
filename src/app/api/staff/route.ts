import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { ALL_ROLES, canManageStaff, hasStaffOutlet, isManagerOutlet, normalizePhone } from "@/lib/roles";
import {
  deleteSharedStaff,
  pullSharedStaff,
  saveSharedStaff,
  staffCloudEnabled,
  StaffSyncError,
  type SharedStaff,
} from "@/lib/cloudStaffSync";
import type { Role } from "@/lib/types";

const PUBLIC = { id: true, name: true, phone: true, role: true, managerOutlet: true, active: true } as const;

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

function publicUser(s: SharedStaff) {
  return {
    id: s.id,
    name: s.name,
    phone: s.phone,
    role: s.role,
    managerOutlet: s.managerOutlet || null,
    active: s.active,
  };
}

export async function GET() {
  const session = await getSession();
  if (!session) return fail("Login required", 401);

  let shared: SharedStaff[] | null = null;
  let syncError = "";
  if (staffCloudEnabled) {
    try {
      shared = await pullSharedStaff();
    } catch {
      syncError = "Offline. Showing the staff list saved on this PC";
    }
  }

  const users = await prisma.user.findMany({
    // People deleted on another PC are no longer listed
    where: shared?.length ? { id: { in: [...shared.map((s) => s.id), session.id] } } : {},
    orderBy: [{ active: "desc" }, { name: "asc" }],
    select: { ...PUBLIC, createdAt: true },
  });

  return NextResponse.json({
    users,
    canManageStaff: canManageStaff(session.role),
    syncError,
  });
}

type Body = {
  action: string;
  id?: string;
  name?: string;
  phone?: string;
  role?: Role;
  managerOutlet?: string;
  pin?: string;
  active?: boolean;
};

const PICK_OUTLET = "Choose whether this manager is for Sama Mandi or Sama Palace";

/** Staff keep their outlet when their role changes. The Owner has none. */
function nextOutlet(role: string, picked: string | undefined, current?: string | null) {
  if (!hasStaffOutlet(role)) return "";
  return picked ?? current ?? "";
}

function checkNew({ name, phone, role, pin, managerOutlet }: Body) {
  if (!name?.trim() || !phone?.trim() || !pin || String(pin).length < 4) {
    return "Name, phone and 4+ digit PIN required";
  }
  if (!role || !ALL_ROLES.includes(role)) return "Invalid role";
  if (role === "OWNER") return "Cannot create another Owner here";
  if (role === "MANAGER" && !isManagerOutlet(managerOutlet)) return PICK_OUTLET;
  return "";
}

/** With Firebase, every change is saved there first and then copied here. */
async function changeShared(body: Body) {
  const shared = await pullSharedStaff(8000, true);
  const { action, id, name, phone, role, pin, active, managerOutlet } = body;

  if (action === "seedCloud") {
    // First-time setup only. Logins already in Firebase are never replaced.
    if (shared.length) return NextResponse.json({ count: 0 });
    const users = await prisma.user.findMany({ where: { phone: { not: null } } });
    for (const u of users) {
      await saveSharedStaff({
        id: u.id,
        name: u.name,
        phone: u.phone || "",
        role: u.role as Role,
        managerOutlet: u.managerOutlet || "",
        active: u.active,
        pinHash: u.pin,
      });
    }
    return NextResponse.json({ count: users.length });
  }

  if (action === "create") {
    const problem = checkNew(body);
    if (problem) return fail(problem);
    const normalized = normalizePhone(phone!);
    if (!normalized) return fail("Enter a valid phone number");
    if (shared.some((s) => s.phone && normalizePhone(s.phone) === normalized)) {
      return fail("This phone is already registered");
    }
    const staff: SharedStaff = {
      id: `staff_${randomUUID()}`,
      name: name!.trim(),
      phone: normalized,
      role: role!,
      managerOutlet: nextOutlet(role!, managerOutlet),
      active: true,
      pinHash: await bcrypt.hash(String(pin), 10),
    };
    await saveSharedStaff(staff);
    await pullSharedStaff(8000, true);
    return NextResponse.json({ user: publicUser(staff) });
  }

  if (action !== "update" && action !== "delete") return fail("Unknown action");
  if (!id) return fail("Staff id required");
  const current = shared.find((s) => s.id === id);
  if (!current) return fail("This staff member was already deleted on another PC", 404);

  if (action === "delete") {
    if (current.role === "OWNER") return fail("Owner cannot be deleted");
    await deleteSharedStaff(id);
    await prisma.$transaction([
      prisma.order.updateMany({ where: { cashierId: id }, data: { cashierId: null } }),
      prisma.dayEnd.updateMany({ where: { closedById: id }, data: { closedById: null } }),
      prisma.auditLog.updateMany({ where: { userId: id }, data: { userId: null } }),
      prisma.user.deleteMany({ where: { id } }),
    ]);
    return NextResponse.json({ ok: true });
  }

  if (current.role === "OWNER" && role && role !== "OWNER") return fail("Cannot change Owner role");
  if (role && !ALL_ROLES.includes(role)) return fail("Invalid role");
  const nextPhone = phone != null ? normalizePhone(phone) : current.phone;
  if (phone != null && shared.some((s) => s.id !== id && s.phone && normalizePhone(s.phone) === nextPhone)) {
    return fail("Phone already used by another staff");
  }
  const owner = current.role === "OWNER";
  const nextRole = role != null && !owner ? role : current.role;
  const staff: SharedStaff = {
    ...current,
    name: name != null ? name.trim() : current.name,
    phone: nextPhone,
    role: nextRole,
    managerOutlet: nextOutlet(nextRole, managerOutlet, current.managerOutlet),
    active: active != null && !owner ? !!active : current.active,
    pinHash: pin && String(pin).length >= 4 ? await bcrypt.hash(String(pin), 10) : current.pinHash,
  };
  await saveSharedStaff(staff);
  await pullSharedStaff(8000, true);
  return NextResponse.json({ user: publicUser(staff) });
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session || !canManageStaff(session.role)) {
    return fail("Only Owner can manage staff access", 403);
  }

  const body = (await req.json()) as Body;
  const { action } = body;
  if (body.managerOutlet != null && body.managerOutlet !== "" && !isManagerOutlet(body.managerOutlet)) {
    return fail("Choose Sama Mandi or Sama Palace");
  }

  if (staffCloudEnabled) {
    try {
      return await changeShared(body);
    } catch (error) {
      if (error instanceof StaffSyncError) return fail(error.message, 503);
      throw error;
    }
  }

  if (action === "create") {
    const problem = checkNew(body);
    if (problem) return fail(problem);
    const { name, phone, role, pin } = body;

    const normalized = normalizePhone(phone!);
    const exists = await prisma.user.findFirst({
      where: {
        OR: [{ phone: normalized }, { phone: phone!.replace(/\D/g, "") }],
      },
    });
    if (exists) return fail("This phone is already registered");

    const user = await prisma.user.create({
      data: {
        name: name!.trim(),
        phone: normalized,
        role: role!,
        managerOutlet: nextOutlet(role!, body.managerOutlet) || null,
        pin: await bcrypt.hash(String(pin), 10),
        active: true,
      },
      select: PUBLIC,
    });
    return NextResponse.json({ user });
  }

  if (action === "update") {
    const { id, name, phone, role, pin, active } = body;

    if (!id) return fail("Staff id required");

    const current = await prisma.user.findUnique({ where: { id } });
    if (!current) return fail("Staff not found", 404);
    if (current.role === "OWNER" && role && role !== "OWNER") return fail("Cannot change Owner role");
    if (role && !ALL_ROLES.includes(role)) return fail("Invalid role");

    let nextPhone = current.phone;
    if (phone != null) {
      nextPhone = normalizePhone(phone);
      const clash = await prisma.user.findFirst({
        where: { phone: nextPhone, NOT: { id } },
      });
      if (clash) return fail("Phone already used by another staff");
    }

    const user = await prisma.user.update({
      where: { id },
      data: {
        ...(name != null ? { name: name.trim() } : {}),
        ...(phone != null ? { phone: nextPhone } : {}),
        ...(role != null && current.role !== "OWNER" ? { role } : {}),
        managerOutlet:
          nextOutlet(
            current.role === "OWNER" ? "OWNER" : role ?? current.role,
            body.managerOutlet,
            current.managerOutlet
          ) || null,
        ...(active != null && current.role !== "OWNER" ? { active } : {}),
        ...(pin && String(pin).length >= 4
          ? { pin: await bcrypt.hash(String(pin), 10) }
          : {}),
      },
      select: PUBLIC,
    });
    return NextResponse.json({ user });
  }

  if (action === "delete") {
    const { id } = body;
    const current = id ? await prisma.user.findUnique({ where: { id } }) : null;
    if (!id || !current) return fail("Staff not found", 404);
    if (current.role === "OWNER") return fail("Owner cannot be deleted");

    // Past bills, day-end reports and logs stay; they just lose the staff link
    await prisma.$transaction([
      prisma.order.updateMany({ where: { cashierId: id }, data: { cashierId: null } }),
      prisma.dayEnd.updateMany({ where: { closedById: id }, data: { closedById: null } }),
      prisma.auditLog.updateMany({ where: { userId: id }, data: { userId: null } }),
      prisma.user.delete({ where: { id } }),
    ]);
    return NextResponse.json({ ok: true });
  }

  return fail("Unknown action");
}
