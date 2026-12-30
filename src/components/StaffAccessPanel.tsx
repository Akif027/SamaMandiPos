"use client";

import { useCallback, useEffect, useState } from "react";
import { ALL_ROLES, hasStaffOutlet, MANAGER_OUTLETS, managerOutletName } from "@/lib/roles";
import { PALACE_FLOOR } from "@/lib/sources";
import { SourceTag } from "@/components/SourceTag";
import { isFirebaseConfigured } from "@/lib/firebase/client";
import type { Role } from "@/lib/types";

type Staff = {
  id: string;
  name: string;
  phone: string | null;
  role: string;
  managerOutlet?: string | null;
  active: boolean;
};

const EMPTY_FORM = { name: "", phone: "", role: "WAITER" as Role, managerOutlet: "", pin: "" };
const STAFF_HELP = "Sama Palace staff see only Sama Palace tables on the phone app.";
const OUTLET_HELP = `${STAFF_HELP} A Sama Palace manager can also delete settled bills from Sama Palace tables in Reports.`;

async function postStaff(body: Record<string, unknown>) {
  try {
    const res = await fetch("/api/staff", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, data };
  } catch {
    return { ok: false, data: { error: "Could not save. Please try again" } };
  }
}

export function StaffAccessPanel() {
  const [users, setUsers] = useState<Staff[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [message, setMessage] = useState("");
  const [syncError, setSyncError] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);

  const load = useCallback(async () => {
    const res = await fetch("/api/staff");
    const data = await res.json();
    if (!res.ok) {
      setMessage(data.error || "Could not load staff");
      return;
    }
    setUsers(data.users || []);
    setCanManage(!!data.canManageStaff);
    setSyncError(data.syncError || "");
  }, []);

  useEffect(() => {
    const reload = () => void load();
    reload();
    window.addEventListener("sama-staff-synced", reload);
    return () => window.removeEventListener("sama-staff-synced", reload);
  }, [load]);

  async function createStaff() {
    setBusy(true);
    setMessage("");
    try {
      const { ok, data } = await postStaff({ action: "create", ...form });
      if (!ok) {
        setMessage(data.error || "Could not add staff");
        return;
      }
      setForm(EMPTY_FORM);
      setMessage(
        `Access granted to ${data.user.name} as ${[managerOutletName(data.user.managerOutlet), data.user.role].filter(Boolean).join(" ")}${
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
      const { ok, data } = await postStaff({ action: "update", id: user.id, active: !user.active });
      setMessage(ok ? `${user.name} ${user.active ? "disabled" : "enabled"}` : data.error || "Update failed");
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
      const { ok, data } = await postStaff({ action: "delete", id: user.id });
      if (!ok) {
        setMessage(data.error || "Could not delete staff");
        await load();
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
      const { ok, data } = await postStaff({ action: "update", id: user.id, role });
      setMessage(
        !ok
          ? data.error || "Could not change role"
          : role === "MANAGER" && !data.user.managerOutlet
            ? `${data.user.name} is now MANAGER. Choose whether they manage Sama Mandi or Sama Palace`
            : `${data.user.name} is now ${role}`
      );
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function changeOutlet(user: Staff, managerOutlet: string) {
    setBusy(true);
    try {
      const { ok, data } = await postStaff({ action: "update", id: user.id, managerOutlet });
      setMessage(
        !ok
          ? data.error || "Could not change the outlet"
          : user.role !== "MANAGER"
            ? managerOutlet === PALACE_FLOOR
              ? `${user.name} now works for Sama Palace and sees only Sama Palace tables on the phone`
              : `${user.name} ${managerOutlet ? "now works for Sama Mandi and" : "has no outlet and"} sees both floors on the phone`
          : managerOutlet === PALACE_FLOOR
            ? `${user.name} is now a Sama Palace manager, sees only Sama Palace tables on the phone and can delete settled Sama Palace table bills`
            : `${user.name} is now a Sama Mandi manager and cannot delete settled bills`
      );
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
        {syncError && (
          <div className="rounded-xl bg-red-50 px-3 py-2 text-sm text-[var(--danger)]">
            {syncError}
          </div>
        )}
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
          {hasStaffOutlet(form.role) && (
            <div className="space-y-1 md:col-span-2">
              <label className="block space-y-1">
                <span className="text-sm font-semibold">
                  {form.role === "MANAGER" ? "Manager of" : "Works for"}
                </span>
                <select
                  value={form.managerOutlet}
                  onChange={(e) => setForm((f) => ({ ...f, managerOutlet: e.target.value }))}
                  className="block h-12 w-full rounded-xl border border-[var(--line)] px-3"
                >
                  <option value="" disabled={form.role === "MANAGER"}>
                    {form.role === "MANAGER" ? "Choose Sama Mandi or Sama Palace" : "Not set (both floors)"}
                  </option>
                  {MANAGER_OUTLETS.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </label>
              <p className="text-sm text-[var(--muted)]">
                {form.role === "MANAGER" ? OUTLET_HELP : STAFF_HELP}
              </p>
            </div>
          )}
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
        <div className="border-b border-[var(--line)] px-4 py-3">
          <div className="font-bold">Team</div>
          {users.some((u) => hasStaffOutlet(u.role)) && (
            <p className="text-sm text-[var(--muted)]">
              {users.some((u) => u.role === "MANAGER") ? OUTLET_HELP : STAFF_HELP}
            </p>
          )}
        </div>
        {users.map((u) => (
          <div
            key={u.id}
            className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] px-4 py-3"
          >
            <div>
              <div className="font-semibold">
                {u.name}{" "}
                {hasStaffOutlet(u.role) && u.managerOutlet && (
                  <>
                    <SourceTag source={u.managerOutlet} />{" "}
                  </>
                )}
                {!u.active && (
                  <span className="text-xs text-[var(--danger)]">(disabled)</span>
                )}
              </div>
              <div className="text-sm text-[var(--muted)]">
                {u.phone || "No phone"} · {u.role}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {hasStaffOutlet(u.role) && (
                <select
                  aria-label={`Outlet for ${u.name}`}
                  value={u.managerOutlet || ""}
                  disabled={busy}
                  onChange={(e) => void changeOutlet(u, e.target.value)}
                  className="h-10 rounded-lg border border-[var(--line)] px-2 text-sm"
                >
                  <option value="" disabled={u.role === "MANAGER"}>
                    {u.role === "MANAGER" ? "Choose outlet" : "Not set (both floors)"}
                  </option>
                  {MANAGER_OUTLETS.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              )}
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
