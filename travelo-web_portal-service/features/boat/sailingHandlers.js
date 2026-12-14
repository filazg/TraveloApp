const axios = require('axios');
const { getCoreServiceConfigData } = require('../../controllers/configServices/configSyncController');
const {
    getSailingsController,
    getSailingDetailsController,
    startSailingController,
    updateLegStatusController,
    cancelHarborArrivalController,
    changeBoatController,
} = require('../../controllers/coreServiceControllers/boatServiceControllers.js/sailingServiceControllers');
const { pristupPlovidbama, smijeVidjeti, uIso } = require('./voyagePlanHandlers');

const handleGetSailingsFeature = async (req, res) => {
    try {
        const raw = await getSailingsController(req.query || {});
        const payload = raw?.data || { sailings: [] };
        // Kapetan modul: posada vidi samo plovidbe broda na koji je planirana
        // (Planiranje plovidbe). Dispečer, planer i administrator vide sve.
        // Samo kad popis traži Kapetan modul — isti poziv koriste Dispečer i
        // Provjera stanja, kojima se plovidbe ne filtriraju po planu.
        const datum = uIso(req.query?.departure_date);
        const pristup = req.query?.kontekst === 'kapetan'
            ? await pristupPlovidbama(req, datum, datum)
            : { sve: true };
        if (!pristup.sve) {
            payload.sailings = (payload.sailings || []).filter((s) => smijeVidjeti(pristup, s));
            payload.samo_plan = true;
            payload.bez_plana = !pristup.planovi.length;
        }
        res.send({ status: 200, data: payload });
    } catch (error) {
        res.status(500).send({ status: 500, error: error.message });
    }
};

// Koliko je karata ocitano na svakoj nozi ove voznje. Broji transactions, jer
// on drzi evidenciju ocitanja; bookings.validated nitko ne puni, a i da puni,
// brojao bi samo karte ove voznje — kapetan mora vidjeti i one koje su prosle
// s drugog polaska.
const brojaciValidacija = async (bookings) => {
    try {
        const rute = [...new Set((bookings || []).map((b) => b.route_uuid).filter(Boolean))];
        if (!rute.length) return {};
        const core = await getCoreServiceConfigData();
        const url = core?.services?.transactions?.url;
        if (!url) return {};
        const r = await axios.get(`${url}/validation_counts`, {
            params: { route_uuids: rute.join(',') },
            timeout: 10000,
            validateStatus: () => true,
        });
        return r.data?.data?.counts || {};
    } catch (error) {
        // Brojac je dodatak pregledu, ne uvjet: bez njega kapetan i dalje vidi
        // polazak, samo bez ocitanja.
        console.log('brojaci validacija nisu dohvaceni:', error?.message || error);
        return {};
    }
};

// Koliko je karata stvarno prodano po nozi, razvrstano po kategoriji kapaciteta.
//
// Karte znaju samo za tip karte (Redovna, Djeca, Bicikl...), a kapetanski modul
// racuna po kategorijama (PASSANGER, BICYCLE...) — preslikavanje drzi booking
// servis, pa se ovdje spaja jedno s drugim.
const brojaciKarata = async (bookings) => {
    try {
        const rute = [...new Set((bookings || []).map((b) => b.route_uuid).filter(Boolean))];
        if (!rute.length) return {};
        const core = await getCoreServiceConfigData();
        const urlT = core?.services?.transactions?.url;
        const urlB = core?.services?.booking?.url;
        if (!urlT || !urlB) return {};

        const [karte, preslike] = await Promise.all([
            axios.get(`${urlT}/ticket_counts`, {
                params: { route_uuids: rute.join(',') },
                timeout: 10000, validateStatus: () => true,
            }),
            axios.get(`${urlB}/ticket_type_mappings`, { timeout: 10000, validateStatus: () => true }),
        ]);

        const poRuti = karte.data?.data?.counts || {};
        const mapa = new Map(
            (preslike.data?.data?.mappings || [])
                .map((m) => [m.ticket_type_uuid, m.category_code || m.category_uuid])
        );

        const izlaz = {};
        for (const [ruta, zapis] of Object.entries(poRuti)) {
            const poKategoriji = {};
            for (const [tip, n] of Object.entries(zapis.po_tipu || {})) {
                const kategorija = mapa.get(tip);
                // Tip bez preslikavanja ne pripada nijednoj kategoriji kapaciteta;
                // takva karta se ne broji u ocekivane, kao sto se ne broji ni u
                // zauzetost.
                if (!kategorija) continue;
                poKategoriji[kategorija] = (poKategoriji[kategorija] || 0) + n;
            }
            izlaz[ruta] = poKategoriji;
        }
        return izlaz;
    } catch (error) {
        // Kao i brojaci ocitanja: dodatak pregledu, ne uvjet.
        console.log('brojaci karata nisu dohvaceni:', error?.message || error);
        return {};
    }
};

// Analitika po vrsti karte za kartice luka na kapetanskom modulu: za svaku luku
// i kategoriju kapaciteta, po vrsti karte (Redovna, Djeca, Otočna…):
//
//   ocekivano   — prodane karte koje se ukrcavaju u ovoj luci
//   validirano  — od toga očitane na ovom polasku
//   s_drugih    — karte drugih polazaka očitane pri ukrcaju u ovoj luci
//   drugdje     — karte ovog polaska (ukrcaj ovdje) očitane na drugom polasku
//   iskrcava    — očitani putnici (ovog i drugih polazaka) kojima je ovo odredište
//   na_brodu    — očitani putnici na etapi koja kreće iz ove luke
//
// Karta se vodi na relaciju putnika (npr. Zadar→Pula), a etape plovidbe su
// susjedne luke (Zadar→Silba…). Relacije polaska zato se dohvaćaju iz boat
// servisa (/departures/:uuid/routes za polazak iz svake luke), a karta se na
// brodu broji na svakoj etapi koju njezina relacija pokriva.
//
// Izlaz: po_luci[luka][kategorija][vrsta] = { naziv, ocekivano, validirano,
// s_drugih, drugdje, iskrcava, na_brodu }
const analitikaVrstaKarata = async (payload) => {
    try {
        const fizicke = payload?.physical_legs || [];
        const luke = payload?.harbors || [];
        if (!fizicke.length || !luke.length) return {};
        const core = await getCoreServiceConfigData();
        const urlBoat = core?.services?.boat?.url;
        const urlT = core?.services?.transactions?.url;
        const urlB = core?.services?.booking?.url;
        if (!urlBoat || !urlT || !urlB) return {};

        const odgovori = await Promise.all(fizicke.map((p) =>
            axios.get(`${urlBoat}/departures/${p.uuid}/routes`, { timeout: 10000, validateStatus: () => true })
        ));
        const relacije = odgovori.flatMap((r) => (r.status === 200 ? (r.data?.data?.routes || []) : []));
        if (!relacije.length) return {};

        const [karte, preslike] = await Promise.all([
            axios.get(`${urlT}/ticket_type_counts`, {
                params: { route_uuids: relacije.map((r) => r.uuid).join(',') },
                timeout: 10000, validateStatus: () => true,
            }),
            axios.get(`${urlB}/ticket_type_mappings`, { timeout: 10000, validateStatus: () => true }),
        ]);
        const vlastite = karte.data?.data?.counts || {};
        const drugi = karte.data?.data?.drugi || {};
        const mapa = new Map(
            (preslike.data?.data?.mappings || [])
                .map((m) => [m.ticket_type_uuid, m.category_code || m.category_uuid])
        );

        const redLuke = new Map(luke.map((h) => [h.harbor_id, Number(h.order) || 0]));
        const etape = luke.slice(0, -1).map((h, i) => ({
            od: h.harbor_id, odRed: Number(h.order) || 0, doRed: Number(luke[i + 1].order) || 0,
        }));

        const po_luci = {};
        const zapis = (luka, kategorija, tip, naziv) => {
            const k = ((po_luci[luka] ||= {})[kategorija] ||= {});
            return (k[tip] ||= { naziv, ocekivano: 0, validirano: 0, s_drugih: 0, drugdje: 0, iskrcava: 0, na_brodu: 0 });
        };
        // Očitani putnik (bilo kojeg polaska) je na brodu na svim etapama
        // relacije i iskrcava se u njezinoj dolaznoj luci.
        const naBrodu = (r, kategorija, tip, naziv, n) => {
            if (!n) return;
            const odRed = Number(r.departure_harbor_order) || redLuke.get(r.departure_harbor_id) || 0;
            const doRed = Number(r.arrival_harbor_order) || redLuke.get(r.arrival_harbor_id) || 0;
            for (const e of etape) {
                if (e.odRed >= odRed && e.doRed <= doRed) zapis(e.od, kategorija, tip, naziv).na_brodu += n;
            }
            zapis(r.arrival_harbor_id, kategorija, tip, naziv).iskrcava += n;
        };

        for (const r of relacije) {
            for (const [tip, z] of Object.entries(vlastite[r.uuid] || {})) {
                // Vrsta bez preslikavanja ne pripada nijednoj kategoriji kapaciteta
                // (isto pravilo kao kod "Očekivano" i zauzetosti).
                const kategorija = mapa.get(tip);
                if (!kategorija) continue;
                const s = zapis(r.departure_harbor_id, kategorija, tip, z.naziv);
                s.ocekivano += z.prodano;
                s.validirano += z.validirano;
                s.drugdje += Number(z.drugdje) || 0;
                naBrodu(r, kategorija, tip, z.naziv, z.validirano);
            }
            for (const [tip, z] of Object.entries(drugi[r.uuid] || {})) {
                const kategorija = mapa.get(tip);
                if (!kategorija) continue;
                zapis(r.departure_harbor_id, kategorija, tip, z.naziv).s_drugih += z.n;
                naBrodu(r, kategorija, tip, z.naziv, z.n);
            }
        }
        return { po_luci };
    } catch (error) {
        // Dodatak pregledu, ne uvjet: bez njega detalj plovidbe radi kao prije.
        console.log('analitika po vrsti karte nije dohvacena:', error?.message || error);
        return {};
    }
};

const handleGetSailingDetailsFeature = async (req, res) => {
    try {
        const raw = await getSailingDetailsController(req.params.uuid);
        const payload = raw?.data || { sailing: null, legs: [], bookings: [] };
        if (payload.sailing) {
            const datum = uIso(payload.sailing.departure_planed || payload.sailing.departure);
            const pristup = await pristupPlovidbama(req, datum, datum);
            if (!smijeVidjeti(pristup, payload.sailing)) {
                return res.status(403).send({ status: 403, data: { message: 'Niste planirani na ovu plovidbu.' } });
            }
        }
        payload.validation_counts = await brojaciValidacija(payload.bookings);
        payload.ticket_counts = await brojaciKarata(payload.bookings);
        payload.ticket_type_stats = await analitikaVrstaKarata(payload);
        res.send({ status: 200, data: payload });
    } catch (error) {
        res.status(500).send({ status: 500, error: error.message });
    }
};

const handleStartSailingFeature = async (req, res) => {
    try {
        const payload = req.body?.body || req.body || {};
        const { status, body } = await startSailingController(payload);
        res.status(status).send(body);
    } catch (error) {
        res.status(500).send({ status: 500, data: { message: error.message } });
    }
};

const handleUpdateLegStatusFeature = async (req, res) => {
    try {
        const payload = req.body?.body || req.body || {};
        const { status, body } = await updateLegStatusController(payload);
        res.status(status).send(body);
    } catch (error) {
        res.status(500).send({ status: 500, data: { message: error.message } });
    }
};

const handleCancelHarborArrivalFeature = async (req, res) => {
    try {
        const payload = req.body?.body || req.body || {};
        const { status, body } = await cancelHarborArrivalController(payload);
        res.status(status).send(body);
    } catch (error) {
        res.status(500).send({ status: 500, data: { message: error.message } });
    }
};

const handleChangeBoatFeature = async (req, res) => {
    try {
        const payload = req.body?.body || req.body || {};
        const { status, body } = await changeBoatController(payload);
        res.status(status).send(body);
    } catch (error) {
        res.status(500).send({ status: 500, data: { message: error.message } });
    }
};

module.exports = {
    handleGetSailingsFeature,
    handleGetSailingDetailsFeature,
    handleStartSailingFeature,
    handleUpdateLegStatusFeature,
    handleCancelHarborArrivalFeature,
    handleChangeBoatFeature,
};
