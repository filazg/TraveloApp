package com.traveloapp.boat.kiosk

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager

// Kiosk način iz servisnog izbornika. Sve radnje idu na UI dretvi jer
// startLockTask/stopLockTask traže aktivnost u prvom planu.
class KioskModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {

    override fun getName() = "Kiosk"

    private fun stanje() = Arguments.createMap().apply {
        putBoolean("vlasnikUredaja", KioskManager.jeVlasnikUredaja(ctx))
        putBoolean("ukljuceno", KioskManager.ukljuceno(ctx))
        putBoolean("zakljucano", KioskManager.zakljucano(ctx))
        putBoolean("privremenoOtkljucano", KioskManager.privremenoOtkljucano)
        putBoolean("instalacijaZabranjena", KioskInstalacije.instalacijaZabranjena(ctx))
    }

    // Radnja nad aktivnošću; nakon nje vraća novo stanje. Stanje zaključanosti
    // sustav mijenja asinkrono, pa se čita s malim odmakom.
    private fun naAktivnosti(promise: Promise, radnja: (android.app.Activity) -> Unit) {
        val activity = currentActivity
        if (activity == null) { promise.reject("NO_ACTIVITY", "Aplikacija nije u prvom planu"); return }
        activity.runOnUiThread {
            try {
                radnja(activity)
                activity.window.decorView.postDelayed({ promise.resolve(stanje()) }, 400)
            } catch (e: Exception) {
                promise.reject("KIOSK", e.message ?: e.toString())
            }
        }
    }

    @ReactMethod
    fun getStatus(promise: Promise) = promise.resolve(stanje())

    @ReactMethod
    fun setEnabled(da: Boolean, promise: Promise) = naAktivnosti(promise) { a ->
        if (!KioskManager.jeVlasnikUredaja(a)) throw IllegalStateException("Aplikacija nije vlasnik uređaja")
        KioskManager.spremiUkljuceno(a, da)
        KioskManager.privremenoOtkljucano = false
        KioskManager.primijeni(a)
    }

    @ReactMethod
    fun unlockTemporarily(promise: Promise) = naAktivnosti(promise) { a ->
        KioskManager.privremenoOtkljucano = true
        KioskManager.primijeni(a)
    }

    @ReactMethod
    fun relock(promise: Promise) = naAktivnosti(promise) { a ->
        KioskManager.privremenoOtkljucano = false
        KioskManager.primijeni(a)
    }

    // Ekran prijave dopušta nadogradnju (true), izlazak s njega je zabranjuje.
    @ReactMethod
    fun setInstallAllowed(da: Boolean, promise: Promise) {
        try {
            KioskInstalacije.dopustiInstalaciju(ctx, da)
            promise.resolve(stanje())
        } catch (e: Exception) {
            promise.reject("KIOSK", e.message ?: e.toString())
        }
    }

    // Nadogradnja iz Sunmi storea: store novu verziju sigurno provjerava pri
    // paljenju uređaja, pa se instaliranje dopusti i uređaj ponovno pokrene.
    @ReactMethod
    fun rebootForUpdate(promise: Promise) {
        try {
            if (!KioskManager.jeVlasnikUredaja(ctx)) throw IllegalStateException("Aplikacija nije vlasnik uređaja")
            KioskInstalacije.dopustiInstalaciju(ctx, true)
            android.util.Log.i("Kiosk", "ponovno pokretanje radi nadogradnje")
            val dpm = ctx.getSystemService(android.content.Context.DEVICE_POLICY_SERVICE) as android.app.admin.DevicePolicyManager
            dpm.reboot(KioskManager.admin(ctx))
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("KIOSK", e.message ?: e.toString())
        }
    }

    @ReactMethod
    fun removeDeviceOwner(promise: Promise) = naAktivnosti(promise) { a ->
        KioskManager.ukloniVlasnika(a)
    }
}

class KioskPackage : ReactPackage {
    override fun createNativeModules(ctx: ReactApplicationContext): List<NativeModule> = listOf(KioskModule(ctx), AppUpdateModule(ctx))
    override fun createViewManagers(ctx: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
