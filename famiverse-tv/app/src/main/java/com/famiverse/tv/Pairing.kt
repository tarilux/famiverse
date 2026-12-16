package com.famiverse.tv

import android.graphics.Bitmap
import android.graphics.Color
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Couplage par QR code (décisions de Papa du 11 déc. 2026) : la box demande un couplage au Pi, affiche le QR code
 * (calculé par le Pi) et le code court de secours ; un parent le scanne avec son téléphone et confirme ;
 * la box reçoit alors son code d'accès, une seule fois.
 */
data class PairStart(val code: String, val secret: String, val rows: List<String>)

sealed interface PairStatus {
    data class Approved(val token: String, val name: String) : PairStatus
    data object Pending : PairStatus
    data object Expired : PairStatus
    data class Failed(val reason: String) : PairStatus
}

object Pairing {
    fun parseStart(body: String): PairStart {
        val o = JSONObject(body)
        val rows = o.getJSONObject("qr").getJSONArray("rows")
        return PairStart(o.getString("code"), o.getString("secret"), List(rows.length()) { rows.getString(it) })
    }

    fun parseStatus(body: String): PairStatus {
        val o = JSONObject(body)
        return when (o.optString("status")) {
            "approved" -> PairStatus.Approved(o.getString("token"), o.optString("name"))
            "pending" -> PairStatus.Pending
            else -> PairStatus.Expired // périmé, ou déjà récupéré : on recommence
        }
    }

    /** Points noirs du QR code, avec une marge blanche de 4 modules (nécessaire pour que les téléphones le lisent). */
    fun pixels(rows: List<String>, scale: Int): Pair<Int, IntArray> {
        val n = rows.size; val m = 4; val side = (n + 2 * m) * scale
        val px = IntArray(side * side) { Color.WHITE }
        for (y in 0 until n) for (x in 0 until n) if (rows[y].getOrNull(x) == '1') {
            for (dy in 0 until scale) for (dx in 0 until scale) px[((y + m) * scale + dy) * side + (x + m) * scale + dx] = Color.BLACK
        }
        return side to px
    }

    fun bitmap(rows: List<String>, scale: Int): Bitmap {
        val (side, px) = pixels(rows, scale)
        return Bitmap.createBitmap(px, side, side, Bitmap.Config.ARGB_8888)
    }

    fun start(server: String): PairStart {
        val c = (URL("$server/api/tv/pair/start").openConnection() as HttpURLConnection).apply {
            connectTimeout = 10_000; readTimeout = 15_000; requestMethod = "POST"; doOutput = true
            setRequestProperty("Content-Type", "application/json")
        }
        try {
            c.outputStream.use { it.write("""{"kind":"tv"}""".toByteArray()) }
            if (c.responseCode != 200) throw IllegalStateException("HTTP ${c.responseCode}")
            return parseStart(c.inputStream.bufferedReader().use { it.readText() })
        } finally { c.disconnect() }
    }

    fun status(server: String, secret: String): PairStatus = try {
        val c = (URL("$server/api/tv/pair/status").openConnection() as HttpURLConnection).apply {
            connectTimeout = 10_000; readTimeout = 15_000; useCaches = false
            setRequestProperty("Authorization", "Pair $secret")
        }
        try {
            when (c.responseCode) {
                200 -> parseStatus(c.inputStream.bufferedReader().use { it.readText() })
                401 -> PairStatus.Expired
                else -> PairStatus.Failed("HTTP ${c.responseCode}")
            }
        } finally { c.disconnect() }
    } catch (e: Exception) { PairStatus.Failed(e.javaClass.simpleName) }
}
