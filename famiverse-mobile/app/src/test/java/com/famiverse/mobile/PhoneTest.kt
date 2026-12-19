package com.famiverse.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Lecture de la réponse du Pi pour les notifications du téléphone. */
@RunWith(RobolectricTestRunner::class)
class PhoneTest {
    @Test
    fun litLaReponseDuPi() {
        val r = Phone.parse("""{"lastId":42,"quiet":true,"items":[{"id":41,"title":"Lina : 2 mission(s) à valider","body":"Mettre la table · Ranger","path":"/valider"},{"id":42,"title":"Nouveau message","body":"","path":"https://ailleurs.example"}]}""")
        assertEquals(42L, r.lastId)
        assertTrue(r.quiet)
        assertEquals(2, r.items.size)
        assertEquals("/valider", r.items[0].path)
        assertEquals("Mettre la table · Ranger", r.items[0].body)
        assertEquals("/", r.items[1].path) // jamais d'adresse extérieure
    }

    @Test
    fun premierPassageSansNotification() {
        val r = Phone.parse("""{"lastId":7,"quiet":false,"items":[]}""")
        assertEquals(7L, r.lastId)
        assertEquals(0, r.items.size)
    }
}
