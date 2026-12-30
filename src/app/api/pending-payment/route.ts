import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { canTrackPay } from "@/lib/roles";
import { todayBusinessDate } from "@/lib/utils";
import {
  clearPendingUnlock,
  isPendingUnlocked,
  pendingPin,
  setPendingUnlocked,
} from "@/lib/pendingPin";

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

function balanceOf(entries: Array<{ kind: string; amount: number }>) {
  return entries.reduce((sum, entry) => {
    return entry.kind === "PAID" ? sum - entry.amount : sum + entry.amount;
  }, 0);
}

export async function GET(req: Request) {
  if (!(await requirePayAccess())) {
    return NextResponse.json({ error: "Only Owner or Manager can see pending payment" }, { status: 403 });
  }
  if (!(await isPendingUnlocked())) {
    return NextResponse.json({ locked: true }, { status: 401 });
  }

  const paidOn = readDate(new URL(req.url).searchParams.get("date"));
  if (!paidOn) {
    return NextResponse.json({ error: "Choose a date up to today" }, { status: 400 });
  }

  const month = paidOn.slice(0, 7);
  const people = await prisma.pendingPerson.findMany({
    where: { active: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    include: {
      entries: { orderBy: [{ paidOn: "desc" }, { createdAt: "desc" }] },
    },
  });

  return NextResponse.json({
    date: paidOn,
    people: people.map((person) => {
      const dayPaid = person.entries
        .filter((entry) => entry.kind === "PAID" && entry.paidOn === paidOn)
        .reduce((sum, entry) => sum + entry.amount, 0);
      return {
        id: person.id,
        name: person.name,
        note: person.note,
        balance: balanceOf(person.entries),
        paidToday: dayPaid,
        entries: person.entries.filter((entry) => entry.paidOn.startsWith(month)),
      };
    }),
  });
}

export async function POST(req: Request) {
  if (!(await requirePayAccess())) {
    return NextResponse.json({ error: "Only Owner or Manager can change pending payment" }, { status: 403 });
  }

  const body = (await req.json()) as {
    action?: string;
    pin?: string;
    id?: string;
    name?: string;
    note?: string | null;
    personId?: string;
    paidOn?: string;
    amount?: number;
    totalDebt?: number;
  };

  if (body.action === "lock") {
    await clearPendingUnlock();
    return NextResponse.json({ ok: true });
  }

  if (body.action === "unlock") {
    const pin = String(body.pin || "").trim();
    if (pin !== (await pendingPin())) {
      return NextResponse.json({ error: "Wrong PIN" }, { status: 403 });
    }
    await setPendingUnlocked();
    return NextResponse.json({ ok: true });
  }

  if (!(await isPendingUnlocked())) {
    return NextResponse.json({ locked: true, error: "Enter the pending payment PIN" }, { status: 401 });
  }

  if (body.action === "addPerson") {
    const name = body.name?.trim();
    const totalDebt = money(body.totalDebt);
    const paidOn = readDate(body.paidOn || null) || todayBusinessDate();
    if (!name) return NextResponse.json({ error: "Enter the person name" }, { status: 400 });
    if (totalDebt == null || totalDebt <= 0) {
      return NextResponse.json({ error: "Enter the total debt" }, { status: 400 });
    }
    const person = await prisma.pendingPerson.create({
      data: {
        name,
        note: body.note?.trim() || null,
        sortOrder: (await prisma.pendingPerson.count()) + 1,
        entries: {
          create: {
            kind: "DEBT",
            paidOn,
            amount: totalDebt,
            note: "Opening debt",
          },
        },
      },
    });
    return NextResponse.json({ person });
  }

  if (body.action === "updatePerson") {
    if (!body.id) return NextResponse.json({ error: "Person id required" }, { status: 400 });
    const name = body.name?.trim();
    if (body.name != null && !name) {
      return NextResponse.json({ error: "Enter the person name" }, { status: 400 });
    }
    const person = await prisma.pendingPerson.update({
      where: { id: body.id },
      data: {
        ...(name ? { name } : {}),
        ...(body.note !== undefined ? { note: body.note?.trim() || null } : {}),
      },
    });
    return NextResponse.json({ person });
  }

  if (body.action === "removePerson") {
    if (!body.id) return NextResponse.json({ error: "Person id required" }, { status: 400 });
    await prisma.pendingPerson.update({
      where: { id: body.id },
      data: { active: false },
    });
    return NextResponse.json({ ok: true });
  }

  if (body.action === "addDebt" || body.action === "addPayment") {
    const paidOn = readDate(body.paidOn || null);
    const amount = money(body.amount);
    if (!body.personId) return NextResponse.json({ error: "Choose the person" }, { status: 400 });
    if (!paidOn) return NextResponse.json({ error: "Choose a date up to today" }, { status: 400 });
    if (amount == null || amount <= 0) {
      return NextResponse.json({ error: "Enter the amount" }, { status: 400 });
    }
    const person = await prisma.pendingPerson.findFirst({
      where: { id: body.personId, active: true },
      include: { entries: true },
    });
    if (!person) return NextResponse.json({ error: "Person not found" }, { status: 404 });
    if (body.action === "addPayment" && amount > balanceOf(person.entries) + 0.001) {
      return NextResponse.json({ error: "Payment is more than the remaining debt" }, { status: 400 });
    }
    const entry = await prisma.pendingEntry.create({
      data: {
        personId: person.id,
        kind: body.action === "addPayment" ? "PAID" : "DEBT",
        paidOn,
        amount,
        note: body.note?.trim() || null,
      },
    });
    return NextResponse.json({ entry });
  }

  if (body.action === "deleteEntry") {
    if (!body.id) return NextResponse.json({ error: "Entry id required" }, { status: 400 });
    await prisma.pendingEntry.delete({ where: { id: body.id } });
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
