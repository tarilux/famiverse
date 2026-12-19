package com.famiverse.mobile

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.app.DownloadManager
import android.content.Intent
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.net.http.SslCertificate
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.ComposeView
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import kotlin.concurrent.thread

/**
 * Appli mobile FAMIVERSE (décisions de Papa du 18 déc. 2026) : d'abord le Wi-Fi de la maison ; si le Pi ne répond pas par
 * là, Tailscale ; sinon un avertissement qui dit pourquoi (Tailscale absent, éteint, autre VPN, maison injoignable).
 * Elle réessaie toute seule dès que le réseau change, et passe d'une adresse à l'autre en sortant ou en rentrant.
 */
class MainActivity : ComponentActivity() {
    private val server = BuildConfig.SERVER
    private val local = BuildConfig.LOCAL
    private val home = Home(BuildConfig.HOME_CA)
    private val ours get() = listOf(local, server)
    /** Adresse utilisée en ce moment (Wi-Fi de la maison ou Tailscale). */
    private var base = server
    private var status by mutableStateOf(Status.CHECKING)
    private lateinit var root: FrameLayout
    private lateinit var overlay: ComposeView
    private var web: WebView? = null
    private var webFailed = false
    private var checking: Job? = null
    private var resumed = false
    private var updateAsked = false
    private var updating = false
    private var waitingPermission: AppRelease? = null
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private val handler = Handler(Looper.getMainLooper())
    private val autoRetry = Runnable { check() }
    /** Page à ouvrir après avoir touché une notification (ex. « /valider »). */
    private var pendingPath: String? = null
    private val askNotif = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    private val pickFile = registerForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
        fileCallback?.onReceiveValue(uris.toTypedArray()); fileCallback = null
    }

    /** Tailscale allumé ou éteint, Wi-Fi ou 4G : Android prévient, on vérifie de nouveau. */
    private val network = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(n: Network) { handler.post { soon() } }
        override fun onLost(n: Network) { handler.post { soon() } }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        root = FrameLayout(this).apply { setBackgroundColor(Color.rgb(0x12, 0x0C, 0x33)) }
        overlay = ComposeView(this).apply { setContent { StatusScreen(status, ::action, { check() }) } }
        root.addView(overlay, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        setContentView(root)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val w = web
                if (status == Status.OK && w != null && w.canGoBack()) w.goBack() else moveTaskToBack(true)
            }
        })
        runCatching { getSystemService(ConnectivityManager::class.java)?.registerDefaultNetworkCallback(network) }
        pendingPath = pathOf(intent)
        Notifier.channels(this)
        Notifier.schedule(this)
        check()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val p = pathOf(intent) ?: return
        val w = web
        if (w != null && status == Status.OK) w.loadUrl(base + p) else pendingPath = p
    }

    private fun pathOf(i: Intent?): String? = i?.getStringExtra(Notifier.EXTRA_PATH)?.takeIf { it.startsWith("/") && !it.startsWith("//") }

    /** Android 13+ : demande une fois l'accord pour les notifications, quand quelqu'un est connecté. */
    private fun askNotificationsOnce() {
        if (Build.VERSION.SDK_INT < 33 || Notifier.allowed(this)) return
        val prefs = getSharedPreferences("notifications", MODE_PRIVATE)
        if (prefs.getBoolean("asked", false)) return
        prefs.edit().putBoolean("asked", true).apply()
        askNotif.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

    // ------------------------------------------------------------ Vérification de Tailscale
    private fun soon() { handler.removeCallbacks(autoRetry); handler.postDelayed(autoRetry, 800) }

    private fun check() {
        handler.removeCallbacks(autoRetry)
        if (checking?.isActive == true) return
        if (web == null) show(Status.CHECKING) // premier démarrage ; ensuite FAMIVERSE reste affiché pendant la vérification
        checking = lifecycleScope.launch {
            val r = withContext(Dispatchers.IO) { Probe(applicationContext, server, local, home).run() }
            show(r.status)
            if (r.base != null) openFamiverse(r.base)
            else if (resumed) handler.postDelayed(autoRetry, 8_000)
        }
    }

    private fun show(s: Status) {
        status = s
        overlay.visibility = if (s == Status.OK) View.GONE else View.VISIBLE
        web?.visibility = if (s == Status.OK) View.VISIBLE else View.INVISIBLE
    }

    /** Bouton principal de l'avertissement : installer Tailscale (Play Store) ou ouvrir Tailscale pour l'allumer. */
    private fun action() {
        val open = if (status == Status.NOT_INSTALLED) null else packageManager.getLaunchIntentForPackage(Check.TAILSCALE)
        val store = Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=${Check.TAILSCALE}"))
        val web = Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=${Check.TAILSCALE}"))
        for (i in listOfNotNull(open, store, web)) if (runCatching { startActivity(i) }.isSuccess) return
    }

    // ------------------------------------------------------------ FAMIVERSE
    private fun openFamiverse(to: String) {
        val w = web
        val p = pendingPath
        if (p != null) pendingPath = null
        if (w == null) {
            base = to
            newWebView().also { web = it; root.addView(it, 0, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT)) }.loadUrl(to + (p ?: ""))
        } else if (to != base) {
            // On sort de la maison ou on y rentre : même page, autre adresse.
            val path = runCatching { Uri.parse(w.url).let { (it.encodedPath ?: "/") + (it.encodedQuery?.let { q -> "?$q" } ?: "") } }.getOrDefault("/")
            base = to; webFailed = false
            w.loadUrl(to + path)
        } else if (p != null) { webFailed = false; w.loadUrl(to + p) }
        else if (webFailed) { webFailed = false; w.reload() }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun newWebView() = WebView(this).apply {
        setBackgroundColor(Color.rgb(0x12, 0x0C, 0x33))
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        // La page « 📱 Appli Android » reconnaît l'appli à cette mention.
        settings.userAgentString = settings.userAgentString + " FamiverseMobile/" + BuildConfig.VERSION_NAME
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
        webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url.toString()
                if (Address.isOurs(ours, url)) return false
                if (url.startsWith("http://") || url.startsWith("https://") || url.startsWith("tel:") || url.startsWith("mailto:"))
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, request.url)) }
                return true
            }
            /** Wi-Fi de la maison : seul le certificat du Pi (signé par la maison) est accepté ; tout autre est refusé. */
            override fun onReceivedSslError(view: WebView, h: SslErrorHandler, error: SslError) {
                val host = runCatching { Uri.parse(local).host }.getOrNull()
                val cert = x509(error.certificate)
                if (host != null && Uri.parse(error.url).host == host && cert != null && home.trusts(cert, host)) h.proceed() else h.cancel()
            }
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) { webFailed = true; check() } // Tailscale coupé, réseau perdu… : on dit pourquoi
            }
            override fun onPageFinished(view: WebView, url: String) {
                if (!webFailed) checkUpdate()
            }
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                root.removeView(view); view.destroy(); if (web === view) web = null
                handler.post { check() }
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
        // Documents de FAMIVERSE : téléchargés avec la session de la personne connectée, dans « Téléchargements ».
        setDownloadListener { url, _, disposition, mime, _ ->
            if (!Address.isOurs(ours, url)) return@setDownloadListener
            val name = URLUtil.guessFileName(url, disposition, mime)
            if (Address.isOurs(local, url)) { downloadAtHome(url, name, mime); return@setDownloadListener }
            val ok = runCatching {
                val r = DownloadManager.Request(Uri.parse(url))
                    .addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url) ?: "")
                    .setMimeType(mime)
                    .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
                getSystemService(DownloadManager::class.java).enqueue(r)
            }.isSuccess
            if (ok) toast(getString(R.string.download_started))
        }
    }

    /**
     * Par le Wi-Fi de la maison, le gestionnaire de téléchargements d'Android ne connaît pas le certificat de la maison :
     * l'appli télécharge elle-même le document puis l'ouvre (Partager / Enregistrer depuis l'appli qui l'affiche).
     */
    private fun downloadAtHome(url: String, name: String, mime: String?) {
        toast(getString(R.string.download_started_home))
        val cookie = CookieManager.getInstance().getCookie(url).orEmpty()
        thread {
            val f = runCatching {
                val dir = java.io.File(cacheDir, "documents").apply { mkdirs(); listFiles()?.forEach { it.delete() } }
                val out = java.io.File(dir, name.replace('/', '_'))
                val c = java.net.URL(url).openConnection() as javax.net.ssl.HttpsURLConnection
                home.sockets?.let { c.sslSocketFactory = it }
                c.setRequestProperty("Cookie", cookie); c.connectTimeout = 10_000; c.readTimeout = 30_000
                try { check(c.responseCode == 200); c.inputStream.use { i -> out.outputStream().use { o -> i.copyTo(o) } } } finally { c.disconnect() }
                out
            }.getOrNull()
            runOnUiThread {
                if (f == null) { toast(getString(R.string.download_failed)); return@runOnUiThread }
                val uri = androidx.core.content.FileProvider.getUriForFile(this, "$packageName.files", f)
                val open = Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime ?: "application/octet-stream").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                if (runCatching { startActivity(Intent.createChooser(open, name)) }.isFailure) toast(getString(R.string.download_failed))
            }
        }
    }

    // ------------------------------------------------------------ Mises à jour depuis le Pi
    /** Une fois par ouverture, quand quelqu'un est connecté. « Plus tard » : reproposée à la prochaine ouverture. */
    private fun checkUpdate() {
        val at = base
        val cookie = CookieManager.getInstance().getCookie(at).orEmpty()
        if (updateAsked || updating || cookie.isEmpty()) return
        updateAsked = true
        askNotificationsOnce()
        thread {
            val r = Updater.check(this, at, cookie, sockets(at)) ?: return@thread
            runOnUiThread {
                if (isFinishing || updating) return@runOnUiThread
                val mine = runCatching { Updater.installed(this).second }.getOrDefault("?")
                AlertDialog.Builder(this).setTitle("⬆️ " + getString(R.string.update_title))
                    .setMessage(getString(R.string.update_text, r.versionName, mine) + (if (r.notes.isNotBlank()) "\n\n${r.notes}" else "") + "\n\n" + getString(R.string.update_confirm))
                    .setPositiveButton(R.string.update_now) { _, _ -> update(r) }
                    .setNegativeButton(R.string.later, null).show()
            }
        }
    }

    private fun update(r: AppRelease) {
        if (!Updater.canInstall(this)) {
            waitingPermission = r
            toast(getString(R.string.update_permission))
            Updater.askInstallPermission(this)
            return
        }
        updating = true
        toast(getString(R.string.update_downloading, r.versionName))
        val at = base
        val cookie = CookieManager.getInstance().getCookie(at).orEmpty()
        thread {
            try {
                val apk = Updater.download(this, at, cookie, r, sockets(at)) { }
                runOnUiThread { updating = false; Updater.install(this, apk) }
            } catch (e: Exception) {
                runOnUiThread { updating = false; toast(getString(R.string.update_failed)) }
            }
        }
    }

    // ------------------------------------------------------------ Cycle de vie
    override fun onResume() {
        super.onResume()
        resumed = true
        web?.onResume()
        check() // retour depuis Tailscale : FAMIVERSE s'ouvre tout seul
        val r = waitingPermission ?: return
        waitingPermission = null
        if (Updater.canInstall(this)) update(r) // retour des réglages : droit donné
    }

    override fun onPause() {
        resumed = false
        handler.removeCallbacks(autoRetry)
        web?.onPause()
        CookieManager.getInstance().flush() // la connexion (code PIN) reste gardée
        super.onPause()
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        runCatching { getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(network) }
        web?.destroy(); web = null
        super.onDestroy()
    }

    private fun sockets(at: String) = if (at == local) home.sockets else null

    /** Certificat présenté par le Pi (Android 10+ le donne directement ; avant, par l'état enregistré). */
    private fun x509(c: SslCertificate): X509Certificate? = runCatching {
        if (Build.VERSION.SDK_INT >= 29) c.x509Certificate
        else SslCertificate.saveState(c).getByteArray("x509-certificate")?.let {
            CertificateFactory.getInstance("X.509").generateCertificate(it.inputStream()) as X509Certificate
        }
    }.getOrNull()

    private fun toast(s: String) = Toast.makeText(this, s, Toast.LENGTH_LONG).show()
}
