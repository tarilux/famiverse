package com.famiverse.tv

import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import kotlin.concurrent.thread

/**
 * Réglage de la box (avec la télécommande) : adresse du Pi, couplage par QR code à scanner avec le téléphone d'un parent
 * (décision de Papa du 11 déc. 2026 ; l'ancien code à taper reste possible), test, aperçu, et accès aux réglages
 * d'écran de veille d'Android. C'est aussi la page « Paramètres » de l'écran de veille.
 */
class MainActivity : Activity() {
    private lateinit var repo: Repository
    private lateinit var server: EditText
    private lateinit var code: EditText
    private lateinit var status: TextView
    private lateinit var qrImage: ImageView
    private lateinit var qrText: TextView
    @Volatile private var pairing = 0 // numéro du couplage en cours (0 = aucun) : un nouveau couplage arrête l'ancien

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        repo = Repository(this)
        val d = resources.displayMetrics.density
        fun px(x: Int) = (x * d).toInt()
        fun label(t: String, size: Float = 16f, bold: Boolean = false) = TextView(this).apply {
            text = t; textSize = size; setTextColor(Color.WHITE); if (bold) setTypeface(typeface, Typeface.BOLD)
            setPadding(0, px(8), 0, px(4))
        }
        fun field(value: String, hint: String, caps: Boolean) = EditText(this).apply {
            setText(value); this.hint = hint; setTextColor(Color.WHITE); setHintTextColor(0x88FFFFFF.toInt()); textSize = 18f
            inputType = if (caps) InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS else InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            setSingleLine()
        }
        fun button(t: String, onClick: () -> Unit) = Button(this).apply {
            text = t; isAllCaps = false; textSize = 16f; setOnClickListener { onClick() }
            layoutParams = LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { setMargins(0, px(6), px(12), 0) }
        }

        server = field(repo.prefs.server, Prefs.DEFAULT_SERVER, caps = false)
        code = field(repo.prefs.code, "ABCD2345EF", caps = true)
        status = label(if (repo.prefs.isPaired) "Box reliée. Appuyez sur « Relier et tester » pour vérifier." else "Pas encore reliée.", 15f)
        qrImage = ImageView(this).apply { visibility = View.GONE; scaleType = ImageView.ScaleType.FIT_CENTER }
        qrText = label("", 16f)
        val qrButton = button(if (repo.prefs.isPaired) "Relier de nouveau (QR code)" else "Nouveau QR code") { startQr() }
        var testButton: View? = null

        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(px(48), px(32), px(48), px(32))
            addView(label("📺 FAMIVERSE TV", 28f, bold = true))
            addView(label("L’écran de veille familial. Il ne fait que regarder : il ne modifie jamais rien dans FAMIVERSE.", 15f))
            addView(label("Adresse du Pi", bold = true)); addView(server)
            addView(qrImage.apply { layoutParams = LinearLayout.LayoutParams(px(260), px(260)).apply { gravity = Gravity.CENTER_HORIZONTAL; topMargin = px(12) } })
            addView(qrText.apply { gravity = Gravity.CENTER_HORIZONTAL })
            addView(qrButton)
            addView(label("Ancienne méthode : code créé dans FAMIVERSE (Accueil → 📺 Télé → Relier une box)", 14f, bold = true)); addView(code)
            addView(LinearLayout(this@MainActivity).apply {
                orientation = LinearLayout.HORIZONTAL
                addView(button("Relier et tester") { pair() }.also { it.id = View.generateViewId(); testButton = it })
                addView(button("Voir l’écran maintenant") { startActivity(Intent(this@MainActivity, PreviewActivity::class.java)) })
                addView(button("Réglages de l’écran de veille") { openDreamSettings() })
            })
            addView(status)
            addView(label("Pour que la télé s’allume en FAMIVERSE TV après 15 minutes :", 15f, bold = true))
            addView(label(
                "1. Réglages de l’écran de veille → Écran de veille → FAMIVERSE TV.\n" +
                    "2. « Démarrer après » → 15 minutes.\n" +
                    "3. Sur la Mi Box S 3e génération (Google TV), ce choix est caché : voir le guide (commande à lancer depuis le PC).",
                14f,
            ))
        }
        setContentView(ScrollView(this).apply {
            background = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(0xFF4C1D95.toInt(), 0xFF1E3A8A.toInt(), 0xFF0F766E.toInt()))
            addView(col, MATCH_PARENT, WRAP_CONTENT)
        })
        window.decorView.post { (if (repo.prefs.isPaired) testButton else qrButton)?.requestFocus() }
        if (!repo.prefs.isPaired) startQr() // pas encore reliée : le QR code s'affiche tout de suite
        else checkUpdate()
    }

    // ------------------------------------------------------------ Mise à jour depuis le Pi (décisions de Papa du 11 déc. 2026)
    private var waitingPermission: AppRelease? = null
    private var updating = false

    /** À chaque ouverture de l'appli : une version plus récente sur le Pi ? « Plus tard » = reproposée à la prochaine ouverture. */
    private fun checkUpdate() {
        val s = repo.prefs.server; val c = repo.prefs.code
        thread {
            val r = Updater.check(this, s, c) ?: return@thread
            runOnUiThread {
                if (isFinishing || updating) return@runOnUiThread
                val mine = runCatching { Updater.installed(this).second }.getOrDefault("?")
                AlertDialog.Builder(this)
                    .setTitle("⬆️ Mise à jour disponible")
                    .setMessage("FAMIVERSE TV ${r.versionName} est prête (cette box a la version $mine)." + (if (r.notes.isNotBlank()) "\n\n${r.notes}" else "") +
                        "\n\nAndroid demandera ensuite de confirmer avec « Installer ». La box reste reliée.")
                    .setPositiveButton("Mettre à jour") { _, _ -> update(r) }
                    .setNegativeButton("Plus tard", null)
                    .show()
                    .getButton(AlertDialog.BUTTON_POSITIVE)?.requestFocus()
            }
        }
    }

    private fun update(r: AppRelease) {
        if (!Updater.canInstall(this)) {
            waitingPermission = r
            status.text = "Autorisez « FAMIVERSE TV » à installer des applications, puis revenez : la mise à jour continuera."
            if (!Updater.askInstallPermission(this)) {
                status.text = "Dans les Paramètres de la box → Sécurité → Sources inconnues : autorisez « FAMIVERSE TV », puis rouvrez l’appli."
            }
            return
        }
        updating = true
        val s = repo.prefs.server; val c = repo.prefs.code
        status.text = "Téléchargement de la version ${r.versionName}…"
        thread {
            try {
                val apk = Updater.download(this, s, c, r) { pct -> runOnUiThread { status.text = "Téléchargement de la version ${r.versionName}… $pct %" } }
                runOnUiThread { status.text = "Confirmez avec « Installer »."; updating = false; Updater.install(this, apk) }
            } catch (e: Exception) {
                runOnUiThread { updating = false; status.text = "❌ Mise à jour impossible (${e.message ?: e.javaClass.simpleName}). Réessayez à la prochaine ouverture." }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        val r = waitingPermission ?: return
        if (Updater.canInstall(this)) { waitingPermission = null; update(r) } // retour des réglages : droit donné
    }

    override fun onDestroy() { pairing = 0; super.onDestroy() }

    /** Demande un couplage au Pi, affiche le QR code et attend qu'un parent confirme sur son téléphone. */
    private fun startQr() {
        val s = Prefs.normalizeServer(server.text.toString())
        server.setText(s)
        if (s.isEmpty()) { status.text = "Entrez l’adresse du Pi."; return }
        val run = pairing + 1; pairing = run
        qrText.text = "Connexion à $s…"
        thread {
            val p = runCatching { Pairing.start(s) }.getOrElse { e ->
                runOnUiThread { if (pairing == run) { qrImage.visibility = View.GONE; qrText.text = "❌ Le Pi ne répond pas à cette adresse (${e.javaClass.simpleName}). La box et le Pi sont-ils sur le même Wi-Fi ?" } }
                return@thread
            }
            val bmp = Pairing.bitmap(p.rows, 8)
            runOnUiThread {
                if (pairing != run) return@runOnUiThread
                qrImage.setImageBitmap(bmp); qrImage.visibility = View.VISIBLE
                qrText.text = "📱 Scannez ce QR code avec l’appareil photo du téléphone d’un parent, puis confirmez.\nOu, dans FAMIVERSE → 📺 Télé, tapez le code : ${p.code.toCharArray().joinToString(" ")}"
            }
            while (pairing == run) {
                Thread.sleep(2500)
                if (pairing != run) return@thread
                when (val r = Pairing.status(s, p.secret)) {
                    is PairStatus.Approved -> {
                        repo.forget(); repo.prefs.server = s; repo.prefs.code = r.token
                        runOnUiThread {
                            if (pairing != run) return@runOnUiThread
                            pairing = 0
                            qrImage.visibility = View.GONE
                            qrText.text = "✅ Reliée : « ${r.name} »."
                            code.setText(r.token)
                            pair() // vérifie tout de suite et affiche la famille
                        }
                        return@thread
                    }
                    PairStatus.Expired -> { runOnUiThread { if (pairing == run) startQr() }; return@thread } // 10 minutes passées : nouveau QR code
                    PairStatus.Pending, is PairStatus.Failed -> Unit // on attend (ou le Pi est momentanément injoignable)
                }
            }
        }
    }

    private fun pair() {
        val rawServer = server.text.toString()
        val s = Prefs.normalizeServer(rawServer)
        val c = Prefs.codeFromUrl(rawServer) ?: Prefs.normalizeCode(code.text.toString())
        server.setText(s); code.setText(c)
        if (s.isEmpty() || c.length < 8) { status.text = "Vérifiez l’adresse du Pi et le code (au moins 8 caractères)."; return }
        status.text = "Connexion à $s…"
        thread {
            val r = repo.fetchFeed(s, c)
            runOnUiThread {
                status.text = when (r) {
                    is FeedResult.Ok -> {
                        if (s != repo.prefs.server || c != repo.prefs.code) repo.forget()
                        repo.prefs.server = s; repo.prefs.code = c
                        "✅ Reliée à la famille « ${r.feed.familyName} » : ${r.feed.children.size} enfant(s), ${r.feed.photos.size} photo(s)."
                    }
                    FeedResult.BadCode -> "❌ Code refusé. Créez un nouveau code dans FAMIVERSE (Accueil → 📺 Télé)."
                    is FeedResult.Failed -> "❌ Le Pi ne répond pas à cette adresse (${r.reason}). La box et le Pi sont-ils sur le même Wi-Fi ?"
                }
            }
        }
    }

    private fun openDreamSettings() {
        for (action in listOf(Settings.ACTION_DREAM_SETTINGS, Settings.ACTION_DISPLAY_SETTINGS, Settings.ACTION_SETTINGS)) {
            try { startActivity(Intent(action)); return } catch (_: ActivityNotFoundException) { }
        }
    }
}
