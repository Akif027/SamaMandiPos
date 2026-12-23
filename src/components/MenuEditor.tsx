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

type Variant = { id: string; name: string; priceDelta: number };
type MenuItem = {
  id: string;
  name: string;
  basePrice: number;
  available: boolean;
  isFavorite: boolean;
  description?: string | null;
  source: string;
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
    variantHalf: false,
    variantFull: false,
    variantFamily: false,
    fullDelta: "250",
    familyDelta: "650",
  });

  const load = useCallback(async () => {
    const res = await fetch("/api/menu?all=1");
    const data = await res.json();
    setCategories(data.categories || []);
    setForm((f) => ({
      ...f,
      categoryId: f.categoryId || data.categories?.[0]?.id || "",
    }));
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
    if (!form.name.trim() || !form.categoryId || !form.basePrice) {
      setMessage("Name, category and price are required");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const variants: Array<{ name: string; priceDelta: number }> = [];
      if (form.variantHalf) variants.push({ name: "Half", priceDelta: 0 });
      if (form.variantFull)
        variants.push({ name: "Full", priceDelta: Number(form.fullDelta) || 0 });
      if (form.variantFamily)
        variants.push({
          name: "Family",
          priceDelta: Number(form.familyDelta) || 0,
        });

      const res = await fetch("/api/menu", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          name: form.name,
          categoryId: form.categoryId,
          basePrice: Number(form.basePrice),
          description: form.description,
          isFavorite: form.isFavorite,
          source: form.source,
          variants,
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
        variantHalf: false,
        variantFull: false,
        variantFamily: false,
      }));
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
            onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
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
          <input
            type="number"
            min={0}
            value={form.basePrice}
            onChange={(e) => setForm({ ...form, basePrice: e.target.value })}
            placeholder="Base price (₹)"
            className="h-12 rounded-xl border border-[var(--line)] px-3"
          />
          <input
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            placeholder="Description (optional)"
            className="h-12 rounded-xl border border-[var(--line)] px-3"
          />
        </div>

        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form.isFavorite}
              onChange={(e) =>
                setForm({ ...form, isFavorite: e.target.checked })
              }
            />
            Favorite
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form.variantHalf}
              onChange={(e) =>
                setForm({ ...form, variantHalf: e.target.checked })
              }
            />
            Half
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form.variantFull}
              onChange={(e) =>
                setForm({ ...form, variantFull: e.target.checked })
              }
            />
            Full (+₹
            <input
              type="number"
              value={form.fullDelta}
              onChange={(e) => setForm({ ...form, fullDelta: e.target.value })}
              className="mx-1 w-16 rounded border border-[var(--line)] px-1"
            />
            )
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form.variantFamily}
              onChange={(e) =>
                setForm({ ...form, variantFamily: e.target.checked })
              }
            />
            Family (+₹
            <input
              type="number"
              value={form.familyDelta}
              onChange={(e) =>
                setForm({ ...form, familyDelta: e.target.value })
              }
              className="mx-1 w-16 rounded border border-[var(--line)] px-1"
            />
            )
          </label>
        </div>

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
                      {item.isFavorite && (
                        <span className="ml-1 text-xs text-[var(--brand)]">
                          ★
                        </span>
                      )}
                    </div>
                    <div className="text-sm text-[var(--muted)]">
                      {formatCurrency(item.basePrice)}
                      {item.variants.length > 0
                        ? ` · ${item.variants.map((v) => v.name).join(", ")}`
                        : ""}
                    </div>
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
