import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { pullSharedHeader, pullSharedStaff, staffCloudEnabled } from "@/lib/cloudStaffSync";

/** Refresh this PC's copy of staff and the bill header. Reads Firebase itself. */
export async function POST(req: Request) {
  if (!(await getSession())) {
    return NextResponse.json({ error: "Login required" }, { status: 401 });
  }
  if (!staffCloudEnabled) return NextResponse.json({ ok: true, user: await getSession() });

  const { what } = (await req.json().catch(() => ({}))) as { what?: string };
  try {
    if (what === "header") await pullSharedHeader();
    else await pullSharedStaff(8000, true);
  } catch {
    return NextResponse.json({ error: "Could not reach Firebase" }, { status: 503 });
  }
  return NextResponse.json({ ok: true, user: await getSession() });
}
