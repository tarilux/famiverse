package com.famiverse.tablet

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Settings
import java.net.URI

/** Réglages gardés sur la tablette : adresse du Pi, code de l'écran (reçu après le QR code), caméra, ouverture au démarrage. */
class Prefs(context: Context) {
    private val sp = context.getSharedPreferences("famiverse.tablet", Context.MODE_PRIVATE)
    var server: String
        get() = sp.getString("server", Address.DEFAULT) ?: Address.DEFAULT
        set(v) = sp.edit().putString("server", v).apply()
    var code: String
        get() = sp.getString("code", "") ?: ""
        set(v) = sp.edit().putString("code", v).apply()
    var camera: Boolean
        get() = sp.getBoolean("camera", true)
        set(v) = sp.edit().putBoolean("camera", v).apply()
    var cameraAsked: Boolean
        get() = sp.getBoolean("cameraAsked", false)
        set(v) = sp.edit().putBoolean("cameraAsked", v).apply()
    /** Distance de réveil en cm (0 = loin), reçue de la page (réglage 📺 Télé). */
    var wakeCm: Int
        get() = sp.getInt("wakeCm", MotionDetector.DEFAULT_CM)
        set(v) = sp.edit().putInt("wakeCm", v).apply()
    var openAtBoot: Boolean
        get() = sp.getBoolean("boot", false)
        set(v) = sp.edit().putBoolean("boot", v).apply()
}

object Address {
    const val DEFAULT = "http://192.168.1.222:8090"

    /** « 192.168.1.222:8090/ » → « http://192.168.1.222:8090 ». Vide si l'adresse n'a pas de sens. */
    fun normalize(raw: String): String {
        var s = raw.trim()
        if (s.isEmpty()) return ""
        if (!s.startsWith("http://") && !s.startsWith("https://")) s = "http://$s"
        val u = runCatching { URI(s) }.getOrNull() ?: return ""
        val host = u.host ?: return ""
        return "${u.scheme}://$host" + if (u.port > 0) ":${u.port}" else ""
    }

    /** Seules les pages du Pi s'ouvrent dans l'appli ; tout autre lien va dans le navigateur de la tablette. */
    fun isOurs(server: String, url: String): Boolean = runCatching {
        val a = URI(server); val b = URI(url)
        a.scheme == b.scheme && a.host == b.host && a.port == b.port && b.userInfo == null
    }.getOrDefault(false)
}

/** Ouvre FAMIVERSE quand la tablette démarre, si un parent l'a choisi dans les réglages (⚙️). */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED || !Prefs(context).openAtBoot || !Settings.canDrawOverlays(context)) return
        context.startActivity(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}
