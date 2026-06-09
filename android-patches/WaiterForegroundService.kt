package com.smartsacak.waiter

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.FileObserver
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import io.socket.client.IO
import io.socket.client.Socket
import org.json.JSONObject
import java.io.File
import java.net.URI

/**
 * Keeps a socket.io connection alive in the background — independent of the
 * Tauri WebView (whose JS is frozen when the screen is off). Posts native
 * notifications with sound for waiter calls / orders so they arrive even when
 * the phone is locked.
 */
class WaiterForegroundService : Service() {

    companion object {
        const val CHANNEL_BG = "smartsacak_bg"
        // One sound channel per preset (alarm stream — audible even at low volume).
        // The user picks which one via the in-app sound picker. New channels are
        // pre-created for every preset so switching is instant (channels immutable).
        val SOUND_KEYS = listOf("bell", "bell2", "dingdong", "beep")
        const val DEFAULT_SOUND = "bell"
        fun waiterChannel(key: String) = "wtr_snd_$key"
        fun orderChannel(key: String) = "ord_snd_$key"
        // Silent channels: vibrate only (no sound). Used when the toggle is OFF.
        const val CHANNEL_WAITER_SILENT = "waiter_silent_v1"
        const val CHANNEL_ORDER_SILENT = "order_silent_v1"
        const val NOTIFICATION_ID = 9001
        @Volatile private var alertSeq = 10000
        @Synchronized private fun nextAlertId(): Int = ++alertSeq
    }

    private var socket: Socket? = null
    private var connectedUrl: String? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var configObserver: FileObserver? = null

    override fun onCreate() {
        super.onCreate()
        createChannels()
        acquireWakeLock()
        watchConfigFile()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForeground(NOTIFICATION_ID, buildOngoingNotification("Başladylýar…"))
        connectSocket()
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Restart shortly after the app is swiped away
        val restart = Intent(applicationContext, WaiterForegroundService::class.java)
        restart.setPackage(packageName)
        val pending = PendingIntent.getService(
            applicationContext, 1, restart,
            PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE
        )
        val alarm = getSystemService(ALARM_SERVICE) as android.app.AlarmManager
        alarm.set(
            android.app.AlarmManager.ELAPSED_REALTIME,
            android.os.SystemClock.elapsedRealtime() + 1000,
            pending
        )
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        socket?.disconnect()
        socket?.off()
        socket = null
        configObserver?.stopWatching()
        wakeLock?.let { if (it.isHeld) it.release() }
        super.onDestroy()
    }

    // ── Wake lock — keeps CPU alive so the socket can receive in Doze ──
    private fun acquireWakeLock() {
        val pm = getSystemService(POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK,
            "SmartSacak::WaiterWakeLock"
        ).apply {
            setReferenceCounted(false)
            acquire()
        }
    }

    // ── Watch the Tauri store file so we reconnect when the URL changes ──
    private fun watchConfigFile() {
        val dir = applicationInfo.dataDir
        @Suppress("DEPRECATION")
        configObserver = object : FileObserver(dir, CLOSE_WRITE or MOVED_TO or CREATE) {
            override fun onEvent(event: Int, path: String?) {
                if (path == "waiter-config.json") connectSocket()
            }
        }.also { it.startWatching() }
    }

    private fun readServerUrl(): String? {
        return try {
            val f = File(applicationInfo.dataDir, "waiter-config.json")
            if (!f.exists()) return null
            val json = JSONObject(f.readText())
            if (json.has("serverUrl")) json.getString("serverUrl") else null
        } catch (e: Exception) {
            null
        }
    }

    private fun socketUrl(base: String): String {
        return try {
            val u = URI(base)
            "${u.scheme}://${u.host}:3001"
        } catch (e: Exception) {
            base.replace(Regex(":3000(/.*)?$"), ":3001")
        }
    }

    @Synchronized
    private fun connectSocket() {
        val base = readServerUrl() ?: return
        val target = socketUrl(base)
        if (socket?.connected() == true && target == connectedUrl) return

        socket?.disconnect()
        socket?.off()
        socket = null
        connectedUrl = target

        try {
            val opts = IO.Options().apply {
                reconnection = true
                reconnectionDelay = 2000
                reconnectionDelayMax = 10000
                transports = arrayOf("websocket")
            }
            val s = IO.socket(target, opts)

            s.on(Socket.EVENT_CONNECT) {
                s.emit("join-admin")
                updateOngoing("Birikdi • Bildirişler işjeň ✓")
            }
            s.on(Socket.EVENT_DISCONNECT) { updateOngoing("Gaýtadan birigýär…") }
            s.on(Socket.EVENT_CONNECT_ERROR) { updateOngoing("Birikmä garaşylýar…") }

            // Table called a waiter (server broadcasts "waiter-called" to admins)
            s.on("waiter-called") { args ->
                val d = args.firstOrNull() as? JSONObject
                val table = tableLabel(d)
                notifyAlert("waiter", "🔔 Ofisiant çagyryşy", "$table sizi çagyrýar!")
            }
            // New order — fired twice (route + relay), so dedupe by order id
            s.on("order-received") { args ->
                val d = args.firstOrNull() as? JSONObject ?: return@on
                val id = if (d.has("id")) d.opt("id").toString() else null
                if (id != null && isDuplicate(id)) return@on
                val table = tableLabel(d)
                val total = d.optDouble("total", 0.0)
                val totalStr = if (total > 0) " • ${"%.2f".format(total)} TMT" else ""
                notifyAlert("order", "🛒 Täze sargyt", "$table täze sargyt berdi$totalStr")
            }
            s.on("order-status-updated") { args ->
                val d = args.firstOrNull() as? JSONObject
                if (d?.optString("status") == "ready") {
                    val table = tableLabel(d)
                    notifyAlert("order", "✅ Sargyt taýýar", "$table sargydy taýýar")
                }
            }

            s.connect()
            socket = s
        } catch (e: Exception) {
            // Will retry via START_STICKY / FileObserver / socket reconnection
        }
    }

    // Prefer the table NAME; fall back to "Stol <number/id>".
    private fun tableLabel(d: JSONObject?): String {
        if (d == null) return "Stol"
        // waiter-called: top-level tableName
        d.optString("tableName", "").let { if (it.isNotEmpty() && it != "null") return it }
        // order-received: nested table { name, number }
        d.optJSONObject("table")?.let { t ->
            t.optString("name", "").let { if (it.isNotEmpty() && it != "null") return it }
            if (t.has("number")) return "Stol ${t.opt("number")}"
        }
        if (d.has("tableNumber")) return "Stol ${d.opt("tableNumber")}"
        if (d.has("tableId")) return "Stol ${d.opt("tableId")}"
        return "Stol"
    }

    // Dedupe events that the server emits more than once (e.g. order-received)
    private val recentIds = object : LinkedHashMap<String, Long>() {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Long>) = size > 50
    }
    @Synchronized
    private fun isDuplicate(id: String): Boolean {
        val now = System.currentTimeMillis()
        val prev = recentIds[id]
        recentIds[id] = now
        return prev != null && now - prev < 5000
    }

    // ── Notifications ──────────────────────────────────────────────
    private fun createChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = getSystemService(NotificationManager::class.java)

        // Remove older channels (different sound/stream config — channels are immutable)
        for (old in listOf(
            "waiter_alerts", "order_alerts",
            "waiter_alerts_v2", "order_alerts_v2",
            "waiter_alerts_v3", "order_alerts_v3",
            "waiter_alerts_v4", "order_alerts_v4",
            "waiter_alerts_v5", "order_alerts_v5"
        )) runCatching { manager.deleteNotificationChannel(old) }

        val bg = NotificationChannel(
            CHANNEL_BG, "SmartSacak arka fon", NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "Ofisiant bildirişleriniň arka fonda işlemegi üçin zerur"
            setShowBadge(false)
            enableVibration(false)
        }
        manager.createNotificationChannel(bg)

        // ALARM usage → plays through the alarm stream, which is NOT silenced by
        // vibrate/silent ringer mode, so the waiter always hears the alert.
        val audioAttrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()

        // One waiter + order channel per sound preset
        for (key in SOUND_KEYS) {
            val sound = alertSoundUri(key)
            val w = NotificationChannel(
                waiterChannel(key), "Ofisiant çagyryşy ($key)",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Stollardan gelýän ofisiant çagyryşlary"
                enableVibration(true)
                vibrationPattern = longArrayOf(0, 400, 200, 400)
                enableLights(true)
                lightColor = 0xFFF59E0B.toInt()
                setSound(sound, audioAttrs)
                runCatching { setBypassDnd(true) }
            }
            val o = NotificationChannel(
                orderChannel(key), "Sargyt bildirişi ($key)",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Täze sargyt we täzeleniş bildirişleri"
                enableVibration(true)
                setSound(sound, audioAttrs)
                runCatching { setBypassDnd(true) }
            }
            manager.createNotificationChannel(w)
            manager.createNotificationChannel(o)
        }

        // Silent (vibrate-only) variants — used when the sound toggle is OFF
        val waiterSilent = NotificationChannel(
            CHANNEL_WAITER_SILENT, "Ofisiant çagyryşlary (sessiz)",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Diňe titremäni ulanýan ofisiant çagyryşlary"
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 400, 200, 400)
            enableLights(true)
            lightColor = 0xFFF59E0B.toInt()
            setSound(null, null)
        }
        val orderSilent = NotificationChannel(
            CHANNEL_ORDER_SILENT, "Sargyt bildirişleri (sessiz)",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Diňe titremäni ulanýan sargyt bildirişleri"
            enableVibration(true)
            setSound(null, null)
        }
        manager.createNotificationChannel(waiterSilent)
        manager.createNotificationChannel(orderSilent)
    }

    // Sound toggle stored in waiter-config.json (default ON)
    private fun readSoundEnabled(): Boolean {
        return try {
            val f = File(applicationInfo.dataDir, "waiter-config.json")
            if (!f.exists()) return true
            val json = JSONObject(f.readText())
            if (json.has("soundEnabled")) json.getBoolean("soundEnabled") else true
        } catch (e: Exception) {
            true
        }
    }

    // Chosen sound preset key, stored in waiter-config.json (default "bell")
    private fun readSoundChoice(): String {
        return try {
            val f = File(applicationInfo.dataDir, "waiter-config.json")
            if (!f.exists()) return DEFAULT_SOUND
            val json = JSONObject(f.readText())
            val key = if (json.has("soundChoice")) json.getString("soundChoice") else DEFAULT_SOUND
            if (SOUND_KEYS.contains(key)) key else DEFAULT_SOUND
        } catch (e: Exception) {
            DEFAULT_SOUND
        }
    }

    private fun alertSoundUri(key: String): Uri =
        Uri.parse("android.resource://$packageName/raw/snd_$key")

    private fun launchPendingIntent(): PendingIntent {
        val launch = packageManager.getLaunchIntentForPackage(packageName)
        return PendingIntent.getActivity(
            this, 0, launch,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun buildOngoingNotification(text: String): Notification {
        return NotificationCompat.Builder(this, CHANNEL_BG)
            .setContentTitle("SmartSacak Ofisiant")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_menu_agenda)
            .setContentIntent(launchPendingIntent())
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }

    private fun updateOngoing(text: String) {
        val manager = getSystemService(NotificationManager::class.java)
        manager.notify(NOTIFICATION_ID, buildOngoingNotification(text))
    }

    private fun notifyAlert(type: String, title: String, body: String) {
        val soundOn = readSoundEnabled()
        val key = readSoundChoice()
        val channel = when {
            !soundOn && type == "waiter" -> CHANNEL_WAITER_SILENT
            !soundOn -> CHANNEL_ORDER_SILENT
            type == "waiter" -> waiterChannel(key)
            else -> orderChannel(key)
        }
        val builder = NotificationCompat.Builder(this, channel)
            .setContentTitle(title)
            .setContentText(body)
            .setSmallIcon(android.R.drawable.ic_menu_agenda)
            .setContentIntent(launchPendingIntent())
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVibrate(longArrayOf(0, 400, 200, 400))
        // Pre-O the channel doesn't apply; route the sound through the alarm stream
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            if (soundOn) builder.setSound(alertSoundUri(key), AudioManager.STREAM_ALARM)
            else builder.setSound(null)
        }
        getSystemService(NotificationManager::class.java).notify(nextAlertId(), builder.build())
    }
}
