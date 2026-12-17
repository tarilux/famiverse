package com.famiverse.tablet

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import kotlin.concurrent.thread

/**
 * Appli « coquille » de la tablette (décisions de Papa des 11 et 15 déc. 2026) : elle affiche la page /tablette du Pi, donc
 * un contenu toujours à jour, et ajoute ce qu'une page web ne peut pas faire : éclairage au minimum en veille, détection
 * d'approche par la caméra avant, écran gardé allumé, ouverture au démarrage, mises à jour depuis le Pi.
 * On peut la quitter librement pour utiliser d'autres applis.
 */
class MainActivity : ComponentActivity() {
    private lateinit var prefs: Prefs
    private lateinit var root: FrameLayout
    private lateinit var errorPanel: LinearLayout
    private lateinit var errorText: TextView
    private lateinit var camera: PresenceCamera
    private var web: WebView? = null
    private var mode = "board"
    private var failed = false
    private var updateAsked = false
    private var updating = false
    private var waitingPermission: AppRelease? = null
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private val handler = Handler(Looper.getMainLooper())
    private val retry = Runnable { openBoard() }

    private val pickFile = registerForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
        fileCallback?.onReceiveValue(uris.toTypedArray()); fileCallback = null
    }
    private val askCamera = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        prefs.camera = ok
        applyCamera()
        if (!ok) toast("Sans la caméra, touchez l’écran pour réveiller la tablette.")
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        camera = PresenceCamera(this) { web?.evaluateJavascript("window.famiversePresence && window.famiversePresence()", null) }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        errorPanel = buildErrorPanel()
        root.addView(errorPanel, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        setContentView(root)
        hideBars()
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val w = web
                if (mode == "session" && w != null && w.canGoBack()) w.goBack() else moveTaskToBack(true)
            }
        })
        openBoard()
    }

    // ------------------------------------------------------------ La page du Pi
    @SuppressLint("SetJavaScriptEnabled")
    private fun newWebView() = WebView(this).apply {
        setBackgroundColor(Color.BLACK)
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.textZoom = 100
        CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
        isLongClickable = false
        addJavascriptInterface(Bridge(), "FamiverseTablet")
        webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url.toString()
                if (Address.isOurs(prefs.server, url)) return false
                if (url.startsWith("http://") || url.startsWith("https://")) runCatching { startActivity(Intent(Intent.ACTION_VIEW, request.url)) }
                return true
            }
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) showError()
            }
            override fun onPageFinished(view: WebView, url: String) {
                if (!failed) { view.visibility = View.VISIBLE; errorPanel.visibility = View.GONE }
            }
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                // La page s'est arrêtée (mémoire) : on repart d'une page neuve, sur le tableau.
                root.removeView(view); view.destroy(); if (web === view) web = null
                handler.postDelayed(retry, 1_000)
                return true
            }
        }
        webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                fileCallback?.onReceiveValue(null); fileCallback = callback
                val type = params.acceptTypes.firstOrNull { it.contains("/") }?.let { if (it.startsWith("image/")) "image/*" else it } ?: "*/*"
                return runCatching { pickFile.launch(type) }.onFailure { fileCallback?.onReceiveValue(null); fileCallback = null }.isSuccess
            }
        }
        setDownloadListener { _, _, _, _, _ -> toast("Les téléchargements se font depuis un téléphone ou un ordinateur.") }
    }

    private fun openBoard() {
        handler.removeCallbacks(retry)
        failed = false
        val w = web ?: newWebView().also { web = it; root.addView(it, 0, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT)) }
        w.loadUrl(prefs.server + "/tablette")
    }

    private fun showError() {
        failed = true
        setScreenMode("board")
        web?.visibility = View.INVISIBLE
        errorText.text = "Le Raspberry Pi ne répond pas à l’adresse ${prefs.server}.\nLa tablette est-elle sur le Wi-Fi de la maison ?\n\nNouvel essai toutes les 10 secondes…"
        errorPanel.visibility = View.VISIBLE
        handler.removeCallbacks(retry)
        handler.postDelayed(retry, 10_000)
    }

    /** Ce que la page du Pi peut demander à la tablette. Seules les pages du Pi s'ouvrent dans cette appli. */
    private inner class Bridge {
        private val version = Updater.header(this@MainActivity)
        @JavascriptInterface fun app(): String = version
        @JavascriptInterface fun camera(): String = if (camera.active) "on" else "off"
        @JavascriptInterface fun setMode(m: String) { runOnUiThread { setScreenMode(m) } }
        @JavascriptInterface fun setCode(code: String) {
            runOnUiThread {
                prefs.code = code.filter { it.isLetterOrDigit() }.take(40)
                if (prefs.code.isNotEmpty()) { askCameraOnce(); if (!updateAsked) { updateAsked = true; checkUpdate(false) } }
            }
        }
        @JavascriptInterface fun update() { runOnUiThread { checkUpdate(true) } }
        @JavascriptInterface fun settings() { runOnUiThread { showSettings() } }
        @JavascriptInterface fun setWake(cm: Int) {
            val v = if (cm in listOf(0, 50, 70, 100, 200)) cm else MotionDetector.DEFAULT_CM
            runOnUiThread { if (prefs.wakeCm != v) prefs.wakeCm = v; camera.setDistance(v) }
        }
    }

    // ------------------------------------------------------------ Éclairage et caméra
    private fun setScreenMode(m: String) {
        if (m !in setOf("board", "photos", "sleep", "session")) return
        val changed = m != mode
        mode = m
        window.attributes = window.attributes.apply {
            screenBrightness = if (m == "sleep") 0.01f else WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
        }
        if (m == "board") web?.clearHistory() // le bouton Retour ne revient pas dans les pages de la personne précédente
        if (changed) camera.settle()
        applyCamera()
    }

    private fun hasCameraPermission() = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

    private fun applyCamera() {
        if (prefs.camera && prefs.code.isNotEmpty() && mode != "session" && hasCameraPermission()) camera.start() else camera.stop()
    }

    private fun askCameraOnce() {
        if (prefs.cameraAsked || hasCameraPermission()) { applyCamera(); return }
        prefs.cameraAsked = true
        AlertDialog.Builder(this).setTitle("📷 Réveil automatique")
            .setMessage("La caméra avant peut remarquer que quelqu’un approche et rallumer l’écran.\n\nLes images sont analysées sur la tablette seulement : aucune n’est gardée ni envoyée. La caméra s’arrête quand quelqu’un est connecté.")
            .setPositiveButton("Autoriser la caméra") { _, _ -> askCamera.launch(Manifest.permission.CAMERA) }
            .setNegativeButton("Non merci") { _, _ -> prefs.camera = false; applyCamera() }
            .show()
    }

    // ------------------------------------------------------------ Mises à jour depuis le Pi
    /** « Plus tard » : reproposée à la prochaine ouverture ; le bouton ⬆️ du tableau reste là entre-temps. */
    private fun checkUpdate(asked: Boolean) {
        val s = prefs.server; val c = prefs.code
        if (c.isEmpty() || updating) return
        thread {
            val r = Updater.check(this, s, c)
            runOnUiThread {
                if (isFinishing || updating) return@runOnUiThread
                if (r == null) { if (asked) toast("FAMIVERSE est à jour."); return@runOnUiThread }
                val mine = runCatching { Updater.installed(this).second }.getOrDefault("?")
                AlertDialog.Builder(this).setTitle("⬆️ Mise à jour disponible")
                    .setMessage("La version ${r.versionName} est prête (cette tablette a la version $mine)." + (if (r.notes.isNotBlank()) "\n\n${r.notes}" else "") +
                        "\n\nAndroid demandera ensuite de confirmer avec « Installer ». La tablette reste reliée.")
                    .setPositiveButton("Mettre à jour") { _, _ -> update(r) }
                    .setNegativeButton("Plus tard", null).show()
            }
        }
    }

    private fun update(r: AppRelease) {
        if (!Updater.canInstall(this)) {
            waitingPermission = r
            toast("Autorisez FAMIVERSE à installer des applications, puis revenez.")
            if (!Updater.askInstallPermission(this)) toast("Paramètres → Applications → Accès spécial → Installer des applis inconnues → FAMIVERSE.")
            return
        }
        updating = true
        toast("Téléchargement de la version ${r.versionName}…")
        val s = prefs.server; val c = prefs.code
        thread {
            try {
                val apk = Updater.download(this, s, c, r) { }
                runOnUiThread { updating = false; Updater.install(this, apk) }
            } catch (e: Exception) {
                runOnUiThread { updating = false; toast("Mise à jour impossible (${e.message ?: e.javaClass.simpleName}). Réessayez plus tard.") }
            }
        }
    }

    // ------------------------------------------------------------ Réglages (⚙️)
    private fun showSettings() {
        val boot = prefs.openAtBoot && Settings.canDrawOverlays(this)
        val items = arrayOf(
            "Adresse du Pi : ${prefs.server}",
            "Réveil par la caméra : " + if (prefs.camera && hasCameraPermission()) "oui" else "non",
            "Ouvrir au démarrage de la tablette : " + if (boot) "oui" else "non",
            "Chercher une mise à jour (version ${runCatching { Updater.installed(this).second }.getOrDefault("?")})",
        )
        AlertDialog.Builder(this).setTitle("Réglages de la tablette").setItems(items) { _, i ->
            when (i) {
                0 -> askAddress()
                1 -> if (prefs.camera && hasCameraPermission()) { prefs.camera = false; applyCamera(); toast("Caméra arrêtée.") }
                    else if (hasCameraPermission()) { prefs.camera = true; applyCamera(); toast("Réveil par la caméra activé.") }
                    else askCamera.launch(Manifest.permission.CAMERA)
                2 -> toggleBoot(boot)
                3 -> checkUpdate(true)
            }
        }.setNegativeButton("Fermer", null).show()
    }

    private fun toggleBoot(on: Boolean) {
        if (on) { prefs.openAtBoot = false; toast("FAMIVERSE ne s’ouvrira plus au démarrage."); return }
        prefs.openAtBoot = true
        if (Settings.canDrawOverlays(this)) { toast("FAMIVERSE s’ouvrira au démarrage."); return }
        AlertDialog.Builder(this).setTitle("Ouvrir au démarrage")
            .setMessage("Android demande d’autoriser FAMIVERSE à « s’afficher par-dessus les autres applis ».\n\nSur une tablette Xiaomi, activez aussi « Démarrage automatique » dans les informations de l’application.")
            .setPositiveButton("Ouvrir le réglage") { _, _ ->
                runCatching { startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName"))) }
            }
            .setNegativeButton("Annuler") { _, _ -> prefs.openAtBoot = false }.show()
    }

    private fun askAddress() {
        val field = EditText(this).apply { setText(prefs.server); inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI; setSingleLine() }
        AlertDialog.Builder(this).setTitle("Adresse du Pi").setView(field)
            .setPositiveButton("Enregistrer") { _, _ ->
                val s = Address.normalize(field.text.toString())
                if (s.isEmpty()) toast("Cette adresse n’est pas valable.") else { prefs.server = s; openBoard() }
            }.setNegativeButton("Annuler", null).show()
    }

    private fun buildErrorPanel(): LinearLayout {
        errorText = TextView(this).apply { textSize = 20f; setTextColor(Color.WHITE); gravity = Gravity.CENTER }
        val button = Button(this).apply { text = "Changer l’adresse"; setOnClickListener { askAddress() } }
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; visibility = View.GONE
            addView(errorText, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
            addView(button, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { topMargin = 40 })
        }
    }

    // ------------------------------------------------------------ Vie de l'appli
    private fun hideBars() {
        WindowCompat.setDecorFitsSystemWindows(window, true)
        WindowInsetsControllerCompat(window, root).apply {
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            hide(WindowInsetsCompat.Type.systemBars())
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideBars()
    }

    override fun onResume() {
        super.onResume()
        web?.onResume()
        applyCamera()
        val r = waitingPermission ?: return
        waitingPermission = null
        if (Updater.canInstall(this)) update(r) // retour des réglages : droit donné
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        camera.close()
        web?.destroy(); web = null
        super.onDestroy()
    }

    private fun toast(s: String) = Toast.makeText(this, s, Toast.LENGTH_LONG).show()
}
