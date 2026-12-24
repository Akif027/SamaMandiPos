import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSession, canManage } from "@/lib/auth";
import { buildDayReport, type DaySummary } from "@/lib/dayReport";
import { todayBusinessDate } from "@/lib/utils";

async function localReport(businessDate: string) {
  const [orders, menuItems] = await Promise.all([
    prisma.order.findMany({
      where: { businessDate },
      include: { payments: true, items: true, table: true },
    }),
    prisma.menuItem.findMany({ select: { id: true, source: true } }),
  ]);
  return buildDayReport(orders, new Map(menuItems.map((m) => [m.id, m.source])));
}

export async function GET() {
  const businessDate = todayBusinessDate();
  const [report, closed] = await Promise.all([
    localReport(businessDate),
    prisma.dayEnd.findUnique({ where: { businessDate } }),
  ]);
  return NextResponse.json({ businessDate, ...report, closed });
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session || !canManage(session.role)) {
    return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  }

  const businessDate = todayBusinessDate();
  // With Firebase the bills are not in this database, so the report page sends
  // the totals it computed from the live orders.
  const body = (await req.json().catch(() => ({}))) as {
    cloudSummary?: DaySummary;
  };
  const summary =
    body.cloudSummary || (await localReport(businessDate)).summary;

  if (Object.values(summary).some((v) => !Number.isFinite(v))) {
    return NextResponse.json({ error: "Invalid totals" }, { status: 400 });
  }
  if (summary.open > 0) {
    return NextResponse.json(
      { error: `Settle or clear ${summary.open} open order(s) before closing the day. Open takeaways are listed on the Tables screen.` },
      { status: 400 }
    );
  }

  const data = {
    totalSales: summary.totalSales,
    cashSales: summary.cash,
    upiSales: summary.upi,
    cardSales: summary.card,
    orderCount: summary.orderCount,
    voidCount: summary.cancelled,
    discountTotal: summary.discount,
    closedById: session.id,
  };
  const dayEnd = await prisma.dayEnd.upsert({
    where: { businessDate },
    update: { ...data, closedAt: new Date() },
    create: { businessDate, ...data },
  });

  await prisma.auditLog.create({
    data: {
      userId: session.id,
      action: "DAY_END",
      details: businessDate,
    },
  });

  return NextResponse.json({ dayEnd });
}
