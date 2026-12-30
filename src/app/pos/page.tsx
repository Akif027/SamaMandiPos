import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canReprintBills } from "@/lib/roles";
import { AppShell } from "@/components/AppShell";
import { PosTerminal } from "@/components/PosTerminal";

export default async function PosPage() {
  const session = await getSession();
  if (!session) redirect("/login");

  return (
    <AppShell user={session}>
      <PosTerminal canReprint={canReprintBills(session.role)} />
    </AppShell>
  );
}
