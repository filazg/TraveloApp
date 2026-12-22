const fs = require('fs');
const path = require('path');
const axios = require('axios');
const forge = require('node-forge');

const { getCoreServiceConfigData } = require('../configSyncController');
const { resetP12Cache } = require('./seopCrypto');
const { dohvatiPostavke, ocistiSpremnik, urlZaOkolinu } = require('./seopSettings');
const { pozoviSeop } = require('./restClient');
const { koristiSoap } = require('./seopProtokol');
const { spremiUBazu } = require('../certSinkronizacija');
const soapTestVeze = require('./soap/testVeze');

// Certifikati za SEOP. Ured ih učitava iz portala; datoteke ostaju na stroju na
// kojem radi ovaj servis. Kad radi više VM-ova (AKD_CERT_KEY), uz to ide i
// KRIPTIRANA kopija u bazu da je dobiju ostali — vidi certSinkronizacija.js;
// nekriptiran privatni ključ nikad ne ide u bazu. U bazi je i opis (ime
// datoteke, nositelj, rok) da se u portalu vidi što je postavljeno i dokad vrijedi.
const MAPA = path.join(__dirname, '..', '..', 'cert');

const VRSTE = {
    // klijentski certifikat s privatnim ključem — njime se potpisuje i spaja
    p12: { nastavak: '.p12', polje: 'p12_file' },
    // CA lanac SEOP poslužitelja — bez njega se server ne provjerava
    ca: { nastavak: '.crt', polje: 'ca_file' },
    // javni ključ SEOP-a — njime se provjerava potpis odgovora
    sign: { nastavak: '.cert', polje: 'sign_cert_file' },
};

const sigurnoIme = (ime, nastavak) => {
    const osnova = path.basename(String(ime || '')).replace(/[^A-Za-z0-9._-]/g, '_');
    if (!osnova) return `seop${nastavak}`;
    return osnova.includes('.') ? osnova : osnova + nastavak;
};

// Nositelj i rok valjanosti iz p12 — da ured u portalu vidi je li učitao pravi
// certifikat i kad istječe, bez otvaranja datoteke na poslužitelju.
function opisP12(putanja, lozinka) {
    const buf = fs.readFileSync(putanja);
    const asn1 = forge.asn1.fromDer(buf.toString('binary'));
    const p12 = forge.pkcs12.pkcs12FromAsn1(asn1, lozinka);
    let cert = null;
    for (const sadrzaj of p12.safeContents) {
        for (const bag of sadrzaj.safeBags) {
            if (bag.type === forge.pki.oids.certBag && !cert) cert = bag.cert;
        }
    }
    if (!cert) throw new Error('u datoteci nema certifikata');
    const nositelj = (cert.subject?.attributes || [])
        .map((a) => `${a.shortName || a.name}=${a.value}`)
        .join(', ');
    return { subject: nositelj, valid_to: cert.validity?.notAfter || null };
}

async function javiBoatServisu(izmjene) {
    const boatUrl = getCoreServiceConfigData()?.services?.boat?.url;
    if (!boatUrl) throw new Error('boat servis nije u konfiguraciji');
    const r = await axios.post(`${boatUrl}/seop_settings/cert`, izmjene, {
        timeout: 8000,
        validateStatus: () => true,
    });
    if (r.status !== 200) throw new Error(`boat servis nije spremio opis certifikata (HTTP ${r.status})`);
}

// POST /seop/cert — { vrsta, naziv, sadrzaj_base64, lozinka? }
const uploadSeopCertController = async (req, res) => {
    try {
        const data = req.body?.body || req.body || {};
        const vrsta = VRSTE[String(data.vrsta || '').toLowerCase()];
        if (!vrsta) {
            return res.status(400).json({ status: 400, data: { message: 'vrsta mora biti p12, ca ili sign' } });
        }
        if (!data.sadrzaj_base64) {
            return res.status(400).json({ status: 400, data: { message: 'nedostaje sadržaj datoteke' } });
        }

        fs.mkdirSync(MAPA, { recursive: true });
        const ime = sigurnoIme(data.naziv, vrsta.nastavak);
        const putanja = path.join(MAPA, ime);
        fs.writeFileSync(putanja, Buffer.from(String(data.sadrzaj_base64), 'base64'));

        const izmjene = { [vrsta.polje]: ime };

        if (vrsta === VRSTE.p12) {
            // Lozinka se provjerava odmah: p12 koji se ne da otvoriti ne smije
            // ostati zapisan kao ispravan, inače prva dojava pada u produkciji.
            const lozinka = String(data.lozinka ?? '');
            try {
                const opis = opisP12(putanja, lozinka);
                izmjene.p12_password = lozinka;
                izmjene.p12_subject = opis.subject;
                izmjene.p12_valid_to = opis.valid_to;
                izmjene.p12_uploaded_at = new Date();
            } catch (e) {
                fs.unlinkSync(putanja);
                return res.status(400).json({
                    status: 400,
                    data: { message: `Certifikat se ne može otvoriti: ${e.message}. Provjerite lozinku.` },
                });
            }
            resetP12Cache();
        }

        // Više VM-ova: kriptirana kopija za ostale (prije opisa, da drugi VM ne
        // dobije opis certifikata koji još nema).
        await spremiUBazu(ime, fs.readFileSync(putanja));
        await javiBoatServisu(izmjene);
        ocistiSpremnik();

        res.json({ status: 200, data: { file: ime, ...izmjene } });
    } catch (error) {
        console.log('uploadSeopCertController error:', error?.message || error);
        res.status(500).json({ status: 500, data: { message: error.message } });
    }
};

// GET /seop/cert-info — što stvarno leži na disku. Portal tako razlikuje
// "zapisano u bazi" od "datoteka postoji".
const seopCertInfoController = async (_req, res) => {
    try {
        const postavke = await dohvatiPostavke({ svjeze: true });
        const stanje = {};
        for (const [kljuc, vrsta] of Object.entries(VRSTE)) {
            const ime = postavke[vrsta.polje];
            const putanja = ime ? path.join(MAPA, path.basename(ime)) : null;
            stanje[kljuc] = {
                file: ime || null,
                postoji: !!(putanja && fs.existsSync(putanja)),
            };
        }
        res.json({
            status: 200,
            data: {
                certs: stanje,
                p12_subject: postavke.p12_subject || null,
                p12_valid_to: postavke.p12_valid_to || null,
                p12_uploaded_at: postavke.p12_uploaded_at || null,
            },
        });
    } catch (error) {
        console.log('seopCertInfoController error:', error?.message || error);
        res.status(500).json({ status: 500, data: { message: error.message } });
    }
};

// POST /seop/test-veze — dijagnostičke metode SEOP-a (diagnostix/db i diagnostix/auth).
// Vraća vrijeme iz njihove baze, pa je najjeftiniji dokaz da certifikat,
// mreža i okolina rade prije nego se pošalje ijedna prava dojava.
const seopTestVezeController = async (req, res) => {
    if (await koristiSoap()) return soapTestVeze.seopTestVezeController(req, res);
    try {
        const postavke = await dohvatiPostavke({ svjeze: true });
        if (postavke.environment === 'mock') {
            return res.json({
                status: 200,
                data: { ok: false, message: 'Okolina je "mock" — prema SEOP-u se ništa ne šalje.' },
            });
        }
        if (!postavke.p12_file) {
            return res.json({
                status: 200,
                data: { ok: false, message: 'Klijentski certifikat nije učitan.' },
            });
        }

        // db: veza, certifikat i okolina rade. auth: smije li certifikat
        // raditi poslovne pozive (povezan s brodarom u AKD-u).
        const db = await pozoviSeop({ metoda: 'diagnostix/db', httpMetoda: 'GET', putanja: '/diagnostix/db' });
        const auth = db.httpStatus === 200
            ? await pozoviSeop({ metoda: 'diagnostix/auth', httpMetoda: 'GET', putanja: '/diagnostix/auth' })
            : null;
        const ok = db.httpStatus === 200 && auth?.httpStatus === 200;
        let message;
        if (db.httpStatus !== 200) message = db.problem?.opis || `SEOP nije prihvatio poziv (HTTP ${db.httpStatus}).`;
        else if (auth.httpStatus !== 200) message = `Veza radi, ali certifikat nije ovlašten za dojave (HTTP ${auth.httpStatus}) — AKD treba omogućiti pristup za ovaj certifikat i OIB.`;
        else message = 'Veza radi — SEOP je odgovorio i certifikat je ovlašten.';
        res.json({
            status: 200,
            data: {
                ok,
                url: urlZaOkolinu(postavke),
                environment: postavke.environment,
                http: db.httpStatus,
                http_auth: auth?.httpStatus ?? null,
                message,
                odgovor: { db: db.podaci ?? db.sirovo, auth: auth ? (auth.podaci ?? auth.sirovo) : null },
            },
        });
    } catch (error) {
        console.log('seopTestVezeController error:', error?.message || error);
        res.json({ status: 200, data: { ok: false, message: error.message } });
    }
};

module.exports = {
    uploadSeopCertController,
    seopCertInfoController,
    seopTestVezeController,
};
