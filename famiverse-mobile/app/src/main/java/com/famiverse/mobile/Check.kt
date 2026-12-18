package com.famiverse.mobile

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.util.Base64
import java.io.ByteArrayInputStream
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.URL
import java.security.KeyStore
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.TrustManagerFactory

/**
 * Où joindre FAMIVERSE (demandes de Papa du 18 déc. 2026) : d'abord par le Wi-Fi de la maison (https, certificat de la maison) ;
 * si la maison ne répond pas par là, par Tailscale ; sinon un avertissement qui dit pourquoi (Tailscale absent, éteint…).
 * Le vrai test est la réponse du Pi ; les autres vérifications servent seulement à expliquer.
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

/**
 * Le Pi sur le réseau local : on n'accepte que le certificat signé par l'autorité de la maison (créée par le Pi, publique
 * dans l'appli). Un autre appareil qui aurait la même adresse sur un autre Wi-Fi n'est donc jamais pris pour le Pi.
 */
class Home(caBase64: String) {
    val ca: X509Certificate? = runCatching {
        CertificateFactory.getInstance("X.509").generateCertificate(ByteArrayInputStream(Base64.decode(caBase64, Base64.DEFAULT))) as X509Certificate
    }.getOrNull()

    /** Pour les vérifications (HttpsURLConnection) : seule l'autorité de la maison est reconnue. */
    val sockets: SSLSocketFactory? by lazy {
        val c = ca ?: return@lazy null
        runCatching {
            val ks = KeyStore.getInstance(KeyStore.getDefaultType()).apply { load(null, null); setCertificateEntry("maison", c) }
            val tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply { init(ks) }
            SSLContext.getInstance("TLS").apply { init(null, tmf.trustManagers, null) }.socketFactory
        }.getOrNull()
    }

    /** Pour la fenêtre de FAMIVERSE : certificat du Pi signé par la maison, en cours de validité, et pour cette adresse. */
    fun trusts(cert: X509Certificate, host: String): Boolean = runCatching {
        val c = ca ?: return false
        cert.checkValidity()
        cert.verify(c.publicKey)
        cert.subjectAlternativeNames?.any { (it[1] as? String).equals(host, true) } == true
    }.getOrDefault(false)
}

/** Où FAMIVERSE a répondu : l'adresse à ouvrir (null si nulle part) et l'état à afficher. */
data class Result(val status: Status, val base: String?)

/** Les vérifications réelles sur le téléphone (réseau et appli Tailscale). À lancer hors du fil de l'écran. */
class Probe(private val context: Context, private val server: String, private val local: String = "", private val home: Home? = null) {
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
    fun homeAnswers(): Boolean = answers(server, 5_000, null)

    /** Le Pi répond-il par le Wi-Fi de la maison ? 2,5 secondes au plus, certificat de la maison obligatoire. */
    fun localAnswers(): Boolean {
        val f = home?.sockets ?: return false
        return local.startsWith("https://") && answers(local, 2_500, f)
    }

    private fun answers(base: String, ms: Int, sockets: SSLSocketFactory?): Boolean = runCatching {
        val c = URL("$base/api/health").openConnection() as HttpURLConnection
        if (sockets != null) (c as HttpsURLConnection).sslSocketFactory = sockets
        c.connectTimeout = ms; c.readTimeout = ms; c.useCaches = false; c.instanceFollowRedirects = false
        try { c.responseCode == 200 } finally { c.disconnect() }
    }.getOrDefault(false)

    fun run(): Result {
        if (localAnswers()) return Result(Status.OK, local)
        if (homeAnswers()) return Result(Status.OK, server)
        val (on, ts) = vpn()
        return Result(Check.decide(false, installed(), on, ts), null)
    }
}

/** Seules les pages de FAMIVERSE s'ouvrent dans l'appli ; tout autre lien va dans le navigateur du téléphone. */
object Address {
    fun isOurs(servers: List<String>, url: String): Boolean = servers.any { it.isNotEmpty() && isOurs(it, url) }

    fun isOurs(server: String, url: String): Boolean = runCatching {
        val a = java.net.URI(server); val b = java.net.URI(url)
        b.scheme == "https" && a.scheme == b.scheme && a.host.equals(b.host, true) && a.port == b.port && b.userInfo == null
    }.getOrDefault(false)
}
