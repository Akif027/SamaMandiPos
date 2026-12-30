import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { canReprintBills, canViewReports } from "@/lib/roles";
import { RECENT_BILL_LIMIT, recentSince, toPrintableBill } from "@/lib/recentBills";
import { PALACE_PAY } from "@/lib/sources";

const include = { items: true, payments: true, table: true };

/** Settled bills for printing again: one by `id`, or the latest on a floor. */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session || !canReprintBills(session.role)) {
    return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  }
  const params = new URL(req.url).searchParams;
  const id = params.get("id");

  if (id) {
    const order = await prisma.order.findFirst({
      where: { id, status: "SETTLED" },
      include,
    });
    if (!order) {
      return NextResponse.json({ error: "This bill is no longer in settled bills" }, { status: 404 });
    }
    const bill = toPrintableBill(order);
    const allowed =
      canViewReports(session.role) ||
      (session.role === "MANAGER" && bill.payMethod === PALACE_PAY) ||
      (bill.paidAt && new Date(bill.paidAt) >= recentSince());
    if (!allowed) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
    return NextResponse.json({ bill });
  }

  const palace = params.get("floor") === "palace";
  const orders = await prisma.order.findMany({
    where: {
      status: "SETTLED",
      settledAt: { gte: recentSince() },
      payments: palace ? { some: { method: PALACE_PAY } } : { none: { method: PALACE_PAY } },
    },
    orderBy: { settledAt: "desc" },
    take: RECENT_BILL_LIMIT,
    include,
  });
  return NextResponse.json({ bills: orders.map(toPrintableBill) });
}
