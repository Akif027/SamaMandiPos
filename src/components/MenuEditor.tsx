"use client";

import { useCallback, useEffect, useState } from "react";
import { formatCurrency } from "@/lib/utils";
import { getSource, OWN_SOURCE_ID, SOURCES } from "@/lib/sources";
import { isFirebaseConfigured } from "@/lib/firebase/client";
import {
  archiveCloudMenuItem,
  saveCloudMenuItem,
  uploadCloudMenu,
} from "@/lib/cloud/pos";
import { SourceTag } from "@/components/SourceTag";
import { CloudUpload, Plus, Trash2, RefreshCw } from "lucide-react";

type Variant = { id: string; name: string; priceDelta: number; active?: boolean };
type SizeMode = "single" | "pieces" | "portions";

const PIECES = ["1 Pc", "2 Pc", "3 Pc", "4 Pc"] as const;

function blankPieces() {
  return PIECES.map((name) => ({ name, on: true, price: "" }));
}

function SizeFields({
  mode,
  pieces,
  half,
  full,
  family,
  fullPrice,
  familyPrice,
  onChange,
}: {
  mode: SizeMode;
  pieces: Array<{ name: string; on: boolean; price: string }>;
  half: boolean;
  full: boolean;
  family: boolean;
  fullPrice: string;
  familyPrice: string;
  onChange: (next: {
    mode?: SizeMode;
    pieces?: Array<{ name: string; on: boolean; price: string }>;
    half?: boolean;
    full?: boolean;
    family?: boolean;
    fullPrice?: string;
    familyPrice?: string;
  }) => void;
}) {
  return (
    <div className="space-y-2 text-sm">
      <div className="font-semibold">Sizes</div>
      <div className="flex flex-wrap gap-2">
        {(
          [
            ["single", "One price"],
            ["pieces", "1 Pc · 2 Pc · 3 Pc · 4 Pc"],
            ["portions", "Half · Full · Family"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => onChange({ mode: id })}
            className={`touch-btn px-3 text-sm ${
              mode === id
                ? "bg-[var(--brand)] text-white"
                : "border border-[var(--line)] bg-white"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {mode === "pieces" && (
        <div className="grid gap-2 sm:grid-cols-2">
          {pieces.map((piece, index) => (
            <label key={piece.name} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={piece.on}
                onChange={(e) => {
                  const next = pieces.map((row, i) =>
                    i === index ? { ...row, on: e.target.checked } : row
                  );
                  onChange({ pieces: next });
                }}
              />
              <span className="w-12 font-semibold">{piece.name}</span>
              <input
                type="number"
                min={0}
                value={piece.price}
                disabled={!piece.on}
                onChange={(e) => {
                  const next = pieces.map((row, i) =>
                    i === index ? { ...row, price: e.target.value } : row
                  );
                  onChange({ pieces: next });
                }}
                placeholder="Price ₹"
                className="h-11 w-28 rounded-xl border border-[var(--line)] px-3 disabled:bg-[#f3f4f3]"
              />
            </label>
          ))}
        </div>
      )}
      {mode === "portions" && (
        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={half}
              onChange={(e) => onChange({ half: e.target.checked })}
            />
            Half
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={full}
              onChange={(e) => onChange({ full: e.target.checked })}
            />
            Full ₹
            <input
              type="number"
              value={fullPrice}
              onChange={(e) => onChange({ fullPrice: e.target.value })}
              className="w-20 rounded border border-[var(--line)] px-1"
            />
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={family}
              onChange={(e) => onChange({ family: e.target.checked })}
            />
            Family ₹
            <input
              type="number"
              value={familyPrice}
              onChange={(e) => onChange({ familyPrice: e.target.value })}
              className="w-20 rounded border border-[var(--line)] px-1"
            />
          </label>
        </div>
      )}
    </div>
  );
}

function sizesFromItem(item: MenuItem): {
  mode: SizeMode;
  pieces: Array<{ name: string; on: boolean; price: string }>;
  half: boolean;
  full: boolean;
  family: boolean;
  fullPrice: string;
  familyPrice: string;
  basePrice: string;
} {
  const names = item.variants.map((v) => v.name);
  const pieces = names.some((name) => PIECES.includes(name as (typeof PIECES)[number]));
  const portions = names.some((name) => name === "Half" || name === "Full" || name === "Family");
  return {
    mode: pieces ? "pieces" : portions ? "portions" : "single",
    pieces: PIECES.map((name) => {
      const variant = item.variants.find((v) => v.name === name);
      return {
        name,
        on: Boolean(variant),
        price: variant ? String(item.basePrice + variant.priceDelta) : "",
      };
    }),
    half: names.includes("Half"),
    full: names.includes("Full"),
    family: names.includes("Family"),
    fullPrice: String(
      item.basePrice + (item.variants.find((v) => v.name === "Full")?.priceDelta || 0)
    ),
    familyPrice: String(
      item.basePrice + (item.variants.find((v) => v.name === "Family")?.priceDelta || 0)
    ),
    basePrice: String(item.basePrice),
  };
}

function buildSizes(input: {
  mode: SizeMode;
  basePrice: string;
  pieces: Array<{ name: string; on: boolean; price: string }>;
  half: boolean;
  full: boolean;
  family: boolean;
  fullPrice: string;
  familyPrice: string;
}): { basePrice: number; variants: Array<{ name: string; priceDelta: number }> } | string {
  if (input.mode === "pieces") {
    const chosen = input.pieces.filter((piece) => piece.on);
    if (!chosen.length) return "Choose at least one piece size";
    const prices = chosen.map((piece) => Number(piece.price));
    if (prices.some((price) => !Number.isFinite(price) || price <= 0)) {
      return "Enter a price for each piece size";
    }
    const basePrice = prices[0];
    return {
      basePrice,
      variants: chosen.map((piece, i) => ({
        name: piece.name,
        priceDelta: prices[i] - basePrice,
      })),
    };
  }

  if (input.mode === "portions") {
    if (!input.half && !input.full && !input.family) return "Choose Half, Full or Family";
    const half = Number(input.basePrice);
    const full = Number(input.fullPrice);
    const family = Number(input.familyPrice);
    if (input.half && (!Number.isFinite(half) || half <= 0)) return "Enter the Half price";
    if (input.full && (!Number.isFinite(full) || full <= 0)) return "Enter the Full price";
    if (input.family && (!Number.isFinite(family) || family <= 0)) return "Enter the Family price";
    const basePrice = input.half ? half : input.full ? full : family;
    const variants: Array<{ name: string; priceDelta: number }> = [];
    if (input.half) variants.push({ name: "Half", priceDelta: 0 });
    if (input.full) variants.push({ name: "Full", priceDelta: full - basePrice });
    if (input.family) variants.push({ name: "Family", priceDelta: family - basePrice });
    return { basePrice, variants };
  }

  const basePrice = Number(input.basePrice);
  if (!Number.isFinite(basePrice) || basePrice <= 0) return "Enter the price";

  return { basePrice, variants: [] };
}
type MenuItem = {
  id: string;
  name: string;
  basePrice: number;
  available: boolean;
  isFavorite: boolean;
  description?: string | null;
  source: string;
  printKitchen?: boolean;
  variants: Variant[];
};
type Category = {
  id: string;
  name: string;
  color: string;
  items: MenuItem[];
};

/**
 * Send a menu change to Firebase, which the POS and phones read from.
 * Returns a note for the user when it did not go through. Firestore writes wait
 * forever while offline, hence the timeout.
 */
async function syncToCloud(write: () => Promise<void>) {
  if (!isFirebaseConfigured()) return "";
  try {
    await Promise.race([
      write(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Firebase timed out")), 8000)
      ),
    ]);
    return "";
  } catch {
    return " — but Firebase was not updated, so the POS and phones may not show it. Check internet, then press Save to Firebase";
  }
}

export function MenuEditor() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    name: "",
    categoryId: "",
    basePrice: "",
    description: "",
    isFavorite: false,
    source: OWN_SOURCE_ID as string,
    mode: "single" as SizeMode,
    pieces: blankPieces() as Array<{ name: string; on: boolean; price: string }>,
    half: false,
    full: false,
    family: false,
    fullPrice: "",
    familyPrice: "",
  });
  const [editingId, setEditingId] = useState("");
  const [edit, setEdit] = useState(() => ({
    mode: "single" as SizeMode,
    pieces: blankPieces() as Array<{ name: string; on: boolean; price: string }>,
    half: false,
    full: false,
    family: false,
    fullPrice: "",
    familyPrice: "",
    basePrice: "",
  }));

  const load = useCallback(async () => {
    const res = await fetch("/api/menu?all=1");
    if (!res.ok) {
      setMessage("Could not load the menu");
      return;
    }
    const data = await res.json();
    setCategories(data.categories || []);
    setForm((f) => {
      const categoryId = f.categoryId || data.categories?.[0]?.id || "";
      const category = (data.categories || []).find((c: Category) => c.id === categoryId);
      const mandiPieces = /^(Chicken|Mutton) Mandi$/i.test(category?.name || "");
      return {
        ...f,
        categoryId,
        mode: !f.categoryId && mandiPieces ? "pieces" : f.mode,
      };
    });
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveToFirebase() {
    setBusy(true);
    setMessage("Saving menu to Firebase…");
    try {
      const res = await fetch("/api/menu?all=1");
      const data = (await res.json()) as { categories: Category[] };
      const failed = await syncToCloud(() =>
        uploadCloudMenu(
          data.categories.map((c, ci) => ({
            ...c,
            sortOrder: ci + 1,
            items: c.items.map((item, i) => ({ ...item, sortOrder: i + 1 })),
          }))
        )
      );
      setMessage(
        failed
          ? "Menu was NOT saved to Firebase. Check internet and press Save to Firebase again"
          : "Menu saved to Firebase. Open the POS page to see the changes"
      );
    } catch {
      setMessage("Could not read the menu. Please try again");
    } finally {
      setBusy(false);
    }
  }

  async function createItem() {
    if (!form.name.trim() || !form.categoryId) {
      setMessage("Name and category are required");
      return;
    }
    const sizes = buildSizes(form);
    if (typeof sizes === "string") {
      setMessage(sizes);
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/menu", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          name: form.name,
          categoryId: form.categoryId,
          basePrice: sizes.basePrice,
          description: form.description,
          isFavorite: form.isFavorite,
          source: form.source,
          variants: sizes.variants,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage(data.error || "Could not add item");
        return;
      }
      const note = await syncToCloud(() => saveCloudMenuItem(data.item));
      setMessage(
        `Added "${data.item.name}" (${getSource(data.item.source).name})${note}`
      );
      setForm((f) => ({
        ...f,
        name: "",
        basePrice: "",
        description: "",
        isFavorite: false,
        pieces: blankPieces() as Array<{ name: string; on: boolean; price: string }>,
        half: false,
        full: false,
        family: false,
        fullPrice: "",
        familyPrice: "",
      }));
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function saveSizes(item: MenuItem) {
    const sizes = buildSizes(edit);
    if (typeof sizes === "string") {
      setMessage(sizes);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/menu", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          id: item.id,
          basePrice: sizes.basePrice,
          variants: sizes.variants,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage(data.error || "Could not save sizes");
        return;
      }
      const note = await syncToCloud(() => saveCloudMenuItem(data.item));
      setMessage(`Saved sizes for "${item.name}"${note}`);
      setEditingId("");
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function removeItem(id: string, name: string) {
    if (!confirm(`Delete "${name}" from menu? It will be removed from the list.`)) return;
    const res = await fetch("/api/menu", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete", id }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMessage(data.error || "Could not delete");
      return;
    }
    const note = await syncToCloud(() => archiveCloudMenuItem(id));
    setMessage(`Deleted "${name}"${note}`);
    // Drop from UI immediately
    setCategories((prev) =>
      prev.map((c) => ({
        ...c,
        items: c.items.filter((i) => i.id !== id),
      }))
    );
    await load();
  }

  async function changeSource(item: MenuItem, source: string) {
    const res = await fetch("/api/menu", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "update", id: item.id, source }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMessage(data.error || "Could not change outlet");
      return;
    }
    const note = await syncToCloud(() => saveCloudMenuItem(data.item));
    setMessage(`"${item.name}" is now ${getSource(source).name}${note}`);
    await load();
  }

  async function togglePrint(item: MenuItem) {
    const printKitchen = item.printKitchen === false;
    const res = await fetch("/api/menu", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "update",
        id: item.id,
        printKitchen,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMessage(data.error || "Could not update print");
      return;
    }
    const note = await syncToCloud(() => saveCloudMenuItem(data.item));
    setMessage(
      `"${item.name}" ${printKitchen ? "will print on the kitchen ticket" : "will stay off the kitchen ticket"}${note}`
    );
    await load();
  }

  async function toggleAvailable(item: MenuItem) {
    const res = await fetch("/api/menu", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "update",
        id: item.id,
        available: !item.available,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMessage(data.error || "Could not update item");
      return;
    }
    const note = await syncToCloud(() => saveCloudMenuItem(data.item));
    setMessage(
      `"${item.name}" is now ${data.item.available ? "shown" : "hidden"}${note}`
    );
    await load();
  }

  return (
    <div className="mx-auto max-w-[1100px] space-y-4">
      <div className="sticky top-0 z-10 space-y-2 bg-[var(--bg)] py-2">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Menu Editor</h1>
          <p className="text-sm text-[var(--muted)]">
            Add or remove items shown on the POS (Owner / Manager)
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => void load()}
            className="touch-btn flex items-center gap-2 border border-[var(--line)] bg-white px-4"
          >
            <RefreshCw size={16} />
            Refresh
          </button>
          {isFirebaseConfigured() && (
            <button
              disabled={busy}
              onClick={() => void saveToFirebase()}
              className="touch-btn flex items-center gap-2 bg-[var(--brand)] px-4 text-white disabled:opacity-60"
            >
              <CloudUpload size={16} />
              Save to Firebase
            </button>
          )}
        </div>
      </div>

      {message && (
        <div className="rounded-xl bg-[#e8f3f1] px-3 py-2 text-sm text-[var(--brand-dark)]">
          {message}
        </div>
      )}
      </div>

      <div className="card-surface space-y-3 p-4">
        <div className="flex items-center gap-2 font-bold">
          <Plus size={18} /> Add menu item
        </div>
        <div className="grid gap-2 md:grid-cols-2">
          <input
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="Item name (e.g. Chicken Mandi)"
            className="h-12 rounded-xl border border-[var(--line)] px-3"
          />
          <select
            value={form.categoryId}
            onChange={(e) => {
              const categoryId = e.target.value;
              const category = categories.find((c) => c.id === categoryId);
              const mandiPieces = /^(Chicken|Mutton) Mandi$/i.test(category?.name || "");
              setForm({
                ...form,
                categoryId,
                mode: mandiPieces ? "pieces" : form.mode,
              });
            }}
            className="h-12 rounded-xl border border-[var(--line)] px-3"
          >
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Item is from"
            value={form.source}
            onChange={(e) => setForm({ ...form, source: e.target.value })}
            className="h-12 rounded-xl border border-[var(--line)] px-3"
          >
            {SOURCES.map((s) => (
              <option key={s.id} value={s.id}>
                From: {s.name}
              </option>
            ))}
          </select>
          {form.mode !== "pieces" && (
            <input
              type="number"
              min={0}
              value={form.basePrice}
              onChange={(e) => setForm({ ...form, basePrice: e.target.value })}
              placeholder={form.mode === "portions" ? "Half price (₹)" : "Price (₹)"}
              className="h-12 rounded-xl border border-[var(--line)] px-3"
            />
          )}
          <input
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            placeholder="Description (optional)"
            className="h-12 rounded-xl border border-[var(--line)] px-3"
          />
        </div>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={form.isFavorite}
            onChange={(e) =>
              setForm({ ...form, isFavorite: e.target.checked })
            }
          />
          Favorite
        </label>

        <SizeFields
          mode={form.mode}
          pieces={form.pieces}
          half={form.half}
          full={form.full}
          family={form.family}
          fullPrice={form.fullPrice}
          familyPrice={form.familyPrice}
          onChange={(next) => setForm({ ...form, ...next })}
        />

        <button
          disabled={busy}
          onClick={() => void createItem()}
          className="touch-btn bg-[var(--brand)] px-6 text-white"
        >
          Save item
        </button>
      </div>

      <div className="space-y-4">
        {categories.map((cat) => (
          <div key={cat.id} className="card-surface overflow-hidden">
            <div className="border-b border-[var(--line)] bg-[#f8faf9] px-4 py-3 font-bold">
              {cat.name}
            </div>
            {cat.items.length === 0 ? (
              <div className="p-4 text-sm text-[var(--muted)]">No items</div>
            ) : (
              cat.items.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] px-4 py-3"
                >
                  <div>
                    <div className="font-semibold">
                      {item.name} <SourceTag source={item.source} />{" "}
                      {!item.available && (
                        <span className="text-xs text-[var(--danger)]">
                          (hidden)
                        </span>
                      )}
                      {item.printKitchen === false && (
                        <span className="text-xs text-[var(--muted)]">
                          (no print)
                        </span>
                      )}
                      {item.isFavorite && (
                        <span className="ml-1 text-xs text-[var(--brand)]">
                          ★
                        </span>
                      )}
                    </div>
                    <div className="text-sm text-[var(--muted)]">
                      {item.variants.length > 0
                        ? item.variants
                            .map((v) => `${v.name} ${formatCurrency(item.basePrice + v.priceDelta)}`)
                            .join(" · ")
                        : formatCurrency(item.basePrice)}
                    </div>
                    {editingId === item.id && (
                      <div className="mt-3 space-y-2">
                        {edit.mode !== "pieces" && (
                          <input
                            type="number"
                            min={0}
                            value={edit.basePrice}
                            onChange={(e) => setEdit({ ...edit, basePrice: e.target.value })}
                            placeholder={edit.mode === "portions" ? "Half price (₹)" : "Price (₹)"}
                            className="h-11 w-40 rounded-xl border border-[var(--line)] px-3"
                          />
                        )}
                        <SizeFields
                          mode={edit.mode}
                          pieces={edit.pieces}
                          half={edit.half}
                          full={edit.full}
                          family={edit.family}
                          fullPrice={edit.fullPrice}
                          familyPrice={edit.familyPrice}
                          onChange={(next) => setEdit({ ...edit, ...next })}
                        />
                        <div className="flex gap-2">
                          <button
                            disabled={busy}
                            onClick={() => void saveSizes(item)}
                            className="touch-btn bg-[var(--brand)] px-4 text-sm text-white"
                          >
                            Save sizes
                          </button>
                          <button
                            onClick={() => setEditingId("")}
                            className="touch-btn border border-[var(--line)] bg-white px-4 text-sm"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <select
                      aria-label={`${item.name} is from`}
                      value={item.source}
                      onChange={(e) => void changeSource(item, e.target.value)}
                      className="rounded-xl border border-[var(--line)] bg-white px-2 text-sm"
                    >
                      {SOURCES.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={() => {
                        setEditingId(item.id);
                        setEdit(sizesFromItem(item));
                      }}
                      className="touch-btn border border-[var(--line)] bg-white px-3 text-sm"
                    >
                      Sizes
                    </button>
                    <button
                      onClick={() => void togglePrint(item)}
                      className={
                        item.printKitchen === false
                          ? "touch-btn border border-[var(--line)] bg-[#f4f4f5] px-3 text-sm text-[var(--muted)]"
                          : "touch-btn border border-[var(--line)] bg-white px-3 text-sm"
                      }
                    >
                      {item.printKitchen === false ? "Print off" : "Print on"}
                    </button>
                    <button
                      onClick={() => void toggleAvailable(item)}
                      className="touch-btn border border-[var(--line)] bg-white px-3 text-sm"
                    >
                      {item.available ? "Hide" : "Show"}
                    </button>
                    <button
                      onClick={() => void removeItem(item.id, item.name)}
                      className="touch-btn flex items-center gap-1 bg-red-50 px-3 text-sm text-[var(--danger)]"
                    >
                      <Trash2 size={14} />
                      Delete
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
