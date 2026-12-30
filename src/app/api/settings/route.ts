import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSession, canManage } from "@/lib/auth";

const SETTING_KEYS = [
  "printer.counter",
  "printer.kitchen",
  "printer.enabled",
  "printer.station",
  "outlet.name",
  "outlet.address",
  "outlet.contact",
  "takeawayPackagingFee",
] as const;

const DEFAULTS: Record<string, string> = {
  "printer.counter": "",
  "printer.kitchen": "",
  "printer.enabled": "1",
  // Empty until someone picks a counter. Until then it prints for both.
  "printer.station": "",
  "outlet.name": "Sama Mandi",
  "outlet.address": "",
  "outlet.contact": "",
  takeawayPackagingFee: "10",
};

export async function GET() {
  const rows = await prisma.setting.findMany({
    where: { key: { in: [...SETTING_KEYS] } },
  });
  const settings: Record<string, string> = { ...DEFAULTS };
  for (const row of rows) settings[row.key] = row.value;
  return NextResponse.json({ settings });
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session || !canManage(session.role)) {
    return NextResponse.json({ error: "Only Owner/Manager can change settings" }, { status: 403 });
  }

  const body = await req.json();
  const { settings } = body as { settings?: Record<string, string> };
  if (!settings || typeof settings !== "object") {
    return NextResponse.json({ error: "settings object required" }, { status: 400 });
  }

  const allowed = new Set<string>(SETTING_KEYS);
  const entries = Object.entries(settings).filter(([key]) => allowed.has(key));

  for (const [key, value] of entries) {
    await prisma.setting.upsert({
      where: { key },
      update: { value: String(value ?? "") },
      create: { key, value: String(value ?? "") },
    });
  }

  return NextResponse.json({ ok: true });
}
