import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canReprintBills } from "@/lib/roles";
import { AppShell } from "@/components/AppShell";
import { PosTerminal } from "@/components/PosTerminal";
import { PALACE_FLOOR } from "@/lib/sources";

export default async function PalacePage() {
  const session = await getSession();
  if (!session) redirect("/login");

  return (
    <AppShell user={session}>
      <PosTerminal floor={PALACE_FLOOR} canReprint={canReprintBills(session.role)} />
    </AppShell>
  );
}
