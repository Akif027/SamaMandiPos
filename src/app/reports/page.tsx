import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canDeleteBills } from "@/lib/roles";
import { AppShell } from "@/components/AppShell";
import { ReportsPanel } from "@/components/ReportsPanel";

export default async function ReportsPage() {
  const session = await getSession();
  if (!session) redirect("/login");

  return (
    <AppShell user={session}>
      <ReportsPanel
        userName={session.name}
        canDeleteBills={canDeleteBills(session.role)}
      />
    </AppShell>
  );
}
