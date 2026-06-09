import { useState } from "react";
import {
  scan,
  Format,
  checkPermissions,
  requestPermissions,
} from "@tauri-apps/plugin-barcode-scanner";
import {
  isPermissionGranted,
  requestPermission,
} from "@tauri-apps/plugin-notification";

interface Props {
  onComplete: (url: string) => void;
}

function extractBaseUrl(input: string): string {
  const trimmed = input.trim();
  try {
    const withProto = trimmed.startsWith("http") ? trimmed : `http://${trimmed}`;
    const u = new URL(withProto);
    const port = u.port || "3000";
    // Preserve the path from the QR/URL (e.g. /options). Default to /options.
    const path = u.pathname && u.pathname !== "/" ? u.pathname : "/options";
    return `${u.protocol}//${u.hostname}:${port}${path}`;
  } catch {
    return trimmed;
  }
}

export default function SetupPage({ onComplete }: Props) {
  const [url, setUrl] = useState("");
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState("");
  const [connecting, setConnecting] = useState(false);

  const handleScan = async () => {
    try {
      setScanning(true);
      setError("");

      // Request camera permission before scanning
      const perms = await checkPermissions();
      if (perms !== "granted") {
        const requested = await requestPermissions();
        if (requested !== "granted") {
          setError("Kamera rugsady gerek. Sazlamalardan rugsat beriň.");
          setScanning(false);
          return;
        }
      }

      const result = await scan({ windowed: false, formats: [Format.QRCode] });
      if (result.content) {
        setUrl(extractBaseUrl(result.content));
      }
    } catch {
      setError("QR skanirleme şowsuz. Kamera rugsadyny barlaň.");
    } finally {
      setScanning(false);
    }
  };

  const handleConnect = async () => {
    if (!url.trim()) {
      setError("Serweriň salgysyny giriziň.");
      return;
    }
    setConnecting(true);
    setError("");

    // Request notification permission (non-blocking — app works without it).
    // Notification channels are created natively by the foreground service.
    try {
      const granted = await isPermissionGranted();
      if (!granted) {
        await requestPermission();
      }
    } catch {
      // Notification setup failed — continue without notifications
    }

    setConnecting(false);
    onComplete(extractBaseUrl(url));
  };

  return (
    <div className="setup-page">
      <div className="setup-header">
        <div className="brand-icon">🍽️</div>
        <h1>SmartSacak</h1>
        <p className="brand-sub">Ofisiant programmasy</p>
      </div>

      <div className="setup-card">
        <h2>Serwere birik</h2>
        <p className="setup-hint">
          Kassa kompýuterindäki QR kody skanirläň ýa-da IP salgysyny giriziň
        </p>

        <button
          className={`btn-scan ${scanning ? "scanning" : ""}`}
          onClick={handleScan}
          disabled={scanning || connecting}
        >
          {scanning ? (
            <>
              <span className="btn-spinner" />
              Skanirlenýär...
            </>
          ) : (
            <>
              <span className="btn-icon">📷</span>
              QR kody skanirle
            </>
          )}
        </button>

        <div className="divider">
          <span>ýa-da</span>
        </div>

        <div className="input-group">
          <label>Serweriň salgysy</label>
          <input
            type="text"
            inputMode="url"
            placeholder="192.168.1.5 ýa-da http://192.168.1.5:3000"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setError("");
            }}
            onKeyDown={(e) => e.key === "Enter" && handleConnect()}
          />
          <span className="input-hint">Kassa kompýuteriniň IP salgysy</span>
        </div>

        {error && (
          <div className="error-box">
            <span>⚠️</span> {error}
          </div>
        )}

        <button
          className="btn-connect"
          onClick={handleConnect}
          disabled={connecting || scanning}
        >
          {connecting ? (
            <>
              <span className="btn-spinner" />
              Birigýär...
            </>
          ) : (
            "Birik →"
          )}
        </button>
      </div>

      <p className="setup-footer">
        Birikenden soň salgy ýatda saklanýar, gaýtadan soralmaýar.
      </p>
    </div>
  );
}
