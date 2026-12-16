package com.famiverse.tv

import android.service.dreams.DreamService
import androidx.compose.ui.platform.ComposeView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.setViewTreeLifecycleOwner
import androidx.savedstate.SavedStateRegistry
import androidx.savedstate.SavedStateRegistryController
import androidx.savedstate.SavedStateRegistryOwner
import androidx.savedstate.setViewTreeSavedStateRegistryOwner

/**
 * L'écran de veille Android TV. C'est Android qui le lance après le délai réglé sur la box (15 minutes),
 * et jamais pendant une vidéo (les lecteurs empêchent la mise en veille).
 * Non interactif : n'importe quelle touche de la télécommande le ferme aussitôt.
 */
class FamiverseDream : DreamService(), LifecycleOwner, SavedStateRegistryOwner {
    private val registry = LifecycleRegistry(this)
    private val saved = SavedStateRegistryController.create(this)
    private var controller: TvController? = null

    override val lifecycle: Lifecycle get() = registry
    override val savedStateRegistry: SavedStateRegistry get() = saved.savedStateRegistry

    override fun onCreate() {
        super.onCreate()
        saved.performRestore(null)
        registry.currentState = Lifecycle.State.CREATED
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        isInteractive = false
        isFullscreen = true
        isScreenBright = true
        window.decorView.setViewTreeLifecycleOwner(this)
        window.decorView.setViewTreeSavedStateRegistryOwner(this)
        val c = TvController(applicationContext, lifecycleScope).also { controller = it }
        setContentView(ComposeView(this).apply {
            setViewTreeLifecycleOwner(this@FamiverseDream)
            setViewTreeSavedStateRegistryOwner(this@FamiverseDream)
            setContent { TvScreen(c) }
        })
    }

    override fun onDreamingStarted() {
        super.onDreamingStarted()
        registry.currentState = Lifecycle.State.RESUMED
        controller?.start()
    }

    override fun onDreamingStopped() {
        // Fin de la veille : on arrête tout (animations, réseau) et on libère les images.
        controller?.stop()
        controller?.images?.clear()
        registry.currentState = Lifecycle.State.CREATED
        super.onDreamingStopped()
    }

    override fun onDetachedFromWindow() {
        controller = null
        registry.currentState = Lifecycle.State.DESTROYED
        super.onDetachedFromWindow()
    }
}
