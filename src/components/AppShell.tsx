"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutGrid,
  Landmark,
  ChefHat,
  Boxes,
  BarChart3,
  Settings,
  LogOut,
  BookOpen,
  Wallet,
  StickyNote,
  HandCoins,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { managerOutletName, navForRole } from "@/lib/roles";
import { CloudKotAutoPrint } from "@/components/CloudKotAutoPrint";
import { CloudBillAutoPrint } from "@/components/CloudBillAutoPrint";
import { CloudSync } from "@/components/CloudSync";
import { PrintToastHost } from "@/components/PrintToastHost";
import { UpdateBanner } from "@/components/UpdateBanner";
import { BrandLogo } from "@/components/BrandLogo";
import { ThemeToggle } from "@/components/ThemeToggle";

const icons = {
  "/pos": LayoutGrid,
  "/palace": Landmark,
  "/menu": BookOpen,
  "/kitchen": ChefHat,
  "/inventory": Boxes,
  "/reports": BarChart3,
  "/salary": Wallet,
  "/pending-payment": HandCoins,
  "/notes": StickyNote,
  "/settings": Settings,
} as const;

export function AppShell({
  user,
  children,
}: {
  user: { name: string; role: string; managerOutlet?: string | null };
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const nav = navForRole(user.role).map((item) => ({
    ...item,
    icon: icons[item.href as keyof typeof icons] || LayoutGrid,
  }));

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden md:flex-row">
      <CloudKotAutoPrint />
      <CloudBillAutoPrint />
      <CloudSync role={user.role} managerOutlet={user.managerOutlet || ""} />
      <PrintToastHost />
      <aside className="hidden w-56 shrink-0 border-r border-[var(--line)] bg-white md:flex md:flex-col">
        <div className="border-b border-[var(--line)] px-4 py-3">
          <BrandLogo className="mx-auto w-40" />
        </div>
        <nav className="flex flex-1 flex-col gap-1 p-3">
          {nav.map((item) => {
            const Icon = item.icon;
            const active = pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "touch-btn flex items-center gap-3 px-3 text-sm",
                  active
                    ? "bg-[var(--brand)] text-white"
                    : "text-[var(--ink)] hover:bg-[#eef5f2]"
                )}
              >
                <Icon size={18} />
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="border-t border-[var(--line)] p-3">
          <div className="mb-2 px-2 text-sm font-semibold">{user.name}</div>
          <div className="mb-3 px-2 text-xs uppercase tracking-wide text-[var(--muted)]">
            {[managerOutletName(user.managerOutlet), user.role].filter(Boolean).join(" ")}
          </div>
          <ThemeToggle className="mb-2 w-full" />
          <button
            onClick={logout}
            className="touch-btn flex w-full items-center gap-2 bg-[#f8faf9] px-3 text-sm text-[var(--danger)]"
          >
            <LogOut size={16} />
            Logout
          </button>
        </div>
      </aside>

      <div className="flex min-h-0 flex-1 flex-col">
        <UpdateBanner />
        <header className="flex items-center justify-between border-b border-[var(--line)] bg-white px-4 py-3 md:hidden">
          <BrandLogo className="w-20" />
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <div className="text-sm text-[var(--muted)]">
              {user.name} · {user.role}
            </div>
          </div>
        </header>
        <main
          className={
            pathname.startsWith("/pos") || pathname.startsWith("/palace")
              ? "flex min-h-0 flex-1 flex-col overflow-hidden p-3 pb-24 md:p-4 md:pb-4"
              : "min-h-0 flex-1 overflow-y-auto p-3 pb-24 md:p-5 md:pb-5"
          }
        >
          {children}
        </main>
        <nav
          className="fixed inset-x-0 bottom-0 z-40 grid border-t border-[var(--line)] bg-white md:hidden"
          style={{ gridTemplateColumns: `repeat(${Math.max(nav.length, 1)}, minmax(0, 1fr))` }}
        >
          {nav.map((item) => {
            const Icon = item.icon;
            const active = pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex flex-col items-center gap-1 py-2 text-[11px] font-semibold",
                  active ? "text-[var(--brand)]" : "text-[var(--muted)]"
                )}
              >
                <Icon size={20} />
                {item.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
