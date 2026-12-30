"use client";

import { useCallback, useEffect, useState } from "react";
import {
  bootstrapOutletToFirebase,
  cloudOutletReady,
  syncCloudFloor,
} from "@/lib/cloud/pos";
import { syncAllStaffToCloud } from "@/lib/cloud/staff";
import { isFirebaseConfigured } from "@/lib/firebase/client";

export function FirebaseSyncPanel() {
  const configured = isFirebaseConfigured();
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!configured) {
      setReady(false);
      return;
    }
    try {
      setReady(await cloudOutletReady());
    } catch {
      setReady(false);
    }
  }, [configured]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function uploadOutlet() {
    setBusy(true);
    setMessage("");
    try {
      const [tablesRes, menuRes, settingsRes, staffRes] = await Promise.all([
        fetch("/api/tables"),
        fetch("/api/menu?all=1"),
        fetch("/api/settings"),
        fetch("/api/staff", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "exportCloud" }),
        }),
      ]);
      const tables = await tablesRes.json();
      const menu = await menuRes.json();
      const settings = await settingsRes.json();
      const staffPayload = await staffRes.json();
      if (!staffRes.ok) {
        throw new Error(staffPayload.error || "Could not export staff for cloud");
      }

      await bootstrapOutletToFirebase({
        areas: (tables.areas || []).map(
          (a: {
            id: string;
            name: string;
            floor?: string;
            tables: Array<{
              id: string;
              name: string;
              capacity: number;
              status: string;
            }>;
          },
          index: number
        ) => ({
          id: a.id,
          name: a.name,
          sortOrder: index + 1,
          active: true,
          floor: a.floor,
          tables: (a.tables || []).map(
            (
              t: {
                id: string;
                name: string;
                capacity: number;
                status: string;
              },
              i: number
            ) => ({
              id: t.id,
              name: t.name,
              capacity: t.capacity,
              status: t.status || "FREE",
              sortOrder: i + 1,
              active: true,
            })
          ),
        })),
        categories: (menu.categories || []).map(
          (
            c: {
              id: string;
              name: string;
              color: string;
              items: Array<{
                id: string;
                name: string;
                basePrice: number;
                description?: string | null;
                available: boolean;
                archived?: boolean;
                isFavorite: boolean;
                source: string;
                variants: Array<{
                  id: string;
                  name: string;
                  priceDelta: number;
                }>;
              }>;
            },
            index: number
          ) => ({
            id: c.id,
            name: c.name,
            color: c.color,
            sortOrder: index + 1,
            active: true,
            items: (c.items || []).map((item, i: number) => ({
              ...item,
              sortOrder: i + 1,
              archived: false,
            })),
          })
        ),
        settings: settings.settings || {},
      });

      // Also hides tables and areas that were deleted on this PC
      await syncCloudFloor(tables.areas || []);

      const staffCount = await syncAllStaffToCloud(staffPayload.staff || []);

      setMessage(
        `Outlet uploaded to Firebase (${staffCount} staff PINs synced). Phone APK works without PC IP.`
      );
      await refresh();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not upload to Firebase"
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card-surface space-y-3 p-4">
      <div>
        <h2 className="font-bold">Firebase live database</h2>
        <p className="text-sm text-[var(--muted)]">
          Real Firebase Firestore so phone app and PC share the same live data
          (tables, KOT, bills).
        </p>
      </div>

      <div className="rounded-xl bg-[#f8faf9] px-3 py-2 text-sm">
        <div>
          Config:{" "}
          <strong className={configured ? "text-[var(--brand-dark)]" : "text-[var(--danger)]"}>
            {configured ? "Connected (.env keys found)" : "Not configured"}
          </strong>
        </div>
        <div>
          Outlet cloud data:{" "}
          <strong>{ready ? "Ready" : "Not uploaded yet"}</strong>
        </div>
      </div>

      {!configured && (
        <ol className="list-decimal space-y-1 pl-5 text-sm text-[var(--muted)]">
          <li>
            Create a project at{" "}
            <a
              className="text-[var(--brand)] underline"
              href="https://console.firebase.google.com/"
              target="_blank"
              rel="noreferrer"
            >
              console.firebase.google.com
            </a>
          </li>
          <li>Enable Firestore Database</li>
          <li>Add a Web app and copy config into `.env` (see FIREBASE_SETUP.md)</li>
          <li>Rebuild / restart the desktop app</li>
          <li>Come back here and click Upload</li>
        </ol>
      )}

      {configured && (
        <button
          disabled={busy}
          onClick={() => void uploadOutlet()}
          className="touch-btn bg-[var(--brand)] px-5 text-white"
        >
          {ready ? "Re-upload tables & menu to Firebase" : "Upload outlet to Firebase"}
        </button>
      )}

      {message && (
        <div className="rounded-xl bg-[#e8f3f1] px-3 py-2 text-sm text-[var(--brand-dark)]">
          {message}
        </div>
      )}
    </div>
  );
}
