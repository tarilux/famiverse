package com.famiverse.tv

import org.junit.Assert.assertEquals
import org.junit.Test

/** Prénoms : la version arabe s'affiche sur les diapos en arabe ; sans version arabe, le prénom latin reste. */
class NamesTest {
    @Test fun `prenom arabe selon la langue de la diapo`() {
        val o = org.json.JSONObject(javaClass.classLoader!!.getResource("feed-sample.json")!!.readText())
        val kids = o.getJSONArray("children")
        val first = kids.getJSONObject(0)
        val latin = first.getString("firstName")
        first.put("firstNameAr", "رزان")
        val feed = Feed.fromJson(o)
        assertEquals("رزان", feed.children[0].shown("ar"))
        assertEquals(latin, feed.children[0].shown("fr"))
        if (kids.length() > 1) assertEquals(feed.children[1].firstName, feed.children[1].shown("ar"))
    }
}
