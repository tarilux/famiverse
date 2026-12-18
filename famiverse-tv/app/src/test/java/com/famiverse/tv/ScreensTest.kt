package com.famiverse.tv

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import com.github.takahirom.roborazzi.captureRoboImage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Captures des écrans natifs, dessinées sur le PC (sans box), rangées dans le dossier app/screenshots.
 * Les émojis et les photos ne s'y affichent pas (pas de police émoji ni de Pi pendant le test) ; sur la box, si.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w960dp-h540dp-land-xhdpi")
class ScreensTest {
    @get:Rule val rule = createComposeRule()
    private val sample = javaClass.classLoader!!.getResource("feed-sample.json")!!.readText()

    private fun shoot(prefix: String, json: String, count: Int) {
        val ctx = RuntimeEnvironment.getApplication()
        File(ctx.filesDir, "cache").apply { mkdirs() }.resolve("feed.json").writeText(json)
        Prefs(ctx).apply { server = "http://127.0.0.1:9"; code = "TESTCODE12" }
        val controller = TvController(ctx, CoroutineScope(Dispatchers.Main))
        val feed = Feed.parse(json)
        rule.mainClock.autoAdvance = false
        rule.setContent { TvScreen(controller) }
        val slides = buildSlides(feed, quiet = prefix == "calme")
        val ms = slideMillis(feed, quiet = prefix == "calme")
        var shot = 0
        for (i in slides.indices) {
            rule.mainClock.advanceTimeBy(if (i == 0) 2_500 else ms)
            if (slides[i] is Slide.PhotoSlide) continue
            rule.onRoot().captureRoboImage("screenshots/$prefix-%02d-%s.png".format(i, slides[i].javaClass.simpleName))
            if (++shot >= count) break
        }
    }

    @Test fun `ecrans de jour`() = shoot("jour", sample.replace("\"from\":\"18:00\"", "\"from\":\"23:58\"").replace("\"to\":\"07:00\"},\"quiet\"", "\"to\":\"23:59\"},\"quiet\"")
        .replace("\"quiet\":{\"from\":\"21:30\",\"to\":\"07:00\"}", "\"quiet\":{\"from\":\"23:58\",\"to\":\"23:59\"}"), 11)

    @Test fun `ecrans du soir en arabe`() = shoot("soir", sample.replace("\"from\":\"18:00\",\"to\":\"07:00\"", "\"from\":\"00:00\",\"to\":\"23:59\"")
        .replace("\"language\":\"alternate\"", "\"language\":\"ar\"").replace("\"clock\":\"top-right\"", "\"clock\":\"bottom-left\"")
        .replace("\"quiet\":{\"from\":\"21:30\",\"to\":\"07:00\"}", "\"quiet\":{\"from\":\"23:58\",\"to\":\"23:59\"}"), 4)

    @Test fun `anniversaire du jour`() = shoot("fete", sample.replace("\"inDays\":2", "\"inDays\":0")
        .replace("\"quiet\":{\"from\":\"21:30\",\"to\":\"07:00\"}", "\"quiet\":{\"from\":\"23:58\",\"to\":\"23:59\"}"), 2)

    @Test fun `mode calme`() = shoot("calme", sample.replace("\"quiet\":{\"from\":\"21:30\",\"to\":\"07:00\"}", "\"quiet\":{\"from\":\"00:00\",\"to\":\"23:59\"}"), 2)
}
