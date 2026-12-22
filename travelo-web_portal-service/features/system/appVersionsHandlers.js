// Sistem → Verzije aplikacija (desk + mobile) i Sistem → Uređaji i verzije.
//
//  - pravila nadogradnje (koja je verzija aktualna i koliko je hitna) čuva
//    auth-service (tablica app_versions); terminal ih dobije uz heartbeat;
//  - APK mobilne aplikacije stoji na vlastitom feedu — na testu mapa
//    MOBILE_UPDATES_DIR koju nginx servira kao /mobile-updates/ (isto kao
//    /desk-updates/), na produkciji DO Spaces (updateStorage.js):
//
//   location /mobile-updates/ {
//       alias /opt/TraveloApp/travelo-web_portal-service/mobile_updates/;
//       autoindex off;
//   }
//
// Upload APK-a ide u komadima (base64 u JSON-u), isto kao desk feed — gateway
// ne propušta multipart, a JSON limit je 10 MB.

const path = require('path');
const axios = require('axios');
const { storage } = require('./updateStorage');
const { getMainServiceConfigData } = require('../../controllers/configServices/configSyncController');

const ALLOWED_USERS = (process.env.DESK_UPDATER_USERS || 'nfilipec')
    .split(',').map((s) => s.trim()).filter(Boolean);
const AUTH_TIMEOUT_MS = 20000;

const KIND = 'mobile';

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
            const info = await storage().info(KIND, ime);
            if (!info) return res.status(400).send({ status: 400, data: { message: `APK ${ime} nije na feedu — učitaj ga ponovno.` } });
            b.file_name = ime;
            b.file_size = info.size;
            b.file_sha256 = info.sha256;
            // Adresa s koje uređaj preuzima (Spaces: puna adresa; disk: putanja
            // na domeni gatewaya).
            b.file_url = storage().publicUrl(KIND, ime);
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

// Komad APK-a: { filename, index, total, dataB64, upload_id }. Zadnji komad
// vrati sha256 i veličinu datoteke na feedu.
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

        const st = storage();
        const r = await st.upload(KIND, filename, index, total, Buffer.from(b.dataB64, 'base64'), b.upload_id, b.upload_parts);
        if (!r.finished) return res.send({ status: 200, data: { received: index + 1, total, finished: false, upload_id: r.upload_id || null, upload_parts: r.upload_parts || null } });
        const info = await st.info(KIND, filename);
        return res.send({ status: 200, data: { finished: true, filename, size: info?.size, sha256: info?.sha256 } });
    } catch (error) {
        console.log('handleMobileApkUpload error:', error?.message || error);
        return res.status(500).send({ status: 500, data: { message: error?.message || 'Greška pri uploadu.' } });
    }
};

const handleMobileApkList = async (req, res) => {
    try {
        if (!jeAdmin(req)) return zabranjeno(res);
        const st = storage();
        const files = (await st.list(KIND))
            .filter((f) => nazivApka(f.name))
            .map((f) => ({ ...f, url: st.publicUrl(KIND, f.name) }))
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
        const postoji = await storage().remove(KIND, filename);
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
