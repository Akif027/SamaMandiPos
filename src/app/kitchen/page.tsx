import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { AppShell } from "@/components/AppShell";
import { KitchenBoard } from "@/components/KitchenBoard";

export default async function KitchenPage() {
  const session = await getSession();
  if (!session) redirect("/login");

  return (
    <AppShell user={session}>
      <KitchenBoard />
    </AppShell>
  );
}
