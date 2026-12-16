package com.famiverse.tv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Mises à jour depuis le Pi : lecture de la réponse et de la version en attente dans le flux. */
class UpdaterTest {
    @Test fun `lecture de la derniere version`() {
        val r = Updater.parse("""{"latest":{"versionCode":3,"versionName":"1.2.0","notes":"Nouveautés","size":123,"sha256":"ab","url":"/api/updates/tv/apk"}}""")!!
        assertEquals(AppRelease(3, "1.2.0", "Nouveautés", 123, "ab", "/api/updates/tv/apk"), r)
        assertNull(Updater.parse("""{"latest":null}"""))
    }

    @Test fun `rappel de mise a jour dans le flux`() {
        val json = javaClass.classLoader!!.getResource("feed-sample.json")!!.readText()
        assertNull(Feed.parse(json).appUpdate)
        val o = org.json.JSONObject(json).put("appUpdate", org.json.JSONObject().put("versionCode", 3).put("versionName", "1.2.0"))
        assertEquals("1.2.0", Feed.fromJson(o).appUpdate)
        assertEquals("⬆️ Mise à jour 1.2.0 disponible : ouvrez FAMIVERSE TV", Texts.t("fr", "update", mapOf("v" to "1.2.0")))
    }
}
