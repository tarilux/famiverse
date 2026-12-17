package com.famiverse.tablet

import android.util.Size
import androidx.activity.ComponentActivity
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.core.content.ContextCompat
import java.util.concurrent.Executors

/**
 * Caméra avant, en petite image (320 × 240), 4 images par seconde au plus. Elle ne sert qu'à [MotionDetector] ;
 * aucune image n'est enregistrée ni envoyée. Elle s'arrête quand quelqu'un est connecté et quand l'appli n'est plus affichée.
 */
class PresenceCamera(private val activity: ComponentActivity, private val onPresence: () -> Unit) {
    private val worker = Executors.newSingleThreadExecutor()
    private val detector = MotionDetector()
    init { detector.minCells = MotionDetector.forDistance(Prefs(activity).wakeCm) }
    private var provider: ProcessCameraProvider? = null
    private var wanted = false
    private var lastFrame = 0L
    private var lastReport = 0L
    @Volatile var active = false
        private set

    fun start() {
        wanted = true
        if (active) return
        val future = ProcessCameraProvider.getInstance(activity)
        future.addListener({
            if (!wanted || active || activity.isDestroyed) return@addListener
            runCatching {
                val p = future.get().also { provider = it }
                val analysis = ImageAnalysis.Builder().setTargetResolution(Size(320, 240))
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
                detector.settle(8) // le temps que la caméra règle sa luminosité
                analysis.setAnalyzer(worker) { image ->
                    image.use {
                        val now = System.currentTimeMillis()
                        if (now - lastFrame < 250) return@use
                        lastFrame = now
                        val plane = it.planes[0]; val buf = plane.buffer
                        val rs = plane.rowStride; val ps = plane.pixelStride
                        val g = MotionDetector.grid(it.width, it.height) { x, y -> buf.get(y * rs + x * ps).toInt() and 0xFF }
                        if (synchronized(detector) { detector.feed(g) } && now - lastReport > 3_000) {
                            lastReport = now
                            activity.runOnUiThread(onPresence)
                        }
                    }
                }
                p.unbindAll()
                p.bindToLifecycle(activity, CameraSelector.DEFAULT_FRONT_CAMERA, analysis)
                active = true
            } // pas de caméra avant, ou caméra occupée : le toucher reste toujours possible
        }, ContextCompat.getMainExecutor(activity))
    }

    /** L'éclairage vient de changer : on ignore environ 2 secondes pour ne pas se réveiller soi-même. */
    fun settle() = synchronized(detector) { detector.settle(8) }

    /** Distance de réveil choisie par un parent dans 📺 Télé (en cm, 0 = loin). */
    fun setDistance(cm: Int) { detector.minCells = MotionDetector.forDistance(cm) }

    fun stop() {
        wanted = false
        active = false
        runCatching { provider?.unbindAll() }
    }

    fun close() { stop(); worker.shutdown() }
}
