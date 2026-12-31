const axios = require('axios');
const { getCoreServiceConfigData } = require('../../controllers/configServices/configSyncController');

// Plan plovidbe (modul Planiranje plovidbe) i pristup Kapetan modulu.
//
// Gateway uz svaki zahtjev portala šalje `header` s korisnikom i njegovim
// modulima (module_acrs, auth: webPortalCheckLogin).

const ADMIN = process.env.ADMIN_ONLY_USER || 'nfilipec';

const korisnik = (req) => req.body?.header || {};
const imaModul = (h, acr) => Array.isArray(h.module_acrs) && h.module_acrs.includes(acr);
const jeAdmin = (h) => h.username === ADMIN;

const boatUrl = async () => {
    const core = await getCoreServiceConfigData();
    const url = core?.services?.boat?.url;
    if (!url) throw new Error('boat servis nije dostupan');
    return url;
};

// "DD.MM.YYYY. HH:mm", "DD/MM/YYYY" ili ISO -> "YYYY-MM-DD".
const uIso = (v) => {
    const s = String(v || '').trim();
    const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
    const dmy = /^(\d{1,2})[./](\d{1,2})[./](\d{4})/.exec(s);
    return dmy ? `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}` : '';
};

// Pristup plovidbama u Kapetan modulu: svatko — i administrator, dispečer ili
// planer — vidi samo plovidbe broda na kojem je kapetan ili član posade, unutar
// razdoblja plana. Dispečer i Provjera stanja imaju svoje module, u kojima se ne
// filtrira. Starija prijava bez popisa modula -> bez filtra (kao prije).
const pristupPlovidbama = async (req, datumOd, datumDo) => {
    const h = korisnik(req);
    if (!Array.isArray(h.module_acrs)) return { sve: true };
    if (!h.uuid) return { sve: false, planovi: [] };
    const url = await boatUrl();
    const r = await axios.get(`${url}/voyage_plans/for_user`, {
        params: { user_uuid: h.uuid, date_from: datumOd || undefined, date_to: datumDo || undefined },
        timeout: 10000,
        validateStatus: () => true,
    });
    return { sve: false, planovi: r.data?.data?.plans || [] };
};

// Smije li korisnik vidjeti plovidbu (brod + datum polaska unutar plana). Kod
// pomaknutog polaska vrijedi stvarni dan (`departure`), ne onaj iz plovidbenog reda.
const smijeVidjeti = (pristup, plovidba) => {
    if (pristup.sve) return true;
    const datum = uIso(plovidba?.departure || plovidba?.departure_planed);
    return pristup.planovi.some((p) => p.boat_uuid === plovidba?.boat_uuid
        && (!datum || (datum >= p.date_from && datum <= p.date_to)));
};

const odbijBezPrava = (res) => res.status(403).send({ status: 403, data: { message: 'Nemate pravo na Planiranje plovidbe.' } });
const smijePlanirati = (req) => {
    const h = korisnik(req);
    // Starija prijava bez popisa modula — pušta se, kao i ostale stranice portala.
    if (!Array.isArray(h.module_acrs)) return true;
    return jeAdmin(h) || imaModul(h, 'PLAN');
};

const handleListVoyagePlansFeature = async (req, res) => {
    try {
        if (!smijePlanirati(req)) return odbijBezPrava(res);
        const url = await boatUrl();
        const r = await axios.get(`${url}/voyage_plans`, { params: req.query || {}, timeout: 15000, validateStatus: () => true });
        res.status(r.status).send(r.data);
    } catch (error) {
        res.status(500).send({ status: 500, data: { message: error.message } });
    }
};

const handleUpsertVoyagePlanFeature = async (req, res) => {
    try {
        if (!smijePlanirati(req)) return odbijBezPrava(res);
        const h = korisnik(req);
        const body = req.body?.body || req.body || {};
        const url = await boatUrl();
        const r = await axios.post(`${url}/voyage_plans`, { ...body, updated_by: h.username || null }, { timeout: 15000, validateStatus: () => true });
        res.status(r.status).send(r.data);
    } catch (error) {
        res.status(500).send({ status: 500, data: { message: error.message } });
    }
};

const handleSetVoyagePlanActiveFeature = async (req, res) => {
    try {
        if (!smijePlanirati(req)) return odbijBezPrava(res);
        const body = req.body?.body || req.body || {};
        const url = await boatUrl();
        const r = await axios.patch(`${url}/voyage_plans/${encodeURIComponent(req.params.uuid)}/active`, body, { timeout: 15000, validateStatus: () => true });
        res.status(r.status).send(r.data);
    } catch (error) {
        res.status(500).send({ status: 500, data: { message: error.message } });
    }
};

module.exports = {
    pristupPlovidbama,
    smijeVidjeti,
    uIso,
    handleListVoyagePlansFeature,
    handleUpsertVoyagePlanFeature,
    handleSetVoyagePlanActiveFeature,
};
