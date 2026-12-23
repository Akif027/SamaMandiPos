import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSession, canManage } from "@/lib/auth";

export async function GET() {
  const areas = await prisma.area.findMany({
    where: { active: true },
    orderBy: { sortOrder: "asc" },
    include: {
      tables: {
        where: { active: true },
        orderBy: { sortOrder: "asc" },
        include: {
          orders: {
            where: { status: { in: ["OPEN", "KOT_SENT", "READY", "BILLED"] }, type: "DINE_IN" },
            orderBy: { createdAt: "desc" },
            take: 1,
            include: { items: true },
          },
        },
      },
    },
  });
  return NextResponse.json({ areas });
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session || !canManage(session.role)) {
    return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  }

  const body = await req.json();
  const { action } = body as { action: string };

  if (action === "addTables") {
    const { areaId, count, prefix, capacity } = body as {
      areaId: string;
      count: number;
      prefix: string;
      capacity: number;
    };
    const area = await prisma.area.findUnique({ where: { id: areaId } });
    if (!area) return NextResponse.json({ error: "Area not found" }, { status: 404 });

    const existing = await prisma.diningTable.count({ where: { areaId } });
    const data = Array.from({ length: Math.min(count, 50) }, (_, i) => ({
      name: `${prefix || "T"}${existing + i + 1}`,
      capacity: capacity || 4,
      sortOrder: existing + i + 1,
      areaId,
    }));
    await prisma.diningTable.createMany({ data });
    return NextResponse.json({ ok: true, added: data.length });
  }

  if (action === "addArea") {
    const { name } = body as { name: string };
    const area = await prisma.area.create({
      data: { name, sortOrder: (await prisma.area.count()) + 1 },
    });
    return NextResponse.json({ area });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
