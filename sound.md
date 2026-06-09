# Sound Files

## Location
`android-patches/res/raw/`  (source of truth — copied into the Tauri gen folder + `public/` on build)

## Files

| res/raw file        | public/ copy        | UI key   | Label | Size  |
|---------------------|---------------------|----------|-------|-------|
| snd_bell.wav        | snd_bell.wav        | bell     | Jaň   | 146KB |
| snd_bell2.wav       | snd_bell2.wav       | bell2    | Çime  | 777KB | ← new sound (2026-06-09), replaced old `chime`
| snd_dingdong.wav    | snd_dingdong.wav    | dingdong | Ding  | 125KB |
| snd_beep.wav        | snd_beep.wav        | beep     | Bip   | 131KB |

## ⚠️ Why you MUST use a NEW filename to change a sound
Android notification **channels lock their sound permanently when first created**
(see `WaiterForegroundService.kt` — "channels immutable"). Overwriting an existing
`snd_<key>.wav` does NOT change the alert, because the channel `wtr_snd_<key>` /
`ord_snd_<key>` was already created with the old sound on a previous install.

➡️ To change a sound, give it a **brand-new key** (e.g. `chime` → `bell2`). This
creates a fresh channel with the new sound. That is exactly what was done on
2026-06-09.

## How to Add / Change a Sound

1. Put the new file in `android-patches/res/raw/snd_<newkey>.wav`
2. Update the three places that reference the key:
   - `src/pages/HomePage.tsx`        → `SOUNDS` array (`{ key, label, icon }`)
   - `android-patches/WaiterForegroundService.kt` → `SOUND_KEYS = listOf(...)`
   - copy the file into `public/snd_<newkey>.wav` (web preview ▶ uses `/snd_<key>.wav`)
3. Sync + clean + rebuild:
   ```bash
   node scripts/setup-android.js                       # copies sounds + patches manifest
   cd src-tauri/gen/android && ./gradlew clean && cd -  # clears cached resources
   npm run build                                        # rebuild web bundle (dist/)
   npx tauri android build --apk                        # build APK
   ```
4. **Uninstall the old app from the device before installing** — otherwise the old
   notification channels survive and you still hear the old sound.

## Install the APK
```bash
adb install -r "src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk"
```
