"use client";

import { useEffect, useRef } from "react";
import { subscribeLiveRevision } from "@/lib/cloud/live";
import { isFirebaseConfigured } from "@/lib/firebase/client";

/** Reloads when another device bumps the shared Firebase revision */
export function useLiveReload(reload: () => void | Promise<void>, enabled = true) {
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  const lastRef = useRef<number>(0);

  useEffect(() => {
    if (!enabled || !isFirebaseConfigured()) return;
    const unsub = subscribeLiveRevision((revision) => {
      if (!lastRef.current) {
        lastRef.current = revision;
        return;
      }
      if (revision !== lastRef.current) {
        lastRef.current = revision;
        void reloadRef.current();
      }
    });
    return () => {
      unsub?.();
    };
  }, [enabled]);
}
