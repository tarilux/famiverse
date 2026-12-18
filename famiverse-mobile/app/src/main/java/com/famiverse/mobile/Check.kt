package com.famiverse.mobile

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.URL

/**
 * Vérification de Tailscale (demande de Papa du 18 déc. 2026). L'appli passe TOUJOURS par l'adresse Tailscale, même à la
 * maison. Le vrai test est la réponse du Pi ; les autres vérifications servent seulement à dire pourquoi ça ne marche pas.
 */
enum class Status { CHECKING, OK, NOT_INSTALLED, OFF, OTHER_VPN, HOME_UNREACHABLE }

object Check {
    const val TAILSCALE = "com.tailscale.ipn"

    /** Adresses données par Tailscale : 100.64.0.0/10 (IPv4) et fd7a:115c:a1e0::/48 (IPv6). */
    fun isTailscaleAddress(ip: String): Boolean {
        val b = runCatching { InetAddress.getByName(ip.substringBefore('%')).address }.getOrNull() ?: return false
        if (b.size == 4) return (b[0].toInt() and 0xFF) == 100 && (b[1].toInt() and 0xC0) == 64
        return b.size == 16 && (b[0].toInt() and 0xFF) == 0xFD && (b[1].toInt() and 0xFF) == 0x7A && (b[2].toInt() and 0xFF) == 0x11 &&
            (b[3].toInt() and 0xFF) == 0x5C && (b[4].toInt() and 0xFF) == 0xA1 && (b[5].toInt() and 0xFF) == 0xE0
    }

    /**
     * homeOk : le Pi a répondu par l'adresse Tailscale. tailscaleAddress : null si Android ne montre pas les adresses du VPN.
     * Si le Pi répond, tout va bien, quoi que disent les autres indices.
     */
    fun decide(homeOk: Boolean, installed: Boolean, vpnOn: Boolean, tailscaleAddress: Boolean?): Status = when {
        homeOk -> Status.OK
        !installed -> Status.NOT_INSTALLED
        !vpnOn -> Status.OFF
        tailscaleAddress == false -> Status.OTHER_VPN
        else -> Status.HOME_UNREACHABLE
    }
}

/** Les vérifications réelles sur le téléphone (réseau et appli Tailscale). À lancer hors du fil de l'écran. */
class Probe(private val context: Context, private val server: String) {
    fun installed(): Boolean = runCatching { context.packageManager.getPackageInfo(Check.TAILSCALE, 0); true }.getOrDefault(false)

    /** (VPN allumé ?, adresse Tailscale ?). Android n'accepte qu'un seul VPN à la fois. */
    @Suppress("DEPRECATION")
    fun vpn(): Pair<Boolean, Boolean?> {
        val cm = context.getSystemService(ConnectivityManager::class.java) ?: return false to null
        for (n in cm.allNetworks) {
            val caps = cm.getNetworkCapabilities(n) ?: continue
            if (!caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue
            val addresses = cm.getLinkProperties(n)?.linkAddresses?.mapNotNull { it.address?.hostAddress }.orEmpty()
            return true to (if (addresses.isEmpty()) null else addresses.any { Check.isTailscaleAddress(it) })
        }
        return false to null
    }

    /** Le Pi répond-il par Tailscale ? 5 secondes au plus. */
    fun homeAnswers(): Boolean = runCatching {
        val c = URL("$server/api/health").openConnection() as HttpURLConnection
        c.connectTimeout = 5_000; c.readTimeout = 5_000; c.useCaches = false
        try { c.responseCode == 200 } finally { c.disconnect() }
    }.getOrDefault(false)

    fun run(): Status {
        if (homeAnswers()) return Status.OK
        val (on, ts) = vpn()
        return Check.decide(false, installed(), on, ts)
    }
}

/** Seules les pages de FAMIVERSE s'ouvrent dans l'appli ; tout autre lien va dans le navigateur du téléphone. */
object Address {
    fun isOurs(server: String, url: String): Boolean = runCatching {
        val a = java.net.URI(server); val b = java.net.URI(url)
        b.scheme == "https" && a.scheme == b.scheme && a.host.equals(b.host, true) && a.port == b.port && b.userInfo == null
    }.getOrDefault(false)
}
