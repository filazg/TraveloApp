package com.traveloapp.boat.sunmi

import android.content.ComponentName
import android.content.Intent
import android.content.ServiceConnection
import android.os.IBinder
import android.util.Log
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.ReadableType
import woyou.aidlservice.jiuiv5.ICallback
import woyou.aidlservice.jiuiv5.IWoyouService
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// Native bridge for the Sunmi V2s internal thermal printer.
// Binds to the `woyou.aidlservice.jiuiv5.IWoyouService` AIDL service and
// exposes a minimal set of print commands to JS.
class SunmiPrinterModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private var printer: IWoyouService? = null
    private var connected = false
    private var pendingBind: Promise? = null
    private var binding = false

    private val connection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, service: IBinder?) {
            printer = IWoyouService.Stub.asInterface(service)
            connected = true
            binding = false
            pendingBind?.resolve(true)
            pendingBind = null
        }
        override fun onServiceDisconnected(name: ComponentName?) {
            printer = null
            connected = false
            binding = false
        }
    }

    override fun getName(): String = "SunmiPrinter"

    /**
     * Serijski broj uređaja — koristi se za zero-touch uparivanje terminala.
     * Ne traži bind na printer servis; čita se iz system propertyja.
     */
    @ReactMethod
    fun getSerialNumber(promise: Promise) {
        try {
            var sn = getSystemProperty("ro.sunmi.serial")
            if (sn.isNullOrEmpty()) sn = getSystemProperty("ro.serialno")
            if (sn.isNullOrEmpty()) {
                // Build.getSerial traži READ_PHONE_STATE na nekim uređajima.
                sn = try { android.os.Build.getSerial() } catch (t: Throwable) { null }
            }
            if (sn.isNullOrEmpty()) sn = android.os.Build.SERIAL
            if (sn.isNullOrEmpty() || sn.equals("unknown", ignoreCase = true)) {
                promise.reject("NO_SERIAL", "Serijski broj nije dostupan")
                return
            }
            promise.resolve(sn)
        } catch (e: Exception) {
            promise.reject("SERIAL_ERROR", e.message)
        }
    }

    /** Čita Android system property (npr. ro.sunmi.serial) preko refleksije. */
    private fun getSystemProperty(key: String): String? {
        return try {
            val sp = Class.forName("android.os.SystemProperties")
            val get = sp.getMethod("get", String::class.java)
            get.invoke(null, key) as? String
        } catch (t: Throwable) {
            null
        }
    }

    @ReactMethod
    fun bind(promise: Promise) {
        if (connected && printer != null) { promise.resolve(true); return }
        // If already binding, queue this promise.
        if (binding) { pendingBind = promise; return }
        try {
            val intent = Intent()
            intent.setPackage("woyou.aidlservice.jiuiv5")
            intent.action = "woyou.aidlservice.jiuiv5.IWoyouService"
            val ok = reactApplicationContext.bindService(intent, connection, android.content.Context.BIND_AUTO_CREATE)
            if (!ok) {
                promise.reject("BIND_ERR", "bindService returned false — is the Sunmi printer service installed?")
                return
            }
            binding = true
            pendingBind = promise
            // onServiceConnected will resolve the promise.
        } catch (e: Exception) {
            promise.reject("BIND_ERR", e.message)
        }
    }

    private fun requirePrinter(): IWoyouService? {
        if (!connected || printer == null) return null
        return printer
    }

    private fun simpleCallback(promise: Promise) = object : ICallback.Stub() {
        private var resolved = false
        override fun onRunResult(isSuccess: Boolean) {
            if (resolved) return
            resolved = true
            promise.resolve(isSuccess)
        }
        override fun onReturnString(result: String?) {
            if (resolved) return
            resolved = true
            promise.resolve(result ?: "")
        }
        override fun onRaiseException(code: Int, msg: String?) {
            if (resolved) return
            resolved = true
            promise.reject("E_$code", msg ?: "printer error")
        }
        override fun onPrintResult(code: Int, msg: String?) {
            if (resolved) return
            resolved = true
            if (code == 0) promise.resolve(true)
            else promise.reject("PRINT_$code", msg ?: "print failed")
        }
    }

    // Fire-and-forget: these setup calls often don't trigger a callback reliably
    // across different Sunmi firmware versions. Resolve immediately after dispatch.
    @ReactMethod
    fun initPrinter(promise: Promise) {
        val p = requirePrinter() ?: return promise.reject("NO_PRINTER", "Printer service not bound. Call bind() first.")
        try { p.printerInit(null); promise.resolve(true) } catch (e: Exception) { promise.reject("INIT_ERR", e.message) }
    }

    // align: 0=LEFT, 1=CENTER, 2=RIGHT
    @ReactMethod
    fun setAlignment(align: Int, promise: Promise) {
        val p = requirePrinter() ?: return promise.reject("NO_PRINTER", "not bound")
        try { p.setAlignment(align, null); promise.resolve(true) } catch (e: Exception) { promise.reject("ALIGN_ERR", e.message) }
    }

    @ReactMethod
    fun setFontSize(size: Float, promise: Promise) {
        val p = requirePrinter() ?: return promise.reject("NO_PRINTER", "not bound")
        try { p.setFontSize(size, null); promise.resolve(true) } catch (e: Exception) { promise.reject("FONT_ERR", e.message) }
    }

    @ReactMethod
    fun printText(text: String, promise: Promise) {
        val p = requirePrinter() ?: return promise.reject("NO_PRINTER", "not bound")
        try { p.printText(text, null); promise.resolve(true) } catch (e: Exception) { promise.reject("PRINT_ERR", e.message) }
    }

    @ReactMethod
    fun printQRCode(data: String, moduleSize: Int, errorLevel: Int, promise: Promise) {
        val p = requirePrinter() ?: return promise.reject("NO_PRINTER", "not bound")
        try { p.printQRCode(data, moduleSize, errorLevel, null); promise.resolve(true) } catch (e: Exception) { promise.reject("QR_ERR", e.message) }
    }

    @ReactMethod
    fun lineWrap(n: Int, promise: Promise) {
        val p = requirePrinter() ?: return promise.reject("NO_PRINTER", "not bound")
        try { p.lineWrap(n, null); promise.resolve(true) } catch (e: Exception) { promise.reject("WRAP_ERR", e.message) }
    }

    @ReactMethod
    fun cutPaper(promise: Promise) {
        val p = requirePrinter() ?: return promise.reject("NO_PRINTER", "not bound")
        try { p.cutPaper(null); promise.resolve(true) } catch (e: Exception) { promise.reject("CUT_ERR", e.message) }
    }

    @ReactMethod
    fun getPrinterStatus(promise: Promise) {
        val p = requirePrinter() ?: return promise.reject("NO_PRINTER", "not bound")
        try { promise.resolve(p.getPrinterStatus()) } catch (e: Exception) { promise.reject("STATUS_ERR", e.message) }
    }

    // Sunmi WoyouConsts style keys: 1000 = ENABLE_BOLD (value 0=off, 1=on),
    // 1001 = ENABLE_UNDERLINE, 2003 = SET_LINE_SPACING, etc.
    // Raw ESC/POS bytes — used for vendor-specific commands that aren't exposed
    // via dedicated AIDL methods (e.g. ESC 7 to set thermal head heating time).
    @ReactMethod
    fun sendRAWData(bytes: ReadableArray, promise: Promise) {
        val p = requirePrinter() ?: return promise.reject("NO_PRINTER", "not bound")
        try {
            val arr = ByteArray(bytes.size())
            for (i in 0 until bytes.size()) arr[i] = (bytes.getInt(i) and 0xFF).toByte()
            p.sendRAWData(arr, null)
            promise.resolve(true)
        } catch (e: Exception) { promise.reject("RAW_ERR", e.message) }
    }

    @ReactMethod
    fun setPrinterStyle(key: Int, value: Int, promise: Promise) {
        val p = requirePrinter() ?: return promise.reject("NO_PRINTER", "not bound")
        try { p.setPrinterStyle(key, value); promise.resolve(true) } catch (e: Exception) { promise.reject("STYLE_ERR", e.message) }
    }

    @ReactMethod
    fun enterPrinterBuffer(clean: Boolean, promise: Promise) {
        val p = requirePrinter() ?: return promise.reject("NO_PRINTER", "not bound")
        try { p.enterPrinterBuffer(clean); promise.resolve(true) } catch (e: Exception) { promise.reject("BUF_ENTER_ERR", e.message) }
    }

    @ReactMethod
    fun commitPrinterBuffer(promise: Promise) {
        val p = requirePrinter() ?: return promise.reject("NO_PRINTER", "not bound")
        try { p.commitPrinterBuffer(); promise.resolve(true) } catch (e: Exception) { promise.reject("BUF_COMMIT_ERR", e.message) }
    }

    @ReactMethod
    fun exitPrinterBuffer(commit: Boolean, promise: Promise) {
        val p = requirePrinter() ?: return promise.reject("NO_PRINTER", "not bound")
        try { p.exitPrinterBuffer(commit); promise.resolve(true) } catch (e: Exception) { promise.reject("BUF_EXIT_ERR", e.message) }
    }

    @ReactMethod
    fun printColumnsString(textArr: ReadableArray, widthArr: ReadableArray, alignArr: ReadableArray, promise: Promise) {
        val p = requirePrinter() ?: return promise.reject("NO_PRINTER", "not bound")
        try {
            val texts = Array(textArr.size()) { i -> textArr.getString(i) ?: "" }
            val widths = IntArray(widthArr.size()) { i -> widthArr.getInt(i) }
            val aligns = IntArray(alignArr.size()) { i -> alignArr.getInt(i) }
            p.printColumnsString(texts, widths, aligns, null)
            promise.resolve(true)
        } catch (e: Exception) { promise.reject("COLS_ERR", e.message) }
    }

    // ESC E 1 (emphasis) + ESC G 1 (double-strike). Maksimalno tamniji ispis bez
    // mijenjanja drivera. Pozvati unutar buffer batch-a. ESC 7 (heating params)
    // je maknut jer ga firmware V2s-a otisne kao znak `7`.
    private fun applyHeavyPrintMode(p: IWoyouService) {
        try { p.sendRAWData(byteArrayOf(0x1B, 0x45, 0x01), null) } catch (_: Exception) {}
        try { p.sendRAWData(byteArrayOf(0x1B, 0x47, 0x01), null) } catch (_: Exception) {}
    }
    private fun clearHeavyPrintMode(p: IWoyouService) {
        try { p.sendRAWData(byteArrayOf(0x1B, 0x47, 0x00), null) } catch (_: Exception) {}
        try { p.sendRAWData(byteArrayOf(0x1B, 0x45, 0x00), null) } catch (_: Exception) {}
    }

    // Raw ESC/POS QR preko sendRAWData — pouzdanije od AIDL printQRCode na nekim firmware verzijama.
    // moduleSize: 1-16 (točke po modulu), errorLevel: 48=L, 49=M, 50=Q, 51=H.
    private fun printRawQR(p: IWoyouService, data: String, moduleSize: Int = 8, errorLevel: Int = 49) {
        if (data.isEmpty()) return
        // 1) Model 2
        p.sendRAWData(byteArrayOf(0x1D, 0x28, 0x6B, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00), null)
        // 2) Module size
        p.sendRAWData(byteArrayOf(0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x43, (moduleSize and 0xFF).toByte()), null)
        // 3) Error correction
        p.sendRAWData(byteArrayOf(0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x45, (errorLevel and 0xFF).toByte()), null)
        // 4) Store data: GS ( k pL pH cn fn m d1...dk
        val dataBytes = data.toByteArray(Charsets.UTF_8)
        val storeLen = dataBytes.size + 3
        val pL = (storeLen and 0xFF).toByte()
        val pH = ((storeLen shr 8) and 0xFF).toByte()
        val storeCmd = ByteArray(8 + dataBytes.size)
        storeCmd[0] = 0x1D; storeCmd[1] = 0x28; storeCmd[2] = 0x6B
        storeCmd[3] = pL; storeCmd[4] = pH
        storeCmd[5] = 0x31; storeCmd[6] = 0x50; storeCmd[7] = 0x30
        System.arraycopy(dataBytes, 0, storeCmd, 8, dataBytes.size)
        p.sendRAWData(storeCmd, null)
        // 5) Print
        p.sendRAWData(byteArrayOf(0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x51, 0x30), null)
    }

    // Helpers used by high-level print methods.
    // safeString tolerira da JS pošalje polje kao Number ili Boolean (npr. invoice_no
    // dolazi kao Int) — RN bridge inače baci ClassCastException u getString().
    private fun safeString(map: ReadableMap?, key: String): String {
        if (map == null || !map.hasKey(key) || map.isNull(key)) return ""
        return try {
            when (map.getType(key)) {
                ReadableType.String -> map.getString(key) ?: ""
                ReadableType.Number -> {
                    val d = map.getDouble(key)
                    if (d == d.toLong().toDouble()) d.toLong().toString() else d.toString()
                }
                ReadableType.Boolean -> map.getBoolean(key).toString()
                else -> ""
            }
        } catch (_: Exception) { "" }
    }
    private fun safeDouble(map: ReadableMap?, key: String): Double {
        if (map == null || !map.hasKey(key) || map.isNull(key)) return 0.0
        return try { map.getDouble(key) } catch (_: Exception) {
            try { (map.getString(key) ?: "0").toDouble() } catch (_: Exception) { 0.0 }
        }
    }
    private fun safeBool(map: ReadableMap?, key: String): Boolean {
        if (map == null || !map.hasKey(key) || map.isNull(key)) return false
        return try { map.getBoolean(key) } catch (_: Exception) { false }
    }

    // ===== Layout helpers — Sunmi V2s 58mm thermal, 31 chars/line @ font 22-24. =====
    //
    // Bilo je 32, ali 32. znak printeru ne stane pa ga sam prebaci u sljedeći
    // redak: naziv linije je izlazio kao "Split – Milna – Hvar – Korčula",
    // zatim redak na kojem piše samo "–", a na karti je zadnje slovo završilo
    // samo u svom retku. Crte se crtaju iz iste širine da prate ostatak ispisa.
    private val W = 31

    // Sirina papira u tockama na V2s-u; logo se skalira na nju.
    private val LOGO_SIRINA = 384
    private val LINE_HARD = "=".repeat(W) + "\n"
    private val LINE_SOFT = "-".repeat(W) + "\n"

    private fun hline(p: IWoyouService) { p.printText(LINE_HARD, null) }
    private fun dline(p: IWoyouService) { p.printText(LINE_SOFT, null) }

    // Logo u vrhu ispisa. Slika se podesava na naplatnom uredaju i stize kroz
    // sync kao base64 PNG; uredaj je ne dobiva ako prekidac nije ukljucen, pa
    // prazna vrijednost ovdje znaci "bez logotipa", ne gresku.
    //
    // Sve je u try/catch: neispravna slika ne smije zaustaviti ispis. Bolje
    // racun bez logotipa nego kupac bez racuna.
    private fun printLogo(p: IWoyouService, base64: String) {
        Log.d("SunmiPrint", "logo: duzina base64 = ${base64.length}")
        if (base64.isBlank()) return
        try {
            val cist = base64.substringAfterLast("base64,").trim()
            val bajtovi = android.util.Base64.decode(cist, android.util.Base64.DEFAULT)
            val slika = android.graphics.BitmapFactory.decodeByteArray(bajtovi, 0, bajtovi.size)
                ?: return

            // Papir V2s-a je 384 tocke; sira slika bi se odrezala s desne strane.
            val ciljna = if (slika.width > LOGO_SIRINA) LOGO_SIRINA else slika.width
            val visina = (slika.height.toFloat() * ciljna / slika.width).toInt().coerceAtLeast(1)

            // Prozirnost termalni printer crta kao crno, pa logo s prozirnom
            // pozadinom ispadne kao crna mrlja — slika se prvo polozi na bijelo.
            val konacna = android.graphics.Bitmap.createBitmap(
                ciljna, visina, android.graphics.Bitmap.Config.ARGB_8888
            )
            val platno = android.graphics.Canvas(konacna)
            platno.drawColor(android.graphics.Color.WHITE)
            platno.drawBitmap(
                slika,
                null,
                android.graphics.Rect(0, 0, ciljna, visina),
                android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG)
            )

            Log.d("SunmiPrint", "logo: ${slika.width}x${slika.height} -> ${ciljna}x$visina")
            // Slika ide kao ESC/POS raster (GS v 0), ne kroz printBitmap:
            // unutar enterPrinterBuffer transakcije V2s bitmapu tiho odbaci —
            // ispisao bi se ostatak racuna, a logo bi nestao bez ijedne greske.
            // QR se iz istog razloga vec salje sirovim naredbama.
            val sirinaBajtova = (ciljna + 7) / 8
            val tocke = IntArray(ciljna * visina)
            konacna.getPixels(tocke, 0, ciljna, 0, 0, ciljna, visina)
            val raster = ByteArray(sirinaBajtova * visina)
            for (y in 0 until visina) {
                for (x in 0 until ciljna) {
                    val boja = tocke[y * ciljna + x]
                    val sivo = ((boja shr 16 and 0xFF) * 299 +
                            (boja shr 8 and 0xFF) * 587 +
                            (boja and 0xFF) * 114) / 1000
                    if (sivo < 128) {
                        val i = y * sirinaBajtova + x / 8
                        raster[i] = (raster[i].toInt() or (0x80 shr (x % 8))).toByte()
                    }
                }
            }
            val naredba = ByteArray(8 + raster.size)
            naredba[0] = 0x1D; naredba[1] = 0x76; naredba[2] = 0x30; naredba[3] = 0x00
            naredba[4] = (sirinaBajtova and 0xFF).toByte()
            naredba[5] = ((sirinaBajtova shr 8) and 0xFF).toByte()
            naredba[6] = (visina and 0xFF).toByte()
            naredba[7] = ((visina shr 8) and 0xFF).toByte()
            System.arraycopy(raster, 0, naredba, 8, raster.size)

            p.sendRAWData(byteArrayOf(0x1B, 0x61, 0x01), null) // ESC a 1 — centrirano
            p.sendRAWData(naredba, null)
            p.sendRAWData(byteArrayOf(0x1B, 0x61, 0x00), null) // ESC a 0 — natrag lijevo
            Log.d("SunmiPrint", "logo: poslano printeru (${naredba.size} B)")
            p.printText("\n", null)
        } catch (t: Throwable) {
            Log.w("SunmiPrint", "logo nije ispisan: ${t.message}")
        }
    }

    // label lijevo, value desno (široki print: stupci 16+16 jedinica).
    // Printer skalira interno po trenutnom fontu pa se odnos održava i pri 28-32f.
    private fun lr(p: IWoyouService, label: String, value: String, leftW: Int = 16, rightW: Int = 16) {
        p.printColumnsString(arrayOf(label, value), intArrayOf(leftW, rightW), intArrayOf(0, 2), null)
    }

    // Word-wrap text na ≤ max chars po retku. Lomi po razmacima; predugu riječ
    // ostavlja samostalno (printer ju onda wrapa pixelima).
    //
    // Crtica i kosa crta drže se riječi ispred sebe. Nazivi linija su nizovi
    // luka odvojenih crticama ("Split – Milna – Hvar – …"), pa je prelamanje po
    // samim razmacima znalo ostaviti redak na kojem piše samo "–".
    private fun wrapLines(text: String, max: Int): List<String> {
        if (text.isEmpty()) return emptyList()
        val out = mutableListOf<String>()
        val words = mutableListOf<String>()
        for (word in text.split(" ")) {
            if (word.isEmpty()) continue
            val samoRazdjelnik = word.all { it == '-' || it == '–' || it == '—' || it == '/' }
            if (samoRazdjelnik && words.isNotEmpty()) {
                words[words.size - 1] = words[words.size - 1] + " " + word
            } else {
                words.add(word)
            }
        }
        var current = StringBuilder()
        for (word in words) {
            val candidate = if (current.isEmpty()) word else "$current $word"
            if (candidate.length <= max) {
                current.setLength(0); current.append(candidate)
            } else {
                if (current.isNotEmpty()) out.add(current.toString())
                current.setLength(0); current.append(word)
            }
        }
        if (current.isNotEmpty()) out.add(current.toString())
        return out
    }

    // ===== Char-padding helpers — pre-formatiraju cijelu liniju u Kotlinu, =====
    // ===== printer samo renderira (bez ovisnosti o printColumnsString koji =====
    // ===== zna glitch-ati pri promjeni fonta ili double-strike modu).      =====

    // Skrati string na max chars — u suprotnom bi padR/padL razbio izlaznu širinu.
    private fun trunc(s: String, max: Int): String =
        if (s.length <= max) s else s.substring(0, max)

    // padR("Datum", 16) → "Datum           "
    private fun padR(s: String, w: Int): String {
        val t = trunc(s, w)
        return t + " ".repeat(w - t.length)
    }

    // padL("12.50", 16) → "           12.50"
    private fun padL(s: String, w: Int): String {
        val t = trunc(s, w)
        return " ".repeat(w - t.length) + t
    }

    // Centrira string u širini W=32: "    naslov     "
    private fun center(s: String, w: Int = W): String {
        val t = trunc(s, w)
        val pad = (w - t.length) / 2
        return " ".repeat(pad) + t
    }

    // Kao center(), ali nadopuni i desnu stranu do pune širine. Potrebno za
    // inverzni ispis — inače crna pozadina stane na kraju riječi umjesto da
    // prekrije cijeli redak.
    private fun centerFull(s: String, w: Int = W): String {
        val t = trunc(s, w)
        val left = (w - t.length) / 2
        return " ".repeat(left) + t + " ".repeat(w - t.length - left)
    }

    // ESC GS B n — bijelo na crnom. Sunmi SDK to ne izlaže pa ide RAW.
    private fun invert(p: IWoyouService, on: Boolean) {
        try { p.sendRAWData(byteArrayOf(0x1D, 0x42, if (on) 0x01 else 0x00), null) } catch (_: Exception) {}
    }

    // Label lijevo, vrijednost desno — ukupna širina W. Default 16+16.
    private fun lrLine(label: String, value: String, leftW: Int = 16, rightW: Int = W - 16): String {
        return padR(label, leftW) + padL(value, rightW)
    }

    // Kao lrLine, ali za nazive koji ne stanu u 16 znakova ("Vrijeme izdavanja",
    // "Sredstvo plaćanja", "Putnik / Passanger") — dosad ih je padR odsijecao
    // nasred riječi. Naziv dobiva 18 mjesta, a vrijednost koja u preostalih 14
    // ne stane ide u svoj redak, desno poravnata, umjesto da se odreže.
    // `desnoUNastavku` vrijedi samo za redak koji se prelio: na računu nastavak
    // ostaje uz desni rub, uz vrijednost iznad sebe, a na karti ide lijevo —
    // ondje su nazivi linija dugi pa desno poravnat nastavak izgleda kao da je
    // otkinut od svog retka.
    private fun printMeta(p: IWoyouService, label: String, value: String, leftW: Int = 18, desnoUNastavku: Boolean = true) {
        val rightW = W - leftW
        if (value.length <= rightW) {
            p.printText(padR(label, leftW) + padL(value, rightW) + "\n", null)
            return
        }
        p.printText(label + "\n", null)
        for (line in wrapLines(value, W)) {
            p.printText((if (desnoUNastavku) padL(line, W) else line) + "\n", null)
        }
    }

    // ISO "yyyy-MM-dd'T'HH:mm:ss[.…]" → različiti formati za prikaz.
    private fun fmtIsoDate(iso: String): String {
        if (iso.isEmpty()) return ""
        return try {
            val src = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.getDefault())
            val dst = SimpleDateFormat("dd.MM.yyyy", Locale.getDefault())
            dst.format(src.parse(iso.substring(0, minOf(19, iso.length)))!!)
        } catch (_: Exception) { iso }
    }
    private fun fmtIsoTime(iso: String): String {
        if (iso.isEmpty()) return ""
        return try {
            val src = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.getDefault())
            val dst = SimpleDateFormat("HH:mm:ss", Locale.getDefault())
            dst.format(src.parse(iso.substring(0, minOf(19, iso.length)))!!)
        } catch (_: Exception) { iso }
    }

    // Strukturirani POS račun. Sav layout je u nativnom sloju radi pravilnog
    // poravnanja po pixelima — JS samo pakira podatke u ReadableMap.
    // Layout slijedi travelo-boat-desk invoicePrintHelper.cjs, prilagođeno na 32-char.
    // Layout je 1:1 boat-desk invoicePrintHelper.printInvoice, prilagođeno na 32-char.
    // Sve linije se pre-formatiraju u Kotlinu (padR/padL/center/lrLine) pa printer
    // samo renderira fiksne stringove uz alignment LEFT — ne oslanja se na
    // printColumnsString ni heavy-ink ESC sekvence koje znaju glitch-ati alignment.
    // Napomena s naplatnog uređaja na dnu ispisa. Tekst zna biti u više
    // redaka, pa se lomi po prijelomima i po širini papira.
    // Razvuče redak od ruba do ruba: višak mjesta se razdijeli po razmacima
    // između riječi, s ostatkom slijeva kao u tisku. Zadnji redak odlomka
    // ostaje kakav jest — razvučen bi izgledao kao greška, a ne kao poravnanje.
    private fun poravnajObostrano(odlomak: String, sirina: Int): List<String> {
        val redci = wrapLines(odlomak.trim(), sirina)
        if (redci.isEmpty()) return redci
        return redci.mapIndexed { i, redak ->
            val rijeci = redak.split(" ").filter { it.isNotEmpty() }
            val zadnji = i == redci.size - 1
            if (zadnji || rijeci.size < 2) return@mapIndexed redak
            val slova = rijeci.sumOf { it.length }
            val razmaka = rijeci.size - 1
            val praznina = sirina - slova
            val osnovni = praznina / razmaka
            var ostatak = praznina % razmaka
            buildString {
                append(rijeci.first())
                for (j in 1 until rijeci.size) {
                    val dodatni = if (ostatak > 0) 1 else 0
                    if (ostatak > 0) ostatak -= 1
                    append(" ".repeat(osnovni + dodatni))
                    append(rijeci[j])
                }
            }
        }
    }

    // Font se postavlja ovdje, a ne na pozivnom mjestu — napomena je jednako
    // sporedna na računu kao i na karti, pa nema razloga da račun nosi krupniji
    // otisak. Na kraju se vraća osnovnih 24f jer isti buffer ide dalje.
    //
    // Prelama se na širinu sitnijeg fonta: pri 20f znak je uži nego pri 24f, pa
    // u red stane oko petine više znakova. Uz W=31 napomena bi stajala kao uski
    // stupac nasred papira. Jedan znak se ostavlja kao zaliha da printer ne bi
    // sam prelomio redak.
    private fun printNapomena(p: IWoyouService, tekst: String, W: Int) {
        val napomena = tekst.trim()
        if (napomena.isEmpty()) return
        val sirina = (W * 24 / 20) - 1
        dline(p)
        p.setAlignment(0, null)
        p.setFontSize(20f, null)
        for (redak in napomena.split(Char(10))) {
            val t = redak.trim()
            if (t.isEmpty()) continue
            for (line in poravnajObostrano(t, sirina)) p.printText("$line" + Char(10), null)
        }
        p.setFontSize(24f, null)
    }

    @ReactMethod
    fun printReceipt(data: ReadableMap, promise: Promise) {
        val p = requirePrinter() ?: return promise.reject("NO_PRINTER", "not bound")
        try {
            // Defensive: prijašnji print koji je visio ostavlja Sunmi servis u
            // dirty buffer state-u (servis = zaseban proces, ne umre s appom).
            // Forsirani exit prije enter čisti zaostale frame-ove.
            try { p.exitPrinterBuffer(false) } catch (_: Exception) {}
            Log.d("SunmiPrint", "printReceipt: enter buffer")
            p.enterPrinterBuffer(true)
            Log.d("SunmiPrint", "printReceipt: buffer entered")

            // ESC E 1 — hardware emphasis (bold) — pouzdaniji od setPrinterStyle.
            // Sve nakon ovoga je bold cijelo vrijeme (user feedback: "slabo se vidi").
            //
            // ESC 7 (heating params) je maknut: firmware V2s-a tu naredbu ne
            // prepoznaje pa `7` završi na papiru kao znak, odmah ispred naziva
            // tvrtke. Bold i double-strike i bez njega daju dovoljno tamno.
            try { p.sendRAWData(byteArrayOf(0x1B, 0x45, 0x01), null) } catch (_: Exception) {}
            p.setPrinterStyle(1000, 1)

            val r = if (data.hasKey("invoice")) data.getMap("invoice") else null
            val bd = if (data.hasKey("basicData")) data.getMap("basicData") else null
            val operator = if (data.hasKey("operator")) data.getMap("operator") else null
            val items = if (data.hasKey("items")) data.getArray("items") else null
            val isReprint = safeBool(data, "isReprint")
            val paymentName = safeString(data, "paymentName")

            // Sve renderiramo s LEFT alignment-om — sve "centrirano" izvedeno padding-om.
            p.setAlignment(0, null)
            p.setFontSize(24f, null)

            // ----- LOGO -----
            printLogo(p, safeString(bd, "billing_device_invoice_logo"))

            // ----- KLIJENT (centrirano) -----
            val clientName = safeString(bd, "client_name").ifEmpty { "TRAVELO" }
            p.printText(center(clientName) + "\n", null)
            val clientAddr = safeString(bd, "client_address")
            if (clientAddr.isNotEmpty()) p.printText(center(clientAddr) + "\n", null)
            val clientCity = (safeString(bd, "client_postal_code") + " " + safeString(bd, "client_town")).trim()
            if (clientCity.isNotEmpty()) p.printText(center(clientCity) + "\n", null)
            val clientCountry = safeString(bd, "client_country")
            if (clientCountry.isNotEmpty()) p.printText(center(clientCountry) + "\n", null)
            val clientOib = safeString(bd, "client_legal_id")
            if (clientOib.isNotEmpty()) p.printText(center("OIB: $clientOib") + "\n", null)
            dline(p)

            // ----- POSLOVNI PROSTOR (centrirano) -----
            val bpName = safeString(bd, "business_premise_name")
            if (bpName.isNotEmpty()) p.printText(center(bpName) + "\n", null)
            val bpAddr = safeString(bd, "business_premise_address")
            if (bpAddr.isNotEmpty()) p.printText(center(bpAddr) + "\n", null)
            val bpCity = (safeString(bd, "business_premise_postal_code") + " " + safeString(bd, "business_premise_postal_town")).trim()
            if (bpCity.isNotEmpty()) p.printText(center(bpCity) + "\n", null)
            dline(p)
            dline(p)

            // ----- STATUS markeri -----
            if (isReprint) {
                p.printText(center("KOPIJA RAČUNA") + "\n", null)
                dline(p)
            }
            // Storno račun — inverzno preko cijelog retka, isto kao na blagajni
            // (boat-desk invoicePrintHelper). Stoji iznad oznake računa da se na
            // prvi pogled razlikuje od redovnog računa.
            if (safeBool(r, "is_storno")) {
                invert(p, true)
                p.printText(centerFull("STORNO") + "\n", null)
                invert(p, false)
                dline(p)
            }
            if (safeBool(r, "fiskal_required")) p.printText(center("FISKALIZACIJA 2.0") + "\n", null)

            // ----- RAČUN BR (bold, doubleHeight, double-strike, centrirano) -----
            // ESC G 1 = double-strike (printer fizički printa svaki redak 2x — najtamnije).
            try { p.sendRAWData(byteArrayOf(0x1B, 0x47, 0x01), null) } catch (_: Exception) {}
            p.setPrinterStyle(1000, 1)
            p.setFontSize(34f, null)
            // U doubleHeight font-u manje char-ova stane po retku — koristimo prazan
            // string + alignment CENTER da printer sam centrira (jer naš `center()`
            // kalkulira prema W=32 char-a koji vrijede samo za default font).
            p.setAlignment(1, null)
            val buyerOib = safeString(r, "buyer_oib")
            val isF2 = safeBool(r, "is_f2")
            val isR1 = buyerOib.isNotEmpty()
            val invoiceCode = safeString(r, "invoice_code")
            when {
                // F2 (R1 + f2_required) — vidljivi "Račun br" je 8-znamenkasti random kod
                // u invoice_code (NE koristi NO/PP/NU sekvencu). Napomena ispod oznake
                // jasno daje do znanja da je račun R1 fiskaliziran (HRFISK20 / e-račun).
                isF2 -> {
                    p.printText("F2 RAČUN BR:\n", null)
                    p.printText("$invoiceCode\n", null)
                    // Napomena (manji font, bez double-strike-a, ne dira gornju oznaku).
                    try { p.sendRAWData(byteArrayOf(0x1B, 0x47, 0x00), null) } catch (_: Exception) {}
                    p.setFontSize(22f, null)
                    p.printText("R1 fiskalizirani račun (HRFISK20)\n", null)
                    p.setFontSize(34f, null)
                    try { p.sendRAWData(byteArrayOf(0x1B, 0x47, 0x01), null) } catch (_: Exception) {}
                }
                // R1 bez F2 ide u istu fiskalnu sekvencu kao B2C račun, pa nosi i
                // istu oznaku NO/PP/NU — od običnog računa razlikuje ga samo blok
                // s podacima o kupcu nize.
                else -> {
                    val fiscalCode = if (invoiceCode.isNotEmpty()) invoiceCode
                        else "${safeString(r, "invoice_no")}/${safeString(bd, "business_premise_fiscal_mark")}/${safeString(bd, "billing_device_fiscal_mark")}"
                    p.printText("RAČUN BR:\n", null)
                    p.printText("$fiscalCode\n", null)
                }
            }
            // Isključi double-strike, vrati font/alignment. Bold ostaje ON.
            try { p.sendRAWData(byteArrayOf(0x1B, 0x47, 0x00), null) } catch (_: Exception) {}
            p.setFontSize(24f, null)
            p.setAlignment(0, null)
            dline(p)

            // ----- META (leftRight 16+16) -----
            val now = Date()
            val createdAt = safeString(r, "created_at")
            val invDate = if (createdAt.isNotEmpty()) fmtIsoDate(createdAt)
                else SimpleDateFormat("dd.MM.yyyy", Locale.getDefault()).format(now)
            val invTime = if (createdAt.isNotEmpty()) fmtIsoTime(createdAt)
                else SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(now)
            printMeta(p, "Datum izdavanja", invDate)
            printMeta(p, "Vrijeme izdavanja", invTime)
            val opName = (safeString(operator, "user_name") + " " + safeString(operator, "user_surname")).trim()
                .ifEmpty { safeString(operator, "name") }
                .ifEmpty { safeString(r, "operater_name") }
            if (opName.isNotEmpty()) printMeta(p, "Izdao", opName)
            // Oznaka operatera ispod imena: iz prijavljenog operatera (user_mark),
            // iz operatera spremljenog uz lokalni račun (mark) ili s računa (operator_mark).
            val opMark = safeString(operator, "user_mark")
                .ifEmpty { safeString(operator, "mark") }
                .ifEmpty { safeString(r, "operator_mark") }
            if (opMark.isNotEmpty()) printMeta(p, "Oznaka operatera", opMark)
            val payName = paymentName.ifEmpty { safeString(r, "payment_method_name") }
            if (payName.isNotEmpty()) printMeta(p, "Sredstvo plaćanja", payName)
            dline(p)

            // ----- STAVKE -----
            // Zaglavlje po polasku (relacija, vrijeme), pa po vrsti karte: naziv
            // sam u retku, ispod količina | cijena | iznos (W-20 | 10 | 10).
            // Zaglavlje tablice slijedi isti raspored.
            p.printText("Putovanje\n", null)
            p.printText("Kategorija\n", null)
            p.printText(padL("Kol", W - 20) + padL("Cijena", 10) + padL("Iznos", 10) + "\n", null)
            dline(p)
            if (items != null) {
                for (i in 0 until items.size()) {
                    val it = items.getMap(i) ?: continue
                    val qty = safeDouble(it, "qty").toInt()
                    if (qty == 0) continue
                    val unit = safeDouble(it, "unit_price")
                    val total = unit * qty
                    val name = safeString(it, "ticket_type_name")
                    val route = if (it.hasKey("route")) it.getMap("route") else null
                    val depHarbor = safeString(route, "departure_harbor_name").ifEmpty { safeString(it, "departure_harbor_name") }
                    val arrHarbor = safeString(route, "arrival_harbor_name").ifEmpty { safeString(it, "arrival_harbor_name") }
                    val depPlanned = safeString(route, "departure_planned").ifEmpty { safeString(it, "departure_planned") }

                    // Zaglavlje stavke: relacija i polazak svaki u svom retku
                    // (oboje lijevo). Linija se ne ispisuje.
                    p.setPrinterStyle(1000, 1)
                    val relacija = listOf(depHarbor, arrHarbor).filter { it.isNotEmpty() }.joinToString(" -- ")
                    if (relacija.isNotEmpty()) {
                        for (line in wrapLines(relacija, W)) p.printText("$line\n", null)
                    }
                    if (depPlanned.isNotEmpty()) {
                        p.printText(trunc(depPlanned, W) + "\n", null)
                    }
                    // Heading je već bold (globalno) — ostavi ON.

                    // Kategorija sama u retku, ispod količina | cijena | iznos.
                    for (line in wrapLines(name, W)) p.printText("$line\n", null)
                    p.printText(padL("$qty", W - 20) + padL("%.2f".format(unit), 10) + padL("%.2f".format(total), 10) + "\n", null)
                }
            }
            dline(p)

            // ----- TOTALI (rightAlign u boat-desk; ovdje leftRight) -----
            p.printText(lrLine("Osnovica", "%.2f EUR".format(safeDouble(r, "total_vat_base"))) + "\n", null)
            p.printText(lrLine("PDV 25%", "%.2f EUR".format(safeDouble(r, "total_vat"))) + "\n", null)
            p.printText(lrLine("Luč. naknada", "%.2f EUR".format(safeDouble(r, "total_harbor_tax"))) + "\n", null)
            p.lineWrap(1, null)

            // ----- IZNOS (bold, doubleHeight, double-strike) -----
            try { p.sendRAWData(byteArrayOf(0x1B, 0x47, 0x01), null) } catch (_: Exception) {}
            p.setFontSize(34f, null)
            val totalAmount = if (safeDouble(r, "total_amount") != 0.0) safeDouble(r, "total_amount") else safeDouble(r, "amount")
            // Pri double-height fontu retak je ~22 chars. Koristimo lrLine s leftW=10, rightW=12.
            p.printText(lrLine("Iznos", "%.2f EUR".format(totalAmount), 10, 12) + "\n", null)
            // Isključi double-strike, vrati font. Bold ostaje ON.
            try { p.sendRAWData(byteArrayOf(0x1B, 0x47, 0x00), null) } catch (_: Exception) {}
            p.setFontSize(24f, null)
            dline(p)

            // ----- KUPAC (R1) -----
            if (isR1) {
                p.printText("Kupac:\n", null)
                val bName = safeString(r, "buyer_name")
                if (bName.isNotEmpty()) p.printText("$bName\n", null)
                val bEmail = safeString(r, "buyer_email")
                if (bEmail.isNotEmpty()) p.printText("$bEmail\n", null)
                val bCompany = safeString(r, "buyer_company_name")
                // Ime i naziv tvrtke su često isti (mobilna ih sprema jednako) — jednom.
                if (bCompany.isNotEmpty() && bCompany.trim() != bName.trim()) p.printText("$bCompany\n", null)
                val bAddr = safeString(r, "buyer_address")
                if (bAddr.isNotEmpty()) p.printText("$bAddr\n", null)
                p.printText("OIB: $buyerOib\n", null)
                dline(p)
            }

            // ----- KARTIČNO TEREĆENJE (7pay) -----
            // Isti blok kao na blagajni (boat-desk invoicePrintHelper): podaci
            // o odobrenju ispod kupca, iznad napomene. Stiže samo za odobreno
            // kartično plaćanje (vidi printSale.js karticnoTerecenje).
            val card = if (data.hasKey("cardPayment") && !data.isNull("cardPayment")) data.getMap("cardPayment") else null
            if (card != null) printCardBlock(p, card, totalAmount)

            // Napomena s naplatnog uređaja. Definira se u administraciji, po
            // uređaju i odvojeno za račun i za kartu — račun ide kupcu, karta
            // putniku. Prazno polje ne ostavlja ni crtu ni prazan redak.
            printNapomena(p, safeString(bd, "billing_device_footer"), W)

            // Tri prazna retka više nego prije — zadnji redak je inače sjedao
            // pretijesno uz rub odrezanog papira. Kad odmah slijede karte
            // (`slijedeKarte`), papir se ne otkida iza računa nego iza karata,
            // pa je dovoljan kratki razmak.
            p.lineWrap(if (safeBool(data, "slijedeKarte")) 2 else 6, null)
            try { p.cutPaper(null) } catch (_: Exception) {}
            Log.d("SunmiPrint", "printReceipt: exit buffer (commit)")
            p.exitPrinterBuffer(true)
            Log.d("SunmiPrint", "printReceipt: DONE")
            promise.resolve(true)
        } catch (e: Exception) {
            Log.e("SunmiPrint", "printReceipt FAILED", e)
            try { p.cutPaper(null) } catch (_: Exception) {}
            try { p.exitPrinterBuffer(true) } catch (_: Exception) {}
            promise.reject("PRINT_RECEIPT_ERR", e.message)
        }
    }

    // Kartični blok — isti na računu i na listiću za trgovca.
    private fun printCardBlock(p: IWoyouService, card: ReadableMap, fallbackAmount: Double) {
        // Oznaka dobiva točno svoju širinu, vrijednost ostatak retka — lrLine
        // (16+16) bi odrezao datum i naziv kartice.
        val red = { oznaka: String, kljuc: String ->
            val vrijednost = safeString(card, kljuc)
            if (vrijednost.isNotEmpty()) {
                p.printText(lrLine(oznaka, vrijednost, oznaka.length + 1, W - oznaka.length - 1) + "\n", null)
            }
        }
        p.printText(center("KARTIČNO TEREĆENJE") + "\n", null)
        p.printText(center("CARD PAYMENT") + "\n", null)
        dline(p)
        red("TID:", "tid")
        red("MID:", "mid")
        red("AID:", "aid")
        red("Datum:", "datum")
        red("Kartica:", "kartica")
        red("Br. kartice:", "brojKartice")
        red("Broj odobrenja:", "odobrenje")
        red("RRN:", "rrn")
        val iznos = if (safeDouble(card, "iznos") != 0.0) safeDouble(card, "iznos") else fallbackAmount
        p.printText(lrLine("IZNOS:", "%.2f EUR".format(iznos)) + "\n", null)
        p.setFontSize(34f, null)
        p.setAlignment(1, null)
        p.printText("ODOBRENO\n", null)
        p.setFontSize(24f, null)
        p.setAlignment(0, null)
        dline(p)
    }

    // Listić za trgovca (boat-desk „ISPIS ZA TRGOVCA") — zaseban papir s istim
    // kartičnim blokom kao na računu, uključuje se u servisnom izborniku.
    @ReactMethod
    fun printMerchantSlip(data: ReadableMap, promise: Promise) {
        val p = requirePrinter() ?: return promise.reject("NO_PRINTER", "not bound")
        val card = if (data.hasKey("cardPayment") && !data.isNull("cardPayment")) data.getMap("cardPayment") else null
        if (card == null) { promise.resolve(false); return }
        // Listić ide PRVI, a pauza je iza njega: njegovo trajanje je uvijek
        // isto (jedan papir, ne ovisi o broju karata), pa se dade točno
        // procijeniti. V2s ne javlja kad je papir stao — getPrintedLength
        // stalno vraća istu vrijednost, a povratni poziv izvan buffera ne
        // stiže (provjereno 2026-11-11). Promise se razriješi tek nakon pauze,
        // pa JS tek tada šalje račun i karte. Čeka se u zasebnoj niti da ne
        // blokira ostale nativne pozive.
        Thread {
            if (ispisiListicZaTrgovca(p, data, card)) {
                // Procijenjeni ispis listića + sekunda da ga operater otkine.
                try { Thread.sleep(ISPIS_LISTICA_MS + 1000L) } catch (_: InterruptedException) {}
                promise.resolve(true)
            } else {
                promise.reject("PRINT_SLIP_ERR", "Ispis za trgovca nije uspio")
            }
        }.start()
    }

    // Procijenjeno trajanje fizičkog ispisa listića za trgovca.
    private val ISPIS_LISTICA_MS = 3000L

    private fun ispisiListicZaTrgovca(p: IWoyouService, data: ReadableMap, card: ReadableMap): Boolean {
        try {
            try { p.exitPrinterBuffer(false) } catch (_: Exception) {}
            p.enterPrinterBuffer(true)
            try { p.sendRAWData(byteArrayOf(0x1B, 0x45, 0x01), null) } catch (_: Exception) {}
            p.setPrinterStyle(1000, 1)
            p.setAlignment(0, null)
            p.setFontSize(24f, null)

            dline(p)
            p.printText(center("ISPIS ZA TRGOVCA") + "\n", null)
            dline(p)
            val racun = safeString(data, "invoiceCode")
            if (racun.isNotEmpty()) p.printText(lrLine("Račun:", racun, 7, W - 7) + "\n", null)
            printCardBlock(p, card, 0.0)
            p.printText(center("ISPIS ZA TRGOVCA") + "\n", null)
            dline(p)

            p.lineWrap(6, null)
            try { p.cutPaper(null) } catch (_: Exception) {}
            p.exitPrinterBuffer(true)
            return true
        } catch (e: Exception) {
            Log.e("SunmiPrint", "printMerchantSlip FAILED", e)
            try { p.cutPaper(null) } catch (_: Exception) {}
            try { p.exitPrinterBuffer(true) } catch (_: Exception) {}
            return false
        }
    }

    // Zaključak smjene 1:1 boat-desk shiftPrintHelper.cjs, prilagođeno na 32-char.
    // Sve linije se pre-formatiraju u Kotlinu (padR/padL/center/lrLine).
    @ReactMethod
    fun printShiftReport(data: ReadableMap, promise: Promise) {
        val p = requirePrinter() ?: return promise.reject("NO_PRINTER", "not bound")
        try {
            val shift = if (data.hasKey("shift")) data.getMap("shift") else null
            val bd = if (data.hasKey("basicData")) data.getMap("basicData") else null
            val isReprint = safeBool(data, "isReprint")
            if (shift == null) { promise.reject("NO_SHIFT", "shift required"); return }

            try { p.exitPrinterBuffer(false) } catch (_: Exception) {}
            Log.d("SunmiPrint", "printShiftReport: enter buffer")
            p.enterPrinterBuffer(true)
            p.setAlignment(0, null)
            p.setFontSize(24f, null)
            // Globalni bold (isto kao u printReceipt — sav tekst tamniji).
            // ESC 7 maknut, firmware ga otisne kao znak `7`.
            try { p.sendRAWData(byteArrayOf(0x1B, 0x45, 0x01), null) } catch (_: Exception) {}
            p.setPrinterStyle(1000, 1)

            // ----- KLIJENT (centrirano) -----
            val clientName = safeString(bd, "client_name").ifEmpty { "TRAVELO" }
            p.printText(center(clientName) + "\n", null)
            val clientAddr = safeString(bd, "client_address")
            if (clientAddr.isNotEmpty()) p.printText(center(clientAddr) + "\n", null)
            val clientCity = (safeString(bd, "client_postal_code") + " " + safeString(bd, "client_town")).trim()
            if (clientCity.isNotEmpty()) p.printText(center(clientCity) + "\n", null)
            val clientCountry = safeString(bd, "client_country")
            if (clientCountry.isNotEmpty()) p.printText(center(clientCountry) + "\n", null)
            val clientOib = safeString(bd, "client_legal_id")
            if (clientOib.isNotEmpty()) p.printText(center("OIB: $clientOib") + "\n", null)
            dline(p)

            // ----- POSLOVNI PROSTOR -----
            p.printText("POSLOVNI PROSTOR:\n", null)
            val bpName = safeString(bd, "business_premise_name")
            if (bpName.isNotEmpty()) p.printText(lrLine("Naziv:", bpName) + "\n", null)
            val bpAddr = safeString(bd, "business_premise_address")
            if (bpAddr.isNotEmpty()) p.printText(lrLine("Adresa:", bpAddr) + "\n", null)
            val bpCity = (safeString(bd, "business_premise_postal_code") + " " + safeString(bd, "business_premise_postal_town")).trim()
            if (bpCity.isNotEmpty()) p.printText(lrLine("Mjesto:", bpCity) + "\n", null)
            val bpMark = safeString(bd, "business_premise_fiscal_mark")
            if (bpMark.isNotEmpty()) p.printText(lrLine("Oznaka posl.:", bpMark) + "\n", null)
            val bdMark = safeString(bd, "billing_device_fiscal_mark").ifEmpty { safeString(shift, "billing_device_fiscal_mark") }
            if (bdMark.isNotEmpty()) p.printText(lrLine("Oznaka blagajne:", bdMark) + "\n", null)
            dline(p)

            // ----- NAPOMENA -----
            p.printText("NAPOMENA:\n", null)
            val remark = safeString(shift, "remark")
            if (remark.isNotEmpty()) {
                for (line in wrapLines(remark, W)) p.printText("$line\n", null)
            }
            dline(p)

            // ----- ZAKLJUČAK BR (bold, doubleHeight, double-strike, centrirano) -----
            if (isReprint) {
                p.setFontSize(28f, null)
                p.setAlignment(1, null)
                p.printText("KOPIJA\n", null)
                p.setFontSize(24f, null)
                p.setAlignment(0, null)
            }
            try { p.sendRAWData(byteArrayOf(0x1B, 0x47, 0x01), null) } catch (_: Exception) {}
            p.setFontSize(34f, null)
            p.setAlignment(1, null)
            val shiftId = safeString(shift, "id").ifEmpty {
                val u = safeString(shift, "shift_uuid")
                if (u.length > 8) u.substring(u.length - 8) else u
            }
            p.printText("ZAKLJUČAK BR:\n", null)
            p.printText("$shiftId\n", null)
            try { p.sendRAWData(byteArrayOf(0x1B, 0x47, 0x00), null) } catch (_: Exception) {}
            p.setFontSize(24f, null)
            p.setAlignment(0, null)
            dline(p)

            // ----- META -----
            val opName = (safeString(shift, "operater_name") + " " + safeString(shift, "operater_surname")).trim()
            if (opName.isNotEmpty()) p.printText(lrLine("Operater", opName) + "\n", null)
            dline(p)
            val shiftStart = safeString(shift, "shift_start")
            if (shiftStart.isNotEmpty()) {
                p.printText(lrLine("Datum otv.", fmtIsoDate(shiftStart)) + "\n", null)
                p.printText(lrLine("Vrijeme otv.", fmtIsoTime(shiftStart)) + "\n", null)
            }
            val shiftEnd = safeString(shift, "shift_end")
            if (shiftEnd.isNotEmpty()) {
                p.printText(lrLine("Datum zatv.", fmtIsoDate(shiftEnd)) + "\n", null)
                p.printText(lrLine("Vrijeme zatv.", fmtIsoTime(shiftEnd)) + "\n", null)
            }
            val firstInv = safeString(shift, "shift_first_invoice")
            if (firstInv.isNotEmpty()) p.printText(lrLine("Br. prvog rač.", firstInv) + "\n", null)
            val lastInv = safeString(shift, "shift_last_invoice")
            if (lastInv.isNotEmpty()) p.printText(lrLine("Br. zadnjeg rač.", lastInv) + "\n", null)
            dline(p)

            // ----- PRODANE KARTE (line_details ako postoje) -----
            val lineDetails = if (shift.hasKey("line_details")) shift.getArray("line_details") else null
            if (lineDetails != null && lineDetails.size() > 0) {
                p.lineWrap(1, null)
                p.printText(center("PRODANE KARTE") + "\n", null)
                p.printText(lrLine("Kategorija (kol):", "Iznos") + "\n", null)
                for (n in 0 until lineDetails.size()) {
                    val ld = lineDetails.getMap(n) ?: continue
                    dline(p)
                    val lc = safeString(ld, "line_code")
                    val ln = safeString(ld, "line_name")
                    val head = if (lc.isNotEmpty()) "($lc) - $ln" else ln
                    for (line in wrapLines(head, W)) p.printText("$line\n", null)
                    val td = if (ld.hasKey("tickets_details")) ld.getArray("tickets_details") else null
                    if (td != null) {
                        for (c in 0 until td.size()) {
                            val row = td.getMap(c) ?: continue
                            val cat = safeString(row, "category_name")
                            val q = safeDouble(row, "ticket_quantity").toInt()
                            val amt = safeDouble(row, "tickets_amount")
                            p.printText(lrLine("$cat($q)", "%.2f EUR".format(amt)) + "\n", null)
                        }
                    }
                }
                dline(p)
            }

            // ----- STORNIRANE KARTE -----
            val deactiveDetails = if (shift.hasKey("deacttive_line_detials")) shift.getArray("deacttive_line_detials") else null
            if (deactiveDetails != null && deactiveDetails.size() > 0) {
                p.lineWrap(1, null)
                p.printText(center("STORNIRANE KARTE") + "\n", null)
                p.printText(lrLine("Kategorija (kol):", "Iznos") + "\n", null)
                for (n in 0 until deactiveDetails.size()) {
                    val ld = deactiveDetails.getMap(n) ?: continue
                    dline(p)
                    val lc = safeString(ld, "line_code")
                    val ln = safeString(ld, "line_name")
                    val head = if (lc.isNotEmpty()) "($lc) - $ln" else ln
                    for (line in wrapLines(head, W)) p.printText("$line\n", null)
                    val td = if (ld.hasKey("tickets_details")) ld.getArray("tickets_details") else null
                    if (td != null) {
                        for (c in 0 until td.size()) {
                            val row = td.getMap(c) ?: continue
                            val cat = safeString(row, "category_name")
                            val q = safeDouble(row, "ticket_quantity").toInt()
                            val amt = safeDouble(row, "tickets_amount")
                            p.printText(lrLine("$cat($q)", "%.2f EUR".format(-amt)) + "\n", null)
                        }
                    }
                }
                dline(p)
            }

            // ----- STORNO -----
            // Isti raspored kao sekcija plaćanja ispod, samo su iznosi ono što je
            // vraćeno. Storna su već uračunata u iznose po sredstvu (negativan
            // iznos ih umanjuje) — ovo je pregled koliko je izašlo iz blagajne.
            // Razlikuje se od gornje sekcije STORNIRANE KARTE, koja je razrada po
            // linijama i kategorijama.
            val stornoFinance = if (shift.hasKey("shift_storno")) shift.getArray("shift_storno") else null
            if (stornoFinance != null && stornoFinance.size() > 0) {
                p.lineWrap(1, null)
                p.printText(center("STORNO") + "\n", null)
                p.printText(lrLine("Sredstvo plaćanja", "Iznos") + "\n", null)
                dline(p)
                for (n in 0 until stornoFinance.size()) {
                    val row = stornoFinance.getMap(n) ?: continue
                    val name = safeString(row, "payment_type_name").ifEmpty { "-" }
                    val cnt = safeDouble(row, "count").toInt()
                    val amt = safeDouble(row, "payment_amount")
                    val label = if (cnt > 0) "$name ($cnt)" else name
                    p.printText(lrLine(label, "%.2f EUR".format(amt)) + "\n", null)
                }
                dline(p)
                p.printText(lrLine("UKUPNO STORNIRANO", "%.2f EUR".format(safeDouble(shift, "shift_storno_amount"))) + "\n", null)
                dline(p)
            }

            // ----- SREDSTVA PLAĆANJA -----
            val finance = if (shift.hasKey("shift_finance")) shift.getArray("shift_finance") else null
            if (finance != null && finance.size() > 0) {
                p.lineWrap(1, null)
                p.printText(center("SREDSTVA PLAĆANJA") + "\n", null)
                p.printText(lrLine("Sredstvo plaćanja", "Iznos") + "\n", null)
                dline(p)
                for (n in 0 until finance.size()) {
                    val row = finance.getMap(n) ?: continue
                    val name = safeString(row, "payment_type_name").ifEmpty { "-" }
                    val expected = safeDouble(row, "payment_amount")
                    p.printText(lrLine(name, "%.2f EUR".format(expected)) + "\n", null)
                    val actualKey = "actual_amount"
                    val hasActual = row.hasKey(actualKey) && !row.isNull(actualKey)
                    if (hasActual) {
                        val actual = safeDouble(row, actualKey)
                        p.printText(lrLine("  Stvarno", "%.2f EUR".format(actual)) + "\n", null)
                        val diff = actual - expected
                        if (Math.abs(diff) >= 0.005) {
                            if (diff > 0) p.printText(lrLine("  Višak", "%.2f EUR".format(diff)) + "\n", null)
                            else p.printText(lrLine("  Manjak", "%.2f EUR".format(-diff)) + "\n", null)
                        }
                    }
                }
                dline(p)
            }

            // ----- UKUPNO (bold, doubleHeight, double-strike) -----
            p.lineWrap(1, null)
            dline(p)
            try { p.sendRAWData(byteArrayOf(0x1B, 0x47, 0x01), null) } catch (_: Exception) {}
            p.setFontSize(34f, null)
            val totalAmount = safeDouble(shift, "shift_amount").let { if (it != 0.0) it else safeDouble(shift, "amount") }
            // Pri double-height fontu retak je ~22 chars. lrLine s leftW=10, rightW=12.
            p.printText(lrLine("UKUPNO:", "%.2f EUR".format(totalAmount), 10, 12) + "\n", null)
            try { p.sendRAWData(byteArrayOf(0x1B, 0x47, 0x00), null) } catch (_: Exception) {}
            p.setFontSize(24f, null)
            dline(p)

            // ----- FOOTER -----
            p.lineWrap(1, null)
            p.setFontSize(20f, null)
            val sdfNow = SimpleDateFormat("dd.MM.yyyy HH:mm:ss", Locale.getDefault())
            p.printText(center("Ispisano: ${sdfNow.format(Date())}") + "\n", null)
            // Oznaka "* OFFLINE — sync u tijeku *" je maknuta: zaključak je
            // dokument za operatera i vlasnika, a stanje sinkronizacije je
            // unutarnja stvar aplikacije — na papiru je samo zbunjivalo.

            p.lineWrap(3, null)
            try { p.cutPaper(null) } catch (_: Exception) {}
            p.exitPrinterBuffer(true)
            promise.resolve(true)
        } catch (e: Exception) {
            Log.e("SunmiPrint", "printShiftReport FAILED", e)
            try { p.cutPaper(null) } catch (_: Exception) {}
            try { p.exitPrinterBuffer(true) } catch (_: Exception) {}
            promise.reject("PRINT_SHIFT_ERR", e.message)
        }
    }

    // Ispis pojedinačnih karata po uzoru na travelo-boat-desk printTickets.
    // Svaka karta dobiva svoj buffer batch + cut paper. Layout 1:1 boat-desk,
    // prilagođeno na 32-char Sunmi V2s. Sve linije se pre-formatiraju u Kotlinu.
    @ReactMethod
    fun printTickets(data: ReadableMap, promise: Promise) {
        val p = requirePrinter() ?: return promise.reject("NO_PRINTER", "not bound")
        val tickets = if (data.hasKey("tickets")) data.getArray("tickets") else null
        if (tickets == null || tickets.size() == 0) { promise.resolve(true); return }
        val bd = if (data.hasKey("basicData")) data.getMap("basicData") else null
        val isReprint = safeBool(data, "isReprint")
        try {
            for (i in 0 until tickets.size()) {
                val t = tickets.getMap(i) ?: continue
                try { p.exitPrinterBuffer(false) } catch (_: Exception) {}
                Log.d("SunmiPrint", "printTickets[$i]: enter buffer")
                p.enterPrinterBuffer(true)
                try {
                    p.setAlignment(0, null)
                    p.setFontSize(24f, null)
                    // Globalni bold za cijelu kartu (user feedback).
                    // ESC 7 maknut, firmware ga otisne kao znak `7`.
                    try { p.sendRAWData(byteArrayOf(0x1B, 0x45, 0x01), null) } catch (_: Exception) {}
                    p.setPrinterStyle(1000, 1)

                    // ----- LOGO -----
                    printLogo(p, safeString(bd, "billing_device_ticket_logo"))

                    // ----- HEADER (tvrtka + PRIJEVOZNA KARTA — bold + double-strike) -----
                    try { p.sendRAWData(byteArrayOf(0x1B, 0x47, 0x01), null) } catch (_: Exception) {}
                    val clientName = safeString(bd, "client_name").ifEmpty { "TRAVELO" }
                    p.setFontSize(30f, null)
                    p.setAlignment(1, null)
                    p.printText("$clientName\n", null)
                    p.setFontSize(24f, null)
                    p.printText(center("P R I J E V O Z N A   K A R T A") + "\n", null)
                    try { p.sendRAWData(byteArrayOf(0x1B, 0x47, 0x00), null) } catch (_: Exception) {}
                    p.setAlignment(0, null)
                    dline(p)

                    // ----- STATUS markeri -----
                    if (isReprint) {
                        p.setPrinterStyle(1000, 1)
                        p.setFontSize(28f, null)
                        p.setAlignment(1, null)
                        p.printText("KOPIJA KARTE\n", null)
                        p.setPrinterStyle(1000, 0)
                        p.setFontSize(24f, null)
                        p.setAlignment(0, null)
                    }
                    if (safeBool(t, "ticket_deactivate")) {
                        p.setPrinterStyle(1000, 1)
                        p.setFontSize(28f, null)
                        p.setAlignment(1, null)
                        p.printText("KARTA STORNIRANA\n", null)
                        p.setPrinterStyle(1000, 0)
                        p.setFontSize(24f, null)
                        p.setAlignment(0, null)
                    }

                    // ----- RUTA -----
                    val depHarbor = safeString(t, "departure_harbor_name")
                    val depPlanned = safeString(t, "departure_planed").ifEmpty { safeString(t, "departure_planned") }
                    val arrHarbor = safeString(t, "arrival_harbor_name")
                    val arrPlanned = safeString(t, "arrival_planed").ifEmpty { safeString(t, "arrival_planned") }

                    // Polazak — label small, vrijednosti veće + bold + double-strike.
                    p.printText("Departure / Polazak\n", null)
                    try { p.sendRAWData(byteArrayOf(0x1B, 0x47, 0x01), null) } catch (_: Exception) {}
                    p.setFontSize(30f, null)
                    if (depHarbor.isNotEmpty()) {
                        for (line in wrapLines(depHarbor, W)) p.printText("$line\n", null)
                    }
                    if (depPlanned.isNotEmpty()) {
                        for (line in wrapLines(depPlanned, W)) p.printText("$line\n", null)
                    }
                    p.setFontSize(24f, null)
                    try { p.sendRAWData(byteArrayOf(0x1B, 0x47, 0x00), null) } catch (_: Exception) {}

                    p.printText("Arrival / Dolazak\n", null)
                    try { p.sendRAWData(byteArrayOf(0x1B, 0x47, 0x01), null) } catch (_: Exception) {}
                    p.setFontSize(30f, null)
                    if (arrHarbor.isNotEmpty()) {
                        for (line in wrapLines(arrHarbor, W)) p.printText("$line\n", null)
                    }
                    if (arrPlanned.isNotEmpty()) {
                        for (line in wrapLines(arrPlanned, W)) p.printText("$line\n", null)
                    }
                    p.setFontSize(24f, null)
                    try { p.sendRAWData(byteArrayOf(0x1B, 0x47, 0x00), null) } catch (_: Exception) {}
                    dline(p)

                    // ----- PUTNIK / LINIJA -----
                    printMeta(p, "Putnik / Passanger", safeString(t, "ticket_type_name"), desnoUNastavku = false)
                    dline(p)
                    val lineLabel = safeString(t, "line_name").ifEmpty { safeString(t, "line_code") }
                    printMeta(p, "Linija / Line", lineLabel, desnoUNastavku = false)
                    // Dodatne karte (dojenče) nemaju svoju kartu — redak po
                    // dodatnoj na karti roditelja, kao na desku.
                    val dodatne = if (t.hasKey("dodatne")) t.getArray("dodatne") else null
                    if (dodatne != null) {
                        for (k in 0 until dodatne.size()) {
                            printMeta(p, "+ Dodatno / Extra", dodatne.getString(k) ?: "", desnoUNastavku = false)
                        }
                    }
                    dline(p)

                    // Karta za pratnju (MOSI: pratnja putuje besplatno) — jasno
                    // oznaci da se na vratima odmah vidi da je rijec o pratnji.
                    val jePratnja = safeBool(t, "seop_pratnja") ||
                        safeString(t, "ticket_type_name").contains("pratnja", ignoreCase = true)
                    if (jePratnja) {
                        p.setAlignment(1, null)
                        p.setPrinterStyle(1000, 1)
                        p.setFontSize(30f, null)
                        p.printText("PRATNJA\n", null)
                        p.setFontSize(24f, null)
                        p.setPrinterStyle(1000, 0)
                        p.setAlignment(0, null)
                        dline(p)
                    }

                    // ----- POVLAŠTENA KARTA -----
                    // Mobile API šalje SEOP polja direktno na ticket objektu (is_island,
                    // seop_card_no, seop_otok, seop_pravo) — boat-desk koristi card_data.F2
                    // koji popunjava akdCard reader. Podržavamo oba oblika.
                    val ticketTypeUpper = safeString(t, "ticket_type_name").uppercase()
                    val cardData = if (t.hasKey("card_data") && !t.isNull("card_data")) t.getMap("card_data") else null
                    val cardF2 = if (cardData != null && cardData.hasKey("F2") && !cardData.isNull("F2")) cardData.getMap("F2") else null

                    val isSeop = safeBool(t, "is_island") || ticketTypeUpper.contains("SEOP")
                    // MOSI (invalidska) kartica se prepoznaje po sustavu, ne po
                    // nazivu karte (koji je otočni tip iz cjenika) - inace bi MOSI
                    // karta na ispisu ispala kao "SEOP".
                    val jeMosi = safeString(t, "seop_sustav").equals("MOSI", ignoreCase = true) ||
                        ticketTypeUpper.contains("MOSI")
                    val seopCardNo = safeString(t, "seop_card_no")
                    val seopOtok = safeString(t, "seop_otok")
                    val seopPravo = safeString(t, "seop_pravo")

                    if (cardF2 != null && jeMosi) {
                        p.setAlignment(1, null)
                        p.printText("PODACI O POVLAŠTENOJ KARTI\n", null)
                        p.printText("MOSI\n", null)
                        p.setAlignment(0, null)
                        val name = (safeString(cardF2, "Ime") + " " + safeString(cardF2, "Prezime")).trim()
                        if (name.isNotEmpty()) p.printText(lrLine("Ime i prezime:", name) + "\n", null)
                        val oib = safeString(cardF2, "OIB"); if (oib.isNotEmpty()) p.printText(lrLine("OIB:", oib) + "\n", null)
                        val sbr = safeString(cardF2, "SBr"); if (sbr.isNotEmpty()) p.printText(lrLine("Ser. br. iskaznice:", sbr) + "\n", null)
                        val di = if (cardF2.hasKey("DatIzdavanja") && !cardF2.isNull("DatIzdavanja")) cardF2.getMap("DatIzdavanja") else null
                        if (di != null) p.printText(lrLine("Dat. izdavanja:", "${safeString(di, "Day")}/${safeString(di, "Month")}/${safeString(di, "Year")}") + "\n", null)
                        val de = if (cardF2.hasKey("DatIsteka") && !cardF2.isNull("DatIsteka")) cardF2.getMap("DatIsteka") else null
                        if (de != null) p.printText(lrLine("Vrijedi do:", "${safeString(de, "Day")}/${safeString(de, "Month")}/${safeString(de, "Year")}") + "\n", null)
                        p.lineWrap(1, null)
                        dline(p)
                    } else if ((isSeop || jeMosi) && (cardF2 != null || seopCardNo.isNotEmpty() || seopOtok.isNotEmpty())) {
                        p.setAlignment(1, null)
                        p.printText("PODACI O POVLAŠTENOJ KARTI\n", null)
                        p.printText((if (jeMosi) "MOSI" else "SEOP") + "\n", null)
                        p.setAlignment(0, null)
                        if (cardF2 != null) {
                            // Bogati card_data oblik (sa akdCard reader-a)
                            val name = (safeString(cardF2, "FirstName") + " " + safeString(cardF2, "Surname")).trim()
                            if (name.isNotEmpty()) p.printText(lrLine("Ime i prezime:", name) + "\n", null)
                            val oib = safeString(cardF2, "OIB"); if (oib.isNotEmpty()) p.printText(lrLine("OIB:", oib) + "\n", null)
                            val addr = safeString(cardF2, "PermResAddress"); if (addr.isNotEmpty()) p.printText(lrLine("Adresa:", addr) + "\n", null)
                            val mjesto = safeString(cardF2, "PermResName"); if (mjesto.isNotEmpty()) p.printText(lrLine("Mjesto:", mjesto) + "\n", null)
                            val otok = safeString(cardF2, "IslandName"); if (otok.isNotEmpty()) p.printText(lrLine("Otok:", otok) + "\n", null)
                            val sbr = safeString(cardF2, "CardNumber"); if (sbr.isNotEmpty()) p.printText(lrLine("Ser. br.:", sbr) + "\n", null)
                            val pravo = safeString(cardF2, "BasicRight"); if (pravo.isNotEmpty()) p.printText(lrLine("Osnovno pravo:", pravo) + "\n", null)
                            val di = if (cardF2.hasKey("IssuanceDate") && !cardF2.isNull("IssuanceDate")) cardF2.getMap("IssuanceDate") else null
                            if (di != null) p.printText(lrLine("Dat. izdavanja:", "${safeString(di, "Day")}/${safeString(di, "Month")}/${safeString(di, "Year")}") + "\n", null)
                            val de = if (cardF2.hasKey("ExpirationDate") && !cardF2.isNull("ExpirationDate")) cardF2.getMap("ExpirationDate") else null
                            if (de != null) p.printText(lrLine("Vrijedi do:", "${safeString(de, "Day")}/${safeString(de, "Month")}/${safeString(de, "Year")}") + "\n", null)
                        } else {
                            // Plain mobile oblik — minimalna polja iz transactions-service
                            if (seopCardNo.isNotEmpty()) p.printText(lrLine("Ser. br. iskaznice:", seopCardNo) + "\n", null)
                            if (seopOtok.isNotEmpty()) p.printText(lrLine("Otok:", seopOtok) + "\n", null)
                            if (seopPravo.isNotEmpty()) p.printText(lrLine("Osnovno pravo:", seopPravo) + "\n", null)
                        }
                        p.lineWrap(1, null)
                        dline(p)
                    } else if (cardData != null && ticketTypeUpper.contains("VIRTUAL")) {
                        p.setAlignment(1, null)
                        p.printText("PODACI O POVLAŠTENOJ KARTI\n", null)
                        p.printText("VIRTUALNA KARTICA\n", null)
                        p.setAlignment(0, null)
                        val kod = safeString(cardData, "code"); if (kod.isNotEmpty()) p.printText(lrLine("Kod:", kod) + "\n", null)
                        val pravo = safeString(cardData, "label"); if (pravo.isNotEmpty()) p.printText(lrLine("Osnovno pravo:", pravo) + "\n", null)
                        val odob = safeString(cardData, "odobrenje"); if (odob.isNotEmpty()) p.printText(lrLine("Br. odobrenja:", odob) + "\n", null)
                        val opis = safeString(cardData, "description")
                        if (opis.isNotEmpty()) {
                            p.printText("Opis:\n", null)
                            for (line in wrapLines(opis, W)) p.printText("$line\n", null)
                        }
                        p.lineWrap(1, null)
                        dline(p)
                    }

                    // ----- QR + ticket_code -----
                    p.setAlignment(1, null)
                    val qrData = listOf(
                        safeString(t, "ticket_qr"),
                        safeString(t, "ticket_uuid")
                    ).firstOrNull { it.isNotEmpty() } ?: ""
                    if (qrData.isNotEmpty()) {
                        try { printRawQR(p, qrData, 5, 49) } catch (_: Exception) {}
                    }
                    // Uz broj karte idu tri znaka koja razlikuju original od
                    // kopije. Pisu se u nastavku broja, bez razmaka i malim
                    // slovima — razmak je izgledao kao da su na karti dva
                    // podatka, a rijec je o jednom broju koji se tako prepisuje.
                    val ticketSuffix = safeString(t, "ticket_code_suffix").lowercase()
                    val ticketCode = safeString(t, "ticket_code").let {
                        if (it.isNotEmpty() && ticketSuffix.isNotEmpty()) "$it$ticketSuffix" else it
                    }
                    if (ticketCode.isNotEmpty()) {
                        // Bold + double-strike + double-height — kod karte mora biti najuočljiviji.
                        try { p.sendRAWData(byteArrayOf(0x1B, 0x47, 0x01), null) } catch (_: Exception) {}
                        p.setFontSize(34f, null)
                        p.printText("$ticketCode\n", null)
                        try { p.sendRAWData(byteArrayOf(0x1B, 0x47, 0x00), null) } catch (_: Exception) {}
                        p.setFontSize(24f, null)
                    }
                    if (safeString(t, "status") == "validated") {
                        p.setPrinterStyle(1000, 1)
                        p.setFontSize(28f, null)
                        p.printText("VALIDIRANO\n", null)
                        p.setPrinterStyle(1000, 0)
                        p.setFontSize(24f, null)
                    }
                    p.setAlignment(0, null)

                    // ----- NAPOMENA S UREĐAJA -----
                    printNapomena(p, safeString(bd, "billing_device_ticket_footer"), W)

                    // Prazni redci prije reza — inače zadnji redak sjedne
                    // pretijesno uz rub odrezanog papira.
                    p.lineWrap(4, null)
                    try { p.cutPaper(null) } catch (_: Exception) {}
                    p.exitPrinterBuffer(true)
                } catch (e: Exception) {
                    Log.e("SunmiPrint", "printTickets ticket #$i FAILED", e)
                    try { p.cutPaper(null) } catch (_: Exception) {}
                    try { p.exitPrinterBuffer(true) } catch (_: Exception) {}
                    throw e
                }
            }
            promise.resolve(true)
        } catch (e: Exception) {
            Log.e("SunmiPrint", "printTickets FAILED", e)
            promise.reject("PRINT_TICKETS_ERR", e.message)
        }
    }
}
