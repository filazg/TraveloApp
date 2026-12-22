import axios from 'axios';
import { DEFAULT_GATEWAY_URL, ENDPOINTS } from './config';
import { javiIstekSesije } from './sessionEvents';
import {
    loadGateway, loadToken, saveGateway, saveToken, clearToken, saveTid, loadTid,
    loadRefreshToken, saveRefreshToken, clearRefreshToken,
} from '../db/repo';

// Shared axios instance. Base URL and token are injected from SQLite (via repo)
// on each request via interceptor so we don't have to restart the app after pairing.
const api = axios.create({ timeout: 20000 });

// DEV override — debug build ide na fiksni gateway, ne na upareni iz SQLite-a.
// Trenutno je uperen na LOKALNI terminals gateway (LAN IP ovog PC-a), da mobilna
// gađa lokalni backend s SEOP hookovima i lokalnim akd/certom. Za test protiv
// DO test okruženja vrati 'https://bookingtest.krilo.hr/app'.
// Production build (__DEV__ = false) koristi SQLite gateway.
const DEV_GATEWAY = 'http://localhost:5100';

api.interceptors.request.use(async (cfg) => {
    const gw = __DEV__ ? DEV_GATEWAY : ((await loadGateway()) || DEFAULT_GATEWAY_URL);
    cfg.baseURL = gw;
    if (!cfg.headers?.skipAuth) {
        const token = await loadToken();
        if (token) cfg.headers.Authorization = `Bearer ${token}`;
    }
    return cfg;
});

// Tiha obnova access tokena na 401. Interceptor dira ISKLJUČIVO tokene —
// nikad TID, transakcije, offline red ni smjene. Pri neuspjelom refreshu briše
// samo access + refresh token; ponovno uparivanje/prijava se okidaju drugdje
// (autoPair pri sljedećem pokretanju).
let refreshing = null; // in-flight refresh promise (dijeli ga više paralelnih 401)

async function runRefresh() {
    const refreshToken = await loadRefreshToken();
    if (!refreshToken) return null;
    // skipAuth: ne šaljemo (istekli) Bearer; ovaj poziv preskače interceptor petlju.
    const resp = await api.post(
        ENDPOINTS.terminalRefresh,
        { refresh_token: refreshToken },
        { headers: { skipAuth: true } },
    );
    const body = resp?.data?.data || resp?.data || {};
    if (!body.token) return null;
    await saveToken(body.token);
    if (body.refresh_token) await saveRefreshToken(body.refresh_token);
    return body.token;
}

api.interceptors.response.use(
    (response) => response,
    async (error) => {
        const cfg = error?.config;
        const status = error?.response?.status;

        // Ne diraj: ne-401, sam refresh poziv, skipAuth zahtjevi, već pokušani retry.
        if (
            status !== 401 ||
            !cfg ||
            cfg._retry ||
            cfg.headers?.skipAuth ||
            (cfg.url && cfg.url.includes(ENDPOINTS.terminalRefresh))
        ) {
            return Promise.reject(error);
        }

        try {
            // Jedan in-flight refresh dijele svi paralelni 401-i.
            if (!refreshing) refreshing = runRefresh();
            const newToken = await refreshing;
            refreshing = null;

            if (!newToken) {
                // Nema/nevaljan refresh — kredencijali su istekli. Access token
                // ostaje spremljen: bez njega bi aplikacija pri sljedećem
                // pokretanju pala na uparivanje i tražila TID (a s krivim TID-om
                // dobila tuđi uređaj). Umjesto toga traži se novi OTP za isti TID.
                await clearRefreshToken();
                javiIstekSesije();
                return Promise.reject(error);
            }

            // Ponovi originalni zahtjev jednom, s novim tokenom.
            cfg._retry = true;
            cfg.headers = cfg.headers || {};
            cfg.headers.Authorization = `Bearer ${newToken}`;
            return api(cfg);
        } catch (refreshErr) {
            refreshing = null;
            // Refresh pao. Na 401/400 refresh token više ne vrijedi — kredencijali
            // su istekli (isto kao gore). Bez mreže ili kod greške poslužitelja
            // ništa se ne dira: pokušat će se ponovno kod sljedećeg 401.
            const s = refreshErr?.response?.status;
            if (s === 401 || s === 400 || s === 406) {
                await clearRefreshToken();
                javiIstekSesije();
            }
            return Promise.reject(error);
        }
    },
);

// Heartbeat: javi poslužitelju TID + verziju aplikacije pri pokretanju, da se u
// administraciji vidi s kojom se verzijom uređaj spaja. Fire-and-forget —
// telemetrija ne smije utjecati na rad; skipAuth (endpoint provjerava TID).
export async function reportDeviceVersion(username) {
    try {
        const tid = await loadTid();
        if (!tid) return;
        const pkg = require('../../package.json');
        const { getDeviceSerialNumber } = require('../device/printer');
        const serial_number = await getDeviceSerialNumber();
        const resp = await api.post(
            ENDPOINTS.terminalReport,
            { tid, app_version: pkg.version, client: 'mobile', username: username || null, serial_number },
            { headers: { skipAuth: true } },
        );
        // Pravilo nadogradnje (Sistem → Verzije aplikacija). Gateway zna
        // odmotati omotač { status, data } — prihvati oba oblika.
        const d = resp?.data && 'update' in resp.data ? resp.data : resp?.data?.data;
        const { setUpdatePolicyFromServer } = require('../services/updatePolicy');
        await setUpdatePolicyFromServer(d && 'update' in d ? d.update : undefined);
    } catch (e) {
        // tiho — telemetrija
    }
}

// Gateway s kojim aplikacija stvarno radi (u debug buildu fiksni DEV) — za
// adrese koje ne idu kroz axios (npr. APK nadogradnje na /mobile-updates/).
export async function getActiveGateway() {
    return __DEV__ ? DEV_GATEWAY : ((await loadGateway()) || DEFAULT_GATEWAY_URL);
}

// Isto, ali odmah (bez čitanja baze) — iz adrese koju aplikacija već drži u
// stanju (auth.gateway). Za prikaz koji ne smije zakasniti i pomaknuti ekran.
export function activeGatewayFromState(gatewayIzStanja) {
    return __DEV__ ? DEV_GATEWAY : (gatewayIzStanja || DEFAULT_GATEWAY_URL);
}

export const storage = {
    async getGateway() { return (await loadGateway()) || DEFAULT_GATEWAY_URL; },
    async setGateway(url) { if (url) await saveGateway(url); },
    async getToken() { return loadToken(); },
    async setToken(token) { if (token) await saveToken(token); },
    async clearToken() { await clearToken(); },
    async getRefreshToken() { return loadRefreshToken(); },
    async setRefreshToken(token) { if (token) await saveRefreshToken(token); },
    async clearRefreshToken() { await clearRefreshToken(); },
    async getTid() { return loadTid(); },
    async setTid(tid) { if (tid) await saveTid(tid); },
};

export default api;
