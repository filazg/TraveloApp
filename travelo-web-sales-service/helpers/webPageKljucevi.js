// Ključevi Web Page API-ja (x-api-key na /web_page_*).
//
// Izvori, oba vrijede istovremeno:
//   1. PARTNER_API_KEY u okolini (kao dosad; više odvojeno zarezom)
//   2. Sistem → Web Page API u portalu — auth-service čuva samo SHA-256 ključa;
//      ovaj modul svakih OSVJEZI_MS povuče aktivne (hash + dopušteni origini)
//   PARTNER_ALLOWED_ORIGINS (okolina) + origini aktivnih ključeva iz portala
//   zajedno čine popis adresa koje preglednik smije koristiti (CORS).
//
// Broj poziva po ključu iz portala zbraja se u memoriji i šalje auth-servisu
// otprilike jednom u minuti (zadnje korištenje + ukupno). Ključ se nikad ne
// ispisuje u log.
const crypto = require('crypto');
const axios = require('axios');
const { getMainServiceConfigData } = require('../controllers/configSyncController');

const OSVJEZI_MS = 60 * 1000;
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const lista = (v) => String(v || '').split(',').map((x) => x.trim().replace(/\/$/, '')).filter(Boolean);

const ENV_KLJUCEVI = lista(process.env.PARTNER_API_KEY);
const ENV_ORIGINI = lista(process.env.PARTNER_ALLOWED_ORIGINS);

let izPortala = new Map();     // hash → id
let originiPortala = new Set();
let ucitano = false;
const potrosnja = new Map();   // id → { calls, last }

const authUrl = () => getMainServiceConfigData()?.services?.auth?.url;

const osvjezi = async () => {
    const url = authUrl();
    if (!url) return;
    try {
        const r = await axios.get(url + '/internal/web_page_api_keys', { timeout: 8000 });
        const kljucevi = Array.isArray(r.data?.keys) ? r.data.keys : [];
        izPortala = new Map(kljucevi.map((k) => [k.hash, k.id]));
        originiPortala = new Set(kljucevi.flatMap((k) => (k.origins || []).map((o) => String(o).replace(/\/$/, ''))));
        ucitano = true;
    } catch (e) {
        // Zadrži zadnji poznati popis — kratki ispad auth-servisa ne smije
        // isključiti web stranicu.
        console.log('web_page kljucevi: osvjezavanje nije uspjelo:', e?.message || e);
    }
};

const posaljiPotrosnju = async () => {
    const url = authUrl();
    if (!url || !potrosnja.size) return;
    const usage = Object.fromEntries(potrosnja);
    potrosnja.clear();
    try {
        await axios.post(url + '/internal/web_page_api_keys/usage', { usage }, { timeout: 8000 });
    } catch (e) {
        console.log('web_page kljucevi: slanje potrosnje nije uspjelo:', e?.message || e);
    }
};

// Pokreće se nakon sinkronizacije konfiguracije (auth adresa mora biti poznata).
const pokreni = () => {
    osvjezi();
    setInterval(() => { osvjezi(); posaljiPotrosnju(); }, OSVJEZI_MS).unref();
};

// 'env' | id ključa iz portala | null (nevaljan)
const provjeri = (apiKey) => {
    if (!apiKey) return null;
    if (ENV_KLJUCEVI.includes(apiKey)) return 'env';
    const id = izPortala.get(sha256(apiKey));
    if (id === undefined) return null;
    const p = potrosnja.get(id) || { calls: 0, last: null };
    p.calls += 1;
    p.last = new Date().toISOString();
    potrosnja.set(id, p);
    return id;
};

const dopustenOrigin = (origin) => ENV_ORIGINI.includes(origin) || originiPortala.has(origin);
const imaKljuceva = () => ENV_KLJUCEVI.length > 0 || izPortala.size > 0;

module.exports = { pokreni, provjeri, dopustenOrigin, imaKljuceva, ucitanoIzPortala: () => ucitano };
