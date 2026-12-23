import { registerPlugin } from "@capacitor/core";

export type BondedDevice = { name: string; address: string };

type EscPosPrinterPlugin = {
  listBondedDevices(): Promise<{
    devices: BondedDevice[];
    error?: string;
  }>;
  printBluetooth(options: {
    address: string;
    dataBase64: string;
  }): Promise<{ ok: boolean }>;
  printTcp(options: {
    host: string;
    port?: number;
    dataBase64: string;
  }): Promise<{ ok: boolean }>;
};

export const EscPosPrinter = registerPlugin<EscPosPrinterPlugin>("EscPosPrinter");
