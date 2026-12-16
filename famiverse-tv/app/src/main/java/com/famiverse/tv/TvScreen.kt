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
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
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
    val day = listOf(Color(0xFF4C1D95), Color(0xFF1E3A8A), Color(0xFF0F766E))
    val evening = listOf(Color(0xFF140A2E), Color(0xFF0B1330), Color(0xFF062A2A))
    val violetGlow = Color(0xFFA770FF)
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
    val glowAlpha = if (dark) 0.25f else 0.55f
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
            Clock(time, l, feed.display.clock, onPhoto = slide is Slide.PhotoSlide)
            val bed = feed.children.filter { it.bedtime != null && bedtimeSoon(hm, it.bedtime) }
            if (bed.isNotEmpty()) BedBanner(bed, l)
            if (controller.offline) Box(Modifier.align(Alignment.BottomStart).padding(vh.dp(2f))) { Txt("●", 2.5f, color = Color(0xFFE0544B)) }
            // Décision de Papa (11 déc. 2026) : petit rappel discret ; la proposition se fait en ouvrant l'appli.
            if (feed.appUpdate != null) Box(Modifier.align(Alignment.BottomEnd).padding(vh.dp(2f))) {
                Txt(Texts.t(l, "update", mapOf("v" to feed.appUpdate)), 2.2f, alpha = 0.55f)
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
            children.forEach { Txt(Texts.t(l, "bed", mapOf("name" to it.firstName, "t" to fmtTime(it.bedtime!!, l))), 4f, bold = true) }
        }
    }
}

// ------------------------------------------------------------------ Briques communes

@Composable
private fun Txt(
    text: String, size: Float, bold: Boolean = false, center: Boolean = false, alpha: Float = 1f, color: Color = Palette.text,
    shadow: Shadow? = null, maxLines: Int = Int.MAX_VALUE, modifier: Modifier = Modifier,
) {
    val vh = LocalVh.current
    BasicText(
        text, modifier = modifier.alpha(alpha), maxLines = maxLines, overflow = TextOverflow.Ellipsis,
        style = TextStyle(
            color = color, fontSize = vh.sp(size), fontWeight = if (bold) FontWeight.ExtraBold else FontWeight.Normal,
            textAlign = if (center) TextAlign.Center else TextAlign.Start, shadow = shadow, lineHeight = vh.sp(size * 1.2f),
        ),
    )
}

/** Carte « verre » du cahier des charges. */
@Composable
private fun Card(center: Boolean = true, content: @Composable () -> Unit) {
    val vh = LocalVh.current
    val shape = RoundedCornerShape(vh.dp(4f))
    Box(
        Modifier.width(vh.dp(128f)).clip(shape).background(Color.White.copy(alpha = 0.12f))
            .border(vh.dp(0.2f), Color.White.copy(alpha = 0.22f), shape).padding(horizontal = vh.dp(7f), vertical = vh.dp(5f)),
        contentAlignment = if (center) Alignment.Center else Alignment.CenterStart,
    ) {
        Column(
            horizontalAlignment = if (center) Alignment.CenterHorizontally else Alignment.Start,
            verticalArrangement = Arrangement.spacedBy(vh.dp(2f)),
        ) { content() }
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
private fun Face(c: Child, size: Float, images: Map<String, ImageBitmap>) {
    val vh = LocalVh.current
    val img = c.photoUrl?.let { images[it] }
    val crop = c.photoCrop ?: Crop(50.0, 50.0, 1.0)
    Box(
        Modifier.size(vh.dp(size)).clip(CircleShape).background(Color.White.copy(alpha = 0.9f))
            .border(vh.dp(size / 26f), Palette.turquoise, CircleShape),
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
            Txt(c.avatarKey?.let { AVATARS[it] } ?: c.firstName.take(1).uppercase(), size * 0.55f, color = Color(0xFF2A2350))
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
            Txt("« ${feed.message?.text} »", 6f, bold = true, center = true)
        }
        is Slide.BirthdayToday -> Card {
            Glow("🎂", 18f)
            Txt(Texts.t(l, "hbd", mapOf("name" to s.b.name)), 8f, bold = true, center = true, color = Color(0xFFFDE68A))
            s.b.age?.let { Txt(Texts.t(l, "hbdAge", mapOf("n" to it)), 4.5f, center = true) }
            feed.children.find { s.b.isChild && it.id == s.b.userId }?.let { Face(it, 16f, images) }
        }
        is Slide.Vacation -> Card {
            Txt("🌴", 18f)
            val title = if (s.children.size == feed.children.size) Texts.t(l, "holidays")
            else Texts.t(l, "holidaysFor", mapOf("names" to joinNames(l, s.children.map { it.firstName })))
            Txt(title, 8f, bold = true, center = true, color = Color(0xFFFDE68A))
            Row(horizontalArrangement = Arrangement.spacedBy(vh.dp(4f))) { s.children.forEach { Face(it, 14f, images) } }
        }
        Slide.Goals -> Card {
            Glow("🎯", 18f)
            Txt(Texts.t(l, "goals"), 9f, bold = true, center = true)
            feed.goalsReached.forEach { g ->
                Txt("${tr(l, g.title)} — ${Texts.t(l, "together", mapOf("names" to joinNames(l, g.children)))}", 4.5f, center = true)
            }
        }
        is Slide.LevelUp -> Card {
            Glow("⭐", 18f)
            Txt(Texts.t(l, "levelUp"), 9f, bold = true, center = true)
            Txt(Texts.t(l, "reached", mapOf("name" to s.child.firstName, "n" to s.child.level.number)) + " · " + tr(l, s.child.level.name), 4.5f, center = true)
            Face(s.child, 14f, images)
        }
        is Slide.NewBadgeSlide -> Card {
            Glow(badgeIcon(s.b.code), 18f)
            Txt(Texts.t(l, "bravo", mapOf("name" to s.b.firstName)), 9f, bold = true, center = true)
            Txt("${Texts.t(l, "newBadge")} : ${tr(l, s.b.name)}", 4.5f, center = true)
            s.child?.let { Face(it, 14f, images) }
        }
        is Slide.Encourage -> Card {
            val c = s.child
            Face(c, 16f, images)
            Txt(Texts.t(l, "effort"), 9f, bold = true, center = true)
            Txt("${c.firstName} · ${Texts.t(l, "soon")}", 4.5f, center = true)
            Bar(levelPercent(c), vh.dp(92f), 4f, glow = true)
            CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) { Txt("${c.xp} / ${c.level.nextThreshold} XP", 4.5f, bold = true) }
            Txt(Texts.t(l, "onlyXp", mapOf("n" to (c.xpToNext ?: 0))), 2.8f, center = true, alpha = 0.8f)
        }
        Slide.Family -> Card {
            Txt("🏡 ${feed.familyName}", 6f, bold = true, center = true)
            Row(horizontalArrangement = Arrangement.spacedBy(vh.dp(6f))) {
                feed.children.forEach { c ->
                    Column(Modifier.width(vh.dp(30f)), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(vh.dp(1f))) {
                        Face(c, 17f, images)
                        Txt(c.firstName, 4f, bold = true, center = true, maxLines = 1)
                        Txt("${Texts.t(l, "level")} ${c.level.number}", 2.8f, alpha = 0.8f)
                        Bar(levelPercent(c), null, 1.6f)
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
                    o.children?.let { parts += Texts.t(l, "forKids", mapOf("names" to it)) }
                    Txt(parts.joinToString(" · "), 2.8f, alpha = 0.8f)
                }
            }
        }
        Slide.Birthdays -> Card(center = false) {
            Txt("🎂 ${Texts.t(l, "birthdays")}", 6f, bold = true)
            feed.birthdays.filter { it.inDays > 0 }.forEach { b ->
                val whenTxt = if (b.inDays == 1) Texts.t(l, "tomorrow") else Texts.t(l, "inDays", mapOf("n" to b.inDays))
                Txt(b.name + (b.age?.let { " · " + Texts.t(l, "turns", mapOf("n" to it)) } ?: "") + " — " + whenTxt, 4.5f)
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
    Card(center = false) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(vh.dp(6f))) {
            Face(c, 26f, images)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(vh.dp(1.2f))) {
                Txt(c.firstName, 9f, bold = true, maxLines = 1)
                Txt("${Texts.t(l, "level")} ${c.level.number} · ${tr(l, c.level.name)}", 4.5f, bold = true)
                Bar(levelPercent(c), null, 3f)
                Txt(
                    if (c.level.nextThreshold == null) Texts.t(l, "max") else Texts.t(l, "next", mapOf("n" to (c.level.nextThreshold - c.xp))),
                    2.8f, alpha = 0.8f,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(vh.dp(5f))) {
                    c.coins?.let { Txt("💰 $it ${Texts.t(l, "coins")}", 4f) }
                    Txt("⚡ ${c.xp} ${Texts.t(l, "xp")}", 4f)
                    Txt("🏅 ${c.badges.size} ${Texts.t(l, if (c.badges.size > 1) "badges" else "badge1")}", 4f)
                }
                if (c.badges.isEmpty()) Txt(Texts.t(l, "noBadge"), 2.8f, alpha = 0.8f)
                else Txt(c.badges.take(8).joinToString(" ") { badgeIcon(it.code) }, 6f)
                if (c.successes.isNotEmpty()) {
                    Txt("✅ ${Texts.t(l, "successes")} : " + c.successes.joinToString(" · ") { tr(l, it.title) }, 3f, alpha = 0.9f, maxLines = 2)
                }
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
