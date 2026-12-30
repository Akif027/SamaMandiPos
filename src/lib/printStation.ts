import { OWN_SOURCE_ID, PALACE_FLOOR, PALACE_PAY } from "./sources";

/**
 * Which counter a PC's printer serves. Saved per PC as `printer.station`.
 * ALL prints everything, for when a single PC has the only printer.
 */
export type PrintStation = "ALL" | "SAMA_MANDI" | "SAMA_PALACE";

export const PRINT_STATIONS: Array<{ id: PrintStation; label: string; help: string }> = [
  {
    id: "SAMA_MANDI",
    label: "Sama Mandi counter",
    help: "Prints bills and kitchen tickets from Sama Mandi phones.",
  },
  {
    id: "SAMA_PALACE",
    label: "Sama Palace counter",
    help: "Prints bills and kitchen tickets from Sama Palace phones.",
  },
  {
    id: "ALL",
    label: "Both counters",
    help: "Prints every bill and kitchen ticket. Choose this when only one PC has a printer.",
  },
];

export function readPrintStation(value?: string | null): PrintStation {
  if (value === OWN_SOURCE_ID || value === PALACE_FLOOR) return value;
  return "ALL";
}

/** Counter to put on kitchen tickets made on this PC, so only this PC prints them. */
export function kotStationFor(settings: Record<string, string>) {
  const station = readPrintStation(settings["printer.station"]);
  return settings["printer.enabled"] === "0" || station === "ALL" ? "" : station;
}

/**
 * A bill prints at the counter chosen on the phone that settled it. Bills
 * with no counter (older APK, or a PC without a printer) follow their table.
 */
export function printsBillHere(
  station: PrintStation,
  bill: { printStation?: string | null; payMethod?: string | null }
) {
  if (station === "ALL") return true;
  const chosen = readPrintStation(bill.printStation);
  const target =
    chosen !== "ALL" ? chosen : bill.payMethod === PALACE_PAY ? PALACE_FLOOR : OWN_SOURCE_ID;
  return station === target;
}

/**
 * A kitchen ticket prints at the counter of the device that sent it. Tickets
 * with no counter (older APK, or a PC without a printer) follow their table.
 */
export function printsKotHere(
  station: PrintStation,
  item: { kotStation?: string | null },
  order: { floor?: string | null }
) {
  if (station === "ALL") return true;
  const chosen = readPrintStation(item.kotStation);
  const target =
    chosen !== "ALL" ? chosen : order.floor === PALACE_FLOOR ? PALACE_FLOOR : OWN_SOURCE_ID;
  return station === target;
}
