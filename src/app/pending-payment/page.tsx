import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canTrackPay } from "@/lib/roles";
import { AppShell } from "@/components/AppShell";
import { PendingPaymentPanel } from "@/components/PendingPaymentPanel";

export default async function PendingPaymentPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!canTrackPay(session.role)) redirect("/pos");

  return (
    <AppShell user={session}>
      <PendingPaymentPanel />
    </AppShell>
  );
}
