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
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.ui.graphics.drawscope.rotate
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
    // 1.4.0 : cartes colorées (image de Papa du 18 déc. 2026) sur un fond nuit quadrillé ; plus sombre le soir.
    val day = listOf(Color(0xFF141A3A), Color(0xFF0E1430), Color(0xFF101C38))
    val evening = listOf(Color(0xFF0A0E22), Color(0xFF070A1A), Color(0xFF0A1022))
    val cardBase = Color(0xFF151B3D)
    val panel = Color.White.copy(alpha = 0.07f) // tuiles « verre » dans les cartes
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

/** Couleur de chaque sorte de carte (image de Papa) : la teinte colore le fond de la carte, son bord et son petit titre. */
internal enum class Theme(val tint: Color, val tag: Color) {
    VACATION(Color(0xFF1F8A5B), Color(0xFF7FE0B0)),
    FAMILY(Color(0xFF5B4BC4), Color(0xFFB9AEF7)),
    MESSAGE(Color(0xFF2F6FB8), Color(0xFF9CC8F5)),
    BIRTHDAY(Color(0xFFB8407E), Color(0xFFF5A3C9)),
    GOAL(Color(0xFF1F8C8C), Color(0xFF8FE3DD)),
    LEVEL(Color(0xFFB8862A), Color(0xFFF3CD7A)),
    BADGE(Color(0xFF9A6A2A), Color(0xFFF3CD7A)),
    PROGRESS(Color(0xFF3557B5), Color(0xFFA9BEF5)),
    CHILD(Color(0xFF4A47B8), Color(0xFFB4B2F5)),
    OFFERS(Color(0xFFB86A2A), Color(0xFFF5BE8A)),
    BIRTHDAYS(Color(0xFF9C3F8A), Color(0xFFEBA8DD)),
    COUNTDOWN(Color(0xFF2A7FA8), Color(0xFF93D3F0)),
}

/** Sorte de carte et clé de son petit titre. */
internal fun themeOf(s: Slide): Pair<Theme, String> = when (s) {
    Slide.Message -> Theme.MESSAGE to "tag.message"
    is Slide.BirthdayToday -> Theme.BIRTHDAY to "tag.birthday"
    is Slide.Vacation -> Theme.VACATION to "tag.vacation"
    Slide.Goals -> Theme.GOAL to "tag.goal"
    is Slide.LevelUp -> Theme.LEVEL to "tag.level"
    is Slide.NewBadgeSlide -> Theme.BADGE to "tag.badge"
    is Slide.Encourage -> Theme.PROGRESS to "tag.progress"
    Slide.Family -> Theme.FAMILY to "tag.family"
    is Slide.ChildCard -> Theme.CHILD to "tag.child"
    Slide.Offers -> Theme.OFFERS to "tag.offers"
    Slide.Birthdays -> Theme.BIRTHDAYS to "tag.birthdays"
    Slide.Countdowns -> Theme.COUNTDOWN to "tag.countdown"
    is Slide.PhotoSlide -> Theme.FAMILY to "tag.family"
}

/** « 18:32 • vendredi 18 décembre », en bas de chaque carte (choix de Papa du 18 déc. 2026). */
private val LocalNow = staticCompositionLocalOf<ZonedDateTime?> { null }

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
                    drawCircle(Brush.radialGradient(listOf(Palette.violetGlow.copy(alpha = glowAlpha * 0.6f), Color.Transparent),
                        center = Offset(size.width * 0.12f, size.height * 0.15f), radius = size.width * 0.45f), radius = size.width * 0.45f, center = Offset(size.width * 0.12f, size.height * 0.15f))
                    drawCircle(Brush.radialGradient(listOf(Palette.turquoiseGlow.copy(alpha = glowAlpha * 0.4f), Color.Transparent),
                        center = Offset(size.width * 0.9f, size.height * 0.9f), radius = size.width * 0.4f), radius = size.width * 0.4f, center = Offset(size.width * 0.9f, size.height * 0.9f))
                    // Quadrillage discret (image de Papa). Rien d'animé : léger pour les petites box.
                    val step = size.height / 9f
                    val line = Color.White.copy(alpha = 0.035f)
                    var x = 0f; while (x < size.width) { drawLine(line, Offset(x, 0f), Offset(x, size.height), 1.5f); x += step }
                    var y = 0f; while (y < size.height) { drawLine(line, Offset(0f, y), Offset(size.width, y), 1.5f); y += step }
                }
                .alpha(if (quiet) 0.72f else 1f),
        ) {
            val bottomClock = feed.display.clock.startsWith("bottom")
            Crossfade(targetState = Triple(idx, slide, l), animationSpec = tween(if (quiet) 2500 else 1200), label = "slide") { (i, s, lang) ->
                CompositionLocalProvider(LocalLang provides lang, LocalNow provides time) {
                    if (s is Slide.PhotoSlide) PhotoView(s.photo, controller.images[s.photo.url], i, slideMs, bottomClock)
                    else if (s == null) SlideCard(Theme.FAMILY, null) { Txt(feed.familyName, 9f, bold = true) }
                    else { val (th, tag) = themeOf(s); SlideCard(th, Texts.t(lang, tag), deco = decoOf(s)) { SlideView(s, feed, controller.images) } }
                }
            }
            // Sur les photos seulement : petite heure, à la place choisie dans 📺 Télé (sur les cartes, elle est en bas de la carte).
            if (slide is Slide.PhotoSlide) Clock(time, l, feed.display.clock, onPhoto = true)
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
            Box(Modifier.clip(RoundedCornerShape(vh.dp(2f))).background(Color.Black.copy(alpha = if (onPhoto) 0.45f else 0f)).padding(horizontal = vh.dp(2.5f), vertical = vh.dp(0.8f))) {
                Txt(clockLine(time, l), 3.4f, bold = true, alpha = 0.95f)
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

internal fun clockLine(time: ZonedDateTime, l: String): String =
    "%02d:%02d".format(time.hour, time.minute) + " • " + time.format(DateTimeFormatter.ofPattern(if (l == "ar") "EEEE d MMMM" else "EEEE d MMMM", localeOf(l)))

/** Décor fixe propre à certaines cartes (feuilles, confettis, ballons, étincelles). */
internal enum class Deco { NONE, LEAVES, PARTY, CONFETTI, SPARKLES }

internal fun decoOf(s: Slide): Deco = when (s) {
    is Slide.Vacation -> Deco.LEAVES
    is Slide.BirthdayToday -> Deco.PARTY
    Slide.Goals -> Deco.CONFETTI
    is Slide.LevelUp, is Slide.NewBadgeSlide -> Deco.SPARKLES
    else -> Deco.NONE
}

/**
 * 1.4.0 : chaque écran est une grande carte colorée (image de Papa du 18 déc. 2026) : fond teinté, bord de la même couleur,
 * petit titre en haut, contenu au milieu, heure et date en petit en bas.
 */
@Composable
private fun SlideCard(theme: Theme, tag: String?, deco: Deco = Deco.NONE, content: @Composable () -> Unit) {
    val vh = LocalVh.current
    val l = LocalLang.current
    val now = LocalNow.current
    val shape = RoundedCornerShape(vh.dp(4.5f))
    Box(Modifier.fillMaxSize().padding(horizontal = vh.dp(5f), vertical = vh.dp(4.5f))) {
        Box(
            Modifier.fillMaxSize().clip(shape)
                .background(Palette.cardBase)
                .background(Brush.linearGradient(listOf(theme.tint.copy(alpha = 0.55f), theme.tint.copy(alpha = 0.18f), Color.Transparent),
                    start = Offset(0f, Float.POSITIVE_INFINITY), end = Offset(Float.POSITIVE_INFINITY, 0f)))
                .border(vh.dp(0.35f), theme.tag.copy(alpha = 0.55f), shape)
                .drawBehind { drawDeco(deco) },
        ) {
            if (deco == Deco.LEAVES) Leaves()
            if (deco == Deco.PARTY) Balloons()
            Column(Modifier.fillMaxSize().padding(horizontal = vh.dp(5f), vertical = vh.dp(3.5f))) {
                if (tag != null) Label(tag, theme.tag, 4.6f)
                Box(Modifier.fillMaxWidth().weight(1f).padding(vertical = vh.dp(1f)), contentAlignment = Alignment.Center) { content() }
                if (now != null) Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                    // L'heure garde l'ordre « 18:32 • date » même en arabe.
                    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) { Txt(clockLine(now, l), 3.2f, alpha = 0.8f) }
                }
            }
        }
    }
}

/** Confettis, étincelles : dessinés une fois, sans animation. Jamais au centre (le texte). */
private fun androidx.compose.ui.graphics.drawscope.DrawScope.drawDeco(deco: Deco) {
    val rnd = java.util.Random(12)
    fun outsideCenter(x: Float, y: Float) = !(x > 0.22f && x < 0.78f && y > 0.12f && y < 0.88f)
    when (deco) {
        Deco.PARTY, Deco.CONFETTI -> {
            val colors = listOf(Color(0xFFFDE68A), Color(0xFFF472B6), Color(0xFF67E8F9), Color(0xFFA3E635), Color(0xFFA78BFA))
            repeat(if (deco == Deco.PARTY) 110 else 70) {
                val cx = rnd.nextFloat(); val cy = rnd.nextFloat()
                if (!outsideCenter(cx, cy)) return@repeat
                val c = colors[it % colors.size].copy(alpha = 0.85f)
                val w = size.height * 0.022f; val h = size.height * 0.008f
                val ang = rnd.nextFloat() * 180f
                rotate(ang, Offset(cx * size.width, cy * size.height)) {
                    drawRoundRect(c, topLeft = Offset(cx * size.width - w / 2, cy * size.height - h / 2), size = Size(w, h),
                        cornerRadius = androidx.compose.ui.geometry.CornerRadius(h / 2, h / 2))
                }
            }
        }
        Deco.SPARKLES -> {
            val gold = Color(0xFFFFE08A)
            repeat(14) {
                val cx = rnd.nextFloat(); val cy = rnd.nextFloat()
                if (!outsideCenter(cx, cy)) return@repeat
                val r = size.height * (0.018f + rnd.nextFloat() * 0.03f)
                val c = Offset(cx * size.width, cy * size.height)
                val p = androidx.compose.ui.graphics.Path().apply {
                    moveTo(c.x, c.y - r); quadraticBezierTo(c.x, c.y, c.x + r, c.y); quadraticBezierTo(c.x, c.y, c.x, c.y + r)
                    quadraticBezierTo(c.x, c.y, c.x - r, c.y); quadraticBezierTo(c.x, c.y, c.x, c.y - r); close()
                }
                drawPath(p, gold.copy(alpha = 0.55f + rnd.nextFloat() * 0.4f))
            }
        }
        else -> Unit
    }
}

/** Feuilles de palmier dans deux coins (carte des vacances). */
@Composable
private fun BoxScope.Leaves() {
    // Côté opposé au petit titre (qui change de côté en arabe).
    Txt("🌿", 22f, fixed = true, alpha = 0.45f, modifier = Modifier.align(Alignment.TopEnd).graphicsLayer { rotationZ = -30f })
    Txt("🌿", 22f, fixed = true, alpha = 0.45f, modifier = Modifier.align(Alignment.BottomStart).graphicsLayer { rotationZ = 150f })
    Txt("🌴", 15f, fixed = true, alpha = 0.3f, modifier = Modifier.align(Alignment.BottomEnd))
}

/** Ballons sur les côtés (carte d'anniversaire). */
@Composable
private fun BoxScope.Balloons() {
    val vh = LocalVh.current
    Column(Modifier.align(AbsoluteAlignment.CenterLeft).padding(start = vh.dp(3f))) { Txt("🎈", 16f, fixed = true); Txt("🎈", 12f, fixed = true) }
    Column(Modifier.align(AbsoluteAlignment.CenterRight).padding(end = vh.dp(3f)), horizontalAlignment = Alignment.End) { Txt("🎈", 12f, fixed = true); Txt("🎈", 16f, fixed = true) }
}

/** Ancienne carte « verre » : contenu simple, centré, dans la carte colorée. */
@Composable
private fun Card(center: Boolean = true, content: @Composable () -> Unit) {
    val vh = LocalVh.current
    Box(
        Modifier.widthIn(max = vh.dp(150f)),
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
private fun Label(text: String, color: Color = Palette.label, size: Float = 3.4f) {
    val vh = LocalVh.current
    val l = LocalLang.current
    BasicText(
        text.uppercase(localeOf(l)), maxLines = 1, overflow = TextOverflow.Ellipsis,
        style = TextStyle(
            color = color, fontSize = vh.sp(if (l == "ar") size * 1.15f else size), fontWeight = FontWeight.ExtraBold,
            // Pas d'espacement en arabe : il casserait la liaison des lettres.
            letterSpacing = if (l == "ar") TextUnit.Unspecified else vh.sp(size * 0.12f),
        ),
    )
}

/** Panneau du jeu : verre bleu-vert, bord turquoise. */
@Composable
private fun Panel(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val vh = LocalVh.current
    val shape = RoundedCornerShape(vh.dp(3f))
    Column(
        modifier.clip(shape).background(Palette.panel).border(vh.dp(0.25f), Color.White.copy(alpha = 0.18f), shape).padding(vh.dp(2.5f)),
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
        is Slide.BirthdayToday -> Column(Modifier.widthIn(max = vh.dp(130f)), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(vh.dp(1.5f))) {
            // Ballons et confettis : dessinés par la carte (pas sur le texte du milieu).
            Glow("🎂", 18f)
            Txt(Texts.t(l, "hbd", mapOf("name" to s.b.shown(l))), 9f, bold = true, center = true, color = Color.White,
                shadow = Shadow(Color(0xFFF472B6).copy(alpha = 0.7f), Offset.Zero, 30f))
            s.b.age?.let { Txt(Texts.t(l, "hbdAge", mapOf("n" to it)), 5f, bold = true, center = true, color = Color(0xFFFDE68A)) }
        }
        is Slide.Vacation -> Card {
            Txt("🌴", 18f)
            val title = if (s.children.size == feed.children.size) Texts.t(l, "holidays")
            else Texts.t(l, "holidaysFor", mapOf("names" to joinNames(l, s.children.map { it.shown(l) })))
            Txt(title, 8f, bold = true, center = true)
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
            Txt("${feed.familyName} 🏡", 7f, bold = true, center = true)
            // Une tuile par enfant (image de Papa) : avatar rond, prénom, barre d'XP avec le niveau.
            val n = feed.children.size.coerceAtLeast(1)
            val w = minOf(46f, (150f - 4f * (n - 1)) / n)
            Row(horizontalArrangement = Arrangement.spacedBy(vh.dp(4f))) {
                feed.children.forEach { c ->
                    Panel(Modifier.width(vh.dp(w))) {
                        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(vh.dp(1.5f))) {
                            Face(c, minOf(17f, w * 0.42f), images)
                            Txt(c.shown(l), 6f, bold = true, maxLines = 1, center = true)
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(vh.dp(1.5f))) {
                                Box(Modifier.weight(1f)) { Bar(levelPercent(c), null, 2.2f) }
                                LevelCircle(c.level.number, 7f)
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
    Box(Modifier.fillMaxSize()) {
        Panel(Modifier.align(AbsoluteAlignment.TopLeft)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(vh.dp(3f))) {
                Face(c, 14f, images, square = true)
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
        Box(Modifier.align(Alignment.BottomCenter)) { BigAvatar(c, 34f, images) }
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
