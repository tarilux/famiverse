package com.famiverse.tv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Couplage par QR code : lecture des réponses du Pi et dessin du QR code (avec sa marge blanche). */
class PairingTest {
    @Test fun `lecture de la demande et des états`() {
        val p = Pairing.parseStart("""{"code":"UWFEJW","secret":"abc","expiresAt":"x","url":"u","qr":{"size":2,"rows":["10","01"]}}""")
        assertEquals("UWFEJW", p.code); assertEquals(listOf("10", "01"), p.rows)
        assertEquals(PairStatus.Approved("TOKEN12345", "Salon"), Pairing.parseStatus("""{"status":"approved","token":"TOKEN12345","name":"Salon"}"""))
        assertEquals(PairStatus.Pending, Pairing.parseStatus("""{"status":"pending"}"""))
        assertEquals(PairStatus.Expired, Pairing.parseStatus("""{"status":"expired"}"""))
        assertEquals(PairStatus.Expired, Pairing.parseStatus("""{"status":"delivered"}"""))
    }

    @Test fun `dessin du QR code`() {
        val (side, px) = Pairing.pixels(listOf("10", "01"), 3)
        assertEquals((2 + 8) * 3, side)
        val black = -16777216 // Color.BLACK
        assertTrue(px.count { it == black } == 2 * 9)       // 2 modules noirs de 3×3 pixels
        assertEquals(black, px[(4 * 3) * side + 4 * 3])      // premier module, après la marge de 4
        assertEquals(-1, px[0])                              // marge blanche
    }
}
