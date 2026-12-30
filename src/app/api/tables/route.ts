import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSession, canManage } from "@/lib/auth";
import { OWN_SOURCE_ID, PALACE_FLOOR } from "@/lib/sources";

const OPEN = ["OPEN", "KOT_SENT", "READY", "BILLED"];

export async function GET(req: Request) {
  // Settings asks for every table, including ones taken off the floor
  const all = new URL(req.url).searchParams.get("all") === "1";
  const areas = await prisma.area.findMany({
    where: all ? {} : { active: true },
    orderBy: { sortOrder: "asc" },
    include: {
      tables: {
        where: all ? {} : { active: true },
        orderBy: { sortOrder: "asc" },
        include: {
          orders: {
            where: { status: { in: OPEN }, type: "DINE_IN" },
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

function fail(error: string, status = 400) {
  return NextResponse.json({ error }, { status });
}

function floorOf(value: unknown) {
  return value === PALACE_FLOOR ? PALACE_FLOOR : OWN_SOURCE_ID;
}

function seats(value: unknown) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= 1 && n <= 50 ? n : null;
}

/** With Firebase, bills live there, so the PC also sends which tables have one running. */
function busyTables(body: { busyTableIds?: unknown }) {
  return new Set(
    Array.isArray(body.busyTableIds) ? body.busyTableIds.map(String) : []
  );
}

async function hasOpenOrder(tableId: string) {
  const open = await prisma.order.count({
    where: { tableId, status: { in: OPEN } },
  });
  return open > 0;
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session || !canManage(session.role)) return fail("Not allowed", 403);

  const body = await req.json();
  const { action } = body as { action: string };

  if (action === "addArea") {
    const name = String(body.name || "").trim();
    if (!name) return fail("Area name required");
    const area = await prisma.area.create({
      data: {
        name,
        floor: floorOf(body.floor),
        sortOrder: (await prisma.area.count()) + 1,
      },
    });
    return NextResponse.json({ area });
  }

  if (action === "updateArea") {
    const name = String(body.name || "").trim();
    if (!body.id || !name) return fail("Area name required");
    const area = await prisma.area.update({
      where: { id: body.id },
      data: { name, ...(body.floor ? { floor: floorOf(body.floor) } : {}) },
    });
    return NextResponse.json({ area });
  }

  if (action === "deleteArea") {
    const tables = await prisma.diningTable.findMany({
      where: { areaId: body.id, active: true },
    });
    const busy = busyTables(body);
    for (const table of tables) {
      if (busy.has(table.id) || (await hasOpenOrder(table.id))) {
        return fail(`Settle the bill on ${table.name} before deleting this area`);
      }
    }
    // Tables stay in the database so past bills still show where they were served
    await prisma.$transaction([
      prisma.diningTable.updateMany({
        where: { areaId: body.id },
        data: { active: false, status: "FREE" },
      }),
      prisma.area.update({ where: { id: body.id }, data: { active: false } }),
    ]);
    return NextResponse.json({ ok: true });
  }

  if (action === "addTables") {
    const areaId = String(body.areaId || "");
    const count = Math.min(Math.max(Math.round(Number(body.count)) || 0, 1), 50);
    const prefix = String(body.prefix || "T").trim() || "T";
    const capacity = seats(body.capacity) ?? 4;
    const area = await prisma.area.findUnique({ where: { id: areaId } });
    if (!area) return fail("Area not found", 404);

    const existing = await prisma.diningTable.findMany({
      where: { areaId },
      select: { name: true, sortOrder: true },
    });
    const taken = new Set(existing.map((t) => t.name.toLowerCase()));
    let sortOrder = Math.max(0, ...existing.map((t) => t.sortOrder));
    // Names skip any that are taken, so deleted tables never cause repeats
    let next = existing.length + 1;
    const created = [];
    for (let i = 0; i < count; i++) {
      while (taken.has(`${prefix}${next}`.toLowerCase())) next += 1;
      const name = `${prefix}${next}`;
      taken.add(name.toLowerCase());
      created.push(
        await prisma.diningTable.create({
          data: { name, capacity, sortOrder: ++sortOrder, areaId },
        })
      );
    }
    return NextResponse.json({ ok: true, added: created.length, tables: created });
  }

  if (action === "updateTable") {
    const name = String(body.name || "").trim();
    const capacity = seats(body.capacity);
    if (!body.id || !name) return fail("Table name required");
    if (!capacity) return fail("Seats must be between 1 and 50");
    const current = await prisma.diningTable.findUnique({ where: { id: body.id } });
    if (!current) return fail("Table not found", 404);
    const clash = await prisma.diningTable.findFirst({
      where: {
        areaId: current.areaId,
        active: true,
        name,
        NOT: { id: current.id },
      },
    });
    if (clash) return fail(`${name} already exists in this area`);
    const table = await prisma.diningTable.update({
      where: { id: current.id },
      data: { name, capacity },
    });
    return NextResponse.json({ table });
  }

  if (action === "deleteTable") {
    if (!body.id) return fail("Table id required");
    if (busyTables(body).has(body.id) || (await hasOpenOrder(body.id))) {
      return fail("Settle this table's bill before deleting it");
    }
    const table = await prisma.diningTable.update({
      where: { id: body.id },
      data: { active: false, status: "FREE" },
    });
    return NextResponse.json({ table });
  }

  return fail("Unknown action");
}
