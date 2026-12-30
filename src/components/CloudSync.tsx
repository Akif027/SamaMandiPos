"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { subscribeCloudHeader, subscribeStaffChanges } from "@/lib/cloud/outlet";

function sync(what: "staff" | "header") {
  return fetch("/api/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ what }),
  });
}

/** Keeps this PC's staff list and bill header in step with the other PCs. */
export function CloudSync({ role, managerOutlet = "" }: { role: string; managerOutlet?: string }) {
  const router = useRouter();

  useEffect(() => {
    const unsubStaff = subscribeStaffChanges(() => {
      sync("staff")
        .then(async (res) => {
          if (res.status === 401) return router.replace("/login");
          if (!res.ok) return;
          const { user } = await res.json();
          window.dispatchEvent(new Event("sama-staff-synced"));
          if (!user) router.replace("/login");
          else if (user.role !== role || (user.managerOutlet || "") !== managerOutlet) router.refresh();
        })
        .catch(() => undefined);
    });
    const unsubHeader = subscribeCloudHeader(() => {
      sync("header")
        .then(() => window.dispatchEvent(new Event("sama-header-synced")))
        .catch(() => undefined);
    });
    return () => {
      unsubStaff?.();
      unsubHeader?.();
    };
  }, [role, managerOutlet, router]);

  return null;
}
