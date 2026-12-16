package com.famiverse.tv

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/** Adresse du Pi et code de la box, gardés sur la box. Le code n'est jamais affiché à l'écran de veille. */
class Prefs(context: Context) {
    private val sp = context.getSharedPreferences("famiverse.tv", Context.MODE_PRIVATE)
    var server: String
        get() = sp.getString("server", DEFAULT_SERVER) ?: DEFAULT_SERVER
        set(v) = sp.edit().putString("server", v).apply()
    var code: String
        get() = sp.getString("code", "") ?: ""
        set(v) = sp.edit().putString("code", v).apply()
    val isPaired get() = code.isNotBlank()

    companion object {
        const val DEFAULT_SERVER = "http://192.168.1.222:8090"

        /** « 192.168.1.222:8090/ » → « http://192.168.1.222:8090 ». Accepte aussi l'adresse complète « …/tv?code=XXXX ». */
        fun normalizeServer(raw: String): String {
            var s = raw.trim().substringBefore("/tv").substringBefore("?").trimEnd('/')
            if (s.isNotEmpty() && !s.startsWith("http://") && !s.startsWith("https://")) s = "http://$s"
            return s
        }
        fun codeFromUrl(raw: String): String? = Regex("[?&]code=([A-Za-z0-9-]+)").find(raw)?.groupValues?.get(1)?.uppercase()
        fun normalizeCode(raw: String): String = raw.uppercase().filter { it.isLetterOrDigit() }
    }
}

sealed interface FeedResult {
    data class Ok(val feed: Feed) : FeedResult
    data object BadCode : FeedResult
    data class Failed(val reason: String) : FeedResult
}

/**
 * Échanges avec le Pi (lecture seule) et mémoire de secours : le dernier affichage et les photos restent sur la box
 * pour continuer à afficher quelque chose si le Pi ne répond plus, même après un redémarrage.
 */
class Repository(context: Context) {
    val prefs = Prefs(context)
    private val appHeader = Updater.header(context)
    private val dir = File(context.filesDir, "cache").apply { mkdirs() }
    private val feedFile = File(dir, "feed.json")

    fun cachedFeed(): Feed? = runCatching { Feed.parse(feedFile.readText()) }.getOrNull()

    fun fetchFeed(server: String = prefs.server, code: String = prefs.code): FeedResult {
        if (code.isBlank()) return FeedResult.BadCode
        return try {
            val c = open("$server/api/tv/feed", code)
            try {
                when (c.responseCode) {
                    200 -> {
                        val body = c.inputStream.bufferedReader().use { it.readText() }
                        val feed = Feed.parse(body)
                        if (server == prefs.server && code == prefs.code) {
                            val tmp = File(dir, "feed.json.tmp"); tmp.writeText(body); tmp.renameTo(feedFile)
                        }
                        FeedResult.Ok(feed)
                    }
                    401 -> FeedResult.BadCode
                    else -> FeedResult.Failed("HTTP ${c.responseCode}")
                }
            } finally { c.disconnect() }
        } catch (e: Exception) {
            FeedResult.Failed(e.javaClass.simpleName + (e.message?.let { ": $it" } ?: ""))
        }
    }

    /** Image du Pi (photo de la télé ou photo de profil), gardée en cache sur la box et réduite à la taille de l'écran. */
    fun image(url: String, maxW: Int, maxH: Int): Bitmap? {
        val f = fileFor(url)
        if (!f.exists()) {
            try {
                val c = open(if (url.startsWith("http")) url else prefs.server + url, prefs.code)
                try {
                    if (c.responseCode != 200) return null
                    val tmp = File(dir, f.name + ".tmp")
                    c.inputStream.use { input -> tmp.outputStream().use { input.copyTo(it) } }
                    tmp.renameTo(f)
                } finally { c.disconnect() }
            } catch (_: Exception) { return null }
        }
        return decodeSampled(f, maxW, maxH)
    }

    /** Efface les images qui ne servent plus (photo retirée par un parent, nouvelle photo de profil). */
    fun pruneImages(keepUrls: Collection<String>) {
        val keep = keepUrls.map { fileFor(it).name }.toSet()
        dir.listFiles()?.filter { it.name.startsWith("img-") && it.name !in keep }?.forEach { it.delete() }
    }

    fun forget() {
        dir.listFiles()?.forEach { it.delete() }
    }

    private fun fileFor(url: String): File {
        val h = MessageDigest.getInstance("SHA-1").digest(url.toByteArray()).joinToString("") { "%02x".format(it) }
        return File(dir, "img-$h")
    }

    private fun open(url: String, code: String): HttpURLConnection =
        (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 10_000
            readTimeout = 20_000
            setRequestProperty("Authorization", "TV $code")
            setRequestProperty("X-Famiverse-App", appHeader)
            setRequestProperty("Accept", "application/json, image/*")
            useCaches = false
        }

    private fun decodeSampled(f: File, maxW: Int, maxH: Int): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(f.path, bounds)
        if (bounds.outWidth <= 0) { f.delete(); return null }
        var sample = 1
        while (bounds.outWidth / (sample * 2) >= maxW && bounds.outHeight / (sample * 2) >= maxH) sample *= 2
        return BitmapFactory.decodeFile(f.path, BitmapFactory.Options().apply { inSampleSize = sample; inPreferredConfig = Bitmap.Config.RGB_565 })
    }
}
