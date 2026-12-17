package com.famiverse.tablet

import kotlin.math.abs

/**
 * Détection d'approche (décision de Papa du 11 déc. 2026), entièrement sur la tablette. Chaque image de la caméra est réduite
 * à une grille de 16 × 12 moyennes de gris, comparée à la précédente, puis oubliée : il n'y a ni photo, ni visage, ni identité.
 */
class MotionDetector(
    private val cellDelta: Float = 9f,     // écart de gris (sur 255) pour qu'une case ait « bougé »
    @Volatile var minCells: Float = forDistance(DEFAULT_CM), // part de la grille qui doit bouger
    private val maxCells: Float = 0.92f,   // au-delà : lumière allumée ou tablette déplacée (quelqu'un à 50 cm couvre ~2/3 de l'image)
    private val needed: Int = 2,           // images de suite : évite un reflet isolé
) {
    companion object {
        /**
         * Distance de réveil (décision de Papa, 17 déc. 2026 : environ 70 cm, réglable dans 📺 Télé). La caméra ne mesure pas
         * la distance : plus quelqu'un est près, plus il couvre l'image. Valeurs estimées pour la caméra avant (≈ 75° de large) ;
         * 0 = « loin », le réglage d'avant (une personne qui passe à 4 m suffit).
         */
        const val DEFAULT_CM = 70
        fun forDistance(cm: Int): Float = when {
            cm <= 0 -> 0.04f
            cm <= 50 -> 0.45f
            cm <= 70 -> 0.32f
            cm <= 100 -> 0.22f
            else -> 0.10f
        }

        const val COLS = 16
        const val ROWS = 12

        /** Moyenne de gris par case. `at(x, y)` donne la luminosité d'un point de l'image. Un point sur 4 suffit. */
        fun grid(width: Int, height: Int, at: (Int, Int) -> Int): FloatArray {
            val out = FloatArray(COLS * ROWS)
            for (r in 0 until ROWS) for (c in 0 until COLS) {
                val x0 = c * width / COLS; val x1 = (c + 1) * width / COLS
                val y0 = r * height / ROWS; val y1 = (r + 1) * height / ROWS
                var sum = 0L; var n = 0
                var y = y0
                while (y < y1) { var x = x0; while (x < x1) { sum += at(x, y); n++; x += 2 }; y += 2 }
                out[r * COLS + c] = if (n == 0) 0f else sum.toFloat() / n
            }
            return out
        }
    }

    private var prev: FloatArray? = null
    private var streak = 0
    private var skip = 0

    /** À appeler quand l'écran change (éclairage, nouvelle photo) : les prochaines images ne comptent pas. */
    fun settle(frames: Int) { skip = frames; prev = null; streak = 0 }

    /** Vrai si quelqu'un bouge devant la tablette. */
    fun feed(g: FloatArray): Boolean {
        if (skip > 0) { skip--; prev = null; return false }
        val p = prev; prev = g
        if (p == null) return false
        // La caméra ajuste sa luminosité en continu : on compare les écarts à la moyenne, pas les valeurs brutes.
        val mg = g.average().toFloat(); val mp = p.average().toFloat()
        val moved = g.indices.count { abs((g[it] - mg) - (p[it] - mp)) > cellDelta }.toFloat() / g.size
        streak = if (moved in minCells..maxCells) streak + 1 else 0
        return streak >= needed
    }
}
