package com.famiverse.tv

/**
 * Le diaporama de FAMIVERSE TV : mêmes règles que l'aperçu web (famiverse/web/src/pages/Tv.tsx).
 * Moitié FAMIVERSE, moitié photos ; ordre du cahier des charges ; mode calme la nuit ; jamais de classement.
 */
sealed interface Slide {
    data object Message : Slide
    data class BirthdayToday(val b: Birthday) : Slide
    data class Vacation(val children: List<Child>) : Slide
    data object Goals : Slide
    data class LevelUp(val child: Child) : Slide
    data class NewBadgeSlide(val b: NewBadge, val child: Child?) : Slide
    data class Encourage(val child: Child) : Slide
    data object Family : Slide
    data class ChildCard(val child: Child) : Slide
    data object Offers : Slide
    data object Birthdays : Slide
    data object Countdowns : Slide
    data class PhotoSlide(val photo: Photo) : Slide
}

const val REFRESH_MS = 5 * 60_000L
const val BEDTIME_BEFORE_MIN = 30

/**
 * Ordre : message des parents, grands événements, réussites, encouragements, informations générales.
 * En mode calme (la nuit) : seulement les fêtes du jour, la famille, les profils et les photos.
 */
fun buildSlides(feed: Feed, quiet: Boolean = false): List<Slide> {
    val info = mutableListOf<Slide>()
    val kids = feed.children
    if (feed.message != null && !quiet) info += Slide.Message
    feed.birthdays.filter { it.inDays == 0 }.forEach { info += Slide.BirthdayToday(it) }
    kids.filter { it.onVacation }.takeIf { it.isNotEmpty() }?.let { info += Slide.Vacation(it) }
    if (!quiet) {
        if (feed.goalsReached.isNotEmpty()) info += Slide.Goals
        kids.filter { it.levelUp }.forEach { info += Slide.LevelUp(it) }
        feed.newBadges.take(3).forEach { b -> info += Slide.NewBadgeSlide(b, kids.find { it.id == b.childId }) }
        kids.filter { it.encourage }.forEach { info += Slide.Encourage(it) }
    }
    if (kids.size > 1) info += Slide.Family
    kids.forEach { info += Slide.ChildCard(it) }
    if (!quiet) {
        if (feed.offers.isNotEmpty()) info += Slide.Offers
        if (feed.birthdays.any { it.inDays > 0 }) info += Slide.Birthdays
        if (feed.countdowns.isNotEmpty()) info += Slide.Countdowns
    }
    val photos = feed.photos.map { Slide.PhotoSlide(it) }
    if (photos.isEmpty()) return info
    if (info.isEmpty()) return photos
    val n = maxOf(info.size, photos.size)
    return buildList { for (i in 0 until n) { add(info[i % info.size]); add(photos[i % photos.size]) } }
}

/**
 * Langue d'un écran quand on alterne : français et arabe d'une info à l'autre (une photo garde la langue de l'info qui la précède),
 * et chaque info change de langue au tour suivant.
 */
fun langFor(idx: Int, slides: List<Slide>): String {
    if (slides.isEmpty()) return "fr"
    val mixed = slides.size > 1 && slides[1] is Slide.PhotoSlide && slides[0] !is Slide.PhotoSlide
    val step = if (mixed) 2 else 1
    val n = maxOf(1, slides.size / step)
    val p = idx / step
    return if (((p % n) + p / n) % 2 == 0) "fr" else "ar"
}

fun languageFor(feed: Feed, idx: Int, slides: List<Slide>): String =
    if (feed.display.language == "fr" || feed.display.language == "ar") feed.display.language else langFor(idx, slides)

/** « HH:MM » dans [from, to[ (passe minuit si from > to). */
fun inRange(hhmm: String, from: String, to: String): Boolean =
    if (from <= to) hhmm >= from && hhmm < to else hhmm >= from || hhmm < to

private fun minutes(hhmm: String) = hhmm.substring(0, 2).toInt() * 60 + hhmm.substring(3, 5).toInt()

/** Rappel du coucher : dans les 30 minutes avant l'heure. */
fun bedtimeSoon(now: String, bedtime: String): Boolean {
    val d = (minutes(bedtime) - minutes(now) + 1440) % 1440
    return d in 1..BEDTIME_BEFORE_MIN
}

/** Durée d'un écran : réglée par les parents, deux fois plus longue en mode calme. */
fun slideMillis(feed: Feed, quiet: Boolean): Long = feed.display.slideSeconds.coerceIn(10, 120) * 1000L * (if (quiet) 2 else 1)

fun levelPercent(c: Child): Float {
    val next = c.level.nextThreshold ?: return 1f
    val span = (next - c.level.xpThreshold).coerceAtLeast(1)
    return ((c.xp - c.level.xpThreshold).toFloat() / span).coerceIn(0f, 1f)
}

fun tr(l: String, t: Text): String = t[l]?.takeIf { it.isNotBlank() } ?: t["fr"]?.takeIf { it.isNotBlank() } ?: t.values.firstOrNull() ?: ""

fun joinNames(l: String, names: List<String>): String =
    if (names.size < 2) names.joinToString("") else names.dropLast(1).joinToString(", ") + Texts.t(l, "and") + names.last()

/** « 8 h 45 » en français, « 20:45 » en arabe. */
fun fmtTime(hhmm: String, l: String): String = if (l == "fr") hhmm.removePrefix("0").replace(":", " h ") else hhmm

val AVATARS = mapOf(
    "wizard" to "🧙", "fairy" to "🧚", "unicorn" to "🦄", "dragon" to "🐉", "owl" to "🦉", "fox" to "🦊", "cat" to "🐱", "lion" to "🦁",
    "panda" to "🐼", "rocket" to "🚀", "astronaut" to "🧑‍🚀", "robot" to "🤖", "star" to "⭐", "crown" to "👑", "butterfly" to "🦋", "dolphin" to "🐬",
)

private val BADGE_ICONS = mapOf(
    "first_mission" to "🎯", "streak_3" to "🔥", "streak_7" to "🌟", "streak_30" to "🏆", "missions_10" to "🥉", "missions_25" to "🥈",
    "missions_100" to "🥇", "tidying_20" to "🧹", "educational_20" to "📚", "no_reminder_10" to "🧠", "on_time_20" to "⏰", "no_delay_30" to "🚀",
    "helper_5" to "💖", "collective_10" to "🤝", "family_projects_5" to "🏡", "first_coin" to "💰", "saved_100" to "🐷", "earned_500" to "💎",
    "birthday" to "🎂", "year_end" to "🎆", "royal" to "👑",
)
fun badgeIcon(code: String) = BADGE_ICONS[code] ?: "🏅"

object Texts {
    private val fr = mapOf(
        // 1.4.0 (cartes colorées, image de Papa du 18 déc. 2026) : petit titre en haut de chaque carte.
        "tag.vacation" to "Vacances", "tag.message" to "Mot des parents", "tag.birthday" to "Anniversaire", "tag.goal" to "Objectif atteint",
        "tag.level" to "Nouveau niveau", "tag.badge" to "Nouveau badge", "tag.progress" to "Progression", "tag.family" to "Famille",
        "tag.child" to "Profil", "tag.offers" to "Offres", "tag.birthdays" to "Anniversaires", "tag.countdown" to "Compte à rebours",
        "level" to "Niveau", "coins" to "pièces", "xp" to "XP", "badges" to "badges", "badge1" to "badge", "noBadge" to "Premier badge bientôt !",
        "next" to "encore {n} XP pour le niveau suivant", "toLevel" to "{p} % vers le niveau {n}", "max" to "Niveau maximum !", "bravo" to "Bravo {name} !", "newBadge" to "Nouveau badge",
        "offers" to "Offres en cours", "forKids" to "Pour {names}", "birthdays" to "Anniversaires", "today" to "Aujourd’hui !", "tomorrow" to "Demain",
        "inDays" to "Dans {n} jours", "turns" to "{n} ans", "countdown" to "Compte à rebours", "daysLeft" to "Plus que {n} jours", "dayLeft" to "C’est demain !",
        "message" to "Un mot des parents", "bed" to "🌙 {name} : au lit à {t}", "offline" to "Pas de connexion au Pi", "update" to "⬆️ Mise à jour {v} disponible : ouvrez FAMIVERSE TV",
        "effort" to "Encore un petit effort !", "soon" to "Bientôt un nouveau niveau", "onlyXp" to "Plus que {n} XP pour atteindre le prochain niveau !",
        "levelUp" to "Nouveau niveau !", "reached" to "{name} passe au niveau {n}", "successes" to "Dernières réussites", "goals" to "Objectif atteint !",
        "together" to "Bravo {names} !", "hbd" to "Joyeux anniversaire {name} !", "hbdAge" to "{n} ans aujourd’hui 🎉", "holidays" to "Bonnes vacances !",
        "holidaysFor" to "Bonnes vacances {names} !", "price" to "{p} pièces au lieu de {old}", "left" to "Plus que {n} jours", "lastDay" to "Dernier jour !",
        "stock" to "Plus que {n} disponibles", "and" to " et ", "unpaired" to "Cette télé n’est pas encore reliée à FAMIVERSE.",
        "unpairedHelp" to "Ouvrez l’application FAMIVERSE TV sur la box et entrez le code donné dans FAMIVERSE (Accueil → 📺 Télé).",
        "loading" to "Connexion au Pi…",
    )
    private val ar = mapOf(
        "tag.vacation" to "عطلة", "tag.message" to "كلمة الوالدين", "tag.birthday" to "عيد ميلاد", "tag.goal" to "هدف محقق",
        "tag.level" to "مستوى جديد", "tag.badge" to "شارة جديدة", "tag.progress" to "التقدم", "tag.family" to "العائلة",
        "tag.child" to "الملف", "tag.offers" to "العروض", "tag.birthdays" to "أعياد الميلاد", "tag.countdown" to "العد التنازلي",
        "level" to "المستوى", "coins" to "قطعة", "xp" to "نقطة خبرة", "badges" to "شارات", "badge1" to "شارة", "noBadge" to "الشارة الأولى قريباً!",
        "next" to "بقي {n} نقطة للمستوى التالي", "toLevel" to "{p}٪ نحو المستوى {n}", "max" to "أعلى مستوى!", "bravo" to "أحسنت يا {name}!", "newBadge" to "شارة جديدة",
        "offers" to "العروض الحالية", "forKids" to "لـ {names}", "birthdays" to "أعياد الميلاد", "today" to "اليوم!", "tomorrow" to "غداً",
        "inDays" to "بعد {n} أيام", "turns" to "{n} سنة", "countdown" to "العد التنازلي", "daysLeft" to "بقي {n} يوماً", "dayLeft" to "غداً!",
        "message" to "كلمة من الوالدين", "bed" to "🌙 {name}: النوم على الساعة {t}", "offline" to "لا اتصال بالخادم", "update" to "⬆️ التحديث {v} متاح: افتحوا FAMIVERSE TV",
        "effort" to "مجهود صغير بعد!", "soon" to "مستوى جديد قريباً", "onlyXp" to "بقي {n} نقطة خبرة فقط للوصول إلى المستوى التالي!",
        "levelUp" to "مستوى جديد!", "reached" to "{name} يصل إلى المستوى {n}", "successes" to "آخر النجاحات", "goals" to "تم بلوغ الهدف!",
        "together" to "أحسنتم يا {names}!", "hbd" to "عيد ميلاد سعيد يا {name}!", "hbdAge" to "{n} سنة اليوم 🎉", "holidays" to "عطلة سعيدة!",
        "holidaysFor" to "عطلة سعيدة يا {names}!", "price" to "{p} قطعة بدل {old}", "left" to "بقي {n} أيام", "lastDay" to "آخر يوم!",
        "stock" to "بقي {n} فقط", "and" to " و", "unpaired" to "هذا التلفاز غير مربوط بـ FAMIVERSE بعد.",
        "unpairedHelp" to "افتح تطبيق FAMIVERSE TV على الجهاز وأدخل الرمز المعطى في FAMIVERSE.", "loading" to "جارٍ الاتصال…",
    )
    private val VAR = Regex("\\{(\\w+)\\}")
    fun t(l: String, key: String, vars: Map<String, Any> = emptyMap()): String {
        val s = (if (l == "ar") ar[key] else null) ?: fr[key] ?: key
        // En arabe, un prénom en lettres latines est « isolé » : la ponctuation (« ! ») reste à sa place.
        return VAR.replace(s) { m ->
            when (val v = vars[m.groupValues[1]]) { null -> ""; is String -> if (l == "ar") "\u2068$v\u2069" else v; else -> v.toString() }
        }
    }
    fun has(key: String) = fr.containsKey(key) && ar.containsKey(key)
    val keys: Set<String> get() = fr.keys + ar.keys
}
