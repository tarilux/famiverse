package com.famiverse.tablet

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

class TabletTest {
    private val rnd = Random(7)

    /** Pièce vide avec le bruit d'une caméra ; `person` : position d'une silhouette sombre (colonne de gauche), ou null. */
    private fun frame(person: Int? = null, light: Int = 120, w: Int = 60, top: Int = 60): FloatArray = MotionDetector.grid(320, 240) { x, y ->
        val base = if (person != null && x in person until person + w && y > top) light - 70 else light + (x / 20) % 3
        (base + rnd.nextInt(-8, 9)).coerceIn(0, 255)
    }

    @Test fun `piece vide jamais de reveil`() {
        val d = MotionDetector()
        repeat(2000) { assertFalse(d.feed(frame())) }
    }

    @Test fun `quelqu un qui passe reveille la tablette (reglage loin)`() {
        val d = MotionDetector(minCells = MotionDetector.forDistance(0))
        repeat(5) { d.feed(frame()) }
        assertTrue((0..5).map { d.feed(frame(person = 20 + it * 40)) }.any { it })
    }

    /** Silhouette qui traverse l'image : `w` = sa largeur sur 320 points (plus elle est près, plus elle est large). */
    private fun crosses(d: MotionDetector, w: Int, top: Int): Boolean {
        repeat(5) { d.feed(frame()) }
        return (0..6).map { d.feed(frame(person = -w + it * (320 + w) / 6, w = w, top = top)) }.any { it }
    }

    @Test fun `70 cm par defaut quelqu un qui passe loin ne reveille plus`() {
        assertFalse(crosses(MotionDetector(), w = 24, top = 140))  // ≈ 4 m : petite silhouette
        assertFalse(crosses(MotionDetector(), w = 40, top = 100))  // ≈ 2 m
        assertTrue(crosses(MotionDetector(), w = 140, top = 0))    // ≈ 70 cm : la personne couvre une grande part de l'image
    }

    @Test fun `tout pres 50 cm reveille encore`() {
        assertTrue(crosses(MotionDetector(minCells = MotionDetector.forDistance(50)), w = 200, top = 0))
    }

    @Test fun `distances du reglage`() {
        val v = listOf(0, 200, 100, 70, 50).map { MotionDetector.forDistance(it) }
        assertTrue(v.zipWithNext().all { (a, b) -> a < b }) // plus près = plus grande part de l'image
        assertEquals(MotionDetector.forDistance(70), MotionDetector().minCells)
    }

    @Test fun `une personne immobile ne compte pas`() {
        val d = MotionDetector()
        d.feed(frame(person = 100))
        repeat(50) { assertFalse(d.feed(frame(person = 100))) }
    }

    @Test fun `lumiere allumee ou reflet isole ne reveille pas`() {
        val d = MotionDetector()
        repeat(3) { d.feed(frame()) }
        assertFalse(d.feed(frame(light = 190))); assertFalse(d.feed(frame(light = 190)))
        assertFalse(d.feed(frame(person = 100, light = 190))) // un seul changement
        repeat(5) { assertFalse(d.feed(frame(person = 100, light = 190))) }
    }

    @Test fun `images ignorees apres un changement d ecran`() {
        val d = MotionDetector()
        d.settle(6)
        for (i in 0 until 6) assertFalse(d.feed(frame(person = i * 40)))
    }

    @Test fun `adresse du Pi`() {
        assertEquals("http://192.168.1.222:8090", Address.normalize(" 192.168.1.222:8090/tablette "))
        assertEquals("https://monpi.local:8443", Address.normalize("https://monpi.local:8443/"))
        assertEquals("", Address.normalize("  ")); assertEquals("", Address.normalize("http://"))
    }

    @Test fun `seules les pages du Pi restent dans l appli`() {
        val s = "http://192.168.1.222:8090"
        assertTrue(Address.isOurs(s, "$s/relier?c=1"))
        for (bad in listOf("https://exemple.com/", "http://192.168.1.222:3000/", "http://192.168.1.222:8090@exemple.com/", "javascript:alert(1)", "http://192.168.1.222.exemple.com:8090/")) assertFalse(bad, Address.isOurs(s, bad))
    }

    @Test fun `lecture de la mise a jour`() {
        val r = Updater.parse("""{"latest":{"versionCode":2,"versionName":"1.1.0","notes":"n","size":5,"sha256":"ab","url":"/api/updates/tablet/apk"}}""")!!
        assertEquals(AppRelease(2, "1.1.0", "n", 5, "ab", "/api/updates/tablet/apk"), r)
        assertNull(Updater.parse("""{"latest":null}"""))
        assertEquals("tablet", Updater.KIND)
    }
}
