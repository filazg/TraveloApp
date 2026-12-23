package com.traveloapp.boat.kiosk

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import android.os.Build
import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

// Nadogradnja s vlastitog feeda (portal: Sistem → Verzije aplikacija).
//
// Preuzimanje APK-a je za sve uređaje isto. Instalacija:
//  - TIHA kad je TraveloApp vlasnik uređaja (kiosk priprema preko adb-a);
//  - POLUAUTOMATSKA inače: Android otvori svoj prozor „Instalirati?" i operater
//    potvrdi (aplikacija bez vlasnika uređaja ne smije instalirati bez pitanja).
//    Za to TraveloApp jednom po uređaju treba dopuštenje „Instaliranje
//    nepoznatih aplikacija" — canRequestInstall / openInstallSettings.
//
// Tijekom instalacije KioskInstalacije vidi sesiju za naš paket i skida
// zaključavanje (inače Sunmi sruši sistemski proces); stari proces se gasi, a
// nova verzija se pri pokretanju opet zaključa.
class AppUpdateModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {
    override fun getName() = "AppUpdate"

    private val TAG = "AppUpdate"
    private val AKCIJA = "com.traveloapp.boat.APP_UPDATE_STATUS"

    private fun javi(dogadaj: String, podaci: com.facebook.react.bridge.WritableMap) {
        try {
            ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit(dogadaj, podaci)
        } catch (_: Exception) { }
    }

    @ReactMethod
    fun canSilentInstall(promise: Promise) = promise.resolve(KioskManager.jeVlasnikUredaja(ctx))

    // Smije li aplikacija tražiti instalaciju (dopuštenje „nepoznate aplikacije").
    @ReactMethod
    fun canRequestInstall(promise: Promise) {
        val ok = KioskManager.jeVlasnikUredaja(ctx) ||
            Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
            ctx.packageManager.canRequestPackageInstalls()
        promise.resolve(ok)
    }

    // Instaliran li je paket (npr. SoftPOS aplikacija banke).
    @ReactMethod
    fun isInstalled(paket: String, promise: Promise) {
        try {
            ctx.packageManager.getPackageInfo(paket, 0)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    // Otvori Sunmi store na aplikaciji `paket` (ako store to podržava), inače
    // sam store, inače bilo koji „market". Vraća "aplikacija" | "store" | "market".
    // U kiosku store se na trenutak pusti — povratkom u TraveloApp popis
    // dopuštenih aplikacija se vraća (KioskManager.primijeni).
    @ReactMethod
    fun openStore(paket: String, promise: Promise) {
        KioskManager.pustiStore(ctx)
        val uri = android.net.Uri.parse("market://details?id=$paket")
        val pokusaji = listOf(
            "aplikacija" to Intent(Intent.ACTION_VIEW, uri).setPackage(KioskManager.SUNMI_STORE),
            "store" to ctx.packageManager.getLaunchIntentForPackage(KioskManager.SUNMI_STORE),
            "market" to Intent(Intent.ACTION_VIEW, uri),
        )
        for ((kako, i) in pokusaji) {
            if (i == null) continue
            try {
                ctx.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                Log.i(TAG, "store otvoren ($kako) za $paket")
                promise.resolve(kako)
                return
            } catch (e: Exception) {
                Log.w(TAG, "store ($kako): ${e.message}")
            }
        }
        promise.reject("STORE", "Sunmi store nije pronađen na uređaju.")
    }

    // Otvori postavku „Instaliranje nepoznatih aplikacija" za TraveloApp.
    @ReactMethod
    fun openInstallSettings(promise: Promise) {
        try {
            val i = Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                android.net.Uri.parse("package:${ctx.packageName}"))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            ctx.startActivity(i)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("SETTINGS", e.message ?: e.toString())
        }
    }

    // Preuzme APK u cache i provjeri sha256 (ako je zadan). Vraća putanju.
    // Napredak: događaj "AppUpdateProgress" { percent }.
    @ReactMethod
    fun download(url: String, sha256: String?, fileName: String, promise: Promise) {
        Thread {
            try {
                val dir = File(ctx.cacheDir, "updates").apply { mkdirs() }
                // Stari preuzeti APK-ovi samo zauzimaju mjesto.
                dir.listFiles()?.forEach { if (it.name != fileName) it.delete() }
                val cilj = File(dir, File(fileName).name)
                val tmp = File(dir, cilj.name + ".part")
                val veza = (URL(url).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 20000
                    readTimeout = 60000
                }
                if (veza.responseCode != 200) throw IllegalStateException("Poslužitelj je vratio ${veza.responseCode}")
                val ukupno = veza.contentLengthLong
                val md = MessageDigest.getInstance("SHA-256")
                var procitano = 0L
                var zadnji = -1
                veza.inputStream.use { ulaz ->
                    tmp.outputStream().use { izlaz ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            val n = ulaz.read(buf)
                            if (n < 0) break
                            izlaz.write(buf, 0, n)
                            md.update(buf, 0, n)
                            procitano += n
                            if (ukupno > 0) {
                                val p = (procitano * 100 / ukupno).toInt()
                                if (p != zadnji) {
                                    zadnji = p
                                    javi("AppUpdateProgress", Arguments.createMap().apply { putInt("percent", p) })
                                }
                            }
                        }
                    }
                }
                val hash = md.digest().joinToString("") { "%02x".format(it) }
                if (!sha256.isNullOrBlank() && !hash.equals(sha256, ignoreCase = true)) {
                    tmp.delete()
                    throw IllegalStateException("Preuzeta datoteka nije ispravna (kontrolni zbroj).")
                }
                if (cilj.exists()) cilj.delete()
                tmp.renameTo(cilj)
                Log.i(TAG, "preuzeto ${cilj.name} (${cilj.length()} B)")
                promise.resolve(cilj.absolutePath)
            } catch (e: Exception) {
                Log.w(TAG, "preuzimanje: ${e.message}")
                promise.reject("DOWNLOAD", e.message ?: e.toString())
            }
        }.start()
    }

    // Tiha instalacija preuzetog APK-a (samo vlasnik uređaja). Uspjeh znači da
    // će se aplikacija ugasiti i pokrenuti nova verzija; neuspjeh stiže kao
    // događaj "AppUpdateStatus" { ok:false, message }.
    @ReactMethod
    fun install(path: String, promise: Promise) {
        try {
            val vlasnik = KioskManager.jeVlasnikUredaja(ctx)
            if (!vlasnik && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ctx.packageManager.canRequestPackageInstalls()) {
                throw IllegalStateException("Za nadogradnju dopustite TraveloAppu instaliranje aplikacija (Postavke → Instaliranje nepoznatih aplikacija).")
            }
            val apk = File(path)
            if (!apk.exists()) throw IllegalStateException("APK nije preuzet.")
            // Zabrana instaliranja (dok operater radi) vrijedi i za nas.
            KioskInstalacije.dopustiInstalaciju(ctx, true)

            val installer = ctx.packageManager.packageInstaller
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
                setAppPackageName(ctx.packageName)
                setSize(apk.length())
            }
            val id = installer.createSession(params)
            installer.openSession(id).use { sesija ->
                apk.inputStream().use { ulaz ->
                    sesija.openWrite("app.apk", 0, apk.length()).use { izlaz ->
                        ulaz.copyTo(izlaz)
                        sesija.fsync(izlaz)
                    }
                }
                prijaviPrijemnik()
                val intent = Intent(AKCIJA).setPackage(ctx.packageName)
                val zastavice = PendingIntent.FLAG_UPDATE_CURRENT or
                    (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0)
                val pi = PendingIntent.getBroadcast(ctx, id, intent, zastavice)
                Log.i(TAG, "instalacija sesija $id")
                sesija.commit(pi.intentSender)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            Log.w(TAG, "instalacija: ${e.message}")
            promise.reject("INSTALL", e.message ?: e.toString())
        }
    }

    private var prijemnik: BroadcastReceiver? = null

    private fun prijaviPrijemnik() {
        if (prijemnik != null) return
        val r = object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) {
                val status = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
                val poruka = i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)
                Log.i(TAG, "status instalacije $status $poruka")
                if (status == PackageInstaller.STATUS_SUCCESS) return
                // Bez vlasnika uređaja Android traži potvrdu — otvori njegov
                // prozor „Instalirati?"; ishod (uspjeh / odustajanje) stiže
                // ovdje još jednom.
                if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                    @Suppress("DEPRECATION")
                    val potvrda = i.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
                    if (potvrda != null) {
                        try {
                            c.startActivity(potvrda.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                            javi("AppUpdateStatus", Arguments.createMap().apply {
                                putBoolean("ok", true)
                                putBoolean("cekaPotvrdu", true)
                            })
                            return
                        } catch (e: Exception) {
                            Log.w(TAG, "prozor za potvrdu: ${e.message}")
                        }
                    }
                }
                val odustao = status == PackageInstaller.STATUS_FAILURE_ABORTED
                // Instalacija nije prošla ili ju je operater otkazao.
                javi("AppUpdateStatus", Arguments.createMap().apply {
                    putBoolean("ok", false)
                    putInt("status", status)
                    putString("message", if (odustao) "Instalacija je otkazana." else (poruka ?: "Instalacija nije uspjela (status $status)."))
                })
                // Instalacija nije prošla — zaključavanje se vraća (prodaja
                // ionako ostaje na staroj verziji).
                KioskManager.privremenoOtkljucano = false
                KioskInstalacije.aktivnost?.get()?.let { KioskManager.primijeni(it) }
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ctx.registerReceiver(r, IntentFilter(AKCIJA), Context.RECEIVER_NOT_EXPORTED)
        } else {
            ctx.registerReceiver(r, IntentFilter(AKCIJA))
        }
        prijemnik = r
    }

    // Potrebno za NativeEventEmitter u JS-u.
    @ReactMethod fun addListener(eventName: String) {}
    @ReactMethod fun removeListeners(count: Int) {}
}
