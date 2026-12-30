import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { canViewReports } from "@/lib/roles";
import { isDateKey, toDateKey, type Period } from "@/lib/dates";
import { buildIncomeReport, incomeRange } from "@/lib/incomeReport";

export async function GET(req: Request) {
  const session = await getSession();
  if (!session || !canViewReports(session.role)) {
    return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  }
  const params = new URL(req.url).searchParams;
  const period = params.get("period") as Period;
  const date = params.get("date");
  if (!["day", "week", "month"].includes(period) || !isDateKey(date) || date > toDateKey(new Date())) {
    return NextResponse.json({ error: "Choose a date up to today" }, { status: 400 });
  }
  const { from, to } = incomeRange(period, date);
  const [orders, menuItems] = await Promise.all([
    prisma.order.findMany({
      where: { status: "SETTLED", businessDate: { gte: from, lte: to } },
      include: { payments: true, items: true },
    }),
    prisma.menuItem.findMany({ select: { id: true, source: true } }),
  ]);
  const rows = buildIncomeReport(
    orders,
    new Map(menuItems.map((m) => [m.id, m.source])),
    period,
    date
  );
  return NextResponse.json({ rows });
}
