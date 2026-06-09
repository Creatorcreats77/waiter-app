# App Icon & Name Change Guide

## Change the App Icon

### Step 1 — Prepare your new icon

- Must be a square PNG, minimum **1024×1024 px**
- Save it anywhere, e.g. `waiter-app/app-icon.png`

### Step 2 — Generate all sizes

```bash
cd "/Users/creator/qr-menu-electron copy/waiter-app"
npx tauri icon app-icon.png
```

This auto-generates all Android mipmap sizes and writes them to:

- `src-tauri/icons/` (desktop sizes)
- `src-tauri/gen/android/app/src/main/res/mipmap-*/` (Android sizes)

### Step 3 — Rebuild the APK

```bash
npm run build
npx tauri android build --apk
```

---

## Change the App Name (shown on Android home screen)

### Step 1 — Edit `tauri.conf.json`

File: `waiter-app/src-tauri/tauri.conf.json`

Change both occurrences of the name:

```json
{
  "productName": "YOUR NEW NAME",
  ...
  "app": {
    "windows": [
      { "title": "YOUR NEW NAME" }
    ]
  }
}
```

### Step 2 — Edit the Android strings file

File: `waiter-app/src-tauri/gen/android/app/src/main/res/values/strings.xml`

```xml
<resources>
    <string name="app_name">YOUR NEW NAME</string>
</resources>
```

### Step 3 — Rebuild the APK

```bash
cd "/Users/creator/qr-menu-electron copy/waiter-app"
npm run build
npx tauri android build --apk
```

---

## Change Both Icon + Name at Once

```bash
cd "/Users/creator/qr-menu-electron copy/waiter-app"

# 1. Replace icon (put your 1024×1024 PNG as app-icon.png first)
npx tauri icon app-icon.png

# 2. Edit the two name files manually (tauri.conf.json + strings.xml)

# 3. Build
npm run build
npx tauri android build --apk
```

APK output location:

```
src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk
```

---

## Notes

- After install the Android launcher caches the old icon — long-press the app icon and remove, then reinstall the APK to see the new icon.
- The `identifier` field in `tauri.conf.json` (`com.smartsacak.waiter`) is the **package ID** — only change it if you want a completely separate app, otherwise leave it alone.
- If you change `identifier`, you must run `npx tauri android init` again and then `npm run setup:android` to re-patch the generated Android project.
