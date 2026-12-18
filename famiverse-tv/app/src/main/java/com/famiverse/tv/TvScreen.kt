package com.famiverse.tv

import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Tailles relatives à la hauteur de l'écran (comme « vh » sur le web) : même rendu en Full HD et en 4K. */
class Vh(private val heightDp: Float, private val fontScale: Float) {
    fun dp(x: Float): Dp = (heightDp * x / 100f).dp
    fun sp(x: Float): TextUnit = TextUnit(heightDp * x / 100f / fontScale, androidx.compose.ui.unit.TextUnitType.Sp)
}
private val LocalVh = staticCompositionLocalOf { Vh(540f, 1f) }
private val LocalLang = staticCompositionLocalOf { "fr" }
private val LocalCalm = staticCompositionLocalOf { false }

private object Palette {
    // 1.3.0 : style « jeu espace » choisi par Papa (17 déc. 2026) : bleu profond étoilé, plus sombre le soir.
    val day = listOf(Color(0xFF0C2F66), Color(0xFF0A2352), Color(0xFF0B3B5E))
    val evening = listOf(Color(0xFF06142E), Color(0xFF050E24), Color(0xFF061E2C))
    val panel = Color(0xFF0E4A6B).copy(alpha = 0.55f)
    val gold = Color(0xFFDDA94E)
    val label = Color(0xFF7DE3D6)
    val tileBlue = Color(0xFF3B82F6)
    val tileGreen = Color(0xFF10B981)
    val tilePurple = Color(0xFFA855F7)
    val tints = listOf(tileBlue, tileGreen, tilePurple)
    val violetGlow = Color(0xFF3F7FE8)
    val turquoiseGlow = Color(0xFF20D6C7)
    val turquoise = Color(0xFF5EEAD4)
    val bar = listOf(Color(0xFFA78BFA), Color(0xFF22D3EE), Color(0xFF5EEAD4))
    val text = Color.White
    val bedBanner = Color(0xFF2B2470)
}

private fun localeOf(l: String): Locale = if (l == "ar") Locale.forLanguageTag("ar-MA") else Locale.FRANCE
private fun fmtDay(iso: String, l: String): String =
    runCatching { LocalDate.parse(iso).format(DateTimeFormatter.ofPattern("d MMMM", localeOf(l))) }.getOrDefault(iso)

@Composable
fun TvScreen(controller: TvController) {
    val feed = controller.feed
    BoxWithConstraints(Modifier.fillMaxSize().background(Color.Black)) {
        val vh = Vh(maxHeight.value, LocalDensity.current.fontScale)
        CompositionLocalProvider(LocalVh provides vh) {
            when {
                feed == null && controller.unpaired -> Notice(Texts.t("fr", "unpaired"), Texts.t("fr", "unpairedHelp"))
                feed == null -> Notice(Texts.t("fr", if (controller.offline) "offline" else "loading"), null)
                else -> Slideshow(feed, controller)
            }
        }
    }
}

@Composable
private fun Notice(title: String, help: String?) {
    val vh = LocalVh.current
    Box(Modifier.fillMaxSize().background(Brush.linearGradient(Palette.evening)), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.widthIn(max = vh.dp(140f))) {
            BasicText("📺", style = TextStyle(fontSize = vh.sp(14f)))
            Txt(title, 5f, bold = true, center = true)
            if (help != null) Txt(help, 3.2f, center = true, alpha = 0.8f)
        }
    }
}

@Composable
private fun Slideshow(feed: Feed, controller: TvController) {
    val vh = LocalVh.current
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { delay(1000); now = System.currentTimeMillis() } }
    val zone = remember(feed.timezone) { runCatching { ZoneId.of(feed.timezone) }.getOrDefault(ZoneId.systemDefault()) }
    val time = ZonedDateTime.ofInstant(java.time.Instant.ofEpochMilli(now), zone)
    val hm = "%02d:%02d".format(time.hour, time.minute)
    val quiet = inRange(hm, feed.quiet.from, feed.quiet.to)
    val dark = quiet || inRange(hm, feed.dark.from, feed.dark.to)
    val slides = remember(feed, quiet) { buildSlides(feed, quiet) }
    var idx by remember { mutableIntStateOf(0) }
    val slideMs = slideMillis(feed, quiet)
    LaunchedEffect(slides.size, slideMs) { while (true) { delay(slideMs); idx++ } }
    val l = languageFor(feed, idx, slides)
    val slide = slides.getOrNull(if (slides.isEmpty()) 0 else idx % slides.size)

    // Images : l'écran en cours et le suivant ; les photos de profil de tous les enfants.
    val screenW = (vh.dp(100f).value * 16 / 9 * LocalDensity.current.density).toInt().coerceAtLeast(1280)
    val screenH = (vh.dp(100f).value * LocalDensity.current.density).toInt().coerceAtLeast(720)
    LaunchedEffect(idx, slides) {
        val wanted = mutableSetOf<String>()
        for (k in 0..1) {
            val s = slides.getOrNull(if (slides.isEmpty()) 0 else (idx + k) % slides.size)
            if (s is Slide.PhotoSlide) { wanted += s.photo.url; controller.want(s.photo.url, screenW, screenH) }
        }
        feed.children.mapNotNull { it.photoUrl }.forEach { controller.want(it, 400, 400) }
        controller.keepOnly(wanted)
    }

    val colors = if (dark) Palette.evening else Palette.day
    val glowAlpha = if (dark) 0.25f else 0.38f
    CompositionLocalProvider(
        LocalLang provides l,
        LocalCalm provides quiet,
        LocalLayoutDirection provides if (l == "ar") LayoutDirection.Rtl else LayoutDirection.Ltr,
    ) {
        Box(
            Modifier.fillMaxSize()
                .background(Brush.linearGradient(colors))
                .drawBehind {
                    drawCircle(Brush.radialGradient(listOf(Palette.violetGlow.copy(alpha = glowAlpha), Color.Transparent),
                        center = Offset(size.width * 0.12f, size.height * 0.18f), radius = size.width * 0.45f), radius = size.width * 0.45f, center = Offset(size.width * 0.12f, size.height * 0.18f))
                    drawCircle(Brush.radialGradient(listOf(Palette.turquoiseGlow.copy(alpha = glowAlpha * 0.8f), Color.Transparent),
                        center = Offset(size.width * 0.88f, size.height * 0.85f), radius = size.width * 0.42f), radius = size.width * 0.42f, center = Offset(size.width * 0.88f, size.height * 0.85f))
                    // Décor « espace » (inspiration de Papa) : étoiles fixes et sol en grille en perspective.
                    // Rien d'animé : léger pour les petites box.
                    val rnd = java.util.Random(7)
                    repeat(90) {
                        val sx = rnd.nextFloat() * size.width
                        val sy = rnd.nextFloat() * size.height * 0.7f
                        drawCircle(Color.White.copy(alpha = 0.15f + rnd.nextFloat() * 0.35f), radius = size.height * (0.0008f + rnd.nextFloat() * 0.0016f), center = Offset(sx, sy))
                    }
                    val horizon = size.height * 0.66f
                    val line = Palette.turquoise.copy(alpha = 0.10f)
                    drawLine(Palette.turquoise.copy(alpha = 0.18f), Offset(0f, horizon), Offset(size.width, horizon), 2f)
                    val cx = size.width / 2
                    for (k in -14..14) drawLine(line, Offset(cx + k * size.width * 0.035f, horizon), Offset(cx + k * size.width * 0.16f, size.height), 1.5f)
                    var t = 0.03f
                    while (t < 1f) { val y = horizon + (size.height - horizon) * t; drawLine(line, Offset(0f, y), Offset(size.width, y), 1.5f); t *= 1.6f }
                }
                .alpha(if (quiet) 0.72f else 1f),
        ) {
            val bottomClock = feed.display.clock.startsWith("bottom")
            Crossfade(targetState = Triple(idx, slide, l), animationSpec = tween(if (quiet) 2500 else 1200), label = "slide") { (i, s, lang) ->
                CompositionLocalProvider(LocalLang provides lang) {
                    if (s is Slide.PhotoSlide) PhotoView(s.photo, controller.images[s.photo.url], i, slideMs, bottomClock)
                    else Box(
                        Modifier.fillMaxSize().padding(top = vh.dp(if (bottomClock) 3f else 13f), bottom = vh.dp(if (bottomClock) 15f else 3f)),
                        contentAlignment = Alignment.Center,
                    ) {
                        if (s == null) Card { Txt(feed.familyName, 9f, bold = true) } else SlideView(s, feed, controller.images)
                    }
                }
            }
            // Cadre doré arrondi, comme l'écran du jeu (pas sur les photos).
            if (slide !is Slide.PhotoSlide) Box(
                Modifier.fillMaxSize().padding(vh.dp(1.5f))
                    .border(vh.dp(0.6f), Brush.linearGradient(listOf(Color(0xFFFFCE21), Color(0xFFEE8E00)).map { it.copy(alpha = if (dark) 0.55f else 0.95f) }), RoundedCornerShape(vh.dp(5f))),
            )
            Clock(time, l, feed.display.clock, onPhoto = slide is Slide.PhotoSlide)
            val bed = feed.children.filter { it.bedtime != null && bedtimeSoon(hm, it.bedtime) }
            if (bed.isNotEmpty()) BedBanner(bed, l)
            if (controller.offline) Box(Modifier.align(Alignment.BottomStart).padding(vh.dp(2f))) { Txt("●", 2.5f, color = Color(0xFFE0544B), fixed = true) }
            // Décision de Papa (11 déc. 2026) : petit rappel discret ; la proposition se fait en ouvrant l'appli.
            if (feed.appUpdate != null) Box(Modifier.align(Alignment.BottomEnd).padding(vh.dp(2f))) {
                Txt(Texts.t(l, "update", mapOf("v" to feed.appUpdate)), 2.2f, alpha = 0.55f, fixed = true)
            }
        }
    }
}

@Composable
private fun Clock(time: ZonedDateTime, l: String, position: String, onPhoto: Boolean) {
    val vh = LocalVh.current
    val align = when (position) {
        "top-left" -> Alignment.TopStart
        "bottom-right" -> Alignment.BottomEnd
        "bottom-left" -> Alignment.BottomStart
        else -> Alignment.TopEnd
    }
    // Côté physique (gauche / droite) même en arabe : l'horloge ne saute pas d'un côté à l'autre.
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        Box(Modifier.fillMaxSize().padding(horizontal = vh.dp(5f), vertical = vh.dp(3f)), contentAlignment = align) {
            val end = position.endsWith("right")
            Column(horizontalAlignment = if (end) Alignment.End else Alignment.Start) {
                val shadow = if (onPhoto) Shadow(Color.Black.copy(alpha = 0.7f), Offset(0f, 3f), 18f) else null
                Txt("%02d:%02d".format(time.hour, time.minute), 9f, bold = true, shadow = shadow)
                Txt(time.format(DateTimeFormatter.ofPattern("EEEE d MMMM", localeOf(l))), 3f, alpha = 0.85f, shadow = shadow)
            }
        }
    }
}

@Composable
private fun BedBanner(children: List<Child>, l: String) {
    val vh = LocalVh.current
    Box(Modifier.fillMaxWidth().padding(top = vh.dp(4f)), contentAlignment = Alignment.TopCenter) {
        Row(
            Modifier.clip(RoundedCornerShape(vh.dp(4f))).background(Palette.bedBanner).padding(horizontal = vh.dp(5f), vertical = vh.dp(1.6f)),
            horizontalArrangement = Arrangement.spacedBy(vh.dp(3f)),
        ) {
            children.forEach { Txt(Texts.t(l, "bed", mapOf("name" to it.shown(l), "t" to fmtTime(it.bedtime!!, l))), 4f, bold = true) }
        }
    }
}

// ------------------------------------------------------------------ Briques communes

@Composable
private fun Txt(
    text: String, size: Float, bold: Boolean = false, center: Boolean = false, alpha: Float = 1f, color: Color = Palette.text,
    shadow: Shadow? = null, maxLines: Int = Int.MAX_VALUE, modifier: Modifier = Modifier, fixed: Boolean = false,
    ownDirection: Boolean = false,
) {
    val vh = LocalVh.current
    val size = if (fixed) size else tvSize(size)
    BasicText(
        text, modifier = modifier.alpha(alpha), maxLines = maxLines, overflow = TextOverflow.Ellipsis,
        style = TextStyle(
            color = color, fontSize = vh.sp(size), fontWeight = if (bold) FontWeight.ExtraBold else FontWeight.Normal,
            textAlign = if (center) TextAlign.Center else TextAlign.Start, shadow = shadow, lineHeight = vh.sp(size * 1.2f),
            textDirection = if (ownDirection) TextDirection.Content else TextDirection.Unspecified,
        ),
    )
}

/** Version 1.3.0 (Peaufiner, Papa : « encore plus gros ») : aucune ligne sous 4,5 % de la hauteur de l'écran. */
internal fun tvSize(s: Float): Float = if (s < 6f) maxOf(4.5f, s * 1.4f) else s * 1.15f

/** Carte « verre » du cahier des charges. */
@Composable
private fun Card(center: Boolean = true, content: @Composable () -> Unit) {
    val vh = LocalVh.current
    val shape = RoundedCornerShape(vh.dp(3.5f))
    Box(
        Modifier.width(vh.dp(158f)).clip(shape).background(Palette.panel)
            .border(vh.dp(0.25f), Palette.turquoise.copy(alpha = 0.45f), shape).padding(horizontal = vh.dp(7f), vertical = vh.dp(5f)),
        contentAlignment = if (center) Alignment.Center else Alignment.CenterStart,
    ) {
        Column(
            horizontalAlignment = if (center) Alignment.CenterHorizontally else Alignment.Start,
            verticalArrangement = Arrangement.spacedBy(vh.dp(2f)),
        ) { content() }
    }
}

/** Petit titre en majuscules espacées (« NIVEAU », « PIÈCES »), comme l'inspiration « Mission Hub ». */
@Composable
private fun Label(text: String, color: Color = Palette.label) {
    val vh = LocalVh.current
    val l = LocalLang.current
    BasicText(
        text.uppercase(localeOf(l)), maxLines = 1, overflow = TextOverflow.Ellipsis,
        style = TextStyle(
            color = color, fontSize = vh.sp(3.4f), fontWeight = FontWeight.ExtraBold,
            // Pas d'espacement en arabe : il casserait la liaison des lettres.
            letterSpacing = if (l == "ar") TextUnit.Unspecified else vh.sp(3.4f * 0.14f),
        ),
    )
}

/** Panneau du jeu : verre bleu-vert, bord turquoise. */
@Composable
private fun Panel(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val vh = LocalVh.current
    val shape = RoundedCornerShape(vh.dp(3f))
    Column(
        modifier.clip(shape).background(Palette.panel).border(vh.dp(0.25f), Palette.turquoise.copy(alpha = 0.45f), shape).padding(vh.dp(2.5f)),
        verticalArrangement = Arrangement.spacedBy(vh.dp(1.2f)), content = content,
    )
}

/** Cercle de niveau (« 21 » dans le jeu). */
@Composable
private fun LevelCircle(n: Int, size: Float = 10f) {
    val vh = LocalVh.current
    Box(
        Modifier.size(vh.dp(size)).clip(RoundedCornerShape(50))
            .background(Brush.linearGradient(listOf(Color(0xFF53B1FF), Color(0xFF0070D1)))) // bleu PlayStation (catalogue getdesign)
            .border(vh.dp(0.4f), Color.White.copy(alpha = 0.8f), RoundedCornerShape(50)),
        contentAlignment = Alignment.Center,
    ) { Txt("$n", size * 0.55f, bold = true, fixed = true) }
}

/** Pilule blanche « 85/100 » remplie selon l'XP. */
@Composable
private fun XpPill(c: Child, width: Float = 30f) {
    val vh = LocalVh.current
    val shape = RoundedCornerShape(50)
    Box(Modifier.width(vh.dp(width)).height(vh.dp(6.5f)).clip(shape).background(Color.White), contentAlignment = Alignment.Center) {
        Box(Modifier.align(Alignment.CenterStart).fillMaxHeight().fillMaxWidth(levelPercent(c)).background(Palette.turquoise.copy(alpha = 0.75f)))
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
            Txt(c.level.nextThreshold?.let { "${c.xp}/$it" } ?: "MAX", 4.4f, bold = true, color = Color(0xFF0A2352), fixed = true)
        }
    }
}

/** Panneau latéral avec grosse icône (« Shop », « Backpack » dans le jeu). */
@Composable
private fun SidePanel(icon: String, value: String, label: String) {
    val vh = LocalVh.current
    Panel(Modifier.width(vh.dp(44f))) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(vh.dp(2.5f))) {
            Txt(icon, 10f, fixed = true)
            Column { Txt(value, 7f, bold = true, maxLines = 1); Label(label) }
        }
    }
}

/** L'avatar en très grand, debout sur le sol en grille, avec une ombre lumineuse. */
@Composable
private fun BigAvatar(c: Child, size: Float, images: Map<String, ImageBitmap>) {
    Box(
        Modifier.drawBehind {
            drawOval(
                Brush.radialGradient(
                    listOf(Palette.turquoise.copy(alpha = 0.45f), Color.Transparent),
                    center = Offset(this.size.width / 2, this.size.height * 0.95f), radius = this.size.width * 0.5f,
                ),
                topLeft = Offset(0f, this.size.height * 0.86f), size = Size(this.size.width, this.size.height * 0.18f),
            )
        },
        contentAlignment = Alignment.Center,
    ) {
        val emoji = c.avatarKey?.let { AVATARS[it] }
        if (emoji != null) Txt(emoji, size, fixed = true) else Face(c, size * 0.9f, images, square = true)
    }
}

/** Effet lumineux sur les récompenses ; coupé en mode calme. */
@Composable
private fun Glow(text: String, size: Float) {
    if (LocalCalm.current) { Txt(text, size); return }
    val t = rememberInfiniteTransition(label = "glow")
    val p by t.animateFloat(0f, 1f, infiniteRepeatable(tween(1250), RepeatMode.Reverse), label = "p")
    Txt(
        text, size,
        shadow = Shadow(Color(0xFFFFDC78).copy(alpha = 0.6f + 0.35f * p), Offset.Zero, 30f + 40f * p),
        modifier = Modifier.graphicsLayer { scaleX = 1f + 0.05f * p; scaleY = 1f + 0.05f * p },
    )
}

@Composable
private fun Face(c: Child, size: Float, images: Map<String, ImageBitmap>, square: Boolean = false) {
    val vh = LocalVh.current
    val img = c.photoUrl?.let { images[it] }
    val crop = c.photoCrop ?: Crop(50.0, 50.0, 1.0)
    val shape = if (square) RoundedCornerShape(vh.dp(size * 0.14f)) else RoundedCornerShape(50)
    Box(
        Modifier.size(vh.dp(size)).clip(shape).background(if (square) Color(0xFF2A3A6B) else Color.White.copy(alpha = 0.9f))
            .border(vh.dp(if (square) 0.4f else size / 26f), if (square) Palette.turquoise.copy(alpha = 0.7f) else Palette.turquoise, shape),
        contentAlignment = Alignment.Center,
    ) {
        if (img != null) {
            Image(
                img, null, contentScale = ContentScale.Crop,
                alignment = BiasAlignment((crop.x / 50 - 1).toFloat(), (crop.y / 50 - 1).toFloat()),
                modifier = Modifier.fillMaxSize().graphicsLayer {
                    scaleX = crop.zoom.toFloat(); scaleY = crop.zoom.toFloat()
                    transformOrigin = TransformOrigin((crop.x / 100).toFloat(), (crop.y / 100).toFloat())
                },
            )
        } else {
            Txt(c.avatarKey?.let { AVATARS[it] } ?: c.firstName.take(1).uppercase(), size * 0.55f, color = if (square) Color.White else Color(0xFF2A2350), fixed = true)
        }
    }
}

/** Barre de progression (animée à l'arrivée de l'écran, sauf en mode calme). */
@Composable
private fun Bar(fraction: Float, width: Dp?, height: Float, glow: Boolean = false) {
    val vh = LocalVh.current
    val calm = LocalCalm.current
    val anim = remember { Animatable(if (calm) fraction else 0f) }
    LaunchedEffect(fraction) { anim.animateTo(fraction, tween(if (calm) 0 else 1600)) }
    val shape = RoundedCornerShape(vh.dp(height))
    Box((if (width != null) Modifier.width(width) else Modifier.fillMaxWidth()).height(vh.dp(height)).clip(shape).background(Color.White.copy(alpha = 0.18f))) {
        Box(
            Modifier.fillMaxHeight().fillMaxWidth(anim.value).clip(shape)
                .background(Brush.horizontalGradient(Palette.bar))
                .then(if (glow) Modifier.border(vh.dp(0.3f), Palette.turquoise.copy(alpha = 0.8f), shape) else Modifier),
        )
    }
}

// ------------------------------------------------------------------ Les écrans

@Composable
private fun SlideView(s: Slide, feed: Feed, images: Map<String, ImageBitmap>) {
    val l = LocalLang.current
    val vh = LocalVh.current
    when (s) {
        Slide.Message -> Card {
            Txt("💌", 18f)
            Txt(Texts.t(l, "message"), 6f, bold = true, center = true)
            Txt("«\u00A0${feed.message?.text}\u00A0»", 6f, bold = true, center = true, ownDirection = true) // le message suit le sens de sa propre langue ; espaces insécables : « » jamais seuls sur une ligne
        }
        is Slide.BirthdayToday -> Box(
            // Confettis fixes (inspiration « anniversaire néon »), pas sur le texte du milieu.
            Modifier.fillMaxSize().drawBehind {
                val rnd = java.util.Random(12)
                val colors = listOf(Color(0xFFFDE68A), Color(0xFFF472B6), Color(0xFF67E8F9), Color(0xFFA3E635))
                repeat(130) {
                    val cx = rnd.nextFloat(); val cy = rnd.nextFloat()
                    if (cx > 0.2f && cx < 0.8f && cy > 0.15f && cy < 0.9f) return@repeat
                    drawCircle(colors[it % colors.size].copy(alpha = 0.8f), radius = size.height * (0.004f + rnd.nextFloat() * 0.006f), center = Offset(cx * size.width, cy * size.height))
                }
            },
            contentAlignment = Alignment.Center,
        ) {
            Row(Modifier.fillMaxWidth().padding(horizontal = vh.dp(5f)), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Column { Txt("🎈", 20f, fixed = true); Txt("🎈", 15f, fixed = true) }
                Column(horizontalAlignment = Alignment.End) { Txt("🎈", 15f, fixed = true); Txt("🎈", 20f, fixed = true) }
            }
            Column(Modifier.widthIn(max = vh.dp(130f)), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(vh.dp(2f))) {
                // Titre « néon » : lettres claires avec un halo turquoise.
                Txt(
                    Texts.t(l, "hbd", mapOf("name" to s.b.shown(l))), 10f, bold = true, center = true, color = Color(0xFFE0FCFF),
                    shadow = Shadow(Color(0xFF22D3EE), Offset.Zero, 40f),
                )
                Glow("🎂", 24f)
                s.b.age?.let { Txt(Texts.t(l, "hbdAge", mapOf("n" to it)), 6f, bold = true, center = true, color = Color(0xFFFDE68A)) }
            }
        }
        is Slide.Vacation -> Card {
            Txt("🌴", 18f)
            val title = if (s.children.size == feed.children.size) Texts.t(l, "holidays")
            else Texts.t(l, "holidaysFor", mapOf("names" to joinNames(l, s.children.map { it.shown(l) })))
            Txt(title, 8f, bold = true, center = true, color = Color(0xFFFDE68A))
            Row(horizontalArrangement = Arrangement.spacedBy(vh.dp(4f))) { s.children.forEach { Face(it, 14f, images) } }
        }
        Slide.Goals -> Card {
            Glow("🎯", 18f)
            Txt(Texts.t(l, "goals"), 9f, bold = true, center = true)
            feed.goalsReached.forEach { g ->
                Txt("${tr(l, g.title)} — ${Texts.t(l, "together", mapOf("names" to joinNames(l, g.shown(l))))}", 4.5f, center = true)
            }
        }
        is Slide.LevelUp -> Card {
            Glow("⭐", 18f)
            Txt(Texts.t(l, "levelUp"), 9f, bold = true, center = true)
            Txt(Texts.t(l, "reached", mapOf("name" to s.child.shown(l), "n" to s.child.level.number)) + " · " + tr(l, s.child.level.name), 4.5f, center = true)
            Face(s.child, 14f, images)
        }
        is Slide.NewBadgeSlide -> Card {
            Glow(badgeIcon(s.b.code), 18f)
            Txt(Texts.t(l, "bravo", mapOf("name" to s.b.shown(l))), 9f, bold = true, center = true)
            Txt("${Texts.t(l, "newBadge")} : ${tr(l, s.b.name)}", 4.5f, center = true)
            s.child?.let { Face(it, 14f, images) }
        }
        is Slide.Encourage -> Card {
            val c = s.child
            Face(c, 16f, images)
            Txt(Texts.t(l, "effort"), 9f, bold = true, center = true)
            Txt("${c.shown(l)} · ${Texts.t(l, "soon")}", 4.5f, center = true)
            Bar(levelPercent(c), vh.dp(110f), 4f, glow = true)
            CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) { Txt("${c.xp} / ${c.level.nextThreshold} XP", 4.5f, bold = true) }
            Txt(Texts.t(l, "onlyXp", mapOf("n" to (c.xpToNext ?: 0))), 2.8f, center = true, alpha = 0.8f)
        }
        Slide.Family -> Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(vh.dp(3f))) {
            Txt("🏡 ${feed.familyName}", 7f, bold = true, center = true)
            val n = feed.children.size.coerceAtLeast(1)
            val w = minOf(50f, (158f - 4f * (n - 1)) / n)
            Row(horizontalArrangement = Arrangement.spacedBy(vh.dp(4f)), verticalAlignment = Alignment.Bottom) {
                feed.children.forEach { c ->
                    Column(Modifier.width(vh.dp(w)), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(vh.dp(1.5f))) {
                        BigAvatar(c, minOf(30f, w * 0.7f), images)
                        Panel(Modifier.fillMaxWidth()) {
                            Txt(c.shown(l), 6f, bold = true, maxLines = 1)
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(vh.dp(1.5f))) {
                                LevelCircle(c.level.number, 8f)
                                Bar(levelPercent(c), null, 2.2f)
                            }
                        }
                    }
                }
            }
        }
        is Slide.ChildCard -> ChildView(s.child, images)
        Slide.Offers -> Card(center = false) {
            Txt("✨ ${Texts.t(l, "offers")}", 6f, bold = true)
            feed.offers.forEach { o ->
                Column {
                    val mult = o.multiplier?.let { "×" + it.toString().removeSuffix(".0").replace('.', if (l == "fr") ',' else '.') + " " } ?: ""
                    Row { if (mult.isNotEmpty()) Glow(mult, 4.5f); Txt(tr(l, o.title), 4.5f, bold = true) }
                    o.reward?.takeIf { it.offerPrice != null }?.let {
                        Txt("🏷️ ${tr(l, it.title)} : " + Texts.t(l, "price", mapOf("p" to it.offerPrice!!, "old" to it.price)), 3.4f)
                    }
                    val parts = mutableListOf("⏳ " + if (o.daysLeft <= 0) Texts.t(l, "lastDay") else Texts.t(l, "left", mapOf("n" to o.daysLeft)))
                    o.reward?.remaining?.let { parts += Texts.t(l, "stock", mapOf("n" to it)) }
                    o.childrenShown(l)?.let { parts += Texts.t(l, "forKids", mapOf("names" to it)) }
                    Txt(parts.joinToString(" · "), 2.8f, alpha = 0.8f)
                }
            }
        }
        Slide.Birthdays -> Card(center = false) {
            Txt("🎂 ${Texts.t(l, "birthdays")}", 6f, bold = true)
            feed.birthdays.filter { it.inDays > 0 }.forEach { b ->
                val whenTxt = if (b.inDays == 1) Texts.t(l, "tomorrow") else Texts.t(l, "inDays", mapOf("n" to b.inDays))
                Txt(b.shown(l) + (b.age?.let { " · " + Texts.t(l, "turns", mapOf("n" to it)) } ?: "") + " — " + whenTxt, 4.5f)
            }
        }
        Slide.Countdowns -> Card {
            Txt("⏳ ${Texts.t(l, "countdown")}", 6f, bold = true)
            feed.countdowns.forEachIndexed { i, c ->
                val left = if (c.inDays == 1) Texts.t(l, "dayLeft") else Texts.t(l, "daysLeft", mapOf("n" to c.inDays))
                Txt("${tr(l, c.label)} — $left", if (i == 0) 6f else 4f, bold = i == 0, center = true, alpha = if (i == 0) 1f else 0.85f)
            }
        }
        is Slide.PhotoSlide -> Unit // affichée en plein écran par PhotoView
    }
}

@Composable
private fun ChildView(c: Child, images: Map<String, ImageBitmap>) {
    val l = LocalLang.current
    val vh = LocalVh.current
    // Style « jeu espace » (choix de Papa) : profil en haut, panneaux sur les côtés, avatar géant au centre.
    // Mêmes places en arabe qu'en français (côtés physiques) : le profil ne passe jamais sous l'horloge en haut à droite.
    Box(Modifier.fillMaxSize().padding(horizontal = vh.dp(5f), vertical = vh.dp(1f))) {
        Panel(Modifier.align(AbsoluteAlignment.TopLeft)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(vh.dp(3f))) {
                Face(c, 18f, images, square = true)
                Column(verticalArrangement = Arrangement.spacedBy(vh.dp(1f))) {
                    Txt(c.shown(l), 7f, bold = true, maxLines = 1)
                    Txt(tr(l, c.level.name), 4f, bold = true, color = Palette.label, maxLines = 1)
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(vh.dp(1.5f))) {
                        LevelCircle(c.level.number)
                        XpPill(c)
                    }
                }
            }
        }
        Column(Modifier.align(AbsoluteAlignment.BottomLeft), verticalArrangement = Arrangement.spacedBy(vh.dp(2f))) {
            c.coins?.let { SidePanel("💰", "$it", Texts.t(l, "coins")) }
            SidePanel("🏅", "${c.badges.size}", Texts.t(l, if (c.badges.size > 1) "badges" else "badge1"))
        }
        Box(Modifier.align(Alignment.BottomCenter)) { BigAvatar(c, 42f, images) }
        Panel(Modifier.align(AbsoluteAlignment.BottomRight).width(vh.dp(58f))) {
            if (c.successes.isNotEmpty()) {
                Label("✨ ${Texts.t(l, "successes")}")
                c.successes.take(3).forEach {
                    // Ligne de succès avec une coche verte ronde (inspiration « liste de succès »).
                    Row(
                        Modifier.fillMaxWidth().clip(RoundedCornerShape(vh.dp(1.6f))).background(Color.Black.copy(alpha = 0.25f))
                            .padding(horizontal = vh.dp(2f), vertical = vh.dp(0.8f)),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(vh.dp(2f)),
                    ) {
                        Txt(tr(l, it.title), 4f, bold = true, maxLines = 1, modifier = Modifier.weight(1f))
                        Box(Modifier.size(vh.dp(5.5f)).clip(RoundedCornerShape(50)).background(Color(0xFF1ED760)), contentAlignment = Alignment.Center) {
                            Txt("✓", 3.8f, bold = true, fixed = true)
                        }
                    }
                }
            } else {
                Label("🏅 ${Texts.t(l, "badges")}")
                if (c.badges.isEmpty()) Txt(Texts.t(l, "noBadge"), 4f, alpha = 0.85f)
                else Txt(c.badges.take(6).joinToString(" ") { badgeIcon(it.code) }, 7f)
            }
        }
    }
}

/** Photo en plein écran, sans déformation, avec un lent zoom (effet « Ken Burns », coupé en mode calme). */
@Composable
private fun PhotoView(p: Photo, img: ImageBitmap?, idx: Int, durationMs: Long, bottomClock: Boolean) {
    val l = LocalLang.current
    val vh = LocalVh.current
    val calm = LocalCalm.current
    val k = remember { Animatable(0f) }
    LaunchedEffect(p.id, idx) { if (!calm) k.animateTo(1f, tween((durationMs + 1500).toInt(), easing = LinearEasing)) }
    val (s0, s1, dx, dy) = when (idx % 4) {
        0 -> listOf(1f, 1.12f, -0.02f, -0.01f)
        1 -> listOf(1.12f, 1f, 0.02f, 0.01f)
        2 -> listOf(1f, 1.1f, 0.02f, -0.02f)
        else -> listOf(1.1f, 1.02f, -0.02f, 0.02f)
    }
    Box(Modifier.fillMaxSize().background(Color.Black)) {
        if (img != null) {
            // Fond : la même photo, agrandie et assombrie (le flou n'existe pas sur les anciennes box).
            Image(img, null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize().alpha(0.35f))
            Image(
                img, null, contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxSize().graphicsLayer {
                    val sc = s0 + (s1 - s0) * k.value
                    scaleX = sc; scaleY = sc
                    translationX = size.width * dx * k.value; translationY = size.height * dy * k.value
                },
            )
        }
        val date = p.takenOn?.let { "${fmtDay(it, l)} ${it.take(4)}" }
        val legend = listOfNotNull(p.caption?.takeIf { it.isNotBlank() }, date).joinToString(" · ")
        if (legend.isNotEmpty()) {
            Box(Modifier.align(Alignment.BottomStart).padding(start = vh.dp(7f), bottom = vh.dp(if (bottomClock) 18f else 5f))) {
                Box(Modifier.clip(RoundedCornerShape(vh.dp(2f))).background(Color.Black.copy(alpha = 0.45f)).padding(horizontal = vh.dp(3.5f), vertical = vh.dp(1f))) {
                    Txt(legend, 3.6f, bold = true)
                }
            }
        }
    }
}
