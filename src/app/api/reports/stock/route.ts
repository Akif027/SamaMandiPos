import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { canViewInventory } from "@/lib/roles";
import { fromDateKey, isDateKey, toDateKey } from "@/lib/dates";
import { loadStockLedger } from "@/lib/inventory";
import { roundQty, stockKind } from "@/lib/stockLedger";

export async function GET(req: Request) {
  const session = await getSession();
  if (!session || !canViewInventory(session.role)) {
    return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  }
  const params = new URL(req.url).searchParams;
  const from = params.get("from");
  const to = params.get("to");
  if (!isDateKey(from) || !isDateKey(to) || from > to) {
    return NextResponse.json({ error: "Choose a valid date range" }, { status: 400 });
  }

  const [{ rows }, moves] = await Promise.all([
    loadStockLedger(from, to),
    prisma.stockMovement.findMany({
      where: { type: { in: ["USAGE", "SALE"] }, createdAt: { gte: fromDateKey(from) } },
      include: { rawMaterial: { select: { costPerUnit: true } } },
    }),
  ]);

  const byDay = new Map<string, { date: string; value: number; items: Set<string> }>();
  for (const move of moves) {
    const date = toDateKey(move.createdAt);
    if (date > to || stockKind(move) !== "used") continue;
    const day = byDay.get(date) || { date, value: 0, items: new Set<string>() };
    day.value -= roundQty(move.quantity) * (move.unitCost || move.rawMaterial.costPerUnit);
    day.items.add(move.rawMaterialId);
    byDay.set(date, day);
  }
  const days = [...byDay.values()]
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((d) => ({ date: d.date, value: d.value, items: d.items.size }));

  return NextResponse.json({ rows, days });
}
