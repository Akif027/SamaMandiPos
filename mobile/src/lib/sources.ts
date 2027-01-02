/** Keep in sync with src/lib/sources.ts in the desktop app. */
export const SOURCES = [
  { id: "SAMA_MANDI", name: "Sama Mandi", color: "#0F766E" },
  { id: "SAMA_PALACE", name: "Sama Palace", color: "#1D4ED8" },
  { id: "LAZIZ_PIZZA", name: "Laziz Pizza", color: "#C2410C" },
] as const;

export const OWN_SOURCE_ID = "SAMA_MANDI";

/** Untagged items count as our own. */
export function getSource(id?: string | null) {
  return SOURCES.find((s) => s.id === id) || SOURCES[0];
}

/** Label for kitchen tickets — only items from another counter need one. */
export function otherSourceName(id?: string | null) {
  const source = getSource(id);
  return source.id === OWN_SOURCE_ID ? "" : source.name;
}

/** Floor an area belongs to: our own tables, or tables inside Sama Palace. */
export const PALACE_FLOOR = "SAMA_PALACE";

export function isPalaceFloor(floor?: string | null) {
  return floor === PALACE_FLOOR;
}

/**
 * Payment method for bills on Sama Palace tables. Sama Palace takes the money
 * from the customer, so the bill is owed to us instead of paid into our till.
 */
export const PALACE_PAY = "PALACE";

export function payMethodLabel(method?: string | null) {
  if (method === PALACE_PAY) return "Sama Palace";
  if (!method || method === "UNPAID") return "Unpaid";
  return method;
}
