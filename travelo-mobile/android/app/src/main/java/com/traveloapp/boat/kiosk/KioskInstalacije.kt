package com.traveloapp.boat.kiosk

import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.pm.PackageInstaller
import android.os.Handler
import android.os.Looper
import android.os.UserManager
import android.util.Log
import java.lang.ref.WeakReference

// Nadogradnja TraveloAppa preko Sunmi storea u kiosk načinu.
//
// Sunmi (V308, Android 11) sruši sistemski proces kad se nadograđuje aplikacija
// koja je zaključana (lock task). Zato:
//  - ZABRANA: dok operater radi (izvan ekrana prijave), instaliranje aplikacija
//    je zabranjeno (DISALLOW_INSTALL_APPS) — store tada ne može nadograditi
//    usred prodaje. Na ekranu prijave zabrana se skida.
//  - OKIDAČ: Android javlja svaku instalacijsku sesiju na uređaju. Sunmi store
//    u sesiji ne navodi paket (appPackageName = null), a od početka sesije do
//    gašenja stare verzije prođe ~1 s — zato se zaključavanje skida čim store
//    (ili bilo tko drugi) krene instalirati nešto što bi moglo biti TraveloApp.
//    Ako je instalirano nešto drugo (npr. 7pay), zaključavanje se po završetku
//    sesije vraća; ako je TraveloApp, nova verzija se zaključa pri pokretanju.
object KioskInstalacije {
    private const val TAG = "KioskInstalacije"

    @Volatile
    var aktivnost: WeakReference<Activity>? = null

    private val nase = mutableSetOf<Int>()
    private val zapisane = mutableMapOf<Int, String>()
    private var pokrenuto = false

    private fun dpm(ctx: Context) =
        ctx.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager

    fun instalacijaZabranjena(ctx: Context): Boolean =
        (ctx.getSystemService(Context.USER_SERVICE) as UserManager).hasUserRestriction(UserManager.DISALLOW_INSTALL_APPS)

    /** Dopušta ili zabranjuje instaliranje aplikacija (samo vlasnik uređaja u kiosk načinu). */
    fun dopustiInstalaciju(ctx: Context, da: Boolean) {
        if (!KioskManager.jeVlasnikUredaja(ctx)) return
        val zabrani = !da && KioskManager.ukljuceno(ctx)
        if (zabrani == instalacijaZabranjena(ctx)) return
        val admin = KioskManager.admin(ctx)
        if (zabrani) dpm(ctx).addUserRestriction(admin, UserManager.DISALLOW_INSTALL_APPS)
        else dpm(ctx).clearUserRestriction(admin, UserManager.DISALLOW_INSTALL_APPS)
        Log.i(TAG, if (zabrani) "instaliranje zabranjeno (operater radi)" else "instaliranje dopušteno")
    }

    fun pokreniPracenje(ctx: Context) {
        if (pokrenuto) return
        pokrenuto = true
        val app = ctx.applicationContext
        val installer = app.packageManager.packageInstaller
        installer.registerSessionCallback(object : PackageInstaller.SessionCallback() {
            override fun onCreated(sessionId: Int) = provjeri(app, installer, sessionId, "nastala")
            override fun onBadgingChanged(sessionId: Int) {}
            override fun onActiveChanged(sessionId: Int, active: Boolean) =
                provjeri(app, installer, sessionId, if (active) "aktivna" else "neaktivna")
            override fun onProgressChanged(sessionId: Int, progress: Float) =
                provjeri(app, installer, sessionId, null)
            override fun onFinished(sessionId: Int, success: Boolean) {
                val nasa = nase.remove(sessionId)
                zapisane.remove(sessionId)
                Log.i(TAG, "sesija $sessionId završena, uspjeh=$success${if (nasa) " (otključano zbog nje)" else ""}")
                // Aplikacija još radi — instalirano je nešto drugo ili instalacija
                // nije uspjela — pa se zaključavanje vraća.
                if (nasa && nase.isEmpty()) {
                    KioskManager.privremenoOtkljucano = false
                    aktivnost?.get()?.let { KioskManager.primijeni(it) }
                }
            }
        }, Handler(Looper.getMainLooper()))
        Log.i(TAG, "praćenje instalacija pokrenuto")
    }

    private fun provjeri(ctx: Context, installer: PackageInstaller, id: Int, dogadaj: String?) {
        val info = try { installer.getSessionInfo(id) } catch (e: Exception) { null } ?: return
        val paket = info.appPackageName
        val opis = "paket=$paket instalater=${info.installerPackageName}"
        if (dogadaj != null || zapisane[id] != opis) {
            Log.i(TAG, "sesija $id ${dogadaj ?: "promjena"}: $opis")
            zapisane[id] = opis
        }
        if (id in nase) return
        // Poznat paket koji nije naš — nema razloga otključavati.
        if (paket != null && paket != ctx.packageName) return
        if (!KioskManager.ukljuceno(ctx)) return
        nase += id
        Log.i(TAG, "krenula je instalacija (paket=${paket ?: "nepoznat"}) — skidam zaključavanje")
        KioskManager.privremenoOtkljucano = true
        val a = aktivnost?.get()
        if (a != null && KioskManager.zakljucano(ctx)) {
            try { a.stopLockTask() } catch (e: Exception) { Log.w(TAG, "stopLockTask: ${e.message}") }
        }
    }
}
