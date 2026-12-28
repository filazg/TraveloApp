// Sistem → Web Page API: ključevi za javnu web stranicu klijenta (x-api-key
// na web-sales /web_page_*). Čuva ih auth-service (samo hash); ovdje samo
// prolaz za administratora.
const axios = require('axios');
const { getMainServiceConfigData } = require('../../controllers/configServices/configSyncController');

const ALLOWED_USERS = (process.env.DESK_UPDATER_USERS || 'nfilipec')
    .split(',').map((s) => s.trim()).filter(Boolean);
const AUTH_TIMEOUT_MS = 20000;

const korisnik = (req) => req.body?.header?.username;
const jeAdmin = (req) => !!korisnik(req) && ALLOWED_USERS.includes(korisnik(req));
const tijelo = (req) => req.body?.body || {};
const zabranjeno = (res) => res.status(403).send({ status: 403, data: { message: 'Pristup ograničen.' } });
const authUrl = () => getMainServiceConfigData().services.auth.url;

const posaljiGresku = (res, error, opcenito) => {
    const st = error?.response?.status;
    const msg = error?.response?.data?.message;
    if (st && st < 500 && msg) return res.status(st).send({ status: st, data: { message: msg } });
    console.log(opcenito, error?.message || error);
    return res.status(500).send({ status: 500, data: { message: opcenito } });
};

const handleListWebPageApiKeys = async (req, res) => {
    try {
        if (!jeAdmin(req)) return zabranjeno(res);
        const r = await axios.get(authUrl() + '/admin/web_page_api_keys', { timeout: AUTH_TIMEOUT_MS });
        return res.send({ status: 200, data: { keys: r.data?.keys || [] } });
    } catch (error) {
        return posaljiGresku(res, error, 'Greška pri dohvatu ključeva.');
    }
};

const handleCreateWebPageApiKey = async (req, res) => {
    try {
        if (!jeAdmin(req)) return zabranjeno(res);
        const b = tijelo(req);
        const r = await axios.post(authUrl() + '/admin/web_page_api_keys/create',
            { naziv: b.naziv, allowed_origins: b.allowed_origins, username: korisnik(req) },
            { timeout: AUTH_TIMEOUT_MS });
        return res.send({ status: 200, data: { key: r.data?.key, api_key: r.data?.api_key } });
    } catch (error) {
        return posaljiGresku(res, error, 'Greška pri izradi ključa.');
    }
};

const handleSaveWebPageApiKey = async (req, res) => {
    try {
        if (!jeAdmin(req)) return zabranjeno(res);
        const b = tijelo(req);
        const r = await axios.post(authUrl() + '/admin/web_page_api_keys/save',
            { id: b.id, naziv: b.naziv, allowed_origins: b.allowed_origins, is_active: b.is_active },
            { timeout: AUTH_TIMEOUT_MS });
        return res.send({ status: 200, data: { key: r.data?.key } });
    } catch (error) {
        return posaljiGresku(res, error, 'Greška pri spremanju ključa.');
    }
};

const handleDeleteWebPageApiKey = async (req, res) => {
    try {
        if (!jeAdmin(req)) return zabranjeno(res);
        const r = await axios.post(authUrl() + '/admin/web_page_api_keys/delete', { id: tijelo(req).id }, { timeout: AUTH_TIMEOUT_MS });
        return res.send({ status: 200, data: { deleted: r.data?.deleted || 0 } });
    } catch (error) {
        return posaljiGresku(res, error, 'Greška pri brisanju ključa.');
    }
};

module.exports = { handleListWebPageApiKeys, handleCreateWebPageApiKey, handleSaveWebPageApiKey, handleDeleteWebPageApiKey };
