package com.traveloapp.boat.kiosk

import android.app.Activity
import android.app.ActivityManager
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log

// Kiosk način: uređaj je zaključan na TraveloApp (Android lock task) i
// TraveloApp je početni zaslon, pa se nakon paljenja otvara ravno u nju.
//
// Radi samo kad je aplikacija vlasnik uređaja (postavlja se jednom preko adb-a);
// bez toga je sve ovdje bez učinka. Uključenost se pamti po uređaju, a
// "privremeno otključano" (servis) traje do ponovnog zaključavanja ili
// ponovnog pokretanja aplikacije.
object KioskManager {
    private const val TAG = "Kiosk"
    private const val PREFS = "kiosk"
    private const val KLJUC_UKLJUCENO = "enabled"

    // Aplikacije koje se smiju otvoriti iz zaključane TraveloApp: 7pay SoftPOS
    // (testna i aplikacije banaka) — isti popis kao <queries> u manifestu i
    // SOFTPOS_PROVIDERS u softposProvider.js.
    private val SOFTPOS_PAKETI = listOf(
        "com.sevenpay.tnp_test",
        "com.sevenpay.tnp_prod",
        "com.sevenpay.ecc.tnp",
        "com.sevenpay.nexi.tnp",
        "com.sevenpay.nexice.tnp",
        "com.sevenpay.otp.tnp",
    )

    @Volatile
    var privremenoOtkljucano = false

    // Sunmi store — za instalaciju SoftPOS aplikacije iz zaključane TraveloApp.
    const val SUNMI_STORE = "woyou.market"

    /** Pusti Sunmi store u kiosk dok se ne vratimo (onResume → primijeni vraća popis). */
    fun pustiStore(ctx: Context) {
        if (!jeVlasnikUredaja(ctx) || !ukljuceno(ctx)) return
        dpm(ctx).setLockTaskPackages(admin(ctx), (listOf(ctx.packageName) + SOFTPOS_PAKETI + SUNMI_STORE).toTypedArray())
    }

    fun admin(ctx: Context) = ComponentName(ctx, KioskAdminReceiver::class.java)

    private fun dpm(ctx: Context) =
        ctx.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager

    fun jeVlasnikUredaja(ctx: Context): Boolean =
        dpm(ctx).isDeviceOwnerApp(ctx.packageName)

    fun ukljuceno(ctx: Context): Boolean =
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KLJUC_UKLJUCENO, false)

    fun spremiUkljuceno(ctx: Context, da: Boolean) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KLJUC_UKLJUCENO, da).apply()
    }

    fun zakljucano(ctx: Context): Boolean {
        val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        return am.lockTaskModeState != ActivityManager.LOCK_TASK_MODE_NONE
    }

    // Postavke uređaja: dopuštene aplikacije, značajke zaključanog načina i
    // TraveloApp kao početni zaslon. Poziva se pri svakom primjeni jer je jeftino,
    // a popis se tako drži u skladu s kodom nakon nadogradnje aplikacije.
    private fun postaviPolitike(ctx: Context, kiosk: Boolean) {
        val dpm = dpm(ctx)
        val admin = admin(ctx)
        if (kiosk) {
            dpm.setLockTaskPackages(admin, (listOf(ctx.packageName) + SOFTPOS_PAKETI).toTypedArray())
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                // Sat, baterija i wifi (SYSTEM_INFO) i izbornik tipke za
                // uključivanje (gašenje, ponovno pokretanje); obavijesti,
                // početna i nedavne ne. Gornju traku MainActivity tada
                // izričito prikazuje, inače bi se iscrtala preko zaglavlja.
                dpm.setLockTaskFeatures(
                    admin,
                    DevicePolicyManager.LOCK_TASK_FEATURE_SYSTEM_INFO or
                        DevicePolicyManager.LOCK_TASK_FEATURE_GLOBAL_ACTIONS,
                )
            }
            val home = IntentFilter(Intent.ACTION_MAIN).apply {
                addCategory(Intent.CATEGORY_HOME)
                addCategory(Intent.CATEGORY_DEFAULT)
            }
            dpm.addPersistentPreferredActivity(admin, home, ComponentName(ctx, "${ctx.packageName}.KioskHome"))
            postaviPocetniZaslon(ctx, true)
        } else {
            dpm.clearPackagePersistentPreferredActivities(admin, ctx.packageName)
            postaviPocetniZaslon(ctx, false)
        }
    }

    // activity-alias s kategorijom HOME je ugašen dok kiosk nije uključen — inače
    // bi Android na svakom uređaju pitao koji je početni zaslon.
    private fun postaviPocetniZaslon(ctx: Context, da: Boolean) {
        ctx.packageManager.setComponentEnabledSetting(
            ComponentName(ctx, "${ctx.packageName}.KioskHome"),
            if (da) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
            PackageManager.DONT_KILL_APP,
        )
    }

    /** Dovodi uređaj u stanje koje odgovara postavci; poziva se iz onResume. */
    fun primijeni(activity: Activity) {
        if (!jeVlasnikUredaja(activity)) return
        try {
            val kiosk = ukljuceno(activity)
            postaviPolitike(activity, kiosk)
            val treba = kiosk && !privremenoOtkljucano
            val jest = zakljucano(activity)
            if (treba && !jest) activity.startLockTask()
            if (!treba && jest) activity.stopLockTask()
        } catch (e: Exception) {
            Log.w(TAG, "primjena kiosk načina nije uspjela: ${e.message}")
        }
    }

    /** Uklanja ulogu vlasnika uređaja (prije zamjene ili vraćanja uređaja). */
    // Redoslijed je bitan: aplikacija je često otvorena kao početni zaslon
    // (KioskHome), a gašenje tog ulaza zatvori zaslon — zato se uloga vlasnika
    // uklanja prije toga, a početni zaslon gasi zadnji. Koraci su odvojeni da
    // greška jednoga ne zaustavi ostale.
    fun ukloniVlasnika(activity: Activity) {
        spremiUkljuceno(activity, false)
        privremenoOtkljucano = false
        if (!jeVlasnikUredaja(activity)) return
        val dpm = dpm(activity)
        val admin = admin(activity)
        fun korak(naziv: String, radnja: () -> Unit) =
            try { radnja() } catch (e: Exception) { Log.w(TAG, "$naziv: ${e.message}") }
        korak("stopLockTask") { if (zakljucano(activity)) activity.stopLockTask() }
        korak("zabranaInstalacije") { dpm.clearUserRestriction(admin, android.os.UserManager.DISALLOW_INSTALL_APPS) }
        korak("lockTaskPackages") { dpm.setLockTaskPackages(admin, arrayOf()) }
        korak("preferredHome") { dpm.clearPackagePersistentPreferredActivities(admin, activity.packageName) }
        @Suppress("DEPRECATION")
        dpm.clearDeviceOwnerApp(activity.packageName)
        Log.i(TAG, "uloga vlasnika uređaja uklonjena")
        korak("pocetniZaslon") { postaviPocetniZaslon(activity, false) }
    }
}
