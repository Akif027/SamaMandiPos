import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import {
  canDeleteBills,
  canDeletePalaceBills,
  canViewPalaceReports,
  canViewReports,
} from "@/lib/roles";
import { AppShell } from "@/components/AppShell";
import { ReportsTabs } from "@/components/ReportsTabs";
import { ReportsPanel } from "@/components/ReportsPanel";

export default async function ReportsPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!canViewPalaceReports(session.role)) redirect("/pos");

  return (
    <AppShell user={session}>
      {canViewReports(session.role) ? (
        <ReportsTabs
          userName={session.name}
          canDeleteBills={canDeleteBills(session.role)}
          canCloseDay
          canViewStock
        />
      ) : (
        <ReportsPanel
          userName={session.name}
          userId={session.id}
          canDeleteBills={canDeletePalaceBills(session.role, session.managerOutlet)}
          canCloseDay={false}
          palaceOnly
        />
      )}
    </AppShell>
  );
}
