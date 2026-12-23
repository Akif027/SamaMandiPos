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
