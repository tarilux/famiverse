package com.famiverse.tv

import android.os.Bundle
import android.view.KeyEvent
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.lifecycle.lifecycleScope

/** « Voir l'écran maintenant » : le même écran que la veille ; n'importe quelle touche le ferme. */
class PreviewActivity : ComponentActivity() {
    private lateinit var controller: TvController

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        controller = TvController(applicationContext, lifecycleScope)
        setContent { TvScreen(controller) }
    }

    override fun onStart() { super.onStart(); controller.start() }
    override fun onStop() { controller.stop(); super.onStop() }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_UP) finish()
        return true
    }
}
