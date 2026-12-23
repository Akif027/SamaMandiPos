import { NextResponse } from "next/server";
import { clearSession, getSession } from "@/lib/auth";
import { prisma } from "@/lib/db";

export async function POST() {
  const session = await getSession();
  if (session) {
    await prisma.auditLog.create({
      data: { userId: session.id, action: "LOGOUT", details: session.name },
    });
  }
  await clearSession();
  return NextResponse.json({ ok: true });
}
