package com.famiverse.mobile

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.cos
import kotlin.math.sin

private val Night = Color(0xFF120C33)
private val Violet = Color(0xFF2A1B6B)
private val Teal = Color(0xFF5EEAD4)
private val Amber = Color(0xFFFFB020)
private val Gold = Color(0xFFFFCE21)

/** Écran affiché tant que FAMIVERSE n'est pas joignable par Tailscale (couleurs de l'appli : nuit, violet, turquoise, or). */
@Composable
fun StatusScreen(status: Status, onAction: () -> Unit, onRetry: () -> Unit) {
    val (title, text, action) = when (status) {
        Status.NOT_INSTALLED -> Triple(R.string.not_installed_title, R.string.not_installed_text, R.string.not_installed_button)
        Status.OFF -> Triple(R.string.off_title, R.string.off_text, R.string.open_tailscale)
        Status.OTHER_VPN -> Triple(R.string.other_vpn_title, R.string.other_vpn_text, R.string.open_tailscale)
        Status.HOME_UNREACHABLE -> Triple(R.string.unreachable_title, R.string.unreachable_text, R.string.open_tailscale)
        Status.CHECKING, Status.OK -> Triple(R.string.checking, null, null)
    }
    val warn = status != Status.CHECKING && status != Status.OK
    Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Night, Violet))).padding(28.dp), contentAlignment = Alignment.Center) {
        Column(Modifier.widthIn(max = 480.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(18.dp)) {
            Star(if (warn) Amber else Teal)
            BasicText(stringResource(title), style = TextStyle(color = Color.White, fontSize = 26.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center))
            text?.let { BasicText(stringResource(it), style = TextStyle(color = Color(0xFFDCD6F7), fontSize = 18.sp, lineHeight = 26.sp, textAlign = TextAlign.Center)) }
            if (warn) {
                // « La maison ne répond pas » : réessayer d'abord ; sinon le bouton qui règle le problème.
                val retryFirst = status == Status.HOME_UNREACHABLE
                Column(Modifier.fillMaxWidth().padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (retryFirst) { Button(stringResource(R.string.retry), true, onRetry); action?.let { Button(stringResource(it), false, onAction) } }
                    else { action?.let { Button(stringResource(it), true, onAction) }; Button(stringResource(R.string.retry), false, onRetry) }
                }
                BasicText(stringResource(R.string.auto_retry), style = TextStyle(color = Color(0xFF9F96CF), fontSize = 14.sp, textAlign = TextAlign.Center))
            }
        }
    }
}

@Composable
private fun Button(label: String, primary: Boolean, onClick: () -> Unit) {
    val shape = RoundedCornerShape(18.dp)
    Box(
        Modifier.fillMaxWidth().height(58.dp).clip(shape)
            .then(if (primary) Modifier.background(Gold) else Modifier.border(2.dp, Teal, shape))
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        BasicText(label, style = TextStyle(color = if (primary) Night else Teal, fontSize = 19.sp, fontWeight = FontWeight.Bold))
    }
}

/** L'étoile de FAMIVERSE (même dessin que l'icône). */
@Composable
private fun Star(color: Color) {
    Canvas(Modifier.size(96.dp)) {
        val c = Offset(size.width / 2, size.height / 2); val r = size.minDimension / 2
        val p = Path()
        for (i in 0 until 10) {
            val a = Math.PI / 5 * i - Math.PI / 2
            val rr = if (i % 2 == 0) r else r * 0.45f
            val x = c.x + (rr * cos(a)).toFloat(); val y = c.y + (rr * sin(a)).toFloat()
            if (i == 0) p.moveTo(x, y) else p.lineTo(x, y)
        }
        p.close()
        drawPath(p, color)
    }
}
