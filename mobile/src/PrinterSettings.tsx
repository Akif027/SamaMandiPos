import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { EscPosPrinter, type BondedDevice } from "./lib/escposPrinter";
import { testPrint } from "./lib/printService";
import {
  loadPrinterSettings,
  savePrinterSettings,
  type MobilePrinterSettings,
  type PrinterLink,
} from "./lib/printerSettings";
import { applyTheme, readTheme } from "./theme";
import { BillCounterPicker } from "./BillCounterPicker";
import { billCounterName, loadBillCounter, saveBillCounter } from "./lib/printerSettings";

function RoleEditor({
  title,
  role,
  link,
  devices,
  busy,
  onChange,
  onRefreshBt,
  onTest,
}: {
  title: string;
  role: "kitchen" | "counter";
  link: PrinterLink;
  devices: BondedDevice[];
  busy: boolean;
  onChange: (link: PrinterLink) => void;
  onRefreshBt: () => void;
  onTest: () => void;
}) {
  const mode = link.type === "none" ? "none" : link.type;
  const host = link.type === "tcp" ? link.host : "";
  const port = link.type === "tcp" ? String(link.port || 9100) : "9100";
  const btAddress = link.type === "bluetooth" ? link.address : "";

  function applyMode(next: "none" | "bluetooth" | "tcp") {
    if (next === "none") {
      onChange({ type: "none" });
      return;
    }
    if (next === "tcp") {
      onChange({
        type: "tcp",
        host: host || "192.168.1.100",
        port: Number(port) || 9100,
      });
      return;
    }
    const picked = devices.find((d) => d.address === btAddress) || devices[0];
    if (picked) {
      onChange({
        type: "bluetooth",
        address: picked.address,
        name: picked.name,
      });
    } else {
      onChange({ type: "none" });
    }
  }

  return (
    <section className="printer-card">
      <h3>{title}</h3>
      <div className="mode-row">
        {(["none", "bluetooth", "tcp"] as const).map((m) => (
          <button
            key={m}
            type="button"
            className={mode === m ? "on" : ""}
            onClick={() => applyMode(m)}
          >
            {m === "none" ? "Off" : m === "bluetooth" ? "Bluetooth" : "Wi‑Fi"}
          </button>
        ))}
      </div>

      {mode === "bluetooth" && (
        <div className="field">
          <label>Paired Bluetooth printer</label>
          <select
            value={btAddress}
            onChange={(e) => {
              const address = e.target.value;
              const picked = devices.find((d) => d.address === address);
              if (picked) {
                onChange({
                  type: "bluetooth",
                  address: picked.address,
                  name: picked.name,
                });
              }
            }}
          >
            <option value="">Select device…</option>
            {devices.map((d) => (
              <option key={d.address} value={d.address}>
                {d.name} ({d.address})
              </option>
            ))}
          </select>
          <button type="button" className="ghost" onClick={onRefreshBt}>
            Refresh paired devices
          </button>
          <p className="hint">
            Pair the printer in Android Bluetooth settings first, then refresh.
          </p>
        </div>
      )}

      {mode === "tcp" && (
        <div className="field">
          <label>Printer IP</label>
          <input
            value={host}
            onChange={(e) =>
              onChange({
                type: "tcp",
                host: e.target.value.trim(),
                port: Number(port) || 9100,
              })
            }
            placeholder="192.168.1.50"
            inputMode="decimal"
          />
          <label>Port</label>
          <input
            value={port}
            onChange={(e) =>
              onChange({
                type: "tcp",
                host: host.trim() || "192.168.1.100",
                port: Number(e.target.value) || 9100,
              })
            }
            placeholder="9100"
            inputMode="numeric"
          />
          <p className="hint">
            Same Wi‑Fi as the phone. Most ESC/POS printers use port 9100.
          </p>
        </div>
      )}

      <button
        type="button"
        className="ghost"
        disabled={busy || mode === "none"}
        onClick={onTest}
      >
        Test {role === "kitchen" ? "kitchen" : "bill"} print
      </button>
    </section>
  );
}

export function PrinterSettings({
  onBack,
  palaceOnly = false,
}: {
  onBack: () => void;
  /** Sama Palace staff always print at the Sama Palace counter */
  palaceOnly?: boolean;
}) {
  const [settings, setSettings] = useState<MobilePrinterSettings>(() =>
    loadPrinterSettings()
  );
  const [billCounter, setBillCounter] = useState(loadBillCounter);
  const [devices, setDevices] = useState<BondedDevice[]>([]);
  const [btError, setBtError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const native = Capacitor.isNativePlatform();
  const [theme, setTheme] = useState(() => readTheme());

  async function refreshBt() {
    setBtError("");
    if (!native) {
      setBtError("Open this on the Android APK to list Bluetooth printers");
      return;
    }
    try {
      const res = await EscPosPrinter.listBondedDevices();
      setDevices(res.devices || []);
      if (res.error) setBtError(res.error);
    } catch (err) {
      setBtError(err instanceof Error ? err.message : "Bluetooth list failed");
    }
  }

  useEffect(() => {
    void refreshBt();
  }, []);

  function update(partial: Partial<MobilePrinterSettings>) {
    setSettings((prev) => {
      const next = { ...prev, ...partial };
      savePrinterSettings(next);
      return next;
    });
  }

  function save() {
    savePrinterSettings(settings);
    setMessage("Printer settings saved");
  }

  async function runTest(target: "kitchen" | "counter") {
    setBusy(true);
    setMessage("");
    try {
      savePrinterSettings(settings);
      await testPrint(target);
      setMessage(
        target === "kitchen"
          ? "Test KOT sent to kitchen printer"
          : "Test bill sent to counter printer"
      );
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Test print failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="shell">
      <header className="topbar">
        <button
          type="button"
          className="ghost"
          onClick={() => {
            savePrinterSettings(settings);
            onBack();
          }}
        >
          ← Back
        </button>
        <strong>Printers</strong>
        <button
          type="button"
          className="ghost"
          onClick={() => {
            const next = theme === "dark" ? "light" : "dark";
            applyTheme(next);
            setTheme(next);
          }}
        >
          {theme === "dark" ? "Light" : "Dark"}
        </button>
      </header>

      <div className="printer-page">
        {palaceOnly ? (
          <section className="printer-card">
            <h3>Sama Palace counter</h3>
            <p className="hint">
              Your login is for Sama Palace, so your bills print at the Sama Palace counter.
              Kitchen tickets go to the Sama Mandi kitchen.
            </p>
          </section>
        ) : (
          <BillCounterPicker
            value={billCounter}
            onChange={(counter) => {
              saveBillCounter(counter);
              setBillCounter(counter);
              setMessage(`Bills from this phone now print at the ${billCounterName(counter)} counter`);
            }}
          />
        )}
        {!native && (
          <div className="banner bad">
            Bluetooth / Wi‑Fi printing runs on the installed Android APK.
          </div>
        )}
        {btError && <div className="banner bad">{btError}</div>}
        {message && <div className="banner ok">{message}</div>}

        <section className="printer-card">
          <h3>Receipt header</h3>
          <div className="field">
            <label>Outlet name</label>
            <input
              value={settings.outletName}
              onChange={(e) => update({ outletName: e.target.value })}
            />
            <label>Address</label>
            <input
              value={settings.outletAddress}
              onChange={(e) => update({ outletAddress: e.target.value })}
            />
            <label>Contact</label>
            <input
              value={settings.outletContact}
              onChange={(e) => update({ outletContact: e.target.value })}
            />
          </div>
        </section>

        <RoleEditor
          title="Kitchen / KOT printer"
          role="kitchen"
          link={settings.kitchen}
          devices={devices}
          busy={busy}
          onChange={(kitchen) => update({ kitchen })}
          onRefreshBt={() => void refreshBt()}
          onTest={() => void runTest("kitchen")}
        />
        <RoleEditor
          title="Counter / bill printer"
          role="counter"
          link={settings.counter}
          devices={devices}
          busy={busy}
          onChange={(counter) => update({ counter })}
          onRefreshBt={() => void refreshBt()}
          onTest={() => void runTest("counter")}
        />

        <button type="button" className="primary" onClick={save}>
          Save printers
        </button>
        <p className="hint">
          Phone can print without the Windows PC when these printers are set.
        </p>
      </div>
    </div>
  );
}
