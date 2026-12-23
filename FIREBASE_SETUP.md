# Real Firebase live sync (phone + PC)

This app can use **Google Firebase Firestore** as the live database so a waiter on a phone and the counter PC see the **same tables and orders in real time**.

Website: [https://firebase.google.com/](https://firebase.google.com/)

## What syncs live

| Data | Live on phone & PC |
|------|--------------------|
| Tables / floor status | Yes (Firestore) |
| Orders / KOT / settle | Yes (Firestore) |
| Kitchen board | Yes (Firestore) |
| Menu (after upload) | Yes (Firestore) |
| Staff access list | Copied to cloud |
| Login | Phone + PIN (local session; staff stored in app DB + cloud copy) |

## Setup (once)

### 1. Create Firebase project

1. Open [Firebase Console](https://console.firebase.google.com/)
2. **Add project** → name it e.g. `sama-mandi-pos`
3. Build → **Firestore Database** → Create database (start in **test mode** for setup)
4. Project settings → Your apps → **Web** (`</>`) → register app
5. Copy the `firebaseConfig` values

### 2. Put keys in `.env`

```env
NEXT_PUBLIC_FIREBASE_API_KEY=...
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
NEXT_PUBLIC_FIREBASE_PROJECT_ID=your-project-id
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=your-project.appspot.com
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=...
NEXT_PUBLIC_FIREBASE_APP_ID=...
NEXT_PUBLIC_OUTLET_ID=sama-mandi-main
```

Rebuild the desktop app after changing `.env`:

```bash
npm run desktop:pack
```

### 3. Firestore rules (starter)

In Firestore → Rules:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /outlets/{outletId}/{document=**} {
      allow read, write: if true;
    }
  }
}
```

Tighten with Auth before going fully public on the internet.

### 4. Upload outlet from the app

1. Open **Sama Mandi POS** on the PC  
2. Login as Owner  
3. **Settings → Firebase live database → Upload outlet to Firebase**  
4. This pushes tables + menu into Firestore  

## How to use phone + PC

### PC (counter)
Run `DesktopApp\Sama Mandi POS.exe` as usual.

### Phone (waiter)
1. Same Wi‑Fi as the PC **or** any network if you later host the web app  
2. Open the POS in Chrome:  
   - Dev: `http://PC-LAN-IP:3000`  
   - Packaged: `http://PC-LAN-IP:3847`  
3. Login with waiter phone + PIN  
4. Add items / KOT — **PC floor and kitchen update live from Firebase**

When Firebase keys are set, POS **writes orders to Firestore** and **listens** with `onSnapshot`, so every device sharing those keys sees the same live data.

## Staff

The Owner adds and deletes staff under **Settings → Staff access**.

## Without Firebase keys

App still works on one PC with local SQLite. Multi-device live sync needs Firebase configured + outlet uploaded.
