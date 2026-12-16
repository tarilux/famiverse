package com.famiverse.tv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Tests de la logique de l'écran (sans télé) à partir d'une vraie réponse du Pi de test. */
class SlidesTest {
    private val json = javaClass.classLoader!!.getResource("feed-sample.json")!!.readText()
    private val feed = Feed.parse(json)

    @Test fun `lecture des données du Pi`() {
        assertEquals("Famille Démo", feed.familyName)
        assertEquals(listOf("Youssef", "Lina"), feed.children.map { it.firstName })
        val y = feed.children[0]
        assertTrue(y.encourage); assertTrue(y.onVacation); assertEquals(15, y.xpToNext); assertEquals(7, y.coins)
        val l = feed.children[1]
        assertTrue(l.levelUp); assertNull(l.photoUrl); assertEquals("Se brosser les dents", tr("fr", l.successes[0].title))
        assertEquals(12, feed.offers[0].reward!!.offerPrice)
        assertEquals(listOf("Youssef", "Lina"), feed.goalsReached[0].children)
        assertEquals(3, feed.photos.size)
        assertEquals(10, feed.display.slideSeconds)
    }

    @Test fun `pièces cachées par les parents`() {
        val f = Feed.parse(json.replace("\"coins\":7", "\"coins\":null"))
        assertNull(f.children[0].coins)
    }

    @Test fun `ordre du cahier des charges, moitié infos moitié photos`() {
        val s = buildSlides(feed)
        val info = s.filterIndexed { i, _ -> i % 2 == 0 }
        assertTrue(s.filterIndexed { i, _ -> i % 2 == 1 }.all { it is Slide.PhotoSlide })
        assertEquals(Slide.Message, info[0])
        assertTrue(info[1] is Slide.Vacation)
        assertEquals(Slide.Goals, info[2])
        assertTrue(info[3] is Slide.LevelUp)
        assertTrue(info[4] is Slide.Encourage)
        assertEquals(Slide.Family, info[5])
        assertTrue(info.any { it == Slide.Offers } && info.any { it == Slide.Birthdays } && info.any { it == Slide.Countdowns })
    }

    @Test fun `mode calme - ni message, ni offres, ni encouragements`() {
        val s = buildSlides(feed, quiet = true).filter { it !is Slide.PhotoSlide }
        assertFalse(s.any { it == Slide.Message || it == Slide.Offers || it is Slide.Encourage || it is Slide.LevelUp || it == Slide.Goals })
        assertTrue(s.any { it is Slide.Vacation })
        assertTrue(s.any { it is Slide.ChildCard })
        assertEquals(20_000L, slideMillis(feed, quiet = true))
        assertEquals(10_000L, slideMillis(feed, quiet = false))
    }

    @Test fun `anniversaire le jour J`() {
        val f = Feed.parse(json.replace("\"inDays\":2,\"age\":68", "\"inDays\":0,\"age\":68"))
        val s = buildSlides(f).filter { it !is Slide.PhotoSlide }
        assertTrue(s[1] is Slide.BirthdayToday)
        assertFalse(s.any { it == Slide.Birthdays })
    }

    @Test fun `sans photos, seulement les infos`() {
        val f = feed.copy(photos = emptyList())
        assertTrue(buildSlides(f).none { it is Slide.PhotoSlide })
    }

    @Test fun `langue - alterner, ou une seule langue choisie`() {
        val s = buildSlides(feed)
        assertEquals("fr", langFor(0, s)); assertEquals("fr", langFor(1, s)); assertEquals("ar", langFor(2, s))
        // Au tour suivant, la première info change de langue.
        assertEquals("ar", langFor(s.size, s))
        val ar = feed.copy(display = feed.display.copy(language = "ar"))
        assertEquals("ar", languageFor(ar, 0, s))
    }

    @Test fun `heures du soir, de la nuit et du coucher`() {
        assertTrue(inRange("19:00", "18:00", "07:00")); assertTrue(inRange("06:59", "18:00", "07:00")); assertFalse(inRange("12:00", "18:00", "07:00"))
        assertTrue(bedtimeSoon("20:00", "20:30")); assertFalse(bedtimeSoon("19:59", "20:30")); assertFalse(bedtimeSoon("20:30", "20:30"))
        assertTrue(bedtimeSoon("23:50", "00:10"))
        assertEquals("8 h 45", fmtTime("08:45", "fr")); assertEquals("20:45", fmtTime("20:45", "ar"))
    }

    @Test fun `progression et textes`() {
        assertEquals(0.85f, levelPercent(feed.children[0]), 0.001f)
        assertEquals("Plus que 15 XP pour atteindre le prochain niveau !", Texts.t("fr", "onlyXp", mapOf("n" to 15)))
        assertEquals("Youssef et Lina", joinNames("fr", listOf("Youssef", "Lina")))
        assertEquals("Nouvel An", tr("ar", feed.countdowns[0].label)) // pas de traduction : on garde le français
        assertTrue(Texts.keys.all { Texts.has(it) })
    }

    @Test fun `adresse du Pi et code`() {
        assertEquals("http://192.168.1.222:8090", Prefs.normalizeServer(" 192.168.1.222:8090/ "))
        assertEquals("http://192.168.1.222:8090", Prefs.normalizeServer("http://192.168.1.222:8090/tv?code=S3NA3MA54G"))
        assertEquals("S3NA3MA54G", Prefs.codeFromUrl("http://192.168.1.222:8090/tv?code=s3na3ma54g"))
        assertEquals("S3NA3MA54G", Prefs.normalizeCode("s3na-3ma5 4g"))
    }
}
