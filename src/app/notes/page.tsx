import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canUseNotes } from "@/lib/roles";
import { AppShell } from "@/components/AppShell";
import { NotesPanel } from "@/components/NotesPanel";

export default async function NotesPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!canUseNotes(session.role)) redirect("/pos");

  return (
    <AppShell user={session}>
      <NotesPanel />
    </AppShell>
  );
}
