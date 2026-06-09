import { useEffect, useRef, useState } from "react";
import { Store } from "@tauri-apps/plugin-store";
import SetupPage from "./pages/SetupPage";
import HomePage from "./pages/HomePage";

export default function App() {
  const [serverUrl, setServerUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const storeRef = useRef<Store | null>(null);

  useEffect(() => {
    Store.load("waiter-config.json").then((s) => {
      storeRef.current = s;
      s.get<string>("serverUrl").then((url: string | undefined) => {
        setServerUrl(url ?? null);
        setLoading(false);
      });
    });
  }, []);

  const handleSetup = async (url: string) => {
    const s = storeRef.current;
    if (!s) return;
    await s.set("serverUrl", url);
    await s.save();
    setServerUrl(url);
  };

  const handleReset = async () => {
    const s = storeRef.current;
    if (!s) return;
    await s.delete("serverUrl");
    await s.save();
    setServerUrl(null);
  };

  if (loading) {
    return (
      <div className="splash">
        <div className="splash-logo">
          <span className="splash-icon">🍽️</span>
          <h1>SmartSacak</h1>
        </div>
        <div className="splash-spinner" />
      </div>
    );
  }

  if (!serverUrl) {
    return <SetupPage onComplete={handleSetup} />;
  }

  return <HomePage serverUrl={serverUrl} onReset={handleReset} />;
}
