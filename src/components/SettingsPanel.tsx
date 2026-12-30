"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  kitchenTicketHtml,
  listPrinters,
  parseWifiPrinter,
  printHtml,
  wifiPrinterValue,
} from "@/lib/print";
import { buildKitchenTicket } from "@/lib/escpos";
import { StaffAccessPanel } from "@/components/StaffAccessPanel";
import { FirebaseSyncPanel } from "@/components/FirebaseSyncPanel";
import { UpdatePanel } from "@/components/UpdatePanel";
import { ThemeToggle } from "@/components/ThemeToggle";
import { SourceTag } from "@/components/SourceTag";
import { isFirebaseConfigured } from "@/lib/firebase/client";
import { loadBusyTableIds, syncCloudFloor } from "@/lib/cloud/pos";
import { OWN_SOURCE_ID, PALACE_FLOOR, isPalaceFloor } from "@/lib/sources";
import { Pencil, Trash2 } from "lucide-react";

type Area = {
  id: string;
  name: string;
  floor?: string;
  tables: Array<{ id: string; name: string; capacity: number; status: string }>;
};

type PrinterOption = { name: string; isDefault?: boolean };

function PrinterChoice({
  label,
  value,
  printers,
  onChange,
}: {
  label: string;
  value: string;
  printers: PrinterOption[];
  onChange: (value: string) => void;
}) {
  const wifi = parseWifiPrinter(value);
  const [wifiMode, setWifiMode] = useState(Boolean(wifi));
  const [host, setHost] = useState(wifi?.host || "");
  const [port, setPort] = useState(String(wifi?.port || 9100));
  const windowsName = useRef(wifi ? "" : value);

  // Settings load after this box first appears
  useEffect(() => {
    const saved = parseWifiPrinter(value);
    if (saved) {
      setWifiMode(true);
      setHost(saved.host);
      setPort(String(saved.port));
      return;
    }
    if (!value.startsWith("wifi:")) {
      windowsName.current = value;
      setWifiMode(false);
    }
  }, [value, windowsName]);

  return (
    <div className="space-y-2 text-sm">
      <span className="font-semibold">{label}</span>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => {
            setWifiMode(false);
            onChange(windowsName.current);
          }}
          className={`touch-btn ${wifiMode ? "border border-[var(--line)] bg-white" : "bg-[var(--brand)] text-white"}`}
        >
          Windows printer
        </button>
        <button
          type="button"
          onClick={() => {
            if (!wifiMode) windowsName.current = value;
            setWifiMode(true);
            onChange(wifiPrinterValue(host || "192.168.1.100", Number(port) || 9100));
          }}
          className={`touch-btn ${wifiMode ? "bg-[var(--brand)] text-white" : "border border-[var(--line)] bg-white"}`}
        >
          Wi-Fi
        </button>
      </div>
      {wifiMode ? (
        <div className="grid grid-cols-[1fr_6rem] gap-2">
          <input
            value={host}
            onChange={(e) => {
              const next = e.target.value.replace(/\s/g, "");
              setHost(next);
              onChange(wifiPrinterValue(next, Number(port) || 9100));
            }}
            placeholder="Printer IP, e.g. 192.168.1.50"
            className="h-12 rounded-xl border border-[var(--line)] px-3"
          />
          <input
            value={port}
            onChange={(e) => {
              setPort(e.target.value);
              onChange(wifiPrinterValue(host, Number(e.target.value) || 9100));
            }}
            placeholder="9100"
            className="h-12 rounded-xl border border-[var(--line)] px-3"
          />
          <p className="col-span-2 text-[var(--muted)]">
            Same Wi-Fi as this PC. Most receipt printers use port 9100.
          </p>
        </div>
      ) : (
        <>
          <select
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="h-12 w-full rounded-xl border border-[var(--line)] bg-white px-3"
          >
            <option value="">System default</option>
            {printers.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
                {p.isDefault ? " (default)" : ""}
              </option>
            ))}
          </select>
          {printers.length === 0 && (
            <input
              value={value}
              onChange={(e) => onChange(e.target.value)}
              placeholder="Or type Windows printer name"
              className="h-11 w-full rounded-xl border border-[var(--line)] px-3"
            />
          )}
        </>
      )}
    </div>
  );
}

export function SettingsPanel() {
  const [areas, setAreas] = useState<Area[]>([]);
  const [areaName, setAreaName] = useState("");
  const [areaFloor, setAreaFloor] = useState<string>(OWN_SOURCE_ID);
  const [selectedArea, setSelectedArea] = useState("");
  const [count, setCount] = useState(4);
  const [prefix, setPrefix] = useState("T");
  const [capacity, setCapacity] = useState(4);
  const [message, setMessage] = useState("");
  const [printers, setPrinters] = useState<PrinterOption[]>([]);
  const [counterPrinter, setCounterPrinter] = useState("");
  const [kitchenPrinter, setKitchenPrinter] = useState("");
  const [printingOn, setPrintingOn] = useState(true);
  const [outletName, setOutletName] = useState("Sama Mandi");
  const [outletAddress, setOutletAddress] = useState("");
  const [outletContact, setOutletContact] = useState("");
  const [savingPrinters, setSavingPrinters] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{
    kind: "area" | "table";
    id: string;
    name: string;
    capacity: string;
    floor?: string;
  } | null>(null);

  const load = useCallback(async () => {
    const [tablesRes, settingsRes] = await Promise.all([
      fetch("/api/tables"),
      fetch("/api/settings"),
    ]);
    const tables = await tablesRes.json();
    const settingsData = await settingsRes.json();
    const s = settingsData.settings || {};
    const nextAreas: Area[] = tables.areas || [];
    setAreas(nextAreas);
    setSelectedArea((current) =>
      nextAreas.some((a) => a.id === current) ? current : nextAreas[0]?.id || ""
    );
    setCounterPrinter(s["printer.counter"] || "");
    setKitchenPrinter(s["printer.kitchen"] || "");
    setPrintingOn(s["printer.enabled"] !== "0");
    setOutletName(s["outlet.name"] || "Sama Mandi");
    setOutletAddress(s["outlet.address"] || "");
    setOutletContact(s["outlet.contact"] || "");
  }, []);

  useEffect(() => {
    void load();
    void listPrinters().then(setPrinters);
  }, [load]);

  /** Save a layout change, then copy the layout to Firebase. Returns an error, or "". */
  async function changeLayout(body: Record<string, unknown>) {
    setBusy(true);
    try {
      const busyTableIds = isFirebaseConfigured() ? await loadBusyTableIds() : [];
      const res = await fetch("/api/tables", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, busyTableIds }),
      });
      const data = await res.json();
      if (!res.ok) return data.error || "Could not save the layout";
      const latest = await (await fetch("/api/tables")).json();
      await load();
      if (!isFirebaseConfigured()) return "";
      try {
        await Promise.race([
          syncCloudFloor(latest.areas || []),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("timeout")), 8000)
          ),
        ]);
        return "";
      } catch {
        return "Saved on this PC, but phones were not updated. Check the internet, then press Re-upload in the Firebase section";
      }
    } catch (error) {
      return error instanceof Error
        ? error.message
        : "Could not check which tables are busy. Check the internet and try again";
    } finally {
      setBusy(false);
    }
  }

  async function addArea() {
    if (!areaName.trim()) return;
    const error = await changeLayout({
      action: "addArea",
      name: areaName.trim(),
      floor: areaFloor,
    });
    if (error) {
      setMessage(error);
      return;
    }
    setMessage(
      `Area "${areaName.trim()}" added${isPalaceFloor(areaFloor) ? " to Sama Palace" : ""}`
    );
    setAreaName("");
  }

  async function addTables() {
    if (!selectedArea) return;
    const error = await changeLayout({
      action: "addTables",
      areaId: selectedArea,
      count,
      prefix,
      capacity,
    });
    setMessage(error || `Added ${count} tables`);
  }

  async function saveEdit() {
    if (!editing) return;
    const error = await changeLayout(
      editing.kind === "area"
        ? {
            action: "updateArea",
            id: editing.id,
            name: editing.name,
            floor: editing.floor,
          }
        : {
            action: "updateTable",
            id: editing.id,
            name: editing.name,
            capacity: Number(editing.capacity),
          }
    );
    if (error) {
      setMessage(error);
      return;
    }
    setEditing(null);
    setMessage("Layout updated");
  }

  async function remove(kind: "area" | "table", id: string, label: string) {
    if (!window.confirm(`Delete ${label}? Past bills keep their table name.`)) return;
    const error = await changeLayout({
      action: kind === "area" ? "deleteArea" : "deleteTable",
      id,
    });
    setMessage(error || `Deleted ${label}`);
  }

  async function savePrinters() {
    for (const [label, value] of [
      ["Counter", counterPrinter],
      ["Kitchen", kitchenPrinter],
    ] as const) {
      const wifi = parseWifiPrinter(value);
      if (wifi && !wifi.host) {
        setMessage(`${label} Wi-Fi printer needs an IP address`);
        return;
      }
    }
    setSavingPrinters(true);
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          settings: {
            "printer.counter": counterPrinter,
            "printer.kitchen": kitchenPrinter,
            "printer.enabled": printingOn ? "1" : "0",
            "outlet.name": outletName.trim() || "Sama Mandi",
            "outlet.address": outletAddress.trim(),
            "outlet.contact": outletContact.trim(),
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage(data.error || "Could not save printers");
        return;
      }
      setMessage("Bill header & printer settings saved");
    } finally {
      setSavingPrinters(false);
    }
  }

  return (
    <div className="mx-auto max-w-[900px] space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Settings</h1>
        <p className="text-sm text-[var(--muted)]">
          Add, rename or delete areas and tables. A table with a running bill cannot be deleted.
        </p>
      </div>

      {message && (
        <div className="rounded-xl bg-[#e8f3f1] px-3 py-2 text-sm text-[var(--brand-dark)]">
          {message}
        </div>
      )}

      <FirebaseSyncPanel />

      <div className="card-surface flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h2 className="font-bold">Theme</h2>
          <p className="text-sm text-[var(--muted)]">Light mode or dark mode for this PC.</p>
        </div>
        <ThemeToggle />
      </div>

      <UpdatePanel />

      <StaffAccessPanel />

      <div className="card-surface space-y-3 p-4">
        <div>
          <h2 className="font-bold">Bill header & printers</h2>
          <p className="text-sm text-[var(--muted)]">
            Name, address and contact print on every bill — then choose counter & kitchen printers
          </p>
        </div>
        <div className="grid gap-3">
          <label className="block space-y-1 text-sm">
            <span className="font-semibold">Business name</span>
            <input
              value={outletName}
              onChange={(e) => setOutletName(e.target.value)}
              placeholder="e.g. Sama Mandi"
              className="h-12 w-full rounded-xl border border-[var(--line)] px-3"
            />
          </label>
          <label className="block space-y-1 text-sm">
            <span className="font-semibold">Address</span>
            <textarea
              value={outletAddress}
              onChange={(e) => setOutletAddress(e.target.value)}
              placeholder="Street, city, pincode"
              rows={2}
              className="w-full rounded-xl border border-[var(--line)] px-3 py-2"
            />
          </label>
          <label className="block space-y-1 text-sm">
            <span className="font-semibold">Contact number</span>
            <input
              value={outletContact}
              onChange={(e) => setOutletContact(e.target.value)}
              placeholder="e.g. 9876543210"
              className="h-12 w-full rounded-xl border border-[var(--line)] px-3"
            />
          </label>
        </div>
        <label className="flex items-start gap-3 rounded-xl bg-[#f8faf9] p-3 text-sm">
          <input
            type="checkbox"
            checked={printingOn}
            onChange={(e) => setPrintingOn(e.target.checked)}
            className="mt-0.5 h-5 w-5"
          />
          <span>
            <span className="block font-semibold">Print KOTs and bills on this PC</span>
            <span className="text-[var(--muted)]">
              Turn this on for one PC only, the one with the printer. It prints orders from
              every phone and PC, so a second one would print everything twice.
            </span>
          </span>
        </label>
        <div className="grid gap-3 md:grid-cols-2">
          <PrinterChoice
            label="Counter / bill printer"
            value={counterPrinter}
            printers={printers}
            onChange={setCounterPrinter}
          />
          <PrinterChoice
            label="Kitchen / KOT printer"
            value={kitchenPrinter}
            printers={printers}
            onChange={setKitchenPrinter}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            disabled={savingPrinters}
            onClick={() => void savePrinters()}
            className="touch-btn bg-[var(--brand)] px-5 text-white"
          >
            Save bill header & printers
          </button>
          <button
            type="button"
            className="touch-btn border border-[var(--line)] bg-white px-5"
            onClick={() => {
              void (async () => {
                const ticket = {
                  outlet: {
                    name: outletName || "Sama Mandi",
                    address: outletAddress,
                    contact: outletContact,
                  },
                  orderNumber: 0,
                  type: "DINE_IN",
                  tableName: "TEST",
                  items: [{ name: "Kitchen print test", quantity: 1 }],
                };
                const result = await printHtml(
                  kitchenTicketHtml(ticket),
                  kitchenPrinter || undefined,
                  true,
                  buildKitchenTicket(ticket)
                );
                setMessage(
                  result.ok
                    ? "Test KOT sent to kitchen printer"
                    : result.error || "Kitchen test print failed"
                );
              })();
            }}
          >
            Test kitchen print
          </button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="card-surface space-y-3 p-4">
          <h2 className="font-bold">Add dining area</h2>
          <input
            value={areaName}
            onChange={(e) => setAreaName(e.target.value)}
            placeholder="e.g. Rooftop"
            className="h-12 w-full rounded-xl border border-[var(--line)] px-3"
          />
          <div className="grid grid-cols-2 gap-2">
            {[
              { id: OWN_SOURCE_ID, label: "Sama Mandi" },
              { id: PALACE_FLOOR, label: "Sama Palace" },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setAreaFloor(f.id)}
                className={`touch-btn text-sm ${
                  areaFloor === f.id
                    ? "bg-[var(--brand)] text-white"
                    : "border border-[var(--line)] bg-white"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <p className="text-xs text-[var(--muted)]">
            Sama Palace areas show under the Sama Palace tab. Their bills go to
            Reports as money to collect from Sama Palace.
          </p>
          <button
            disabled={busy}
            onClick={() => void addArea()}
            className="touch-btn w-full bg-[var(--brand)] text-white disabled:opacity-60"
          >
            Add area
          </button>
        </div>

        <div className="card-surface space-y-3 p-4">
          <h2 className="font-bold">Add tables</h2>
          <select
            value={selectedArea}
            onChange={(e) => setSelectedArea(e.target.value)}
            className="h-12 w-full rounded-xl border border-[var(--line)] px-3"
          >
            {areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
                {isPalaceFloor(a.floor) ? " (Sama Palace)" : ""}
              </option>
            ))}
          </select>
          <div className="grid grid-cols-3 gap-2">
            <input
              type="number"
              min={1}
              max={50}
              value={count}
              onChange={(e) => setCount(Number(e.target.value) || 1)}
              className="h-12 rounded-xl border border-[var(--line)] px-3"
              placeholder="Count"
            />
            <input
              value={prefix}
              onChange={(e) => setPrefix(e.target.value)}
              className="h-12 rounded-xl border border-[var(--line)] px-3"
              placeholder="Prefix"
            />
            <input
              type="number"
              min={1}
              value={capacity}
              onChange={(e) => setCapacity(Number(e.target.value) || 4)}
              className="h-12 rounded-xl border border-[var(--line)] px-3"
              placeholder="Seats"
            />
          </div>
          <button
            disabled={busy || !selectedArea}
            onClick={() => void addTables()}
            className="touch-btn w-full bg-[var(--ink)] text-white disabled:opacity-60"
          >
            Add tables
          </button>
        </div>
      </div>

      <div className="card-surface overflow-hidden">
        <div className="border-b border-[var(--line)] px-4 py-3 font-bold">Current layout</div>
        {areas.length === 0 && (
          <div className="px-4 py-6 text-sm text-[var(--muted)]">No areas yet. Add one above.</div>
        )}
        {areas.map((area) => (
          <div key={area.id} className="border-b border-[var(--line)] px-4 py-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold">
                {area.name}{" "}
                {isPalaceFloor(area.floor) && <SourceTag source={PALACE_FLOOR} />}{" "}
                <span className="text-sm font-normal text-[var(--muted)]">
                  ({area.tables.length} tables)
                </span>
              </div>
              <div className="flex gap-2">
                <button
                  disabled={busy}
                  onClick={() =>
                    setEditing({
                      kind: "area",
                      id: area.id,
                      name: area.name,
                      capacity: "",
                      floor: area.floor || OWN_SOURCE_ID,
                    })
                  }
                  className="touch-btn flex h-10 items-center gap-1 border border-[var(--line)] bg-white px-3 text-sm"
                >
                  <Pencil size={14} />
                  Edit
                </button>
                <button
                  disabled={busy}
                  onClick={() => void remove("area", area.id, area.name)}
                  className="touch-btn flex h-10 items-center gap-1 border border-[var(--line)] bg-white px-3 text-sm text-[var(--danger)]"
                >
                  <Trash2 size={14} />
                  Delete
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {area.tables.map((t) => (
                <div
                  key={t.id}
                  className="flex items-center gap-1 rounded-xl bg-[#f3f7f5] py-1 pl-3 pr-1 text-sm font-semibold"
                >
                  {t.name} · {t.capacity}p
                  <button
                    disabled={busy}
                    title={`Edit ${t.name}`}
                    onClick={() =>
                      setEditing({
                        kind: "table",
                        id: t.id,
                        name: t.name,
                        capacity: String(t.capacity),
                      })
                    }
                    className="rounded-lg p-2 hover:bg-white"
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    disabled={busy}
                    title={`Delete ${t.name}`}
                    onClick={() => void remove("table", t.id, `table ${t.name}`)}
                    className="rounded-lg p-2 text-[var(--danger)] hover:bg-white"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        ))}

      {editing && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center">
          <div className="card-surface w-full max-w-sm space-y-3 p-4">
            <h3 className="text-lg font-bold">
              {editing.kind === "area" ? "Edit area" : "Edit table"}
            </h3>
            <label className="block text-sm">
              <span className="font-semibold">Name</span>
              <input
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                className="mt-1 h-12 w-full rounded-xl border border-[var(--line)] px-3"
                autoFocus
              />
            </label>
            {editing.kind === "area" && (
              <div className="space-y-1 text-sm">
                <span className="font-semibold">Floor</span>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { id: OWN_SOURCE_ID, label: "Sama Mandi" },
                    { id: PALACE_FLOOR, label: "Sama Palace" },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setEditing({ ...editing, floor: f.id })}
                      className={`touch-btn text-sm ${
                        editing.floor === f.id
                          ? "bg-[var(--brand)] text-white"
                          : "border border-[var(--line)] bg-white"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {editing.kind === "table" && (
              <label className="block text-sm">
                <span className="font-semibold">Seats</span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={editing.capacity}
                  onChange={(e) => setEditing({ ...editing, capacity: e.target.value })}
                  className="mt-1 h-12 w-full rounded-xl border border-[var(--line)] px-3"
                />
              </label>
            )}
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => setEditing(null)}
                className="touch-btn border border-[var(--line)] bg-white"
              >
                Cancel
              </button>
              <button
                disabled={busy}
                onClick={() => void saveEdit()}
                className="touch-btn bg-[var(--brand)] text-white disabled:opacity-60"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}
      </div>

      <div className="card-surface space-y-2 p-4 text-sm text-[var(--muted)]">
        <div className="font-semibold text-[var(--ink)]">Outlet defaults</div>
        <div>Channels: Counter dine-in + takeaway</div>
        <div>Kitchen stations: 1</div>
        <div>Language: English</div>
        <div>Devices: PC desktop app + Android browser</div>
      </div>
    </div>
  );
}
