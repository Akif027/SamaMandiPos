import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { ALL_ROLES, canManageStaff, normalizePhone } from "@/lib/roles";
import type { Role } from "@/lib/types";

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Login required" }, { status: 401 });
  }

  const users = await prisma.user.findMany({
    orderBy: [{ active: "desc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      phone: true,
      role: true,
      active: true,
      createdAt: true,
    },
  });

  return NextResponse.json({
    users,
    canManageStaff: canManageStaff(session.role),
  });
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session || !canManageStaff(session.role)) {
    return NextResponse.json(
      { error: "Only Owner can manage staff access" },
      { status: 403 }
    );
  }

  const body = await req.json();
  const { action } = body as { action: string };

  if (action === "create") {
    const { name, phone, role, pin } = body as {
      name: string;
      phone: string;
      role: Role;
      pin: string;
    };

    if (!name?.trim() || !phone?.trim() || !pin || String(pin).length < 4) {
      return NextResponse.json(
        { error: "Name, phone and 4+ digit PIN required" },
        { status: 400 }
      );
    }
    if (!ALL_ROLES.includes(role)) {
      return NextResponse.json({ error: "Invalid role" }, { status: 400 });
    }
    if (role === "OWNER") {
      return NextResponse.json(
        { error: "Cannot create another Owner here" },
        { status: 400 }
      );
    }

    const normalized = normalizePhone(phone);
    const exists = await prisma.user.findFirst({
      where: {
        OR: [{ phone: normalized }, { phone: phone.replace(/\D/g, "") }],
      },
    });
    if (exists) {
      return NextResponse.json(
        { error: "This phone is already registered" },
        { status: 400 }
      );
    }

    const user = await prisma.user.create({
      data: {
        name: name.trim(),
        phone: normalized,
        role,
        pin: await bcrypt.hash(String(pin), 10),
        active: true,
      },
      select: {
        id: true,
        name: true,
        phone: true,
        role: true,
        active: true,
        pin: true,
      },
    });

    return NextResponse.json({
      user: {
        id: user.id,
        name: user.name,
        phone: user.phone,
        role: user.role,
        active: user.active,
      },
      pinHash: user.pin,
    });
  }

  if (action === "exportCloud") {
    const users = await prisma.user.findMany({
      where: { phone: { not: null } },
      select: {
        id: true,
        name: true,
        phone: true,
        role: true,
        active: true,
        pin: true,
      },
    });
    return NextResponse.json({
      staff: users
        .filter((u) => !!u.phone)
        .map((u) => ({
          id: u.id,
          name: u.name,
          phone: u.phone,
          role: u.role,
          active: u.active,
          pinHash: u.pin,
        })),
    });
  }

  if (action === "update") {
    const { id, name, phone, role, pin, active } = body as {
      id: string;
      name?: string;
      phone?: string;
      role?: Role;
      pin?: string;
      active?: boolean;
    };

    if (!id) return NextResponse.json({ error: "Staff id required" }, { status: 400 });

    const current = await prisma.user.findUnique({ where: { id } });
    if (!current) {
      return NextResponse.json({ error: "Staff not found" }, { status: 404 });
    }
    if (current.role === "OWNER" && role && role !== "OWNER") {
      return NextResponse.json({ error: "Cannot change Owner role" }, { status: 400 });
    }
    if (role && !ALL_ROLES.includes(role)) {
      return NextResponse.json({ error: "Invalid role" }, { status: 400 });
    }

    let nextPhone = current.phone;
    if (phone != null) {
      nextPhone = normalizePhone(phone);
      const clash = await prisma.user.findFirst({
        where: {
          phone: nextPhone,
          NOT: { id },
        },
      });
      if (clash) {
        return NextResponse.json(
          { error: "Phone already used by another staff" },
          { status: 400 }
        );
      }
    }

    const user = await prisma.user.update({
      where: { id },
      data: {
        ...(name != null ? { name: name.trim() } : {}),
        ...(phone != null ? { phone: nextPhone } : {}),
        ...(role != null && current.role !== "OWNER" ? { role } : {}),
        ...(active != null && current.role !== "OWNER" ? { active } : {}),
        ...(pin && String(pin).length >= 4
          ? { pin: await bcrypt.hash(String(pin), 10) }
          : {}),
      },
      select: {
        id: true,
        name: true,
        phone: true,
        role: true,
        active: true,
        pin: true,
      },
    });

    return NextResponse.json({
      user: {
        id: user.id,
        name: user.name,
        phone: user.phone,
        role: user.role,
        active: user.active,
      },
      pinHash: user.pin,
    });
  }

  if (action === "delete") {
    const { id } = body as { id: string };
    const current = id ? await prisma.user.findUnique({ where: { id } }) : null;
    if (!current) {
      return NextResponse.json({ error: "Staff not found" }, { status: 404 });
    }
    if (current.role === "OWNER") {
      return NextResponse.json({ error: "Owner cannot be deleted" }, { status: 400 });
    }

    // Past bills, day-end reports and logs stay; they just lose the staff link
    await prisma.$transaction([
      prisma.order.updateMany({ where: { cashierId: id }, data: { cashierId: null } }),
      prisma.dayEnd.updateMany({ where: { closedById: id }, data: { closedById: null } }),
      prisma.auditLog.updateMany({ where: { userId: id }, data: { userId: null } }),
      prisma.user.delete({ where: { id } }),
    ]);
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
