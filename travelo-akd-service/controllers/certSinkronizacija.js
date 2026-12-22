// AKD certifikati (SEOP, MOSI) na više app VM-ova.
//
// Certifikat se učitava kroz portal i zapisuje u akd/cert na VM-u na koji je
// stigao upload. Kad radi više VM-ova iza load balancera, ostali ga moraju
// dobiti — inače dojave s njih padaju. Zato se uz upload sprema i KRIPTIRANA
// kopija u boat bazu (tablica akd_cert_files), a svaki akd pri startu i svake
// minute usporedi popis u bazi sa svojom mapom i preuzme ono što nedostaje ili
// se promijenilo. Čitači certifikata (desetak mjesta, sinkrono s diska) se ne
// mijenjaju — mapa je ista na svim VM-ovima.
//
// Ključ: env AKD_CERT_KEY — 32 bajta kao hex (64 znaka) ili base64, ISTI na
// svim VM-ovima, nikad u bazi ni u repou (npr. `openssl rand -hex 32`). Privatni
// ključ certifikata u bazi je samo kriptiran (AES-256-GCM): baza ili dump bez
// AKD_CERT_KEY ga ne otkrivaju.
//
// Bez AKD_CERT_KEY (test, jedan VM) ništa se ne sprema u bazu ni preuzima —
// certifikat ostaje samo na disku, kao dosad.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const axios = require('axios');
const { getCoreServiceConfigData } = require('./configSyncController');

const MAPA = path.join(__dirname, '..', 'cert');
const RAZMAK_MS = 60 * 1000;

let kljucCache;
const kljuc = () => {
    if (kljucCache !== undefined) return kljucCache;
    const v = String(process.env.AKD_CERT_KEY || '').trim();
    let k = null;
    if (/^[0-9a-f]{64}$/i.test(v)) k = Buffer.from(v, 'hex');
    else if (v) {
        const b = Buffer.from(v, 'base64');
        if (b.length === 32) k = b;
    }
    if (v && !k) console.log('[akd-cert] AKD_CERT_KEY nije ispravan (treba 32 bajta, hex ili base64) — sinkronizacija isključena');
    kljucCache = k;
    return k;
};

const ukljuceno = () => !!kljuc();

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

const kriptiraj = (buf) => {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', kljuc(), iv);
    const podaci = Buffer.concat([c.update(buf), c.final()]);
    return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${podaci.toString('base64')}`;
};

const dekriptiraj = (str) => {
    const [v, iv, tag, podaci] = String(str || '').split(':');
    if (v !== 'v1') throw new Error('nepoznat zapis');
    const d = crypto.createDecipheriv('aes-256-gcm', kljuc(), Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(podaci, 'base64')), d.final()]);
};

const boatUrl = () => {
    const url = getCoreServiceConfigData()?.services?.boat?.url;
    if (!url) throw new Error('boat servis nije u konfiguraciji');
    return url;
};

// Upload kroz portal: kriptirana kopija u bazu, da je dobiju i ostali VM-ovi.
// Greška se javlja pozivatelju — certifikat koji ostane samo na jednom VM-u
// znači dojave koje padaju ovisno o tome kamo ih load balancer pošalje.
async function spremiUBazu(ime, buf) {
    if (!ukljuceno()) return false;
    const r = await axios.post(`${boatUrl()}/akd_cert_files`, {
        name: path.basename(ime),
        sadrzaj: kriptiraj(buf),
        sha256: sha256(buf),
    }, { timeout: 8000, validateStatus: () => true });
    if (r.status !== 200) throw new Error(`certifikat nije spremljen za ostale poslužitelje (HTTP ${r.status})`);
    return true;
}

const lokalniHash = (putanja) => {
    try { return sha256(fs.readFileSync(putanja)); } catch (_) { return null; }
};

let promjena = () => {};

// Preuzmi iz baze ono čega u mapi nema ili je drukčije. Vraća broj
// zamijenjenih datoteka.
async function sinkroniziraj() {
    if (!ukljuceno()) return 0;
    const r = await axios.get(`${boatUrl()}/akd_cert_files`, { timeout: 8000 });
    const popis = r.data?.data?.files || [];
    let zamijenjeno = 0;
    for (const f of popis) {
        const ime = path.basename(String(f.name || ''));
        if (!ime) continue;
        const putanja = path.join(MAPA, ime);
        if (lokalniHash(putanja) === f.sha256) continue;
        const z = await axios.get(`${boatUrl()}/akd_cert_files/${encodeURIComponent(ime)}`, { timeout: 8000 });
        const buf = dekriptiraj(z.data?.data?.file?.sadrzaj);
        if (sha256(buf) !== f.sha256) throw new Error(`${ime}: sadržaj ne odgovara zapisu`);
        fs.mkdirSync(MAPA, { recursive: true });
        const tmp = putanja + '.novo';
        fs.writeFileSync(tmp, buf, { mode: 0o600 });
        fs.renameSync(tmp, putanja);
        zamijenjeno++;
        console.log(`[akd-cert] preuzet ${ime}`);
    }
    if (zamijenjeno) promjena();
    return zamijenjeno;
}

// naPromjenu: ispražnjava međuspremnike učitanih certifikata nakon zamjene.
function pokreniSinkronizaciju(naPromjenu) {
    if (!ukljuceno()) {
        console.log('[akd-cert] AKD_CERT_KEY nije postavljen — certifikati samo na ovom stroju (jedan VM)');
        return;
    }
    if (typeof naPromjenu === 'function') promjena = naPromjenu;
    const korak = () => sinkroniziraj().catch((e) => console.log('[akd-cert] sinkronizacija nije uspjela:', e?.message || e));
    korak();
    setInterval(korak, RAZMAK_MS).unref?.();
}

module.exports = { spremiUBazu, sinkroniziraj, pokreniSinkronizaciju, ukljuceno, kriptiraj, dekriptiraj };
