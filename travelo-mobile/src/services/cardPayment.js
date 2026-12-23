/**
 * Kartično plaćanje preko 7pay SoftPOS-a na terminalu.
 *
 * Tok: Firebase login (idToken) → složi se 7pay zahtjev → nativni modul pošalje
 * intent na 7pay aplikaciju i pričeka rezultat → responseCode 0 znači odobreno.
 * Sve što 7pay treba (kredencijali, partner, paket aplikacije) stiže s backenda
 * u `basicData.payment_7pay` — ništa se ne drži u kodu.
 */
import axios from 'axios';
import { NativeModules } from 'react-native';
import { ucitajSoftposProvider, providerPoPaketu } from './softposProvider';

const { SevenPay } = NativeModules;

// Testna aplikacija je zadana; produkcijska se traži kroz konfiguraciju.
const DEFAULT_PACKAGE = 'com.sevenpay.tnp_test';

export const CARD_RESPONSE_MESSAGES = {
    0: 'Transakcija je uspješna.',
    103: 'Potrebna je autorizacija putem poziva.',
    104: 'Opće odbijanje bez detalja.',
    105: 'Kartica nije podržana.',
    106: 'Transakcija nije podržana.',
    107: 'Kartica je istekla.',
    108: 'Prekoračen broj pokušaja unosa PIN-a.',
    109: 'Pogrešan PIN.',
    110: 'Kartica je blokirana.',
    111: 'Kartica prijavljena kao izgubljena.',
    112: 'Kartica prijavljena kao ukradena.',
    902: 'Greška u komunikaciji.',
    903: 'Neispravan format poruke.',
    904: 'Korisnik je prekinuo transakciju.',
    905: 'Neuspjela provjera idToken-a.',
    906: 'Sigurnosna provjera nije prošla.',
    907: 'NFC nije omogućen.',
    908: 'Neispravni podaci o trgovcu.',
    909: 'Prekoračen broj pokušaja provjere idToken-a. Potrebna je ručna reaktivacija.',
    910: 'Greška u hash validaciji.',
    911: 'Potrebna je nadogradnja aplikacije.',
};

export function cardResponseMessage(code) {
    return CARD_RESPONSE_MESSAGES[code] || `Nepoznata greška (${code})`;
}

// 7pay tip transakcije: 1 = prodaja, 3 = povrat/storno.
export const TX_SALE = 1;
export const TX_REFUND = 3;

const softPosPackage = (cfg) => cfg?.package_name || DEFAULT_PACKAGE;

// Aplikacija koja se poziva: provider odabran u servisnom izborniku ima
// prednost, inače paket iz konfiguracije. Testna aplikacija nosi i vlastiti
// (testni) OIB trgovca.
async function softPosTarget(cfg) {
    const odabran = await ucitajSoftposProvider().catch(() => null);
    if (odabran) return odabran;
    const paket = softPosPackage(cfg);
    return providerPoPaketu(paket) || { paket };
}

// Oznaka pod kojom se predstavljamo 7pay-u. Salje se na dva mjesta — u JSON
// zahtjevu i u intent extri — pa mora biti ista; stara terminalska aplikacija je
// tu slala svoj package i to je bilo usklađeno.
//
// Bez postavke ide nas vlastiti package (danas hr.koris.roko, zbog TapLinx
// kljuca). Postavlja se samo ako 7pay traži da se predstavimo tudom oznakom.
const senderAppId = (cfg) => cfg?.sender_app_id || SevenPay?.appPackage || '';

// OIB trgovca kojim se terminal predstavlja 7pay-u. Stara aplikacija ga je imala
// zakovanog; ovdje dolazi iz konfiguracije, a ako je nema pada na OIB klijenta
// iz basicData — isto sto se slalo prije.
const merchantTax = (cfg, fallback) => String(cfg?.merchant_tax_id || fallback || '');

/** Firebase idToken za 7pay — kratkotrajan, dobavlja se pri svakom plaćanju. */
async function getFirebaseIdToken(cfg) {
    const url = `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${cfg.api_key}`;
    const res = await axios.post(url, {
        email: cfg.email,
        password: cfg.password,
        returnSecureToken: true,
    }, { timeout: 15000 });
    return res.data?.idToken;
}

/** 7pay timestamp: "yyyy-MM-dd HH:mm:ss,SSS". */
function softposTimestamp(date) {
    const d = date || new Date();
    const pad = (n, w = 2) => String(n).padStart(w, '0');
    return (
        `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
        `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())},${pad(d.getMilliseconds(), 3)}`
    );
}

/** SoftPOS aplikacija koju uređaj koristi: { paket, naziv? } (izbor ili konfiguracija). */
export const softPosCilj = (paymentCfg) => softPosTarget(paymentCfg);

/** Je li 7pay aplikacija instalirana na uređaju. */
export async function isCardPaymentAvailable(paymentCfg) {
    if (!SevenPay?.isAvailable) return false;
    try {
        return await SevenPay.isAvailable((await softPosTarget(paymentCfg)).paket);
    } catch (e) {
        return false;
    }
}

/**
 * Pokreni kartično plaćanje.
 *   { ok:true, details }        — odobreno (responseCode 0)
 *   { ok:false, code, message } — odbijeno ili greška
 *
 * @param amount        iznos u eurima (npr. 3.50)
 * @param paymentCfg    basicData.payment_7pay
 * @param merchantTaxID OIB trgovca
 */
export async function payByCard({
    amount,
    paymentCfg,
    merchantTaxID,
    transactionType = TX_SALE,
    sequenceNumber = Date.now() % 100000,
    guid = '',
    reference = '',
}) {
    if (!SevenPay?.startPayment) {
        return { ok: false, code: null, message: 'Kartično plaćanje nije dostupno u ovoj verziji aplikacije.' };
    }
    if (!paymentCfg?.api_key) {
        return { ok: false, code: null, message: 'Nedostaje 7pay konfiguracija (payment_7pay).' };
    }

    let idToken;
    try {
        idToken = await getFirebaseIdToken(paymentCfg);
    } catch (e) {
        return { ok: false, code: 905, message: 'Prijava na 7pay nije uspjela.' };
    }
    if (!idToken) {
        return { ok: false, code: 905, message: 'Nije dobiven 7pay token.' };
    }

    const target = await softPosTarget(paymentCfg);

    const request = {
        partnerID: paymentCfg.partner_id || paymentCfg.partenr_id,
        merchantTaxID: target.merchantTaxId || merchantTax(paymentCfg, merchantTaxID),
        senderAppID: senderAppId(paymentCfg),
        // Verzija formata poruke — App2App specifikacija v1.2 (4.1): fiksno "1.2".
        version: paymentCfg.version || '1.2',
        ecrID: paymentCfg.ecr_id || 1234,
        sequenceNumber,
        transactionType,
        // 7pay očekuje iznos u najmanjoj jedinici valute (centima).
        transactionAmount: Math.round(Number(amount) * 100),
        amountCurrency: 978,
        timestamp: softposTimestamp(),
        idToken,
        // externalTrxReference — oznaka našeg računa, da se transakcija u 7pay
        // izvještajima poveže s računom (App2App v1.2, 4.1; polje je RFU).
        additionalData: { guid: guid || '', externalTrxReference: reference || '' },
    };

    let result;
    try {
        const raw = await SevenPay.startPayment(
            target.paket,
            JSON.stringify(request),
            senderAppId(paymentCfg),
        );
        console.log('[7pay] odgovor', target.paket, raw);
        result = JSON.parse(raw);
    } catch (e) {
        console.log('[7pay] greska', target.paket, e?.code, e?.message);
        // Nativni reject nosi JSON string u messageu kad ga 7pay vrati.
        let parsed = null;
        try {
            parsed = JSON.parse(e?.message);
        } catch (_) {}
        if (parsed) {
            result = parsed;
        } else {
            return { ok: false, code: null, message: e?.message || 'Kartično plaćanje nije uspjelo.' };
        }
    }

    const code = result?.additionalData?.responseCode ?? result?.responseCode;
    if (code === 0) {
        return { ok: true, details: result };
    }
    return { ok: false, code, message: cardResponseMessage(code), details: result };
}
