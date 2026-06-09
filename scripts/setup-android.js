#!/usr/bin/env node
/**
 * setup-android.js
 * Patches the Tauri-generated Android project with:
 *  1. WaiterForegroundService.kt  → keeps app alive in background
 *  2. AndroidManifest.xml         → adds required permissions + service declaration
 *  3. MainActivity.kt             → auto-starts the foreground service
 *
 * Run AFTER: npx tauri android init
 */

import fs   from "fs";
import path from "path";
import { execSync } from "child_process";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);

const ROOT         = path.resolve(__dirname, "..");
const GEN_ANDROID  = path.join(ROOT, "src-tauri", "gen", "android");
const PKG_PARTS    = ["com", "smartsacak", "waiter"];
const JAVA_SRC     = path.join(GEN_ANDROID, "app", "src", "main", "java", ...PKG_PARTS);
const MANIFEST     = path.join(GEN_ANDROID, "app", "src", "main", "AndroidManifest.xml");
const MAIN_ACTIVITY= path.join(JAVA_SRC, "MainActivity.kt");

// ── 1. Check prerequisites ──────────────────────────────────
if (!fs.existsSync(GEN_ANDROID)) {
  console.log("⚙️  Running 'tauri android init' first...");
  execSync("npx tauri android init", { cwd: ROOT, stdio: "inherit" });
}

if (!fs.existsSync(JAVA_SRC)) {
  console.error(`❌  Java source dir not found:\n    ${JAVA_SRC}`);
  console.error("    Make sure 'identifier' in tauri.conf.json is 'com.smartsacak.waiter'");
  process.exit(1);
}

// ── 2. Copy WaiterForegroundService.kt ─────────────────────
const serviceSrc = path.join(ROOT, "android-patches", "WaiterForegroundService.kt");
const serviceDst = path.join(JAVA_SRC, "WaiterForegroundService.kt");
fs.copyFileSync(serviceSrc, serviceDst);
console.log("✅  Copied WaiterForegroundService.kt");

// Copy the bundled alert sounds into res/raw (played via the alarm stream)
const rawSrcDir = path.join(ROOT, "android-patches", "res", "raw");
const rawDstDir = path.join(GEN_ANDROID, "app", "src", "main", "res", "raw");
if (fs.existsSync(rawSrcDir)) {
  fs.mkdirSync(rawDstDir, { recursive: true });
  for (const f of fs.readdirSync(rawSrcDir)) {
    if (f.endsWith(".wav")) {
      fs.copyFileSync(path.join(rawSrcDir, f), path.join(rawDstDir, f));
    }
  }
  console.log("✅  Copied alert sounds (snd_*.wav) to res/raw");
}

// ── 3. Patch AndroidManifest.xml ───────────────────────────
let manifest = fs.readFileSync(MANIFEST, "utf8");

const PERMISSIONS = `
    <!-- SmartSacak Waiter: required permissions -->
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_DATA_SYNC" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission android:name="android.permission.CAMERA" />
    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.WAKE_LOCK" />
    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
    <uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />`;

const SERVICE_DECL = `
        <!-- SmartSacak Waiter: background foreground service -->
        <service
            android:name=".WaiterForegroundService"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="dataSync"
            android:stopWithTask="false" />`;

if (!manifest.includes("FOREGROUND_SERVICE")) {
  manifest = manifest.replace(/<manifest([^>]*)>/, `<manifest$1>${PERMISSIONS}`);
  console.log("✅  Added permissions to AndroidManifest.xml");
} else {
  console.log("⚠️   Permissions already present — skipping");
}

if (!manifest.includes("WaiterForegroundService")) {
  manifest = manifest.replace("</application>", `${SERVICE_DECL}\n    </application>`);
  console.log("✅  Added service declaration to AndroidManifest.xml");
} else {
  console.log("⚠️   Service already declared — skipping");
}

// Tauri WebView requires hardware acceleration
if (!manifest.includes("hardwareAccelerated")) {
  manifest = manifest
    .replace(
      /android:usesCleartextTraffic="\$\{usesCleartextTraffic\}"/,
      'android:hardwareAccelerated="true"\n        android:usesCleartextTraffic="true"'
    )
    .replace(
      /(android:name="\.MainActivity"\s*)/,
      '$1android:hardwareAccelerated="true"\n            '
    );
  console.log("✅  Enabled hardwareAccelerated in AndroidManifest.xml");
}

fs.writeFileSync(MANIFEST, manifest);

// ── 4. Patch MainActivity.kt ────────────────────────────────
let mainActivity = fs.readFileSync(MAIN_ACTIVITY, "utf8");

const IMPORT_LINES = [
  "import android.content.Context",
  "import android.content.Intent",
  "import android.net.Uri",
  "import android.os.Build",
  "import android.os.PowerManager",
  "import android.provider.Settings",
].join("\n");

const SERVICE_METHOD = `
    override fun onResume() {
        super.onResume()
        startWaiterService()
    }

    private fun startWaiterService() {
        val intent = Intent(this, WaiterForegroundService::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(intent)
        } else {
            startService(intent)
        }
    }

    // Ask once to exempt the app from battery optimization so the background
    // service keeps the socket alive when the screen is off (survives Doze).
    private fun requestBatteryExemptionOnce() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
        val prefs = getSharedPreferences("smartsacak", Context.MODE_PRIVATE)
        if (prefs.getBoolean("battery_asked", false)) return
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        if (pm.isIgnoringBatteryOptimizations(packageName)) return
        prefs.edit().putBoolean("battery_asked", true).apply()
        try {
            val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                data = Uri.parse("package:$packageName")
            }
            startActivity(intent)
        } catch (e: Exception) { }
    }`;

if (!mainActivity.includes("android.content.Intent")) {
  mainActivity = mainActivity.replace(
    /^(package .+)/m,
    `$1\n\n${IMPORT_LINES}`
  );
  console.log("✅  Added imports to MainActivity.kt");
}

if (!mainActivity.includes("startWaiterService")) {
  // Insert before the last closing brace of the class
  mainActivity = mainActivity.replace(/}(\s*)$/, `${SERVICE_METHOD}\n}$1`);
  console.log("✅  Added service start to MainActivity.kt");
} else {
  console.log("⚠️   Service start already present — skipping");
}

// Call the battery-exemption request from onCreate
if (!mainActivity.includes("requestBatteryExemptionOnce()")) {
  // already inserted via SERVICE_METHOD above (definition); ensure it's invoked
}
if (
  mainActivity.includes("requestBatteryExemptionOnce") &&
  !mainActivity.includes("requestBatteryExemptionOnce()\n")
) {
  mainActivity = mainActivity.replace(
    /(super\.onCreate\(savedInstanceState\))/,
    "$1\n    requestBatteryExemptionOnce()"
  );
  console.log("✅  Wired battery exemption into onCreate");
}

fs.writeFileSync(MAIN_ACTIVITY, mainActivity);

// ── 5. Patch app/build.gradle.kts — add socket.io Java client ───
const APP_GRADLE = path.join(GEN_ANDROID, "app", "build.gradle.kts");
if (fs.existsSync(APP_GRADLE)) {
  let gradle = fs.readFileSync(APP_GRADLE, "utf8");
  if (!gradle.includes("io.socket:socket.io-client")) {
    gradle = gradle.replace(
      /(dependencies\s*\{)/,
      `$1
    implementation("io.socket:socket.io-client:2.1.0") {
        exclude(group = "org.json", module = "json")
    }`
    );
    fs.writeFileSync(APP_GRADLE, gradle);
    console.log("✅  Added socket.io-client dependency to build.gradle.kts");
  } else {
    console.log("⚠️   socket.io-client already present — skipping");
  }
}

// ── Done ────────────────────────────────────────────────────
console.log(`
╔══════════════════════════════════════════╗
║  Android setup complete!                 ║
╚══════════════════════════════════════════╝

Next steps:
  1. Connect Android device with USB debugging ON
  2. npx tauri android build --apk
     OR: npx tauri android dev   ← live reload on device

APK output:
  src-tauri/gen/android/app/build/outputs/apk/universal/release/
`);
