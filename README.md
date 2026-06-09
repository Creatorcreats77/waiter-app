# SmartSacak Waiter App

React + Tauri v2 Android uygulaması. Garsonlara anlık bildirim gönderir — uygulama arka planda olsa bile.

## Özellikler

- **QR Kod veya URL ile kurulum** — bir kez bağlan, adres kaydedilir
- **Otomatik bağlantı** — uygulama açıldığında doğrudan panele gider
- **Arka plan bildirimleri** — telefon uyku modunda olsa da garson çağrıları gelir
- **Android Foreground Service** — sistem uygulama prosesini öldüremez
- **Yeniden bağlanma** — WiFi kesilip geri gelince otomatik reconnect

---

## Gereksinimler

| Araç | Sürüm | Not |
|------|-------|-----|
| Node.js | 18+ | — |
| Rust | stable | `rustup install stable` |
| Android Studio | Ladybug+ | SDK + NDK gerekli |
| Android NDK | r25+ | SDK Manager'dan |
| Java (JDK) | 17+ | — |

### Android ortam değişkenleri

```bash
export ANDROID_HOME="$HOME/Library/Android/sdk"          # macOS
export NDK_HOME="$ANDROID_HOME/ndk/$(ls $ANDROID_HOME/ndk | tail -1)"
export PATH="$PATH:$ANDROID_HOME/tools:$ANDROID_HOME/platform-tools"
```

Rust Android target'larını ekle:
```bash
rustup target add \
  aarch64-linux-android \
  armv7-linux-androideabi \
  i686-linux-android \
  x86_64-linux-android
```

---

## Kurulum & Build

### 1. Bağımlılıkları yükle

```bash
cd waiter-app
npm install
```

### 2. Tauri Android projesini oluştur + foreground service patch'i uygula

```bash
npm run setup:android
# Bu komut sırasıyla şunları yapar:
#  • npx tauri android init  (Android proje dosyaları oluşturulur)
#  • WaiterForegroundService.kt kopyalanır
#  • AndroidManifest.xml izinleri ve servis tanımı eklenir
#  • MainActivity.kt'ye servis başlatma kodu eklenir
```

### 3. APK derle

```bash
# Release APK (imzasız — test için)
npx tauri android build --apk

# APK konumu:
# src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release-unsigned.apk
```

### 4. Telefona yükle

```bash
adb install -r src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release-unsigned.apk
```

---

## Geliştirme (canlı yeniden yükleme)

```bash
# Telefonu USB ile bağla (USB Debugging açık olmalı)
npx tauri android dev
```

---

## İlk Kullanım (Telefonda)

1. Uygulamayı aç
2. **QR Kod Tara** butonuna bas → kasa bilgisayarının admin panelindeki QR'ı okut
   - VEYA — IP adresini manuel gir: `192.168.1.X`
3. **Bağlan**'a bas
4. Bildirim izni ver
5. Bitti — adres kaydedildi, bir daha sorulmaz

Sonraki açılışlarda uygulama doğrudan garson panosuna bağlanır.

---

## Mimari

```
Tauri WebView (React)
  ├── SetupPage   — QR tara / URL gir / kaydet
  └── HomePage    — Socket.io bağlantısı, bildirim listesi

Android Foreground Service (WaiterForegroundService.kt)
  └── START_STICKY — Android kill ederse otomatik yeniden başlar
      └── Keeps WebView process alive → Socket.io stays connected
```

### Bildirim akışı

```
Masa → call-waiter (Socket.io) → HomePage.tsx listener
  → sendNotification() (tauri-plugin-notification)
  → Android notification (yüksek öncelikli, sesli+titreşimli)
```

---

## Sorun Giderme

| Sorun | Çözüm |
|-------|-------|
| QR tarayıcı açılmıyor | Uygulama kamera iznine sahip olmalı → Ayarlar > Uygulamalar |
| Bildirim gelmiyor | Pil tasarrufu modunu kapat, arka plan uygulama kısıtını kaldır |
| Bağlantı yok | Telefon ve kasa aynı WiFi'da olmalı |
| APK derlenmiyor | `ANDROID_HOME` ve `NDK_HOME` değişkenlerini kontrol et |

---

## Notlar

- Uygulama sadece **Android** için derlenmiştir (iOS build planlanmamıştır)
- Foreground service, `onTaskRemoved` ile swipe-to-kill sonrası da yeniden başlar
- Gerçek push bildirimleri (FCM) eklenmek istenirse backend'e Firebase entegrasyonu gerekir
