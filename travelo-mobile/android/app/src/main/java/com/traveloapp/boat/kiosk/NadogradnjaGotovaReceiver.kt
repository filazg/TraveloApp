package com.traveloapp.boat.kiosk

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import com.traveloapp.boat.MainActivity

// Nakon nadogradnje (vlastiti feed ili Sunmi store) Android ugasi staru verziju
// i NE pokreće novu. MY_PACKAGE_REPLACED stiže samo nama (bez dozvola):
//  - vlasnik uređaja (kiosk) smije pokrenuti aktivnost iz pozadine → otvori se sama;
//  - inače Android blokira pokretanje iz pozadine (od Androida 10), pa se
//    prikaže obavijest „TraveloApp je nadograđen — dodirnite za nastavak"
//    (iskoči na vrhu ekrana; dodir otvara aplikaciju). Obavijest se uklanja
//    čim se aplikacija otvori (MainActivity.onResume → ukloniObavijest).
class NadogradnjaGotovaReceiver : BroadcastReceiver() {
    companion object {
        private const val KANAL = "nadogradnja"
        const val OBAVIJEST_ID = 7001

        fun ukloniObavijest(ctx: Context) {
            try {
                (ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(OBAVIJEST_ID)
            } catch (_: Exception) { }
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val otvori = Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        if (KioskManager.jeVlasnikUredaja(context)) {
            Log.i("AppUpdate", "aplikacija nadograđena — pokrećem novu verziju")
            try {
                context.startActivity(otvori)
                return
            } catch (e: Exception) {
                Log.w("AppUpdate", "pokretanje nakon nadogradnje: ${e.message}")
            }
        }
        obavijest(context, otvori)
    }

    private fun obavijest(ctx: Context, otvori: Intent) {
        try {
            val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                nm.createNotificationChannel(
                    NotificationChannel(KANAL, "Nadogradnja aplikacije", NotificationManager.IMPORTANCE_HIGH)
                )
            }
            val pi = PendingIntent.getActivity(
                ctx, 0, otvori,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val ikona = ctx.applicationInfo.icon
            @Suppress("DEPRECATION")
            val b = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                android.app.Notification.Builder(ctx, KANAL) else android.app.Notification.Builder(ctx)
            val n = b.setSmallIcon(ikona)
                .setContentTitle("TraveloApp je nadograđen")
                .setContentText("Dodirnite za nastavak rada.")
                .setContentIntent(pi)
                // Iskoči preko ekrana (i kad je zaslon zaključan).
                .setFullScreenIntent(pi, true)
                .setAutoCancel(true)
                .setCategory(android.app.Notification.CATEGORY_STATUS)
                .build()
            nm.notify(OBAVIJEST_ID, n)
            Log.i("AppUpdate", "aplikacija nadograđena — obavijest za otvaranje")
        } catch (e: Exception) {
            Log.w("AppUpdate", "obavijest nakon nadogradnje: ${e.message}")
        }
    }
}
