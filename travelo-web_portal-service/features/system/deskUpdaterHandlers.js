// Objava nove verzije desktop aplikacije (electron-updater feed).
//
// Portal (samo korisnik nfilipec) uploada tri datoteke feeda:
//   - Travelo Boat Desk Setup <v>.exe   (instalacijski paket)
//   - <isti naziv>.exe.blockmap          (za diferencijalni download)
//   - latest.yml                         (manifest s verzijom)
// pa se serviraju kao https://bookingtest.krilo.hr/desk-updates/ (nginx alias na
// DESK_UPDATES_DIR — vidi nginx snippet u komentaru dolje). Na produkciji (više
// VM-ova) feed je na DO Spaces — vidi updateStorage.js (UPDATES_STORAGE).
//
// Zašto chunked base64 preko običnog JSON-a, a ne multipart: portal ide kroz
// gateway koji tijelo pakira u {header, body} i prosljeđuje axiosom kao JSON, uz
// limit 10 MB. Multipart ne preživi, a .exe je ~110 MB — pa ga šaljemo u
// komadima (~5 MB binarno / ~6.7 MB base64, ispod limita) koje ovdje spajamo.
//
// nginx (na VM-u, unutar server bloka za bookingtest.krilo.hr):
//   location /desk-updates/ {
//       alias /opt/TraveloApp/travelo-web_portal-service/desk_updates/;
//       autoindex off;
//   }

const path = require('path');
const { storage } = require('./updateStorage');

// Tko smije objavljivati verzije. Namjerno uzak popis (zahtjev: samo nfilipec).
const ALLOWED_USERS = (process.env.DESK_UPDATER_USERS || 'nfilipec')
    .split(',').map((s) => s.trim()).filter(Boolean);

const KIND = 'desk';

// Dozvoljeni nazivi datoteka feeda — sve ostalo se odbija (nema pisanja izvan
// ovih obrazaca, ni path-traversala: uzima se samo basename).
//
// Uz same datoteke nadogradnje stoji i javni certifikat (.cer) kojim su
// potpisane: blagajna koja ga jos nema ne moze primiti auto-update, pa mora
// postojati mjesto s kojeg se skine i posadi rucno. Certifikat je javan podatak
// — privatni kljuc (.pfx) ostaje na build stroju i ovdje se nikad ne salje.
function nazivDozvoljen(name) {
    return /^latest\.yml$/i.test(name)
        || /^[\w .()-]+\.exe$/i.test(name)
        || /^[\w .()-]+\.exe\.blockmap$/i.test(name)
        || /^[\w .()-]+\.cer$/i.test(name);
}

// Certifikat nije dio manifesta: ne govori koja je verzija aktualna, nego cime
// je potpisana. Zato prezivljava praznjenje feeda — inace bi se uklanjanjem
// stare verzije izgubio i jedini nacin da stroj bez certa uopce dode do njega.
function jeCertifikat(name) {
    return /\.cer$/i.test(name);
}

function jeAdmin(req) {
    const username = req.body?.header?.username;
    return !!username && ALLOWED_USERS.includes(username);
}

// latest.yml se sprema kao STAGED (latest.yml.staged) — objava je inicijalno
// NEAKTIVNA dok se ne uključi prekidačem (aktivacija je preimenuje u latest.yml
// koju electron-updater onda vidi). exe i blockmap idu pod svojim imenom
// (serviraju se, ali bez latest.yml nema update-a).
const ciljniNaziv = (filename) => (filename.toLowerCase() === 'latest.yml' ? 'latest.yml.staged' : filename);

// Prima jedan komad datoteke. Tijelo (req.body.body): { filename, index, total,
// dataB64, upload_id }. upload_id dolazi iz odgovora na prvi komad (Spaces) i
// vraća se uz ostale; na disku se ne koristi.
const handleDeskUpdaterUpload = async (req, res) => {
    try {
        if (!jeAdmin(req)) {
            return res.status(403).send({ status: 403, data: { message: 'Pristup ograničen.' } });
        }
        const payload = req.body?.body || req.body || {};
        const filename = path.basename(String(payload.filename || ''));
        const index = Number(payload.index);
        const total = Number(payload.total);
        const dataB64 = payload.dataB64;

        if (!nazivDozvoljen(filename)) {
            return res.status(400).send({ status: 400, data: { message: `Nedozvoljen naziv datoteke: ${filename}` } });
        }
        if (!Number.isInteger(index) || !Number.isInteger(total) || index < 0 || total < 1 || index >= total) {
            return res.status(400).send({ status: 400, data: { message: 'Neispravan index/total komada.' } });
        }
        if (typeof dataB64 !== 'string') {
            return res.status(400).send({ status: 400, data: { message: 'Nedostaje sadržaj komada.' } });
        }

        const r = await storage().upload(KIND, ciljniNaziv(filename), index, total, Buffer.from(dataB64, 'base64'), payload.upload_id, payload.upload_parts);
        return res.send({
            status: 200,
            data: {
                message: r.finished ? `Spremljeno: ${filename}` : 'ok',
                filename, received: index + 1, total, finished: r.finished, upload_id: r.upload_id || null, upload_parts: r.upload_parts || null,
            },
        });
    } catch (error) {
        console.log('handleDeskUpdaterUpload error:', error?.message || error);
        return res.status(500).send({ status: 500, data: { message: error?.message || 'Greška pri uploadu.' } });
    }
};

// Popis trenutnih datoteka feeda (za prikaz što je objavljeno).
const handleDeskUpdaterList = async (req, res) => {
    try {
        if (!jeAdmin(req)) {
            return res.status(403).send({ status: 403, data: { message: 'Pristup ograničen.' } });
        }
        const st = storage();
        const files = (await st.list(KIND))
            .map((f) => ({ ...f, url: st.publicUrl(KIND, f.name) }))
            .sort((a, b) => a.name.localeCompare(b.name));

        // Aktivno = servirana latest.yml postoji (electron-updater je vidi).
        // Verziju čitamo iz aktivne, a ako nije aktivna, iz staged kopije.
        const active = files.some((f) => f.name === 'latest.yml');
        let version = null;
        const yml = active ? 'latest.yml' : (files.some((f) => f.name === 'latest.yml.staged') ? 'latest.yml.staged' : null);
        if (yml) {
            const m = String(await st.readText(KIND, yml) || '').match(/^version:\s*(.+)$/m);
            if (m) version = m[1].trim();
        }
        return res.send({ status: 200, data: { files, version, active } });
    } catch (error) {
        console.log('handleDeskUpdaterList error:', error?.message || error);
        return res.status(500).send({ status: 500, data: { message: error?.message || 'Greška pri dohvatu popisa.' } });
    }
};

// Uklanjanje s feeda (deaktivacija). Tijelo (req.body.body): { filename } za
// jednu datoteku, ili { all: true } da se feed potpuno isprazni. Micanjem
// latest.yml electron-updater više ne nudi update; ostale se brišu da ne visi
// veliki .exe. Instalirane blagajne ostaju na svojoj verziji (nema downgrade-a).
const handleDeskUpdaterDelete = async (req, res) => {
    try {
        if (!jeAdmin(req)) {
            return res.status(403).send({ status: 403, data: { message: 'Pristup ograničen.' } });
        }
        const st = storage();
        const payload = req.body?.body || req.body || {};
        const removed = [];

        if (payload.all) {
            for (const f of await st.list(KIND)) {
                // Certifikat ostaje: on nije verzija nego preduvjet da ijedna
                // verzija prode. Uklanja se pojedinacno, kad se mijenja cert.
                if (jeCertifikat(f.name)) continue;
                if (await st.remove(KIND, f.name)) removed.push(f.name);
            }
            return res.send({ status: 200, data: { message: 'Feed je ispražnjen (aplikacija deaktivirana); certifikat je ostao.', removed } });
        }

        const filename = path.basename(String(payload.filename || ''));
        if (!nazivDozvoljen(filename) && filename !== 'latest.yml.staged') {
            return res.status(400).send({ status: 400, data: { message: `Nedozvoljen naziv datoteke: ${filename}` } });
        }
        if (await st.remove(KIND, filename)) removed.push(filename);
        return res.send({ status: 200, data: { message: removed.length ? `Uklonjeno: ${filename}` : 'Datoteka ne postoji.', removed } });
    } catch (error) {
        console.log('handleDeskUpdaterDelete error:', error?.message || error);
        return res.status(500).send({ status: 500, data: { message: error?.message || 'Greška pri uklanjanju.' } });
    }
};

// Aktivacija/deaktivacija objave BEZ ponovnog uploada. Tijelo: { active }.
// active=true: latest.yml.staged -> latest.yml (electron-updater je vidi).
// active=false: latest.yml -> latest.yml.staged (nadogradnja se više ne nudi;
// exe/blockmap ostaju, pa ponovna aktivacija ne traži novi upload).
const handleDeskUpdaterActivate = async (req, res) => {
    try {
        if (!jeAdmin(req)) {
            return res.status(403).send({ status: 403, data: { message: 'Pristup ograničen.' } });
        }
        const st = storage();
        const wantActive = !!(req.body?.body || req.body || {}).active;
        const live = await st.exists(KIND, 'latest.yml');
        const staged = await st.exists(KIND, 'latest.yml.staged');

        if (wantActive) {
            if (staged) {
                await st.rename(KIND, 'latest.yml.staged', 'latest.yml');
            } else if (!live) {
                return res.status(400).send({ status: 400, data: { message: 'Nema objavljene verzije za aktivaciju.' } });
            }
            return res.send({ status: 200, data: { message: 'Aktivirano — blagajne će povući verziju kod prijave.', active: true } });
        }

        if (live) await st.rename(KIND, 'latest.yml', 'latest.yml.staged');
        return res.send({ status: 200, data: { message: 'Deaktivirano — nadogradnja se više ne nudi.', active: false } });
    } catch (error) {
        console.log('handleDeskUpdaterActivate error:', error?.message || error);
        return res.status(500).send({ status: 500, data: { message: error?.message || 'Greška pri promjeni statusa.' } });
    }
};

module.exports = { handleDeskUpdaterUpload, handleDeskUpdaterList, handleDeskUpdaterDelete, handleDeskUpdaterActivate };
