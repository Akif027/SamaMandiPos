# Sama Mandi POS

Desktop restaurant POS for **Sama Mandi** (PetPooja-style) — Windows application with dine-in + takeaway, one kitchen station, English UI.

## Run as desktop software (recommended)

```bash
npm install
npm run db:setup
npm run electron:dev
```

This opens **Sama Mandi POS** as a real Windows app window (Electron), not a browser tab.

## Build / open the Windows app

```bash
npm run desktop:pack
```

Then open:

`DesktopApp\Sama Mandi POS.exe`

Ignore any old folders under `release\` or `dist-desktop\` — they are outdated leftovers.

## Optional: browser mode (dev only)

```bash
npm run dev
```

Open http://localhost:3000

## Login

Demo PIN for all staff: **1234** (Owner / Manager / Cashier)

## Android / tablet

Use the same POS UI from Chrome on Android tablets against your counter PC network URL, or install the Windows desktop app on the billing PC (recommended for production counters).

## Features

- Native Windows desktop window
- Dine-in tables + takeaway tokens
- Mandi Half / Full / Family variants
- Single kitchen station board
- Inventory (stock, purchases, recipes, low-stock)
- Day-end reports
- Flexible table/area size in Settings
