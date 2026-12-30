import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { setSession } from "@/lib/auth";
import { normalizePhone } from "@/lib/roles";
import type { Role } from "@/lib/types";
import { pullSharedStaff, staffCloudEnabled } from "@/lib/cloudStaffSync";

export async function POST(req: Request) {
  const body = await req.json();
  const { userId, phone, pin } = body as {
    userId?: string;
    phone?: string;
    pin?: string;
  };

  if (!pin || String(pin).length < 4) {
    return NextResponse.json({ error: "Enter PIN" }, { status: 400 });
  }

  // Pick up staff added, changed or removed on another PC. Offline, the
  // copy saved on this PC is used.
  if (staffCloudEnabled) await pullSharedStaff(4000).catch(() => undefined);

  let user = null as Awaited<ReturnType<typeof prisma.user.findFirst>>;

  if (phone?.trim()) {
    const normalized = normalizePhone(phone);
    const digits = phone.replace(/\D/g, "");
    user = await prisma.user.findFirst({
      where: {
        active: true,
        OR: [
          { phone: normalized },
          { phone: digits },
          { phone: `+${digits}` },
          ...(digits.length === 10
            ? [{ phone: `+91${digits}` }, { phone: digits }]
            : []),
        ],
      },
    });
  } else if (userId) {
    user = await prisma.user.findFirst({
      where: { id: userId, active: true },
    });
  }

  if (!user) {
    return NextResponse.json(
      { error: "Staff not found. Ask owner to add your phone number." },
      { status: 401 }
    );
  }

  const ok = await bcrypt.compare(String(pin), user.pin);
  if (!ok) {
    return NextResponse.json({ error: "Invalid PIN" }, { status: 401 });
  }

  const role = user.role as Role;
  await setSession({
    id: user.id,
    name: user.name,
    role,
    phone: user.phone,
  });

  return NextResponse.json({
    ok: true,
    user: {
      id: user.id,
      name: user.name,
      role,
      phone: user.phone,
    },
  });
}
