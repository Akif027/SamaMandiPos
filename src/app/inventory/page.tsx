import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canViewInventory } from "@/lib/roles";
import { AppShell } from "@/components/AppShell";
import { InventoryPanel } from "@/components/InventoryPanel";

export default async function InventoryPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!canViewInventory(session.role)) redirect("/pos");

  return (
    <AppShell user={session}>
      <InventoryPanel />
    </AppShell>
  );
}
