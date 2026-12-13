package com.traveloapp.boat.lansync

import android.content.Context
import android.net.wifi.WifiManager
import android.util.Log
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.util.concurrent.Executors
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

// Poruke između skenera u istoj lokalnoj mreži (UDP broadcast).
//
// Uređaji na istom routeru jedni drugima javljaju validacije, i kad interneta
// nema. Svaka poruka je potpisana (HMAC-SHA256 ključem tvrtke s poslužitelja):
// nepotpisana ili krivo potpisana se odbacuje, pa netko na istom Wi-Fi-ju ne
// može podmetnuti lažnu validaciju.
//
// Oblik poruke: "TLS1|<hex hmac>|<json>". JS šalje i prima samo JSON; potpis i
// provjera su ovdje. Router koji uređajima ne da da se vide (client isolation)
// poruke tiho ne prenosi — tada sve radi kao i bez ovoga.
class LanSyncModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {
    override fun getName() = "LanSync"

    private val tag = "LanSync"
    private val prefiks = "TLS1"
    private val slanje = Executors.newSingleThreadExecutor()
    @Volatile private var socket: DatagramSocket? = null
    @Volatile private var kljuc: ByteArray? = null
    @Volatile private var port: Int = 0
    private var primanje: Thread? = null
    private var zakljucavanje: WifiManager.MulticastLock? = null

    @ReactMethod
    fun addListener(eventName: String) { /* RN NativeEventEmitter */ }

    @ReactMethod
    fun removeListeners(count: Int) { /* RN NativeEventEmitter */ }

    private fun hexUBajtove(hex: String): ByteArray =
        ByteArray(hex.length / 2) { i -> hex.substring(i * 2, i * 2 + 2).toInt(16).toByte() }

    private fun potpis(poruka: String): String {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(kljuc, "HmacSHA256"))
        return mac.doFinal(poruka.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    }

    // Usporedba u stalnom vremenu, da potpis ne curi kroz trajanje provjere.
    private fun isti(a: String, b: String): Boolean {
        if (a.length != b.length) return false
        var r = 0
        for (i in a.indices) r = r or (a[i].code xor b[i].code)
        return r == 0
    }

    @ReactMethod
    fun start(portBroj: Int, kljucHex: String, promise: Promise) {
        try {
            stopInterno()
            if (kljucHex.length < 32) { promise.reject("LAN_KEY", "nema ključa"); return }
            kljuc = hexUBajtove(kljucHex)
            port = portBroj
            // Bez ovoga Android na Wi-Fi-ju odbacuje broadcast i multicast pakete.
            val wifi = ctx.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
            zakljucavanje = wifi.createMulticastLock("travelo-lansync").apply { setReferenceCounted(false); acquire() }

            val s = DatagramSocket(null).apply {
                reuseAddress = true
                broadcast = true
                bind(InetSocketAddress(portBroj))
            }
            socket = s
            primanje = Thread {
                val buf = ByteArray(8192)
                while (!Thread.currentThread().isInterrupted && socket === s) {
                    try {
                        val p = DatagramPacket(buf, buf.size)
                        s.receive(p)
                        val tekst = String(p.data, 0, p.length, Charsets.UTF_8)
                        val dijelovi = tekst.split("|", limit = 3)
                        if (dijelovi.size != 3 || dijelovi[0] != prefiks) continue
                        if (!isti(dijelovi[1], potpis(dijelovi[2]))) {
                            Log.w(tag, "odbačena poruka s krivim potpisom s ${p.address?.hostAddress}")
                            continue
                        }
                        ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                            .emit("LanSyncPoruka", dijelovi[2])
                    } catch (e: Exception) {
                        if (socket !== s) break
                        Log.w(tag, "primanje: ${e.message}")
                    }
                }
            }.apply { isDaemon = true; name = "lansync-primanje"; start() }
            promise.resolve(true)
        } catch (e: Exception) {
            Log.w(tag, "start nije uspio: ${e.message}")
            stopInterno()
            promise.reject("LAN_START", e.message, e)
        }
    }

    // Adresa za broadcast u ovoj podmreži (npr. 192.168.1.255). Neki routeri
    // propuste samo nju, a ne 255.255.255.255 — šalje se na obje.
    private fun usmjereniBroadcast(): InetAddress? = try {
        val wifi = ctx.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        @Suppress("DEPRECATION")
        val dhcp = wifi.dhcpInfo
        if (dhcp == null || dhcp.ipAddress == 0) null else {
            val bc = (dhcp.ipAddress and dhcp.netmask) or dhcp.netmask.inv()
            InetAddress.getByAddress(ByteArray(4) { k -> (bc shr (k * 8) and 0xFF).toByte() })
        }
    } catch (_: Exception) { null }

    @ReactMethod
    fun send(json: String) {
        val s = socket ?: return
        if (kljuc == null) return
        slanje.execute {
            try {
                val bajtovi = "$prefiks|${potpis(json)}|$json".toByteArray(Charsets.UTF_8)
                val adrese = listOfNotNull(InetAddress.getByName("255.255.255.255"), usmjereniBroadcast()).distinct()
                for (a in adrese) s.send(DatagramPacket(bajtovi, bajtovi.size, a, port))
            } catch (e: Exception) {
                Log.w(tag, "slanje: ${e.message}")
            }
        }
    }

    private fun stopInterno() {
        val s = socket
        socket = null
        try { s?.close() } catch (_: Exception) {}
        primanje?.interrupt()
        primanje = null
        try { zakljucavanje?.release() } catch (_: Exception) {}
        zakljucavanje = null
    }

    @ReactMethod
    fun stop() = stopInterno()
}
