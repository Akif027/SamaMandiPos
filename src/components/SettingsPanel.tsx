"use client";

import { useCallback, useEffect, useState } from "react";
import { kitchenTicketHtml, listPrinters, printHtml } from "@/lib/print";
import { StaffAccessPanel } from "@/components/StaffAccessPanel";
import { FirebaseSyncPanel } from "@/components/FirebaseSyncPanel";

type Area = {
  id: string;
  name: string;
  tables: Array<{ id: string; name: string; capacity: number; status: string }>;
};

type PrinterOption = { name: string; isDefault?: boolean };

export function SettingsPanel() {
  const [areas, setAreas] = useState<Area[]>([]);
  const [areaName, setAreaName] = useState("");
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

  const load = useCallback(async () => {
    const [tablesRes, settingsRes] = await Promise.all([
      fetch("/api/tables"),
      fetch("/api/settings"),
    ]);
    const tables = await tablesRes.json();
    const settingsData = await settingsRes.json();
    const s = settingsData.settings || {};
    setAreas(tables.areas || []);
    setSelectedArea((current) => current || tables.areas?.[0]?.id || "");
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

  async function addArea() {
    if (!areaName.trim()) return;
    const res = await fetch("/api/tables", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "addArea", name: areaName.trim() }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMessage(data.error || "Failed");
      return;
    }
    setAreaName("");
    setMessage(`Area "${data.area.name}" added`);
    await load();
  }

  async function addTables() {
    if (!selectedArea) return;
    const res = await fetch("/api/tables", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "addTables",
        areaId: selectedArea,
        count,
        prefix,
        capacity,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMessage(data.error || "Failed");
      return;
    }
    setMessage(`Added ${data.added} tables`);
    await load();
  }

  async function savePrinters() {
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
          Flexible outlet size — add areas and tables as you grow
        </p>
      </div>

      {message && (
        <div className="rounded-xl bg-[#e8f3f1] px-3 py-2 text-sm text-[var(--brand-dark)]">
          {message}
        </div>
      )}

      <FirebaseSyncPanel />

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
          <label className="block space-y-1 text-sm">
            <span className="font-semibold">Counter / bill printer</span>
            <select
              value={counterPrinter}
              onChange={(e) => setCounterPrinter(e.target.value)}
              className="h-12 w-full rounded-xl border border-[var(--line)] bg-white px-3"
            >
              <option value="">System default</option>
              {printers.map((p) => (
                <option key={`c-${p.name}`} value={p.name}>
                  {p.name}
                  {p.isDefault ? " (default)" : ""}
                </option>
              ))}
            </select>
            {printers.length === 0 && (
              <input
                value={counterPrinter}
                onChange={(e) => setCounterPrinter(e.target.value)}
                placeholder="Or type Windows printer name"
                className="mt-2 h-11 w-full rounded-xl border border-[var(--line)] px-3"
              />
            )}
          </label>
          <label className="block space-y-1 text-sm">
            <span className="font-semibold">Kitchen / KOT printer</span>
            <select
              value={kitchenPrinter}
              onChange={(e) => setKitchenPrinter(e.target.value)}
              className="h-12 w-full rounded-xl border border-[var(--line)] bg-white px-3"
            >
              <option value="">System default</option>
              {printers.map((p) => (
                <option key={`k-${p.name}`} value={p.name}>
                  {p.name}
                  {p.isDefault ? " (default)" : ""}
                </option>
              ))}
            </select>
            {printers.length === 0 && (
              <input
                value={kitchenPrinter}
                onChange={(e) => setKitchenPrinter(e.target.value)}
                placeholder="Or type Windows printer name"
                className="mt-2 h-11 w-full rounded-xl border border-[var(--line)] px-3"
              />
            )}
          </label>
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
                const html = kitchenTicketHtml({
                  outlet: {
                    name: outletName || "Sama Mandi",
                    address: outletAddress,
                    contact: outletContact,
                  },
                  orderNumber: 0,
                  type: "DINE_IN",
                  tableName: "TEST",
                  items: [{ name: "Kitchen print test", quantity: 1 }],
                });
                const result = await printHtml(
                  html,
                  kitchenPrinter || undefined,
                  true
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
          <button onClick={() => void addArea()} className="touch-btn w-full bg-[var(--brand)] text-white">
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
          <button onClick={() => void addTables()} className="touch-btn w-full bg-[var(--ink)] text-white">
            Add tables
          </button>
        </div>
      </div>

      <div className="card-surface overflow-hidden">
        <div className="border-b border-[var(--line)] px-4 py-3 font-bold">Current layout</div>
        {areas.map((area) => (
          <div key={area.id} className="border-b border-[var(--line)] px-4 py-4">
            <div className="mb-2 font-semibold">
              {area.name}{" "}
              <span className="text-sm font-normal text-[var(--muted)]">
                ({area.tables.length} tables)
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {area.tables.map((t) => (
                <div
                  key={t.id}
                  className="rounded-xl bg-[#f3f7f5] px-3 py-2 text-sm font-semibold"
                >
                  {t.name} · {t.capacity}p
                </div>
              ))}
            </div>
          </div>
        ))}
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
