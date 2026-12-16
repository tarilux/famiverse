package com.famiverse.tv

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * État de l'écran : données du Pi (actualisées toutes les 5 minutes), connexion, images chargées.
 * Commence par le dernier affichage gardé sur la box ; ne garde en mémoire que les images utiles.
 */
class TvController(context: Context, private val scope: CoroutineScope) {
    private val repo = Repository(context)
    var feed by mutableStateOf(repo.cachedFeed())
        private set
    var offline by mutableStateOf(false)
        private set
    var unpaired by mutableStateOf(!repo.prefs.isPaired)
        private set
    val images = mutableStateMapOf<String, ImageBitmap>()
    private val loading = mutableSetOf<String>()
    private var job: Job? = null

    fun start() {
        if (job?.isActive == true) return
        job = scope.launch {
            while (isActive) {
                refresh()
                delay(REFRESH_MS)
            }
        }
    }

    fun stop() {
        job?.cancel()
        job = null
    }

    private suspend fun refresh() {
        when (val r = withContext(Dispatchers.IO) { repo.fetchFeed() }) {
            is FeedResult.Ok -> {
                feed = r.feed; offline = false; unpaired = false
                val urls = r.feed.photos.map { it.url } + r.feed.children.mapNotNull { it.photoUrl }
                images.keys.retainAll(urls.toSet())
                withContext(Dispatchers.IO) { repo.pruneImages(urls) }
            }
            FeedResult.BadCode -> { unpaired = true; offline = false }
            is FeedResult.Failed -> offline = true // on garde l'affichage en cours (ou celui gardé sur la box)
        }
    }

    /** Demande une image ; elle apparaît dans [images] quand elle est prête. */
    fun want(url: String, maxW: Int, maxH: Int) {
        if (images.containsKey(url) || !loading.add(url)) return
        scope.launch {
            val b = withContext(Dispatchers.IO) { runCatching { repo.image(url, maxW, maxH) }.getOrNull() }
            if (b != null) images[url] = b.asImageBitmap()
            loading.remove(url)
        }
    }

    /** Libère les grandes photos qui ne sont plus à l'écran (les photos de profil restent). */
    fun keepOnly(urls: Set<String>) {
        val faces = feed?.children?.mapNotNull { it.photoUrl }?.toSet() ?: emptySet()
        images.keys.retainAll(urls + faces)
    }
}
