package com.famiverse.mobile

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Captures des écrans d'avertissement sur un téléphone simulé (dossier app/screenshots), en français et en arabe. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ScreensTest {
    @get:Rule val rule = createComposeRule()

    private var current by mutableStateOf(Status.CHECKING)
    private var started = false

    private fun shoot(name: String, s: Status) {
        current = s
        if (!started) { started = true; rule.setContent { StatusScreen(current, {}, {}) } }
        rule.waitForIdle()
        rule.onRoot().captureRoboImage("screenshots/$name.png")
    }

    @Config(sdk = [34], qualifiers = "fr-w393dp-h852dp-port-xxhdpi")
    @Test fun francais() {
        var i = 0
        for (s in listOf(Status.CHECKING, Status.OFF, Status.NOT_INSTALLED, Status.OTHER_VPN, Status.HOME_UNREACHABLE)) shoot("fr-${i++}-${s.name.lowercase()}", s)
    }

    @Config(sdk = [34], qualifiers = "ar-ldrtl-w393dp-h852dp-port-xxhdpi")
    @Test fun arabe() {
        shoot("ar-1-off", Status.OFF)
        shoot("ar-4-home_unreachable", Status.HOME_UNREACHABLE)
    }
}
