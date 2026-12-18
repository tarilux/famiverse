package com.famiverse.tv

import org.json.JSONArray
import org.json.JSONObject

/**
 * Ce que le Pi envoie à la télé (GET /api/tv/feed), en lecture seule.
 * Voir docs/API.md. Jamais de classement, d'oublis, de pénalités ni d'humeur dans ces données.
 */
typealias Text = Map<String, String>

data class Level(val number: Int, val name: Text, val xpThreshold: Int, val nextThreshold: Int?)
data class Badge(val code: String, val name: Text, val awardedAt: String)
data class Success(val title: Text, val at: String)
data class Crop(val x: Double, val y: Double, val zoom: Double)
data class Child(
    val id: Int, val firstName: String, val age: Int, val avatarKey: String?, val photoUrl: String?, val photoCrop: Crop?,
    val xp: Int, val coins: Int?, val level: Level, val xpToNext: Int?, val encourage: Boolean, val levelUp: Boolean,
    val onVacation: Boolean, val bedtime: String?, val badges: List<Badge>, val successes: List<Success>,
    val firstNameAr: String = firstName,
)
data class NewBadge(val childId: Int, val firstName: String, val code: String, val name: Text, val awardedAt: String, val firstNameAr: String = firstName)
data class OfferReward(val title: Text, val price: Int, val offerPrice: Int?, val remaining: Int?)
data class Offer(
    val id: Int, val kind: String, val title: Text, val dateTo: String, val daysLeft: Int, val multiplier: Double?,
    val children: String?, val reward: OfferReward?, val childrenAr: String? = children,
)
data class Goal(val id: Int, val title: Text, val reachedAt: String, val children: List<String>, val childrenAr: List<String> = children)
data class Birthday(val key: String, val name: String, val date: String, val inDays: Int, val age: Int?, val isChild: Boolean, val userId: Int?, val nameAr: String = name)

// Prénom affiché selon la langue de la diapo : version arabe (réglée par un parent) quand la diapo est en arabe.
fun Child.shown(l: String) = if (l == "ar") firstNameAr else firstName
fun NewBadge.shown(l: String) = if (l == "ar") firstNameAr else firstName
fun Offer.childrenShown(l: String) = if (l == "ar") childrenAr else children
fun Goal.shown(l: String) = if (l == "ar") childrenAr else children
fun Birthday.shown(l: String) = if (l == "ar") nameAr else name
data class Countdown(val kind: String, val label: Text, val startDate: String, val inDays: Int)
data class Photo(val id: Int, val caption: String?, val takenOn: String?, val url: String)
data class Display(val language: String, val slideSeconds: Int, val clock: String, val encouragements: Boolean, val hideCoins: Boolean)
data class Hours(val from: String, val to: String)
data class Message(val text: String, val at: String?)

data class Feed(
    val familyName: String, val timezone: String, val today: String, val display: Display, val dark: Hours, val quiet: Hours,
    val message: Message?, val children: List<Child>, val newBadges: List<NewBadge>, val offers: List<Offer>, val goalsReached: List<Goal>,
    val birthdays: List<Birthday>, val countdowns: List<Countdown>, val photos: List<Photo>,
    /** Nouvelle version de l'appli sur le Pi (petit rappel sur l'écran de veille), sinon null. */
    val appUpdate: String? = null,
) {
    companion object {
        fun parse(json: String): Feed = fromJson(JSONObject(json))

        private fun JSONObject.str(k: String): String? = if (isNull(k)) null else optString(k)
        private fun JSONObject.int(k: String): Int? = if (isNull(k)) null else optInt(k)
        private fun JSONObject.dbl(k: String): Double? = if (isNull(k)) null else optDouble(k)
        private fun JSONObject.text(k: String): Text {
            val o = optJSONObject(k) ?: return mapOf("fr" to (str(k) ?: ""))
            return o.keys().asSequence().associateWith { o.optString(it) }
        }
        private fun <T> JSONArray?.list(f: (JSONObject) -> T): List<T> =
            if (this == null) emptyList() else (0 until length()).map { f(getJSONObject(it)) }
        private fun JSONArray?.strings(): List<String> = if (this == null) emptyList() else (0 until length()).map { getString(it) }

        private fun level(o: JSONObject) = Level(o.getInt("number"), o.text("name"), o.getInt("xpThreshold"), o.int("nextThreshold"))

        private fun child(o: JSONObject) = Child(
            id = o.getInt("id"), firstName = o.getString("firstName"), firstNameAr = o.optString("firstNameAr").ifBlank { o.getString("firstName") }, age = o.optInt("age"), avatarKey = o.str("avatarKey"),
            photoUrl = o.str("photoUrl"),
            photoCrop = o.optJSONObject("photoCrop")?.let { Crop(it.optDouble("x", 50.0), it.optDouble("y", 50.0), it.optDouble("zoom", 1.0)) },
            xp = o.getInt("xp"), coins = o.int("coins"), level = level(o.getJSONObject("level")), xpToNext = o.int("xpToNext"),
            encourage = o.optBoolean("encourage"), levelUp = o.optBoolean("levelUp"), onVacation = o.optBoolean("onVacation"),
            bedtime = o.str("bedtime"),
            badges = o.optJSONArray("badges").list { Badge(it.getString("code"), it.text("name"), it.getString("awardedAt")) },
            successes = o.optJSONArray("successes").list { Success(it.text("title"), it.getString("at")) },
        )

        fun fromJson(o: JSONObject): Feed {
            val fam = o.getJSONObject("family")
            val d = o.optJSONObject("display")
            return Feed(
                familyName = fam.getString("name"), timezone = fam.optString("timezone", "Africa/Casablanca"), today = o.getString("today"),
                display = Display(
                    language = d?.optString("language", "alternate") ?: "alternate", slideSeconds = d?.optInt("slideSeconds", 30) ?: 30,
                    clock = d?.optString("clock", "top-right") ?: "top-right", encouragements = d?.optBoolean("encouragements", true) ?: true,
                    hideCoins = d?.optBoolean("hideCoins") ?: false,
                ),
                dark = o.getJSONObject("dark").let { Hours(it.getString("from"), it.getString("to")) },
                quiet = o.optJSONObject("quiet")?.let { Hours(it.getString("from"), it.getString("to")) } ?: Hours("21:30", "07:00"),
                message = o.optJSONObject("message")?.let { Message(it.getString("text"), it.str("at")) },
                children = o.optJSONArray("children").list(::child),
                newBadges = o.optJSONArray("newBadges").list {
                    NewBadge(it.getInt("childId"), it.getString("firstName"), it.getString("code"), it.text("name"), it.getString("awardedAt"),
                        it.optString("firstNameAr").ifBlank { it.getString("firstName") })
                },
                offers = o.optJSONArray("offers").list {
                    Offer(
                        id = it.getInt("id"), kind = it.getString("kind"), title = it.text("title"), dateTo = it.getString("dateTo"),
                        daysLeft = it.optInt("daysLeft"), multiplier = it.dbl("multiplier"), children = it.str("children"), childrenAr = it.str("childrenAr") ?: it.str("children"),
                        reward = it.optJSONObject("reward")?.let { r -> OfferReward(r.text("title"), r.getInt("price"), r.int("offerPrice"), r.int("remaining")) },
                    )
                },
                goalsReached = o.optJSONArray("goalsReached").list { Goal(it.getInt("id"), it.text("title"), it.getString("reachedAt"), it.optJSONArray("children").strings(),
                    (it.optJSONArray("childrenAr") ?: it.optJSONArray("children")).strings()) },
                birthdays = o.optJSONArray("birthdays").list {
                    Birthday(it.getString("key"), it.getString("name"), it.getString("date"), it.getInt("inDays"), it.int("age"), it.optBoolean("isChild"), it.int("userId"),
                        it.optString("nameAr").ifBlank { it.getString("name") })
                },
                countdowns = o.optJSONArray("countdowns").list { Countdown(it.getString("kind"), it.text("label"), it.getString("startDate"), it.getInt("inDays")) },
                photos = o.optJSONArray("photos").list { Photo(it.getInt("id"), it.str("caption"), it.str("takenOn"), it.getString("url")) },
                appUpdate = o.optJSONObject("appUpdate")?.str("versionName"),
            )
        }
    }
}
