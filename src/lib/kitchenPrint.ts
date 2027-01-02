import { SOURCES, getSource } from "./sources";

/** Missing flag means print, so older menu and bills still send a kitchen ticket. */
export function needsKitchenPrint(item: {
  printKitchen?: boolean | null;
  kotSent?: boolean;
}) {
  return item.kotSent !== false && item.printKitchen !== false;
}

/** One kitchen ticket per outlet, so Sama Mandi and Sama Palace each get their own paper. */
export function groupKitchenByOutlet<T extends { source?: string | null }>(items: T[]) {
  const buckets = new Map<string, T[]>();
  for (const item of items) {
    const id = getSource(item.source).id;
    const list = buckets.get(id) || [];
    list.push(item);
    buckets.set(id, list);
  }
  return SOURCES.map((source) => ({
    sourceId: source.id,
    kitchenName: `${source.name} kitchen`,
    items: buckets.get(source.id) || [],
  })).filter((group) => group.items.length > 0);
}
