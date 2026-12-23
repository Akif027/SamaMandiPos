import { redirect } from "next/navigation";
import { getSession, canManage } from "@/lib/auth";
import { AppShell } from "@/components/AppShell";
import { MenuEditor } from "@/components/MenuEditor";

export default async function MenuPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!canManage(session.role)) redirect("/pos");

  return (
    <AppShell user={session}>
      <MenuEditor />
    </AppShell>
  );
}
