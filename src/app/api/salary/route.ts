import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { canTrackPay } from "@/lib/roles";
import { todayBusinessDate } from "@/lib/utils";

function readDate(value: string | null) {
  const today = todayBusinessDate();
  const date = value || today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) return null;
  return date;
}

function money(value: unknown) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) return null;
  return Math.round(amount * 100) / 100;
}

async function requirePayAccess() {
  const session = await getSession();
  if (!session || !canTrackPay(session.role)) return null;
  return session;
}

export async function GET(req: Request) {
  if (!(await requirePayAccess())) {
    return NextResponse.json({ error: "Only Owner or Manager can see salary" }, { status: 403 });
  }

  const paidOn = readDate(new URL(req.url).searchParams.get("date"));
  if (!paidOn) {
    return NextResponse.json({ error: "Choose a date up to today" }, { status: 400 });
  }

  const month = paidOn.slice(0, 7);
  const staff = await prisma.salaryStaff.findMany({
    where: { active: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    include: {
      payments: {
        where: { paidOn: { startsWith: month } },
        orderBy: [{ paidOn: "desc" }, { createdAt: "desc" }],
      },
    },
  });

  return NextResponse.json({
    date: paidOn,
    staff: staff.map((person) => {
      const dayPayments = person.payments.filter((payment) => payment.paidOn === paidOn);
      return {
        id: person.id,
        name: person.name,
        dailyAmount: person.dailyAmount,
        note: person.note,
        paidToday: dayPayments.reduce((sum, payment) => sum + payment.amount, 0),
        monthPaid: person.payments.reduce((sum, payment) => sum + payment.amount, 0),
        payments: person.payments,
      };
    }),
  });
}

export async function POST(req: Request) {
  if (!(await requirePayAccess())) {
    return NextResponse.json({ error: "Only Owner or Manager can change salary" }, { status: 403 });
  }

  const body = (await req.json()) as {
    action?: string;
    id?: string;
    name?: string;
    dailyAmount?: number | null;
    note?: string | null;
    staffId?: string;
    paidOn?: string;
    amount?: number;
  };

  if (body.action === "addStaff") {
    const name = body.name?.trim();
    if (!name) return NextResponse.json({ error: "Enter the staff name" }, { status: 400 });
    const dailyAmount =
      body.dailyAmount == null || body.dailyAmount === ("" as unknown)
        ? null
        : money(body.dailyAmount);
    if (body.dailyAmount != null && body.dailyAmount !== ("" as unknown) && dailyAmount == null) {
      return NextResponse.json({ error: "Enter a valid daily amount" }, { status: 400 });
    }
    const person = await prisma.salaryStaff.create({
      data: {
        name,
        dailyAmount,
        note: body.note?.trim() || null,
        sortOrder: (await prisma.salaryStaff.count()) + 1,
      },
    });
    return NextResponse.json({ staff: person });
  }

  if (body.action === "updateStaff") {
    if (!body.id) return NextResponse.json({ error: "Staff id required" }, { status: 400 });
    const name = body.name?.trim();
    if (body.name != null && !name) {
      return NextResponse.json({ error: "Enter the staff name" }, { status: 400 });
    }
    let dailyAmount: number | null | undefined;
    if (body.dailyAmount === null || body.dailyAmount === ("" as unknown)) dailyAmount = null;
    else if (body.dailyAmount != null) {
      dailyAmount = money(body.dailyAmount);
      if (dailyAmount == null) {
        return NextResponse.json({ error: "Enter a valid daily amount" }, { status: 400 });
      }
    }
    const person = await prisma.salaryStaff.update({
      where: { id: body.id },
      data: {
        ...(name ? { name } : {}),
        ...(dailyAmount !== undefined ? { dailyAmount } : {}),
        ...(body.note !== undefined ? { note: body.note?.trim() || null } : {}),
      },
    });
    return NextResponse.json({ staff: person });
  }

  if (body.action === "removeStaff") {
    if (!body.id) return NextResponse.json({ error: "Staff id required" }, { status: 400 });
    await prisma.salaryStaff.update({
      where: { id: body.id },
      data: { active: false },
    });
    return NextResponse.json({ ok: true });
  }

  if (body.action === "addPayment") {
    const paidOn = readDate(body.paidOn || null);
    const amount = money(body.amount);
    if (!body.staffId) return NextResponse.json({ error: "Choose the staff" }, { status: 400 });
    if (!paidOn) return NextResponse.json({ error: "Choose a date up to today" }, { status: 400 });
    if (amount == null || amount <= 0) {
      return NextResponse.json({ error: "Enter the amount paid" }, { status: 400 });
    }
    const person = await prisma.salaryStaff.findFirst({
      where: { id: body.staffId, active: true },
    });
    if (!person) return NextResponse.json({ error: "Staff not found" }, { status: 404 });
    const payment = await prisma.salaryPayment.create({
      data: {
        staffId: person.id,
        paidOn,
        amount,
        note: body.note?.trim() || null,
      },
    });
    return NextResponse.json({ payment });
  }

  if (body.action === "deletePayment") {
    if (!body.id) return NextResponse.json({ error: "Payment id required" }, { status: 400 });
    await prisma.salaryPayment.delete({ where: { id: body.id } });
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
