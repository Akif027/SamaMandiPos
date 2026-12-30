"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { formatCurrency, formatMoney, todayBusinessDate } from "@/lib/utils";
import { formatDay } from "@/lib/dates";
import { formatQty, KIND_LABEL, type StockEntry, type StockRow } from "@/lib/stockLedger";
import { StockCalendar } from "@/components/StockCalendar";
import { AlertTriangle, Pencil, Plus, Trash2, X } from "lucide-react";

type Material = {
  id: string;
  name: string;
  unit: string;
  currentStock: number;
  lowStockAlert: number;
  costPerUnit: number;
};

type Supplier = { id: string; name: string };
type Purchase = {
  id: string;
  total: number;
  invoiceNo?: string | null;
  createdAt: string;
  supplier?: { name: string } | null;
  items?: Array<{ quantity: number; rawMaterial: { name: string; unit: string } }>;
};

const UNITS = ["kg", "g", "litre", "ml", "pcs", "packet", "box", "dozen"];
const MOVE_TYPE = { add: "STOCK_IN", use: "USAGE", waste: "WASTAGE" } as const;

/**
 * "new" and "edit" change the item itself; "add", "use" and "waste" move its
 * stock on the chosen day; "entry" corrects a saved movement.
 */
type Dialog = {
  mode: "new" | "edit" | "add" | "use" | "waste" | "entry";
  material?: Material;
  entry?: StockEntry;
  name: string;
  unit: string;
  quantity: string;
  cost: string;
  alert: string;
  note: string;
  customUnit?: boolean;
};

const inputClass = "h-12 w-full rounded-xl border border-[var(--line)] px-3";
const actionClass =
  "h-10 whitespace-nowrap rounded-xl bg-[#f3f4f6] px-2.5 text-sm font-semibold";

async function fetchInventory(date: string) {
  const res = await fetch(`/api/inventory?date=${date}`);
  if (!res.ok) throw new Error("Could not load inventory");
  return res.json();
}

export function InventoryPanel() {
  const today = todayBusinessDate();
  const [date, setDate] = useState(today);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [rows, setRows] = useState<StockRow[]>([]);
  const [entries, setEntries] = useState<StockEntry[]>([]);
  const [days, setDays] = useState<string[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [lowStock, setLowStock] = useState<Material[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<"stock" | "purchase">("stock");
  const [form, setForm] = useState({
    rawMaterialId: "",
    quantity: "",
    unitCost: "",
    supplierName: "",
    invoiceNo: "",
  });
  const [message, setMessage] = useState("");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [dialogError, setDialogError] = useState("");
  const [busy, setBusy] = useState(false);
  const loadId = useRef(0);
  const isToday = date === today;
  const dayName = isToday ? "today" : formatDay(date);

  const load = useCallback(() => {
    const id = ++loadId.current;
    return fetchInventory(date).then(
      (data) => {
        if (id !== loadId.current) return;
        const list: Material[] = data.materials || [];
        setMaterials(list);
        setRows(data.rows || []);
        setEntries(data.entries || []);
        setDays(data.days || []);
        setSuppliers(data.suppliers || []);
        setPurchases(data.purchases || []);
        setLowStock(data.lowStock || []);
        setLoaded(true);
        setForm((f) =>
          list.some((m) => m.id === f.rawMaterialId)
            ? f
            : { ...f, rawMaterialId: list[0]?.id || "" }
        );
      },
      () => {
        if (id === loadId.current) setMessage("Could not load inventory");
      }
    );
  }, [date]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Send a change to the server. Returns an error to show, or "" when saved. */
  async function send(body: Record<string, unknown>) {
    setBusy(true);
    try {
      const res = await fetch("/api/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) return String(data.error || "Could not save");
      await load();
      return "";
    } catch {
      return "Could not save. Please try again";
    } finally {
      setBusy(false);
    }
  }

  async function savePurchase() {
    if (!form.rawMaterialId || !(Number(form.quantity) > 0)) {
      setMessage("Select material and quantity");
      return;
    }
    const error = await send({
      action: "purchase",
      date,
      supplierName: form.supplierName,
      invoiceNo: form.invoiceNo || undefined,
      items: [
        {
          rawMaterialId: form.rawMaterialId,
          quantity: Number(form.quantity),
          unitCost: Number(form.unitCost) || 0,
        },
      ],
    });
    if (error) {
      setMessage(error);
      return;
    }
    setMessage(`Purchase recorded for ${dayName} and stock updated`);
    setForm((f) => ({ ...f, quantity: "", unitCost: "", invoiceNo: "" }));
  }

  function openDialog(mode: Dialog["mode"], material?: Material) {
    setDialogError("");
    setMessage("");
    setDialog({
      mode,
      material,
      name: material?.name || "",
      unit: material?.unit || "kg",
      quantity: mode === "edit" && material ? String(material.currentStock) : "",
      cost: material ? String(material.costPerUnit) : "",
      alert: material ? String(material.lowStockAlert) : "",
      note: "",
    });
  }

  function openEntry(entry: StockEntry) {
    setDialogError("");
    setMessage("");
    setDialog({
      mode: "entry",
      entry,
      name: entry.name,
      unit: entry.unit,
      quantity: String(Math.abs(entry.quantity)),
      cost: "",
      alert: "",
      note: entry.note,
    });
  }

  async function saveDialog(e: React.FormEvent) {
    e.preventDefault();
    if (!dialog) return;
    const { mode, material, entry, note } = dialog;
    const quantity = Number(dialog.quantity) || 0;
    if (mode !== "new" && mode !== "edit" && quantity <= 0) {
      setDialogError("Enter a quantity");
      return;
    }

    const error = await send(
      mode === "new" || mode === "edit"
        ? {
            action: "upsertMaterial",
            id: material?.id,
            name: dialog.name,
            unit: dialog.unit,
            currentStock: quantity,
            costPerUnit: Number(dialog.cost) || 0,
            lowStockAlert: Number(dialog.alert) || 0,
          }
        : mode === "entry"
          ? { action: "updateEntry", id: entry?.id, quantity, note }
          : {
              action: "adjustStock",
              rawMaterialId: material?.id,
              type: MOVE_TYPE[mode],
              quantity,
              note,
              date,
              costPerUnit: mode === "add" ? Number(dialog.cost) || 0 : undefined,
            }
    );
    if (error) {
      setDialogError(error);
      return;
    }
    setDialog(null);
    setMessage(`"${dialog.name.trim()}" saved`);
  }

  async function markOutOfStock(m: Material) {
    if (!confirm(`Mark "${m.name}" as out of stock? Its stock will be set to 0.`)) return;
    const error = await send({ action: "markOutOfStock", rawMaterialId: m.id });
    if (error) setDialogError(error);
    else {
      setDialog(null);
      setMessage(`"${m.name}" is now out of stock`);
    }
  }

  async function deleteMaterial(m: Material) {
    if (!confirm(`Delete "${m.name}" from inventory? Its past entries stay in the history.`)) return;
    const error = await send({ action: "deleteMaterial", id: m.id });
    if (error) setDialogError(error);
    else {
      setDialog(null);
      setMessage(`"${m.name}" deleted`);
    }
  }

  async function deleteEntry(entry: StockEntry) {
    const what = `${KIND_LABEL[entry.kind].toLowerCase()} ${formatQty(Math.abs(entry.quantity))} ${entry.unit} of ${entry.name}`;
    if (!confirm(`Delete this entry (${what})? The stock count will be adjusted.`)) return;
    const error = await send({ action: "deleteEntry", id: entry.id });
    setMessage(error || "Entry deleted");
  }

  const update = (change: Partial<Dialog>) =>
    setDialog((d) => (d ? { ...d, ...change } : d));
  const editing = dialog?.mode === "new" || dialog?.mode === "edit";
  const units = [...new Set([...UNITS, ...materials.map((m) => m.unit)])];
  const usedValue = rows.reduce((s, r) => s + r.usedValue, 0);
  const stockValue = rows.reduce((s, r) => s + (r.active ? r.stockValue : 0), 0);
  const usedCount = rows.filter((r) => r.used > 0).length;
  const showCorrected = rows.some((r) => r.corrected !== 0);

  return (
    <div className="mx-auto max-w-[1200px] space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-48 flex-1">
          <h1 className="text-2xl font-bold">Inventory</h1>
          <p className="text-sm text-[var(--muted)]">
            Stock is saved by day. Pick a date to see or fill in that day.
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <button
            onClick={() => openDialog("new")}
            className="touch-btn flex items-center gap-2 bg-[var(--brand)] px-4 text-white"
          >
            <Plus size={18} />
            Add item
          </button>
          <StockCalendar
            value={date}
            marked={days}
            onChange={(day) => {
              setMessage("");
              setDate(day);
            }}
          />
        </div>
      </div>

      {!isToday && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#e8f3f1] px-4 py-2 text-sm text-[var(--brand-dark)]">
          <span>
            Showing stock for <strong>{formatDay(date)}</strong>. Anything you record
            here is saved on that day.
          </span>
          <button onClick={() => setDate(today)} className="px-2 py-1 font-bold underline">
            Back to today
          </button>
        </div>
      )}

      {isToday && lowStock.length > 0 && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <AlertTriangle className="mt-0.5 text-[var(--warn)]" size={20} />
          <div>
            <div className="font-semibold text-[var(--warn)]">Low stock alerts</div>
            <div className="mt-1 text-sm">
              {lowStock
                .map((m) =>
                  m.currentStock <= 0
                    ? `${m.name} (out of stock)`
                    : `${m.name} (${formatQty(m.currentStock)} ${m.unit})`
                )
                .join(" · ")}
            </div>
          </div>
        </div>
      )}

      <div className="flex gap-2">
        <button
          onClick={() => setTab("stock")}
          className={`touch-btn px-4 ${tab === "stock" ? "bg-[var(--brand)] text-white" : "bg-white border border-[var(--line)]"}`}
        >
          Stock
        </button>
        <button
          onClick={() => setTab("purchase")}
          className={`touch-btn px-4 ${tab === "purchase" ? "bg-[var(--brand)] text-white" : "bg-white border border-[var(--line)]"}`}
        >
          Purchase
        </button>
      </div>

      {message && (
        <div role="status" className="rounded-xl bg-[#e8f3f1] px-3 py-2 text-sm text-[var(--brand-dark)]">
          {message}
        </div>
      )}

      {tab === "stock" ? (
        <>
          {rows.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-3">
              {[
                { label: `Items used ${isToday ? "today" : "this day"}`, value: String(usedCount) },
                { label: `Cost of stock used ${isToday ? "today" : "this day"}`, value: formatCurrency(usedValue) },
                { label: isToday ? "Value of stock in hand" : "Value of stock at day end", value: formatCurrency(stockValue) },
              ].map((c) => (
                <div key={c.label} className="card-surface p-4">
                  <div className="text-sm text-[var(--muted)]">{c.label}</div>
                  <div className="mt-1 text-2xl font-bold">{c.value}</div>
                </div>
              ))}
            </div>
          )}

          {/* contain keeps a wide table scrolling inside its card */}
          <div className="card-surface overflow-x-auto [contain:inline-size]">
            {rows.length === 0 ? (
              <div className="p-6 text-sm text-[var(--muted)]">
                {loaded ? "No stock items yet. Press Add item to add your own." : "Loading inventory…"}
              </div>
            ) : (
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--line)] bg-[#f8faf9] text-xs uppercase tracking-wide text-[var(--muted)]">
                  <tr>
                    <th className="px-4 py-3">Item</th>
                    <th className="px-2 py-3 text-right">Opening</th>
                    <th className="px-2 py-3 text-right">Added</th>
                    <th className="px-2 py-3 text-right">Used</th>
                    <th className="px-2 py-3 text-right">Wasted</th>
                    {showCorrected && <th className="px-2 py-3 text-right">Corrected</th>}
                    <th className="px-2 py-3 text-right">{isToday ? "In stock" : "Closing"}</th>
                    <th className="px-4 py-3">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const empty = r.currentStock <= 0;
                    return (
                      <tr key={r.id} className="border-b border-[var(--line)] last:border-0">
                        <td className="px-4 py-3">
                          <div className="font-semibold">
                            {r.name}
                            {!r.active && <span className="text-xs text-[var(--muted)]"> (deleted)</span>}
                          </div>
                          <div className="text-xs text-[var(--muted)]">
                            <span className="whitespace-nowrap">₹{formatMoney(r.costPerUnit)} / {r.unit}</span>
                            {" · "}
                            <span className="whitespace-nowrap">alert ≤ {formatQty(r.lowStockAlert)}</span>
                          </div>
                        </td>
                        <Qty value={r.opening} />
                        <Qty value={r.added} blankZero />
                        <Qty value={r.used} blankZero strong />
                        <Qty value={r.wasted} blankZero />
                        {showCorrected && <Qty value={r.corrected} blankZero />}
                        <td className="whitespace-nowrap px-2 py-3 text-right font-bold">
                          {r.closing <= 0 ? (
                            <span className="rounded-full bg-red-50 px-2 py-1 text-xs text-[var(--danger)]">
                              {r.closing < 0 ? `${formatQty(r.closing)} ${r.unit}` : "Out of stock"}
                            </span>
                          ) : (
                            `${formatQty(r.closing)} ${r.unit}`
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {r.active && (
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                disabled={empty}
                                onClick={() => openDialog("use", r)}
                                className="h-10 rounded-xl bg-[#e8f3f1] px-3 text-sm font-semibold text-[var(--brand-dark)] disabled:opacity-40"
                              >
                                Used
                              </button>
                              <button onClick={() => openDialog("add", r)} className={actionClass}>
                                Add stock
                              </button>
                              <button
                                disabled={empty}
                                onClick={() => openDialog("waste", r)}
                                className={`${actionClass} disabled:opacity-40`}
                              >
                                Waste
                              </button>
                              <button onClick={() => openDialog("edit", r)} className={actionClass}>
                                Edit
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {(rows.length > 0 || entries.length > 0) && (
            <div className="card-surface overflow-hidden">
              <div className="border-b border-[var(--line)] px-4 py-3 font-bold">
                Entries {isToday ? "today" : `on ${formatDay(date)}`}
              </div>
              {entries.length === 0 ? (
                <div className="p-6 text-sm text-[var(--muted)]">
                  Nothing recorded {isToday ? "today" : "on this day"}. Press Used on an item to record what the kitchen took.
                </div>
              ) : (
                entries.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-center justify-between gap-3 border-b border-[var(--line)] px-4 py-2 last:border-0"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold">
                        {entry.name} · {KIND_LABEL[entry.kind]}
                      </div>
                      <div className="text-xs text-[var(--muted)]">
                        {[
                          isToday &&
                            new Date(entry.time).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }),
                          entry.note,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <span className={`mr-2 font-bold ${entry.quantity > 0 ? "text-[var(--brand-dark)]" : ""}`}>
                        {entry.quantity > 0 ? "+" : "−"}
                        {formatQty(Math.abs(entry.quantity))} {entry.unit}
                      </span>
                      {entry.editable && (
                        <>
                          <button aria-label={`Edit ${entry.name} entry`} onClick={() => openEntry(entry)} className="rounded-lg p-2.5">
                            <Pencil size={16} />
                          </button>
                          <button
                            aria-label={`Delete ${entry.name} entry`}
                            disabled={busy}
                            onClick={() => void deleteEntry(entry)}
                            className="rounded-lg p-2.5 text-[var(--danger)]"
                          >
                            <Trash2 size={16} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="card-surface space-y-3 p-4">
            <div className="flex items-center gap-2 font-bold">
              <Plus size={18} /> Record purchase {isToday ? "" : `for ${formatDay(date)}`}
            </div>
            {materials.length === 0 && (
              <p className="text-sm text-[var(--muted)]">Add a stock item first.</p>
            )}
            <select
              aria-label="Item"
              value={form.rawMaterialId}
              onChange={(e) => setForm({ ...form, rawMaterialId: e.target.value })}
              className={inputClass}
            >
              {materials.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.unit})
                </option>
              ))}
            </select>
            <input
              list="supplier-names"
              placeholder="Supplier (optional)"
              value={form.supplierName}
              onChange={(e) => setForm({ ...form, supplierName: e.target.value })}
              className={inputClass}
            />
            <datalist id="supplier-names">
              {suppliers.map((s) => (
                <option key={s.id} value={s.name} />
              ))}
            </datalist>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                min={0}
                step="any"
                placeholder="Quantity"
                value={form.quantity}
                onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                className={inputClass}
              />
              <input
                type="number"
                min={0}
                step="any"
                placeholder="Unit cost"
                value={form.unitCost}
                onChange={(e) => setForm({ ...form, unitCost: e.target.value })}
                className={inputClass}
              />
            </div>
            <input
              placeholder="Invoice no."
              value={form.invoiceNo}
              onChange={(e) => setForm({ ...form, invoiceNo: e.target.value })}
              className={inputClass}
            />
            <button
              disabled={busy || !materials.length}
              onClick={() => void savePurchase()}
              className="touch-btn w-full bg-[var(--brand)] text-white disabled:opacity-60"
            >
              Save purchase
            </button>
          </div>

          <div className="card-surface overflow-hidden">
            <div className="border-b border-[var(--line)] px-4 py-3 font-bold">
              Recent purchases
            </div>
            {purchases.length === 0 ? (
              <div className="p-6 text-sm text-[var(--muted)]">No purchases yet</div>
            ) : (
              purchases.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3"
                >
                  <div>
                    <div className="font-semibold">
                      {p.supplier?.name || "Direct purchase"}
                    </div>
                    <div className="text-sm">
                      {(p.items || [])
                        .map((i) => `${formatQty(i.quantity)} ${i.rawMaterial.unit} ${i.rawMaterial.name}`)
                        .join(", ")}
                    </div>
                    <div className="text-xs text-[var(--muted)]">
                      {p.invoiceNo || "No invoice"} ·{" "}
                      {new Date(p.createdAt).toLocaleDateString("en-IN", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    </div>
                  </div>
                  <div className="font-bold">{formatCurrency(p.total)}</div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {dialog && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center">
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="stock-dialog-title"
            onSubmit={(e) => void saveDialog(e)}
            className="card-surface max-h-[95vh] w-full max-w-md space-y-3 overflow-y-auto p-4"
          >
            <div className="flex items-center justify-between">
              <h2 id="stock-dialog-title" className="text-lg font-bold">
                {dialog.mode === "new" && "Add item"}
                {dialog.mode === "edit" && `Edit ${dialog.material?.name}`}
                {dialog.mode === "add" && `Add stock: ${dialog.material?.name}`}
                {dialog.mode === "use" && `Stock used: ${dialog.material?.name}`}
                {dialog.mode === "waste" && `Waste: ${dialog.material?.name}`}
                {dialog.entry && `Edit entry: ${dialog.entry.name} (${KIND_LABEL[dialog.entry.kind].toLowerCase()})`}
              </h2>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setDialog(null)}
                className="p-2"
              >
                <X size={20} />
              </button>
            </div>

            {!editing && (
              <p className="text-sm text-[var(--muted)]">
                {dialog.material &&
                  `In stock now: ${formatQty(dialog.material.currentStock)} ${dialog.material.unit} · `}
                Saved for {dayName}
              </p>
            )}

            {editing && (
              <div className="grid grid-cols-3 gap-2">
                <Field label="Name" className="col-span-2">
                  <input
                    autoFocus
                    required
                    value={dialog.name}
                    onChange={(e) => update({ name: e.target.value })}
                    className={inputClass}
                  />
                </Field>
                <Field label="Unit">
                  <select
                    value={dialog.customUnit ? "__custom" : dialog.unit}
                    onChange={(e) =>
                      update(
                        e.target.value === "__custom"
                          ? { customUnit: true, unit: "" }
                          : { customUnit: false, unit: e.target.value }
                      )
                    }
                    className={inputClass}
                  >
                    {units.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                    <option value="__custom">Other…</option>
                  </select>
                </Field>
                {dialog.customUnit && (
                  <Field label="Your unit name" className="col-span-3">
                    <input
                      required
                      autoFocus
                      maxLength={20}
                      placeholder="e.g. tray, bag, tin"
                      value={dialog.unit}
                      onChange={(e) => update({ unit: e.target.value })}
                      className={inputClass}
                    />
                  </Field>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <Field
                label={
                  dialog.mode === "waste"
                    ? `Wasted quantity (${dialog.unit})`
                    : dialog.mode === "use"
                      ? `Quantity used (${dialog.unit})`
                      : dialog.mode === "add"
                        ? `Quantity to add (${dialog.unit})`
                        : dialog.mode === "entry"
                          ? `Quantity (${dialog.unit})`
                          : dialog.mode === "edit"
                            ? `Stock now (${dialog.unit})`
                            : `Stock quantity (${dialog.unit})`
                }
              >
                <input
                  type="number"
                  // Stock can already be below zero when more was sold than counted
                  min={dialog.mode === "edit" ? undefined : 0}
                  step="any"
                  autoFocus={!editing}
                  value={dialog.quantity}
                  onChange={(e) => update({ quantity: e.target.value })}
                  className={inputClass}
                />
              </Field>
              {(editing || dialog.mode === "add") && (
                <Field label={`Cost per ${dialog.unit} (₹)`}>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={dialog.cost}
                    onChange={(e) => update({ cost: e.target.value })}
                    className={inputClass}
                  />
                </Field>
              )}
            </div>

            {dialog.mode === "edit" && (
              <p className="text-xs text-[var(--muted)]">
                Changing the stock here is saved as a correction. Use the Used button to count daily usage.
              </p>
            )}

            {editing ? (
              <Field label={`Alert me when stock is at or below (${dialog.unit})`}>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={dialog.alert}
                  onChange={(e) => update({ alert: e.target.value })}
                  className={inputClass}
                />
              </Field>
            ) : (
              <Field label="Note (optional)">
                <input
                  maxLength={200}
                  value={dialog.note}
                  onChange={(e) => update({ note: e.target.value })}
                  className={inputClass}
                />
              </Field>
            )}

            {dialogError && (
              <div role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-[var(--danger)]">
                {dialogError}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDialog(null)}
                className="touch-btn bg-[#f3f4f6]"
              >
                Cancel
              </button>
              <button
                disabled={busy}
                className="touch-btn bg-[var(--brand)] text-white disabled:opacity-60"
              >
                Save
              </button>
            </div>

            {dialog.mode === "edit" && dialog.material && (
              <div className="grid grid-cols-2 gap-2 border-t border-[var(--line)] pt-3">
                <button
                  type="button"
                  disabled={busy || dialog.material.currentStock === 0}
                  onClick={() => void markOutOfStock(dialog.material!)}
                  className="touch-btn bg-red-50 text-[var(--danger)] disabled:opacity-40"
                >
                  Out of stock
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void deleteMaterial(dialog.material!)}
                  className="touch-btn flex items-center justify-center gap-2 bg-red-50 text-[var(--danger)]"
                >
                  <Trash2 size={16} />
                  Delete item
                </button>
              </div>
            )}
          </form>
        </div>
      )}
    </div>
  );
}

function Qty({ value, blankZero, strong }: { value: number; blankZero?: boolean; strong?: boolean }) {
  const blank = blankZero && value === 0;
  return (
    <td
      className={`whitespace-nowrap px-2 py-3 text-right ${
        blank ? "text-[var(--muted)]" : strong ? "font-bold text-[var(--brand-dark)]" : ""
      }`}
    >
      {blank ? "–" : formatQty(value)}
    </td>
  );
}

function Field({
  label,
  className = "",
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-xs font-semibold text-[var(--muted)]">
        {label}
      </span>
      {children}
    </label>
  );
}
