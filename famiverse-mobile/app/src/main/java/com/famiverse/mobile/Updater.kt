package com.famiverse.mobile

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import androidx.core.content.pm.PackageInfoCompat
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * Mises à jour de l'appli depuis le Pi (comme la télé et la tablette) : le Pi garde la dernière version dans son dossier
 * updates/mobile ; à l'ouverture de l'appli, si elle est plus récente, on propose « Mettre à jour » ou « Plus tard » (reproposée
 * à la prochaine ouverture). Android demande toujours la confirmation finale (« Installer ») : une appli ne peut pas se
 * mettre à jour en silence.
 */
data class AppRelease(val versionCode: Int, val versionName: String, val notes: String, val size: Long, val sha256: String, val url: String)

object Updater {
    const val KIND = "mobile"

    fun installed(context: Context): Pair<Long, String> {
        val p = context.packageManager.getPackageInfo(context.packageName, 0)
        return PackageInfoCompat.getLongVersionCode(p) to (p.versionName ?: "?")
    }

    fun parse(body: String): AppRelease? {
        val o = JSONObject(body).optJSONObject("latest") ?: return null
        return AppRelease(o.getInt("versionCode"), o.getString("versionName"), o.optString("notes"), o.getLong("size"), o.getString("sha256"), o.getString("url"))
    }

    /** Nouvelle version sur le Pi (plus récente que celle installée), sinon null (aussi si le Pi ne répond pas). */
    fun check(context: Context, server: String, cookie: String, sockets: javax.net.ssl.SSLSocketFactory? = null): AppRelease? = runCatching {
        val c = connect("$server/api/updates/$KIND", cookie, sockets)
        try {
            if (c.responseCode != 200) return null
            parse(c.inputStream.bufferedReader().use { it.readText() })?.takeIf { it.versionCode > installed(context).first }
        } finally { c.disconnect() }
    }.getOrNull()

    /** Télécharge l'appli dans la mémoire du téléphone et vérifie qu'elle est intacte (empreinte sha256 donnée par le Pi). */
    fun download(context: Context, server: String, cookie: String, r: AppRelease, sockets: javax.net.ssl.SSLSocketFactory? = null, progress: (Int) -> Unit): File {
        val dir = File(context.filesDir, "updates").apply { mkdirs() }
        dir.listFiles()?.forEach { it.delete() }
        val f = File(dir, "famiverse-mobile-${r.versionName}.apk")
        val c = connect(server + r.url, cookie, sockets)
        try {
            if (c.responseCode != 200) throw IllegalStateException("HTTP ${c.responseCode}")
            val md = MessageDigest.getInstance("SHA-256")
            var done = 0L; var last = -1
            c.inputStream.use { input -> f.outputStream().use { out ->
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val n = input.read(buf); if (n < 0) break
                    out.write(buf, 0, n); md.update(buf, 0, n); done += n
                    val pct = if (r.size > 0) (done * 100 / r.size).toInt() else 0
                    if (pct != last) { last = pct; progress(pct) }
                }
            } }
            val hex = md.digest().joinToString("") { "%02x".format(it) }
            if (hex != r.sha256) { f.delete(); throw IllegalStateException("fichier abîmé") }
            return f
        } finally { c.disconnect() }
    }

    /** Android 8+ : FAMIVERSE doit avoir le droit d'installer des applis (demandé une seule fois). */
    fun canInstall(context: Context): Boolean = Build.VERSION.SDK_INT < 26 || context.packageManager.canRequestPackageInstalls()

    fun askInstallPermission(activity: Activity): Boolean = runCatching {
        activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
    }.isSuccess

    /** Ouvre la fenêtre d'Android « Installer cette mise à jour ? ». */
    fun install(activity: Activity, apk: File) {
        val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.files", apk)
        activity.startActivity(Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        })
    }

    /** sockets : certificat de la maison quand on passe par le Wi-Fi de la maison. */
    private fun connect(url: String, cookie: String, sockets: javax.net.ssl.SSLSocketFactory?) = (URL(url).openConnection() as HttpURLConnection).apply {
        if (sockets != null && this is javax.net.ssl.HttpsURLConnection) sslSocketFactory = sockets
        connectTimeout = 10_000; readTimeout = 30_000; useCaches = false
        if (cookie.isNotEmpty()) setRequestProperty("Cookie", cookie) // session de la personne connectée (pas de code d'écran)
    }
}
