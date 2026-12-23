"use client";

import { useCallback, useEffect, useState } from "react";
import { ALL_ROLES } from "@/lib/roles";
import { deleteStaffFromCloud, syncStaffToCloud } from "@/lib/cloud/staff";
import { isFirebaseConfigured } from "@/lib/firebase/client";
import type { Role } from "@/lib/types";

type Staff = {
  id: string;
  name: string;
  phone: string | null;
  role: string;
  active: boolean;
};

export function StaffAccessPanel() {
  const [users, setUsers] = useState<Staff[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    name: "",
    phone: "",
    role: "WAITER" as Role,
    pin: "",
  });

  const load = useCallback(async () => {
    const res = await fetch("/api/staff");
    const data = await res.json();
    if (!res.ok) {
      setMessage(data.error || "Could not load staff");
      return;
    }
    setUsers(data.users || []);
    setCanManage(!!data.canManageStaff);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function createStaff() {
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create", ...form }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage(data.error || "Could not add staff");
        return;
      }
      if (data.user && data.pinHash) {
        await syncStaffToCloud({
          id: data.user.id,
          name: data.user.name,
          phone: data.user.phone || "",
          role: data.user.role,
          active: data.user.active,
          pinHash: data.pinHash,
        });
      }
      setForm({ name: "", phone: "", role: "WAITER", pin: "" });
      setMessage(
        `Access granted to ${data.user.name} as ${data.user.role}${
          isFirebaseConfigured() ? " (synced to cloud)" : ""
        }`
      );
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(user: Staff) {
    if (user.role === "OWNER") return;
    setBusy(true);
    try {
      const res = await fetch("/api/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          id: user.id,
          active: !user.active,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage(data.error || "Update failed");
        return;
      }
      if (data.user && data.pinHash) {
        await syncStaffToCloud({
          id: data.user.id,
          name: data.user.name,
          phone: data.user.phone || "",
          role: data.user.role,
          active: data.user.active,
          pinHash: data.pinHash,
        });
      }
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function deleteStaff(user: Staff) {
    if (user.role === "OWNER") return;
    if (!window.confirm(`Delete ${user.name}? They will not be able to sign in again.`)) return;
    setBusy(true);
    setMessage("");
    try {
      // Firebase first: if it fails, the person stays listed so it can be retried
      try {
        await deleteStaffFromCloud(user.id);
      } catch {
        setMessage(`Could not delete ${user.name} from Firebase. Check the internet and try again.`);
        return;
      }
      const res = await fetch("/api/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete", id: user.id }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage(data.error || "Could not delete staff");
        return;
      }
      setMessage(
        `${user.name} deleted${isFirebaseConfigured() ? " here and in Firebase" : ""}`
      );
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function changeRole(user: Staff, role: Role) {
    if (user.role === "OWNER") return;
    setBusy(true);
    try {
      const res = await fetch("/api/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update", id: user.id, role }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage(data.error || "Could not change role");
        return;
      }
      if (data.user && data.pinHash) {
        await syncStaffToCloud({
          id: data.user.id,
          name: data.user.name,
          phone: data.user.phone || "",
          role: data.user.role,
          active: data.user.active,
          pinHash: data.pinHash,
        });
      }
      setMessage(`${data.user.name} is now ${role}`);
      await load();
    } finally {
      setBusy(false);
    }
  }

  if (!canManage) {
    return (
      <div className="card-surface p-4 text-sm text-[var(--muted)]">
        Only the Owner can add staff and assign roles (Manager, Waiter, Cashier).
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="card-surface space-y-3 p-4">
        <div>
          <h2 className="font-bold">Staff access</h2>
          <p className="text-sm text-[var(--muted)]">
            Add anyone by phone and assign Manager / Waiter / Cashier — they sign in
            with that phone + PIN on any synced device
          </p>
        </div>
        {message && (
          <div className="rounded-xl bg-[#e8f3f1] px-3 py-2 text-sm text-[var(--brand-dark)]">
            {message}
          </div>
        )}
        <div className="grid gap-2 md:grid-cols-2">
          <input
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            placeholder="Staff name"
            className="h-12 rounded-xl border border-[var(--line)] px-3"
          />
          <input
            value={form.phone}
            onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
            placeholder="Phone e.g. 9876543210"
            className="h-12 rounded-xl border border-[var(--line)] px-3"
          />
          <select
            value={form.role}
            onChange={(e) =>
              setForm((f) => ({ ...f, role: e.target.value as Role }))
            }
            className="h-12 rounded-xl border border-[var(--line)] px-3"
          >
            {ALL_ROLES.filter((r) => r !== "OWNER").map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <input
            value={form.pin}
            onChange={(e) => setForm((f) => ({ ...f, pin: e.target.value }))}
            placeholder="4-digit login PIN"
            className="h-12 rounded-xl border border-[var(--line)] px-3"
          />
        </div>
        <button
          disabled={busy}
          onClick={() => void createStaff()}
          className="touch-btn bg-[var(--brand)] px-5 text-white"
        >
          Give access
        </button>
      </div>

      <div className="card-surface overflow-hidden">
        <div className="border-b border-[var(--line)] px-4 py-3 font-bold">
          Team
        </div>
        {users.map((u) => (
          <div
            key={u.id}
            className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] px-4 py-3"
          >
            <div>
              <div className="font-semibold">
                {u.name}{" "}
                {!u.active && (
                  <span className="text-xs text-[var(--danger)]">(disabled)</span>
                )}
              </div>
              <div className="text-sm text-[var(--muted)]">
                {u.phone || "No phone"} · {u.role}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {u.role !== "OWNER" && (
                <select
                  value={u.role}
                  disabled={busy}
                  onChange={(e) => void changeRole(u, e.target.value as Role)}
                  className="h-10 rounded-lg border border-[var(--line)] px-2 text-sm"
                >
                  {ALL_ROLES.filter((r) => r !== "OWNER").map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              )}
              {u.role !== "OWNER" && (
                <button
                  disabled={busy}
                  onClick={() => void toggleActive(u)}
                  className="touch-btn border border-[var(--line)] bg-white px-3 text-sm"
                >
                  {u.active ? "Disable" : "Enable"}
                </button>
              )}
              {u.role !== "OWNER" && (
                <button
                  disabled={busy}
                  onClick={() => void deleteStaff(u)}
                  className="touch-btn border border-[var(--line)] bg-white px-3 text-sm text-[var(--danger)]"
                >
                  Delete
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
