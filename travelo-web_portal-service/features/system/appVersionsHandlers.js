// Sistem → Verzije aplikacija (desk + mobile) i Sistem → Uređaji i verzije.
//
//  - pravila nadogradnje (koja je verzija aktualna i koliko je hitna) čuva
//    auth-service (tablica app_versions); terminal ih dobije uz heartbeat;
//  - APK mobilne aplikacije stoji na vlastitom feedu: mapa MOBILE_UPDATES_DIR
//    koju nginx servira kao /mobile-updates/ (isto kao /desk-updates/):
//
//   location /mobile-updates/ {
//       alias /opt/TraveloApp/travelo-web_portal-service/mobile_updates/;
//       autoindex off;
//   }
//
// Upload APK-a ide u komadima (base64 u JSON-u), isto kao desk feed — gateway
// ne propušta multipart, a JSON limit je 10 MB.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const axios = require('axios');
const { getMainServiceConfigData } = require('../../controllers/configServices/configSyncController');

const ALLOWED_USERS = (process.env.DESK_UPDATER_USERS || 'nfilipec')
    .split(',').map((s) => s.trim()).filter(Boolean);
const AUTH_TIMEOUT_MS = 20000;

const MOBILE_UPDATES_DIR = process.env.MOBILE_UPDATES_DIR
    || path.join(__dirname, '..', '..', 'mobile_updates');
const TMP_DIR = path.join(MOBILE_UPDATES_DIR, '.uploading');

const korisnik = (req) => req.body?.header?.username;
const jeAdmin = (req) => !!korisnik(req) && ALLOWED_USERS.includes(korisnik(req));
const tijelo = (req) => req.body?.body || {};
const zabranjeno = (res) => res.status(403).send({ status: 403, data: { message: 'Pristup ograničen.' } });
const authUrl = () => getMainServiceConfigData().services.auth.url;

// Poruka greške iz auth-servisa (400 s porukom) ili općenita.
const posaljiGresku = (res, error, opcenito) => {
    const st = error?.response?.status;
    const msg = error?.response?.data?.message;
    if (st && st < 500 && msg) return res.status(st).send({ status: st, data: { message: msg } });
    console.log(opcenito, error?.message || error);
    return res.status(500).send({ status: 500, data: { message: opcenito } });
};

// ── Pravila verzija ─────────────────────────────────────────────────────────

const handleListAppVersions = async (req, res) => {
    try {
        if (!jeAdmin(req)) return zabranjeno(res);
        const r = await axios.get(authUrl() + '/admin/app_versions', { timeout: AUTH_TIMEOUT_MS });
        return res.send({ status: 200, data: { versions: r.data?.versions || [] } });
    } catch (error) {
        return posaljiGresku(res, error, 'Greška pri dohvatu verzija.');
    }
};

const handleSaveAppVersion = async (req, res) => {
    try {
        if (!jeAdmin(req)) return zabranjeno(res);
        const b = tijelo(req);
        // APK mora stvarno postojati na feedu — inače bi terminali dobili
        // poveznicu koja ne vodi nikamo.
        if (b.client === 'mobile' && b.file_name) {
            const ime = path.basename(String(b.file_name));
            const p = path.join(MOBILE_UPDATES_DIR, ime);
            if (!fs.existsSync(p)) return res.status(400).send({ status: 400, data: { message: `APK ${ime} nije na feedu — učitaj ga ponovno.` } });
            b.file_name = ime;
            b.file_size = fs.statSync(p).size;
            b.file_sha256 = await sha256(p);
        }
        const r = await axios.post(authUrl() + '/admin/app_versions', { ...b, username: korisnik(req) }, { timeout: AUTH_TIMEOUT_MS });
        return res.send({ status: 200, data: { version: r.data?.version } });
    } catch (error) {
        return posaljiGresku(res, error, 'Greška pri spremanju verzije.');
    }
};

const handleDeleteAppVersion = async (req, res) => {
    try {
        if (!jeAdmin(req)) return zabranjeno(res);
        const r = await axios.post(authUrl() + '/admin/app_versions/delete', { id: tijelo(req).id }, { timeout: AUTH_TIMEOUT_MS });
        return res.send({ status: 200, data: r.data || {} });
    } catch (error) {
        return posaljiGresku(res, error, 'Greška pri brisanju verzije.');
    }
};

// Zadnje stanje po uređaju (SN, zadnje spajanje, promjena verzije, pravilo).
const handleGetDeviceStates = async (req, res) => {
    try {
        if (!jeAdmin(req)) return zabranjeno(res);
        const r = await axios.get(authUrl() + '/admin/device_states', { timeout: AUTH_TIMEOUT_MS });
        return res.send({ status: 200, data: { devices: r.data?.devices || [] } });
    } catch (error) {
        return posaljiGresku(res, error, 'Greška pri dohvatu uređaja.');
    }
};

// ── APK feed mobilne aplikacije ─────────────────────────────────────────────

const nazivApka = (name) => /^[\w .()-]+\.apk$/i.test(name);
const osiguran = (dir) => { if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true }); };

function sha256(p) {
    return new Promise((resolve, reject) => {
        const h = crypto.createHash('sha256');
        fs.createReadStream(p).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
    });
}

// Komad APK-a: { filename, index, total, dataB64 }. Zadnji komad preseli
// datoteku na feed i vrati njen sha256 i veličinu.
const handleMobileApkUpload = async (req, res) => {
    try {
        if (!jeAdmin(req)) return zabranjeno(res);
        const b = tijelo(req);
        const filename = path.basename(String(b.filename || ''));
        const index = Number(b.index);
        const total = Number(b.total);
        if (!nazivApka(filename)) return res.status(400).send({ status: 400, data: { message: `Nedozvoljen naziv datoteke: ${filename}` } });
        if (!Number.isInteger(index) || !Number.isInteger(total) || index < 0 || total < 1 || index >= total) {
            return res.status(400).send({ status: 400, data: { message: 'Neispravan index/total komada.' } });
        }
        if (typeof b.dataB64 !== 'string') return res.status(400).send({ status: 400, data: { message: 'Nedostaje sadržaj komada.' } });

        osiguran(MOBILE_UPDATES_DIR);
        osiguran(TMP_DIR);
        const tmpPath = path.join(TMP_DIR, filename + '.part');
        const buf = Buffer.from(b.dataB64, 'base64');
        if (index === 0) fs.writeFileSync(tmpPath, buf);
        else fs.appendFileSync(tmpPath, buf);

        if (index < total - 1) return res.send({ status: 200, data: { received: index + 1, total, finished: false } });

        const finalPath = path.join(MOBILE_UPDATES_DIR, filename);
        if (fs.existsSync(finalPath)) fs.rmSync(finalPath, { force: true });
        fs.renameSync(tmpPath, finalPath);
        const size = fs.statSync(finalPath).size;
        return res.send({ status: 200, data: { finished: true, filename, size, sha256: await sha256(finalPath) } });
    } catch (error) {
        console.log('handleMobileApkUpload error:', error?.message || error);
        return res.status(500).send({ status: 500, data: { message: error?.message || 'Greška pri uploadu.' } });
    }
};

const handleMobileApkList = async (req, res) => {
    try {
        if (!jeAdmin(req)) return zabranjeno(res);
        if (!fs.existsSync(MOBILE_UPDATES_DIR)) return res.send({ status: 200, data: { files: [] } });
        const files = fs.readdirSync(MOBILE_UPDATES_DIR)
            .filter((f) => nazivApka(f) && fs.statSync(path.join(MOBILE_UPDATES_DIR, f)).isFile())
            .map((f) => {
                const st = fs.statSync(path.join(MOBILE_UPDATES_DIR, f));
                return { name: f, size: st.size, updated_at: st.mtime };
            })
            .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));
        return res.send({ status: 200, data: { files } });
    } catch (error) {
        console.log('handleMobileApkList error:', error?.message || error);
        return res.status(500).send({ status: 500, data: { message: 'Greška pri dohvatu popisa.' } });
    }
};

const handleMobileApkDelete = async (req, res) => {
    try {
        if (!jeAdmin(req)) return zabranjeno(res);
        const filename = path.basename(String(tijelo(req).filename || ''));
        if (!nazivApka(filename)) return res.status(400).send({ status: 400, data: { message: `Nedozvoljen naziv datoteke: ${filename}` } });
        const p = path.join(MOBILE_UPDATES_DIR, filename);
        const postoji = fs.existsSync(p);
        if (postoji) fs.rmSync(p, { force: true });
        return res.send({ status: 200, data: { message: postoji ? `Uklonjeno: ${filename}` : 'Datoteka ne postoji.' } });
    } catch (error) {
        console.log('handleMobileApkDelete error:', error?.message || error);
        return res.status(500).send({ status: 500, data: { message: 'Greška pri uklanjanju.' } });
    }
};

module.exports = {
    handleListAppVersions,
    handleSaveAppVersion,
    handleDeleteAppVersion,
    handleGetDeviceStates,
    handleMobileApkUpload,
    handleMobileApkList,
    handleMobileApkDelete,
};
