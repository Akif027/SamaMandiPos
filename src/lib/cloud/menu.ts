"use client";

import type { Unsubscribe } from "firebase/firestore";
import { getFirebaseDb, isFirebaseConfigured } from "@/lib/firebase/client";
import { isSourceId, OWN_SOURCE_ID } from "@/lib/sources";
import { cloudTransaction, dbOrThrow, newId, oDoc, rawDocs, watchCollection, type RawDoc } from "./core";
import type { CloudCategory, CloudMenuItem, CloudMenuVariant } from "./pos";

/** The menu lives only in Firebase, and each edit changes just the fields touched. */

function toItem({ id, data }: RawDoc): CloudMenuItem & { sortOrder: number } {
  return {
    id,
    name: String(data.name || ""),
    basePrice: Number(data.basePrice || 0),
    description: data.description ? String(data.description) : null,
    available: data.available !== false,
    archived: !!data.archived,
    isFavorite: !!data.isFavorite,
    categoryId: String(data.categoryId || ""),
    source: data.source ? String(data.source) : null,
    printKitchen: data.printKitchen !== false,
    sortOrder: Number(data.sortOrder || 0),
    variants: ((Array.isArray(data.variants) ? data.variants : []) as CloudMenuVariant[]).filter(
      (variant) => variant.active !== false
    ),
  };
}

/** Live menu. `includeHidden` keeps items hidden from the POS, for the editor. */
export function subscribeCloudMenu(
  onData: (categories: CloudCategory[]) => void,
  onError?: (err: Error) => void,
  includeHidden = false
): Unsubscribe | null {
  if (!isFirebaseConfigured()) return null;
  const db = getFirebaseDb();
  if (!db) return null;
  let cats: RawDoc[] | null = null;
  let items: RawDoc[] | null = null;
  const emit = () => {
    if (!cats || !items) return;
    const shown = items.map(toItem).filter((i) => !i.archived && (includeHidden || i.available));
    onData(
      cats
        .map(({ id, data }) => ({
          id,
          name: String(data.name || ""),
          color: String(data.color || "#0F766E"),
          sortOrder: Number(data.sortOrder || 0),
          active: data.active !== false,
          items: shown
            .filter((i) => i.categoryId === id)
            .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
        }))
        .filter((c) => c.active)
        .sort((a, b) => a.sortOrder - b.sortOrder)
    );
  };
  const c = watchCollection(db, "menuCategories", (s) => { cats = rawDocs(s); emit(); }, onError);
  const i = watchCollection(db, "menuItems", (s) => { items = rawDocs(s); emit(); }, onError);
  return () => { c(); i(); };
}

type Size = { name: string; priceDelta: number };

/** Keep the same size ids when the name stays, so open bills still point at them. */
function mergeSizes(sizes: Size[], existing: CloudMenuVariant[] = []): CloudMenuVariant[] {
  const kept = new Set<string>();
  return sizes
    .filter((s) => s.name.trim())
    .map((s, index) => {
      const name = s.name.trim();
      const match = existing.find((v) => v.name === name && !kept.has(v.id));
      const id = match?.id || `size_${Date.now()}_${index}`;
      kept.add(id);
      return { id, name, priceDelta: Number(s.priceDelta) || 0, active: true };
    });
}

function checkSource(source?: string) {
  if (source != null && !isSourceId(source)) throw new Error("Unknown outlet");
}

export async function createCloudMenuItem(input: {
  name: string;
  categoryId: string;
  basePrice: number;
  description?: string;
  isFavorite?: boolean;
  source?: string;
  variants?: Size[];
}) {
  const name = input.name.trim();
  if (!name || !input.categoryId) throw new Error("Name, category and price are required");
  checkSource(input.source);
  const id = newId(dbOrThrow(), "menuItems");
  const item = {
    name,
    categoryId: input.categoryId,
    basePrice: Number(input.basePrice),
    description: input.description?.trim() || null,
    isFavorite: !!input.isFavorite,
    source: input.source || OWN_SOURCE_ID,
    available: true,
    archived: false,
    printKitchen: true,
    sortOrder: 0,
    variants: mergeSizes(input.variants || []),
  };
  await cloudTransaction(async (tx, db) => {
    const cat = (await tx.get(oDoc(db, "menuCategories", input.categoryId))).data();
    if (!cat || cat.active === false) throw new Error("That category is no longer on the menu");
    tx.set(oDoc(db, "menuItems", id), item);
  });
  return { id, ...item };
}

export async function updateCloudMenuItem(
  id: string,
  patch: {
    basePrice?: number;
    available?: boolean;
    source?: string;
    printKitchen?: boolean;
    variants?: Size[];
  }
) {
  checkSource(patch.source);
  const { variants, ...fields } = patch;
  await cloudTransaction(async (tx, db) => {
    const ref = oDoc(db, "menuItems", id);
    const data = (await tx.get(ref)).data();
    if (!data || data.archived) throw new Error("This item was already deleted on another PC");
    tx.update(ref, {
      ...fields,
      ...(variants ? { variants: mergeSizes(variants, data.variants || []) } : {}),
    });
  });
}

/** Take a deleted item off the POS and phones. */
export async function archiveCloudMenuItem(id: string) {
  await cloudTransaction(async (tx, db) => {
    const ref = oDoc(db, "menuItems", id);
    if (!(await tx.get(ref)).exists()) throw new Error("This item was already deleted");
    tx.update(ref, { archived: true, available: false });
  });
}
