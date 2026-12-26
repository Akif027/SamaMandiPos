import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { canTrackPay } from "@/lib/roles";

async function requireNotesAccess() {
  const session = await getSession();
  if (!session || !canTrackPay(session.role)) return null;
  return session;
}

export async function GET() {
  if (!(await requireNotesAccess())) {
    return NextResponse.json({ error: "Only Owner or Manager can see notes" }, { status: 403 });
  }
  const notes = await prisma.appNote.findMany({ orderBy: { updatedAt: "desc" } });
  return NextResponse.json({ notes });
}

export async function POST(req: Request) {
  if (!(await requireNotesAccess())) {
    return NextResponse.json({ error: "Only Owner or Manager can change notes" }, { status: 403 });
  }

  const body = (await req.json()) as { action?: string; id?: string; text?: string };
  const text = body.text?.trim() || "";

  if (body.action === "add") {
    if (!text) return NextResponse.json({ error: "Write a note" }, { status: 400 });
    const note = await prisma.appNote.create({ data: { text } });
    return NextResponse.json({ note });
  }

  if (body.action === "update") {
    if (!body.id) return NextResponse.json({ error: "Note id required" }, { status: 400 });
    if (!text) return NextResponse.json({ error: "Write a note" }, { status: 400 });
    const note = await prisma.appNote.update({ where: { id: body.id }, data: { text } });
    return NextResponse.json({ note });
  }

  if (body.action === "delete") {
    if (!body.id) return NextResponse.json({ error: "Note id required" }, { status: 400 });
    await prisma.appNote.delete({ where: { id: body.id } });
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
