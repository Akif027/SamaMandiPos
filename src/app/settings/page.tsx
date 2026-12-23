import { redirect } from "next/navigation";
import { getSession, canManage } from "@/lib/auth";
import { AppShell } from "@/components/AppShell";
import { SettingsPanel } from "@/components/SettingsPanel";

export default async function SettingsPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!canManage(session.role)) redirect("/pos");

  return (
    <AppShell user={session}>
      <SettingsPanel />
    </AppShell>
  );
}
