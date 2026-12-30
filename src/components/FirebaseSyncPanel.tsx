"use client";

import { useCallback, useEffect, useState } from "react";
import { bootstrapOutletToFirebase, cloudOutletReady } from "@/lib/cloud/pos";
import { cloudError } from "@/lib/cloud/core";
import { isFirebaseConfigured } from "@/lib/firebase/client";

export function FirebaseSyncPanel() {
  const configured = isFirebaseConfigured();
  // null while checking, or when Firebase cannot be reached
  const [ready, setReady] = useState<boolean | null>(null);
  const [offline, setOffline] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!configured) {
      setReady(false);
      return;
    }
    try {
      setReady(await cloudOutletReady());
      setOffline(false);
    } catch {
      setReady(null);
      setOffline(true);
    }
  }, [configured]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function uploadOutlet() {
    setBusy(true);
    setMessage("");
    try {
      const [tablesRes, menuRes, settingsRes] = await Promise.all([
        fetch("/api/tables"),
        fetch("/api/menu?all=1"),
        fetch("/api/settings"),
      ]);
      const tables = await tablesRes.json();
      const menu = await menuRes.json();
      const settings = await settingsRes.json();

      // Staff first, so a failure here leaves the button available to retry
      const staffRes = await fetch("/api/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "seedCloud" }),
      });
      const staff = await staffRes.json();
      if (!staffRes.ok) throw new Error(staff.error || "Could not upload staff");

      const { uploaded } = await bootstrapOutletToFirebase({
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

      if (staff.count) uploaded.push("staff");

      setMessage(
        uploaded.length
          ? `Uploaded ${uploaded.join(", ")} to Firebase. Phone APK works without PC IP.`
          : "Firebase already has this outlet, so nothing was replaced."
      );
      await refresh();
    } catch (error) {
      setMessage(cloudError(error, "Could not upload to Firebase"));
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
          <strong>
            {ready ? "Ready" : offline ? "Cannot reach Firebase" : ready === null ? "Checking…" : "Not uploaded yet"}
          </strong>
        </div>
      </div>

      {configured && ready && (
        <div className="space-y-1 text-sm text-[var(--muted)]">
          <p>
            Tables, orders, menu, staff logins and the bill header sync on their own
            across every PC and phone. There is nothing to upload.
          </p>
          <p>
            Kept only on this PC: inventory, salary, pending payments, notes, day-end
            closing and printer choices.
          </p>
        </div>
      )}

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

      {configured && ready === false && (
        <button
          disabled={busy}
          onClick={() => void uploadOutlet()}
          className="touch-btn bg-[var(--brand)] px-5 text-white"
        >
          Upload outlet to Firebase
        </button>
      )}
      {configured && offline && (
        <button
          onClick={() => void refresh()}
          className="touch-btn border border-[var(--line)] bg-white px-5"
        >
          Check again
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
