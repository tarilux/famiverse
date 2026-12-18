package com.famiverse.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CheckTest {
    @Test fun `adresses Tailscale reconnues`() {
        assertTrue(Check.isTailscaleAddress("100.101.102.103"))
        assertTrue(Check.isTailscaleAddress("100.64.0.1"))
        assertTrue(Check.isTailscaleAddress("100.127.255.254"))
        assertTrue(Check.isTailscaleAddress("fd7a:115c:a1e0::1234"))
        assertFalse(Check.isTailscaleAddress("100.128.0.1")) // hors de 100.64.0.0/10
        assertFalse(Check.isTailscaleAddress("192.168.1.50"))
        assertFalse(Check.isTailscaleAddress("10.8.0.2")) // autre VPN
        assertFalse(Check.isTailscaleAddress("fd00::1"))
        assertFalse(Check.isTailscaleAddress("pas une adresse"))
    }

    @Test fun `le Pi qui repond suffit`() {
        assertEquals(Status.OK, Check.decide(homeOk = true, installed = false, vpnOn = false, tailscaleAddress = null))
    }

    @Test fun `raison donnee quand la maison ne repond pas`() {
        assertEquals(Status.NOT_INSTALLED, Check.decide(false, installed = false, vpnOn = true, tailscaleAddress = true))
        assertEquals(Status.OFF, Check.decide(false, installed = true, vpnOn = false, tailscaleAddress = null))
        assertEquals(Status.OTHER_VPN, Check.decide(false, installed = true, vpnOn = true, tailscaleAddress = false))
        assertEquals(Status.HOME_UNREACHABLE, Check.decide(false, installed = true, vpnOn = true, tailscaleAddress = true))
        // Android ne montre pas toujours les adresses du VPN : on ne conclut pas à « autre VPN ».
        assertEquals(Status.HOME_UNREACHABLE, Check.decide(false, installed = true, vpnOn = true, tailscaleAddress = null))
    }

    @Test fun `seules les pages https de FAMIVERSE restent dans l'appli`() {
        val s = "https://maison.example.org"
        assertTrue(Address.isOurs(s, "https://maison.example.org/missions"))
        assertFalse(Address.isOurs(s, "http://maison.example.org/missions"))
        assertFalse(Address.isOurs(s, "https://maison.example.org:8443/"))
        assertFalse(Address.isOurs(s, "https://evil.example/"))
        assertFalse(Address.isOurs(s, "https://user@maison.example.org/"))
        // Wi-Fi de la maison et Tailscale : les deux adresses restent dans l'appli.
        val both = listOf("https://192.0.2.10:8443", s)
        assertTrue(Address.isOurs(both, "https://192.0.2.10:8443/missions"))
        assertTrue(Address.isOurs(both, "https://maison.example.org/"))
        assertFalse(Address.isOurs(both, "http://192.0.2.10:8090/"))
    }

    @Test fun `fiche de mise a jour lue`() {
        val r = Updater.parse("""{"latest":{"versionCode":2,"versionName":"1.1.0","notes":"Nouveau","size":1234,"sha256":"ab","url":"/api/updates/mobile/apk"}}""")!!
        assertEquals(2, r.versionCode); assertEquals("/api/updates/mobile/apk", r.url)
        assertNull(Updater.parse("""{"latest":null}"""))
    }
}
