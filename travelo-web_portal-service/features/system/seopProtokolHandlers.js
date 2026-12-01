const axios = require('axios');
const { getCoreServiceConfigData } = require('../../controllers/configServices/configSyncController');

// Izbor SEOP servisa: novi REST (upute ver2) ili stari SOAP (PlovKarte.svc).
// Samo za admina (modul Sistem). Izbor se sprema u boat servis
// (seop_settings.protokol), a akd servis javlja koji je stvarno u uporabi.

const ALLOWED_USERS = (process.env.DESK_UPDATER_USERS || 'nfilipec')
    .split(',').map((s) => s.trim()).filter(Boolean);

const jeAdmin = (req) => {
    const username = req.body?.header?.username;
    return !!username && ALLOWED_USERS.includes(username);
};

const zabranjeno = (res) => res.status(403).send({ status: 403, data: { message: 'Pristup ograničen.' } });

async function stanje(core) {
    const akdUrl = core?.services?.akd?.url;
    const boatUrl = core?.services?.boat?.url;
    const [akd, boat] = await Promise.all([
        akdUrl ? axios.get(`${akdUrl}/seop/protokol`, { timeout: 10000, validateStatus: () => true }).catch(() => null) : null,
        boatUrl ? axios.get(`${boatUrl}/seop_settings`, { timeout: 10000, validateStatus: () => true }).catch(() => null) : null,
    ]);
    const a = akd?.status === 200 ? akd.data?.data : null;
    return {
        // Što je spremljeno u portalu (null = nije izabrano, vrijedi config).
        spremljeno: boat?.status === 200 ? (boat.data?.data?.settings?.protokol ?? null) : null,
        // Što akd stvarno koristi; null kad akd servis ne odgovara.
        u_uporabi: a?.protokol || null,
        izvor: a?.izvor || null,
        config: a?.config || null,
        akd_dostupan: !!a,
    };
}

const handleGetSeopProtokolFeature = async (req, res) => {
    try {
        if (!jeAdmin(req)) return zabranjeno(res);
        const core = await getCoreServiceConfigData();
        return res.send({ status: 200, data: await stanje(core) });
    } catch (error) {
        console.log('handleGetSeopProtokolFeature error:', error?.message || error);
        return res.status(500).send({ status: 500, data: { message: 'Greška pri dohvatu SEOP servisa.' } });
    }
};

const handleSetSeopProtokolFeature = async (req, res) => {
    try {
        if (!jeAdmin(req)) return zabranjeno(res);
        const p = req.body?.body?.protokol;
        const protokol = p === null || p === '' || p === undefined ? null : p;
        if (protokol !== null && !['rest', 'soap'].includes(protokol)) {
            return res.status(400).send({ status: 400, data: { message: 'protokol mora biti rest, soap ili prazno' } });
        }
        const core = await getCoreServiceConfigData();
        const boatUrl = core?.services?.boat?.url;
        if (!boatUrl) return res.status(500).send({ status: 500, data: { message: 'boat servis nije u konfiguraciji' } });
        const r = await axios.post(`${boatUrl}/seop_settings/protokol`, { protokol }, { timeout: 10000, validateStatus: () => true });
        if (r.status !== 200) {
            return res.status(r.status).send({ status: r.status, data: { message: r.data?.data?.message || 'Spremanje nije uspjelo.' } });
        }
        console.log(`[seop] protokol -> ${protokol ?? '(config)'} (${req.body?.header?.username})`);
        return res.send({ status: 200, data: await stanje(core) });
    } catch (error) {
        console.log('handleSetSeopProtokolFeature error:', error?.message || error);
        return res.status(500).send({ status: 500, data: { message: 'Greška pri spremanju SEOP servisa.' } });
    }
};

module.exports = { handleGetSeopProtokolFeature, handleSetSeopProtokolFeature };
