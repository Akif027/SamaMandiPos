export type PrinterLink =
  | { type: "none" }
  | { type: "bluetooth"; address: string; name?: string }
  | { type: "tcp"; host: string; port: number };

export type MobilePrinterSettings = {
  outletName: string;
  outletAddress: string;
  outletContact: string;
  kitchen: PrinterLink;
  counter: PrinterLink;
};

const KEY = "sama_mobile_printers";

export const defaultPrinterSettings = (): MobilePrinterSettings => ({
  outletName: "Sama Mandi",
  outletAddress: "",
  outletContact: "",
  kitchen: { type: "none" },
  counter: { type: "none" },
});

export function loadPrinterSettings(): MobilePrinterSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultPrinterSettings();
    const parsed = JSON.parse(raw) as Partial<MobilePrinterSettings>;
    return {
      ...defaultPrinterSettings(),
      ...parsed,
      kitchen: parsed.kitchen || { type: "none" },
      counter: parsed.counter || { type: "none" },
    };
  } catch {
    return defaultPrinterSettings();
  }
}

export function savePrinterSettings(settings: MobilePrinterSettings) {
  localStorage.setItem(KEY, JSON.stringify(settings));
}

export function printerLabel(link: PrinterLink): string {
  if (link.type === "bluetooth") {
    return `BT ${link.name || link.address}`;
  }
  if (link.type === "tcp") {
    return `Wi‑Fi ${link.host}:${link.port || 9100}`;
  }
  return "Not set";
}
