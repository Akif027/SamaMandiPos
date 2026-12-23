"use client";

import { useEffect, useState } from "react";

export function PrintToastHost() {
  const [toast, setToast] = useState<{
    message: string;
    kind: "ok" | "bad";
  } | null>(null);

  useEffect(() => {
    function onToast(e: Event) {
      const detail = (e as CustomEvent).detail as {
        message?: string;
        kind?: "ok" | "bad";
      };
      if (!detail?.message) return;
      setToast({ message: detail.message, kind: detail.kind || "bad" });
      window.setTimeout(() => setToast(null), 4500);
    }
    window.addEventListener("sama-print-toast", onToast);
    return () => window.removeEventListener("sama-print-toast", onToast);
  }, []);

  if (!toast) return null;

  return (
    <div
      className={`fixed bottom-4 right-4 z-[80] max-w-sm rounded-xl px-4 py-3 text-sm font-semibold shadow-lg ${
        toast.kind === "ok"
          ? "bg-[#0f766e] text-white"
          : "bg-[#b91c1c] text-white"
      }`}
    >
      {toast.message}
    </div>
  );
}
