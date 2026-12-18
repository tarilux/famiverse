package com.famiverse.mobile

import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate

/**
 * Le Pi sur le Wi-Fi de la maison n'est reconnu que par son certificat signé par la maison. Les certificats de la maison
 * sont dans signing/ (jamais publiés) : sans eux, ce test est sauté.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class HomeTest {
    private fun file(n: String) = listOf(File("../signing/$n"), File("signing/$n")).firstOrNull { it.exists() }
    private fun body(f: File) = f.readText().lines().filter { it.isNotBlank() && !it.startsWith("-----") }.joinToString("")
    private fun cert(f: File) = CertificateFactory.getInstance("X.509").generateCertificate(f.inputStream()) as X509Certificate

    @Test fun `seul le certificat du Pi est accepte, et seulement pour son adresse`() {
        val ca = file("home-ca.crt"); val srv = file("home-server.crt")
        assumeTrue(ca != null && srv != null)
        val host = java.net.URI(file("server.properties")!!.readLines().first { it.startsWith("local=") }.substringAfter("=")).host
        val home = Home(body(ca!!))
        assertNotNull(home.ca); assertNotNull(home.sockets)
        val pi = cert(srv!!)
        assertTrue(home.trusts(pi, host))
        assertFalse(home.trusts(pi, "192.0.2.1")) // pas cette adresse
        assertFalse(home.trusts(cert(ca), host)) // l'autorité elle-même n'est pas un certificat de serveur
        // Une autre « autorité » (ici le certificat du Pi lui-même) ne reconnaît pas le Pi : autre Wi-Fi, autre appareil → refusé.
        assertFalse(Home(body(srv)).trusts(pi, host))
    }

    @Test fun `sans certificat de la maison, le reseau local n'est jamais utilise`() {
        val home = Home("")
        assertFalse(home.ca != null)
        assertFalse(Probe(org.robolectric.RuntimeEnvironment.getApplication(), "https://maison.example.org", "https://192.0.2.1:8443", home).localAnswers())
    }
}
