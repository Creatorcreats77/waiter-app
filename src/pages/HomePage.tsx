import { useEffect, useRef, useState, useCallback } from "react";
import { Store } from "@tauri-apps/plugin-store";
import { io, Socket } from "socket.io-client";

interface NotifItem {
  id: string;
  type: "waiter" | "order" | "status";
  title: string;
  body: string;
  tableNumber?: number;
  time: Date;
  unread: boolean;
}

interface Props {
  serverUrl: string;
  onReset: () => void;
}

function getSocketUrl(baseUrl: string): string {
  try {
    const u = new URL(baseUrl);
    return `${u.protocol}//${u.hostname}:3001`;
  } catch {
    return baseUrl.replace(/:3000(\/.*)?$/, ":3001");
  }
}

export default function HomePage({ serverUrl, onReset }: Props) {
  const [connected, setConnected] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [notifs, setNotifs] = useState<NotifItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [showDrawer, setShowDrawer] = useState(false);
  const [showConfirmReset, setShowConfirmReset] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [soundChoice, setSoundChoice] = useState("bell");
  const [showSoundPicker, setShowSoundPicker] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const storeRef = useRef<Store | null>(null);

  // Load the sound settings (read by the native service when alerting)
  useEffect(() => {
    Store.load("waiter-config.json").then((s) => {
      storeRef.current = s;
      s.get<boolean>("soundEnabled").then((v) => setSoundEnabled(v ?? true));
      s.get<string>("soundChoice").then((v) => setSoundChoice(v ?? "bell"));
    });
  }, []);

  const saveSetting = async (key: string, value: unknown) => {
    try {
      const s = storeRef.current ?? (await Store.load("waiter-config.json"));
      storeRef.current = s;
      await s.set(key, value);
      await s.save();
    } catch {
      // ignore — native side falls back to defaults
    }
  };

  const toggleSound = async () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    await saveSetting("soundEnabled", next);
  };

  // Available alert sounds (files bundled in public/ and res/raw)
  const SOUNDS: { key: string; label: string; icon: string }[] = [
    { key: "bell", label: "Jaň", icon: "🔔" },
    { key: "bell2", label: "Çime", icon: "🎐" },
    { key: "dingdong", label: "Ding-dong", icon: "🚪" },
    { key: "beep", label: "Bip", icon: "📟" },
  ];

  const previewSound = (key: string) => {
    try {
      const audio = new Audio(`/snd_${key}.wav`);
      audio.volume = 1.0;
      audio.play().catch(() => {});
    } catch {
      // ignore preview errors
    }
  };

  const chooseSound = async (key: string) => {
    setSoundChoice(key);
    previewSound(key);
    await saveSetting("soundChoice", key);
  };

  // Only feeds the in-app drawer list. OS notifications (with sound) are posted
  // by the native foreground service so they arrive even when the app is closed.
  const pushNotif = useCallback(
    (item: Omit<NotifItem, "id" | "time" | "unread">) => {
      const n: NotifItem = {
        ...item,
        id: `${Date.now()}-${Math.random()}`,
        time: new Date(),
        unread: true,
      };
      setNotifs((prev) => [n, ...prev].slice(0, 100));
      setUnreadCount((c) => c + 1);
    },
    []
  );

  useEffect(() => {
    const socketUrl = getSocketUrl(serverUrl);
    const s = io(socketUrl, {
      transports: ["websocket"],
      reconnectionAttempts: Infinity,
      reconnectionDelay: 2000,
      reconnectionDelayMax: 10000,
      timeout: 10000,
    });

    s.on("connect", () => {
      setConnected(true);
      setReconnecting(false);
      s.emit("join-admin");
    });

    s.on("disconnect", () => {
      setConnected(false);
    });

    s.on("reconnect_attempt", () => {
      setReconnecting(true);
    });

    s.on("reconnect", () => {
      setReconnecting(false);
      s.emit("join-admin");
    });

    // Waiter call (server broadcasts "waiter-called" to admins)
    s.on(
      "waiter-called",
      (data: {
        tableName?: string;
        tableNumber?: number;
        tableId?: number;
        message?: string;
      }) => {
        const num = data.tableNumber ?? data.tableId;
        const table = data.tableName || (num != null ? `Stol ${num}` : "Stol");
        pushNotif({
          type: "waiter",
          title: "🔔 Ofisiant çagyryşy",
          body: `${table} sizi çagyrýar!`,
          tableNumber: typeof num === "number" ? num : undefined,
        });
      }
    );

    // New order — fired twice (route + relay), dedupe by order id
    const seenOrders = new Set<number>();
    s.on(
      "order-received",
      (data: {
        id?: number;
        tableId?: number;
        tableNumber?: number;
        total?: number | string;
        table?: { number?: number; name?: string };
      }) => {
        if (data.id != null) {
          if (seenOrders.has(data.id)) return;
          seenOrders.add(data.id);
        }
        const num = data.tableNumber ?? data.table?.number ?? data.tableId;
        const table =
          data.table?.name || (num != null ? `Stol ${num}` : "Stol");
        const total = data.total
          ? ` • ${Number(data.total).toFixed(2)} TMT`
          : "";
        pushNotif({
          type: "order",
          title: "🛒 Täze sargyt",
          body: `${table} täze sargyt berdi${total}`,
          tableNumber: typeof num === "number" ? num : undefined,
        });
      }
    );

    // Order status update
    s.on(
      "order-status-updated",
      (data: { tableId?: number; status?: string }) => {
        if (data.status === "ready") {
          const table = data.tableId != null ? `Stol ${data.tableId}` : "Stol";
          pushNotif({
            type: "status",
            title: "✅ Sargyt taýýar",
            body: `${table} sargydy taýýar, hyzmat edip bolar`,
            tableNumber:
              typeof data.tableId === "number" ? data.tableId : undefined,
          });
        }
      }
    );

    socketRef.current = s;
    return () => {
      s.disconnect();
    };
  }, [serverUrl, pushNotif]);

  const openDrawer = () => {
    setShowDrawer(true);
    setNotifs((prev) => prev.map((n) => ({ ...n, unread: false })));
    setUnreadCount(0);
  };

  const clearAll = () => {
    setNotifs([]);
    setUnreadCount(0);
  };

  const formatTime = (d: Date) =>
    d.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });

  const formatDate = (d: Date) => {
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    if (isToday) return formatTime(d);
    return (
      d.toLocaleDateString("tr-TR", { day: "numeric", month: "short" }) +
      " " +
      formatTime(d)
    );
  };

  const notifIcons: Record<string, string> = {
    waiter: "🔔",
    order: "🛒",
    status: "✅",
  };

  return (
    <div className="web-page">
      {/* Compact top bar */}
      <header className="web-topbar">
        <div
          className={`conn-pill ${
            connected ? "conn-ok" : reconnecting ? "conn-retry" : "conn-err"
          }`}
        >
          <span className="conn-dot" />
          {connected ? "Birikdi" : reconnecting ? "Birigýär..." : "Birikme ýok"}
        </div>

        <div className="topbar-actions">
          <button
            className={`icon-btn ${soundEnabled ? "sound-on" : ""}`}
            onClick={toggleSound}
            aria-label={soundEnabled ? "Ses açyk" : "Ses ýapyk"}
          >
            {soundEnabled ? "🔊" : "🔇"}
          </button>
          <button
            className="icon-btn"
            onClick={() => setShowSoundPicker(true)}
            aria-label="Sesi saýla"
          >
            🎵
          </button>
          <button className="icon-btn" onClick={openDrawer} aria-label="Bildirişler">
            🔔
            {unreadCount > 0 && <span className="icon-badge">{unreadCount}</span>}
          </button>
          <button
            className="icon-btn"
            onClick={() => setShowConfirmReset(true)}
            aria-label="Serweri çalyşmak"
          >
            ⚙️
          </button>
        </div>
      </header>

      {/* Actual server web page */}
      <iframe
        className="web-frame"
        src={serverUrl}
        title="SmartSacak"
        allow="camera; microphone; fullscreen"
      />

      {/* Notifications drawer */}
      {showDrawer && (
        <div className="drawer-overlay" onClick={() => setShowDrawer(false)}>
          <div className="drawer" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-header">
              <h2>Bildirişler</h2>
              <div className="drawer-actions">
                {notifs.length > 0 && (
                  <button className="btn-text danger" onClick={clearAll}>
                    Arassala
                  </button>
                )}
                <button
                  className="btn-text"
                  onClick={() => setShowDrawer(false)}
                >
                  Ýap
                </button>
              </div>
            </div>

            {notifs.length === 0 ? (
              <div className="empty-notifs">
                <span className="empty-icon">🔔</span>
                <p>Heniz bildiriş ýok</p>
                <small>
                  {connected
                    ? "Ofisiant çagyryşlary we sargytlar şu ýerde görner"
                    : "Serwere birigende bildirişler geler"}
                </small>
              </div>
            ) : (
              <div className="notif-list">
                {notifs.map((n) => (
                  <div key={n.id} className={`notif-item ${n.type}`}>
                    <div className="notif-icon-wrap">
                      <span>{notifIcons[n.type]}</span>
                    </div>
                    <div className="notif-body">
                      <p className="notif-title">{n.title}</p>
                      <p className="notif-text">{n.body}</p>
                      <span className="notif-time">{formatDate(n.time)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sound picker modal */}
      {showSoundPicker && (
        <div className="modal-overlay" onClick={() => setShowSoundPicker(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>Bildiriş sesi</h3>
            <p>Çagyryş sesini saýlaň. Diňlemek üçin basyň.</p>
            <div className="sound-list">
              {SOUNDS.map((s) => (
                <button
                  key={s.key}
                  className={`sound-row ${soundChoice === s.key ? "selected" : ""}`}
                  onClick={() => chooseSound(s.key)}
                >
                  <span className="sound-emoji">{s.icon}</span>
                  <span className="sound-label">{s.label}</span>
                  <span className="sound-play">▶</span>
                  {soundChoice === s.key && <span className="sound-check">✓</span>}
                </button>
              ))}
            </div>
            <div className="modal-actions">
              <button
                className="btn-modal-confirm ok"
                onClick={() => setShowSoundPicker(false)}
              >
                Bolýar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset confirmation modal */}
      {showConfirmReset && (
        <div className="modal-overlay" onClick={() => setShowConfirmReset(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>Serweri çalyşmak</h3>
            <p>
              Häzirki birikme kesiler we sazlama ekranyna dolanarsyňyz.
              Tassyklaýarsyňyzmy?
            </p>
            <div className="modal-actions">
              <button
                className="btn-modal-cancel"
                onClick={() => setShowConfirmReset(false)}
              >
                Ýatyr
              </button>
              <button className="btn-modal-confirm" onClick={onReset}>
                Hawa, arassala
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
