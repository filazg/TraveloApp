package com.traveloapp.boat.kiosk

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import com.traveloapp.boat.MainActivity

// Nakon nadogradnje (vlastiti feed ili Sunmi store) Android ugasi staru verziju
// i NE pokreće novu — uređaj bi ostao bez aplikacije dok je netko ručno ne
// otvori. MY_PACKAGE_REPLACED stiže samo nama (bez dozvola) i tada se aplikacija
// sama otvori. Vlasnik uređaja smije pokrenuti aktivnost iz pozadine; u kiosk
// načinu je ionako početni zaslon.
class NadogradnjaGotovaReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        Log.i("AppUpdate", "aplikacija nadograđena — pokrećem novu verziju")
        try {
            context.startActivity(
                Intent(context, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            )
        } catch (e: Exception) {
            Log.w("AppUpdate", "pokretanje nakon nadogradnje: ${e.message}")
        }
    }
}
