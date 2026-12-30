import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canDeleteBills, canManage, canViewInventory, canViewReports } from "@/lib/roles";
import { AppShell } from "@/components/AppShell";
import { ReportsTabs } from "@/components/ReportsTabs";

export default async function ReportsPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!canViewReports(session.role)) redirect("/pos");

  return (
    <AppShell user={session}>
      <ReportsTabs
        userName={session.name}
        canDeleteBills={canDeleteBills(session.role)}
        canCloseDay={canManage(session.role)}
        canViewStock={canViewInventory(session.role)}
      />
    </AppShell>
  );
}
