"use client";

import { useCallback, useEffect, useState } from "react";
import { formatCurrency, formatMoney } from "@/lib/utils";
import { AlertTriangle, Plus, X } from "lucide-react";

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
};

const UNITS = ["kg", "g", "litre", "ml", "pcs", "packet", "box", "dozen"];

/** "new" and "edit" change the item itself; "add" and "waste" move its stock. */
type Dialog = {
  mode: "new" | "edit" | "add" | "waste";
  material?: Material;
  name: string;
  unit: string;
  quantity: string;
  cost: string;
  alert: string;
};

const inputClass = "h-12 w-full rounded-xl border border-[var(--line)] px-3";
const actionClass =
  "touch-btn whitespace-nowrap border border-[var(--line)] bg-white px-2.5 text-sm";

export function InventoryPanel() {
  const [materials, setMaterials] = useState<Material[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [lowStock, setLowStock] = useState<Material[]>([]);
  const [tab, setTab] = useState<"stock" | "purchase">("stock");
  const [form, setForm] = useState({
    rawMaterialId: "",
    quantity: "",
    unitCost: "",
    supplierId: "",
    invoiceNo: "",
  });
  const [message, setMessage] = useState("");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [dialogError, setDialogError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/inventory");
    if (!res.ok) {
      setMessage("Could not load inventory");
      return;
    }
    const data = await res.json();
    setMaterials(data.materials || []);
    setSuppliers(data.suppliers || []);
    setPurchases(data.purchases || []);
    setLowStock(data.lowStock || []);
    setForm((f) =>
      f.rawMaterialId || !data.materials?.[0]
        ? f
        : { ...f, rawMaterialId: data.materials[0].id }
    );
  }, []);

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
      supplierId: form.supplierId || undefined,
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
    setMessage("Purchase recorded and stock updated");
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
      quantity:
        mode === "edit" && material
          ? String(Number(material.currentStock.toFixed(3)))
          : "",
      cost: material ? String(material.costPerUnit) : "",
      alert: material ? String(material.lowStockAlert) : "",
    });
  }

  async function saveDialog(e: React.FormEvent) {
    e.preventDefault();
    if (!dialog) return;
    const { mode, material } = dialog;
    const moving = mode === "add" || mode === "waste";
    const quantity = Number(dialog.quantity) || 0;
    if (moving && quantity <= 0) {
      setDialogError("Enter a quantity");
      return;
    }

    const error = await send(
      moving
        ? {
            action: "adjustStock",
            rawMaterialId: material?.id,
            quantity,
            type: mode === "waste" ? "WASTAGE" : "ADJUSTMENT",
            costPerUnit: mode === "add" ? Number(dialog.cost) || 0 : undefined,
          }
        : {
            action: "upsertMaterial",
            id: material?.id,
            name: dialog.name,
            unit: dialog.unit,
            currentStock: quantity,
            costPerUnit: Number(dialog.cost) || 0,
            lowStockAlert: Number(dialog.alert) || 0,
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
    if (!confirm(`Mark "${m.name}" as out of stock? Its stock will be set to 0.`)) {
      return;
    }
    const error = await send({ action: "markOutOfStock", rawMaterialId: m.id });
    setMessage(error || `"${m.name}" is now out of stock`);
  }

  const update = (change: Partial<Dialog>) =>
    setDialog((d) => (d ? { ...d, ...change } : d));
  const editing = dialog?.mode === "new" || dialog?.mode === "edit";

  return (
    <div className="mx-auto max-w-[1200px] space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Inventory</h1>
          <p className="text-sm text-[var(--muted)]">
            Stock, cost, purchases and low-stock alerts
          </p>
        </div>
        <button
          onClick={() => openDialog("new")}
          className="touch-btn flex items-center gap-2 bg-[var(--brand)] px-4 text-white"
        >
          <Plus size={18} />
          Add item
        </button>
      </div>

      {lowStock.length > 0 && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <AlertTriangle className="mt-0.5 text-[var(--warn)]" size={20} />
          <div>
            <div className="font-semibold text-[var(--warn)]">Low stock alerts</div>
            <div className="mt-1 text-sm">
              {lowStock
                .map((m) =>
                  m.currentStock <= 0
                    ? `${m.name} (out of stock)`
                    : `${m.name} (${formatMoney(m.currentStock)} ${m.unit})`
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
        <div className="rounded-xl bg-[#e8f3f1] px-3 py-2 text-sm text-[var(--brand-dark)]">
          {message}
        </div>
      )}

      {tab === "stock" ? (
        <div className="card-surface overflow-hidden">
          <div className="hidden grid-cols-12 gap-2 border-b border-[var(--line)] bg-[#f8faf9] px-4 py-3 text-xs font-bold uppercase tracking-wide text-[var(--muted)] md:grid">
            <div className="col-span-3">Material</div>
            <div className="col-span-2">Stock</div>
            <div className="col-span-1">Alert</div>
            <div className="col-span-2">Cost</div>
            <div className="col-span-4">Actions</div>
          </div>
          {materials.length === 0 && (
            <div className="p-6 text-sm text-[var(--muted)]">
              No items yet. Press Add item to start.
            </div>
          )}
          {materials.map((m) => {
            const out = m.currentStock <= 0;
            return (
              <div
                key={m.id}
                className="grid grid-cols-1 gap-2 border-b border-[var(--line)] px-4 py-3 md:grid-cols-12 md:items-center"
              >
                <div className="md:col-span-3 font-semibold">{m.name}</div>
                <div className="md:col-span-2">
                  {out ? (
                    <span className="rounded-full bg-red-50 px-3 py-1 text-xs font-bold text-[var(--danger)]">
                      Out of stock
                    </span>
                  ) : (
                    `${formatMoney(m.currentStock)} ${m.unit}`
                  )}
                </div>
                <div className="md:col-span-1 text-sm text-[var(--muted)]">
                  ≤ {formatMoney(m.lowStockAlert)}
                </div>
                <div className="md:col-span-2">
                  ₹{formatMoney(m.costPerUnit)}
                  <span className="text-sm text-[var(--muted)]"> / {m.unit}</span>
                </div>
                <div className="flex flex-wrap gap-2 md:col-span-4">
                  <button
                    onClick={() => openDialog("add", m)}
                    className={actionClass}
                  >
                    Add stock
                  </button>
                  <button
                    onClick={() => openDialog("edit", m)}
                    className={actionClass}
                  >
                    Edit
                  </button>
                  {!out && (
                    <>
                      <button
                        onClick={() => openDialog("waste", m)}
                        className={actionClass}
                      >
                        Waste
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => void markOutOfStock(m)}
                        className="touch-btn whitespace-nowrap bg-red-50 px-2.5 text-sm text-[var(--danger)]"
                      >
                        Out of stock
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="card-surface space-y-3 p-4">
            <div className="flex items-center gap-2 font-bold">
              <Plus size={18} /> Record purchase
            </div>
            <select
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
            <select
              value={form.supplierId}
              onChange={(e) => setForm({ ...form, supplierId: e.target.value })}
              className={inputClass}
            >
              <option value="">No supplier</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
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
              disabled={busy}
              onClick={() => void savePurchase()}
              className="touch-btn w-full bg-[var(--brand)] text-white"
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
                    <div className="text-xs text-[var(--muted)]">
                      {p.invoiceNo || "No invoice"} ·{" "}
                      {new Date(p.createdAt).toLocaleString()}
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
            onSubmit={(e) => void saveDialog(e)}
            className="card-surface w-full max-w-md space-y-3 p-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">
                {dialog.mode === "new" && "Add item"}
                {dialog.mode === "edit" && `Edit ${dialog.material?.name}`}
                {dialog.mode === "add" && `Add stock: ${dialog.material?.name}`}
                {dialog.mode === "waste" && `Waste: ${dialog.material?.name}`}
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

            {!editing && dialog.material && (
              <p className="text-sm text-[var(--muted)]">
                In stock now: {formatMoney(dialog.material.currentStock)}{" "}
                {dialog.material.unit}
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
                    value={dialog.unit}
                    onChange={(e) => update({ unit: e.target.value })}
                    className={inputClass}
                  >
                    {[...new Set([...UNITS, dialog.unit])].map((u) => (
                      <option key={u}>{u}</option>
                    ))}
                  </select>
                </Field>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <Field
                label={
                  dialog.mode === "waste"
                    ? `Wasted quantity (${dialog.unit})`
                    : dialog.mode === "add"
                      ? `Quantity to add (${dialog.unit})`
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
              {dialog.mode !== "waste" && (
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

            {editing && (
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
            )}

            {dialogError && (
              <div className="rounded-xl bg-red-50 px-3 py-2 text-sm text-[var(--danger)]">
                {dialogError}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDialog(null)}
                className="touch-btn border border-[var(--line)]"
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
          </form>
        </div>
      )}
    </div>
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
