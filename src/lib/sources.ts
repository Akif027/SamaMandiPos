/**
 * Which family business an item belongs to. Ids are stored on menu items and
 * bill lines, so never rename an id — change `name` instead.
 * Keep in sync with mobile/src/lib/sources.ts.
 */
export const SOURCES = [
  { id: "SAMA_MANDI", name: "Sama Mandi", color: "#0F766E" },
  { id: "SAMA_PALACE", name: "Sama Palace", color: "#1D4ED8" },
  { id: "LAZIZ_PIZZA", name: "Laziz Pizza", color: "#C2410C" },
] as const;

/** The restaurant that runs this POS and collects the money. */
export const OWN_SOURCE_ID = "SAMA_MANDI";

export function isSourceId(value: unknown): value is string {
  return SOURCES.some((s) => s.id === value);
}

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
