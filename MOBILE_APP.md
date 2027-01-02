# Sama Mandi phone APK + Windows desktop

## Windows desktop
`DesktopApp\Sama Mandi POS.exe`

## Android APK
`MobileApp\SamaMandiPOS.apk`

The phone app talks **directly to Firebase** (live tables, menu, KOT, bills). No Windows PC IP is required.

### One-time setup (Windows)
1. Open **Sama Mandi POS** on the PC
2. Sign in as **Owner**
3. Go to **Settings → Firebase live database**
4. Click **Upload outlet to Firebase** (also syncs staff phone + PIN)

### Install on phone
1. Copy `MobileApp\SamaMandiPOS.apk` to the phone
2. Allow **Install unknown apps**
3. Install and open **Sama Mandi POS**
4. Sign in with staff **phone + PIN**
Works on mobile data or any Wi‑Fi — same live data as the PC.

### Phone printers (no PC required)
1. Open the APK → **Printers**
2. Set **Kitchen / KOT** and **Counter / bill** to Bluetooth or Wi‑Fi ESC/POS
3. Pair Bluetooth printers in Android settings first, or enter Wi‑Fi printer IP (port `9100`)
4. Use **Test kitchen print** / **Test bill print**
5. **Send KOT** and **Print** print from the phone directly. Print does not settle the table; tap **Settle** on the table after the customer pays.

Desktop auto-print still works if the Windows app is also open.

### Rebuild APK later
```bash
npm run mobile:apk
```

This builds the Vite Firebase POS into `mobile-www`, syncs Capacitor, then outputs `MobileApp\SamaMandiPOS.apk`.
