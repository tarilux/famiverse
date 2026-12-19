package com.famiverse.mobile

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.webkit.CookieManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import javax.net.ssl.HttpsURLConnection
import kotlin.concurrent.thread

/**
 * Notifications sur le téléphone (décisions de Papa, 19 déc. 2026) : tout ce qui arrive dans la cloche 🔔,
 * pour les parents et les enfants, vérifié environ toutes les 15 minutes (Android choisit le moment exact),
 * sans son pendant le mode calme de la nuit. Rien ne passe par Google : le téléphone demande au Pi,
 * par le Wi-Fi de la maison ou par Tailscale, avec la connexion (code PIN) de l'appli.
 */
object Notifier {
    private const val JOB_ID = 4242
    const val CHANNEL = "famiverse"
    const val CHANNEL_QUIET = "famiverse_nuit"
    const val EXTRA_PATH = "famiverse_path"
    private const val PREFS = "notifications"

    /** Lance la vérification régulière (une seule fois ; Android la garde après un redémarrage). */
    fun schedule(context: Context) {
        val js = context.getSystemService(JobScheduler::class.java) ?: return
        if (js.getPendingJob(JOB_ID) != null) return
        js.schedule(JobInfo.Builder(JOB_ID, ComponentName(context, NotifJob::class.java))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPeriodic(15 * 60 * 1000L)
            .setPersisted(true)
            .build())
    }

    fun channels(context: Context) {
        if (Build.VERSION.SDK_INT < 26) return
        val nm = context.getSystemService(NotificationManager::class.java) ?: return
        nm.createNotificationChannel(NotificationChannel(CHANNEL, context.getString(R.string.notif_channel), NotificationManager.IMPORTANCE_DEFAULT))
        nm.createNotificationChannel(NotificationChannel(CHANNEL_QUIET, context.getString(R.string.notif_channel_quiet), NotificationManager.IMPORTANCE_LOW)
            .apply { setSound(null, null); enableVibration(false) })
    }

    fun allowed(context: Context): Boolean =
        (Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)
            && NotificationManagerCompat.from(context).areNotificationsEnabled()

    /** Une vérification : demande au Pi les nouvelles notifications et les affiche. À lancer hors du fil de l'écran. */
    fun poll(context: Context) {
        val home = Home(BuildConfig.HOME_CA)
        val base = Probe(context, BuildConfig.SERVER, BuildConfig.LOCAL, home).run().base ?: return
        val cookie = runCatching { CookieManager.getInstance().getCookie(base) }.getOrNull().orEmpty()
        if (cookie.isEmpty()) return // personne n'est connecté dans l'appli
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val last = if (prefs.contains("last")) prefs.getLong("last", 0) else null
        val json = fetch("$base/api/notifications/phone" + (last?.let { "?after=$it" } ?: ""), cookie, if (base == BuildConfig.LOCAL) home.sockets else null) ?: return
        val r = Phone.parse(json)
        if (allowed(context)) {
            channels(context)
            for (it in r.items) show(context, it, r.quiet)
        }
        prefs.edit().putLong("last", maxOf(r.lastId, last ?: 0)).apply()
    }

    private fun fetch(url: String, cookie: String, sockets: javax.net.ssl.SSLSocketFactory?): String? = runCatching {
        val c = URL(url).openConnection() as HttpURLConnection
        if (sockets != null) (c as HttpsURLConnection).sslSocketFactory = sockets
        c.connectTimeout = 8_000; c.readTimeout = 8_000; c.useCaches = false; c.instanceFollowRedirects = false
        c.setRequestProperty("Cookie", cookie)
        try { if (c.responseCode == 200) c.inputStream.bufferedReader().readText() else null } finally { c.disconnect() }
    }.getOrNull()

    @android.annotation.SuppressLint("MissingPermission") // vérifié par allowed()
    private fun show(context: Context, n: PhoneNotif, quiet: Boolean) {
        val open = Intent(context, MainActivity::class.java).putExtra(EXTRA_PATH, n.path)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val pi = PendingIntent.getActivity(context, n.id.toInt(), open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val b = NotificationCompat.Builder(context, if (quiet) CHANNEL_QUIET else CHANNEL)
            .setSmallIcon(R.drawable.ic_notif)
            .setColor(0xFF7C4DFF.toInt())
            .setContentTitle(n.title)
            .setContentIntent(pi)
            .setAutoCancel(true)
            .setGroup("famiverse")
            .setPriority(if (quiet) NotificationCompat.PRIORITY_LOW else NotificationCompat.PRIORITY_DEFAULT)
        if (n.body.isNotBlank()) b.setContentText(n.body).setStyle(NotificationCompat.BigTextStyle().bigText(n.body))
        if (quiet) b.setSilent(true)
        NotificationManagerCompat.from(context).notify("famiverse", n.id.toInt(), b.build())
    }
}

data class PhoneNotif(val id: Long, val title: String, val body: String, val path: String)
data class PhoneResult(val lastId: Long, val quiet: Boolean, val items: List<PhoneNotif>)

/** Lecture de la réponse du Pi (/api/notifications/phone). */
object Phone {
    fun parse(json: String): PhoneResult {
        val o = JSONObject(json)
        val a = o.optJSONArray("items")
        val items = (0 until (a?.length() ?: 0)).map { i ->
            val x = a!!.getJSONObject(i)
            PhoneNotif(x.getLong("id"), x.optString("title"), x.optString("body"), x.optString("path", "/").let { if (it.startsWith("/")) it else "/" })
        }
        return PhoneResult(o.optLong("lastId"), o.optBoolean("quiet"), items)
    }
}

/** Tâche lancée par Android environ toutes les 15 minutes. */
class NotifJob : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        thread {
            runCatching { Notifier.poll(applicationContext) }
            jobFinished(params, false)
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean = true
}
