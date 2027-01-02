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
//
// relacije[] = { od, od_naziv, od_red, do, do_naziv, do_red, kategorija,
// ocekivano, validirano, s_drugih, drugdje } — iste karte po relaciji putnika,
// za detalje luke (do kuda idu, od kuda dolaze).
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

        const nazivLuke = new Map(luke.map((h) => [h.harbor_id, h.harbor_name]));
        const poRelaciji = new Map();
        const relacija = (r, kategorija) => {
            const kljuc = `${r.departure_harbor_id}|${r.arrival_harbor_id}|${kategorija}`;
            if (!poRelaciji.has(kljuc)) {
                poRelaciji.set(kljuc, {
                    od: r.departure_harbor_id,
                    od_naziv: nazivLuke.get(r.departure_harbor_id) || r.departure_harbor_name || r.departure_harbor_id,
                    od_red: Number(r.departure_harbor_order) || redLuke.get(r.departure_harbor_id) || 0,
                    do: r.arrival_harbor_id,
                    do_naziv: nazivLuke.get(r.arrival_harbor_id) || r.arrival_harbor_name || r.arrival_harbor_id,
                    do_red: Number(r.arrival_harbor_order) || redLuke.get(r.arrival_harbor_id) || 0,
                    kategorija, ocekivano: 0, validirano: 0, s_drugih: 0, drugdje: 0,
                });
            }
            return poRelaciji.get(kljuc);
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
                const rel = relacija(r, kategorija);
                rel.ocekivano += z.prodano;
                rel.validirano += z.validirano;
                rel.drugdje += Number(z.drugdje) || 0;
            }
            for (const [tip, z] of Object.entries(drugi[r.uuid] || {})) {
                const kategorija = mapa.get(tip);
                if (!kategorija) continue;
                zapis(r.departure_harbor_id, kategorija, tip, z.naziv).s_drugih += z.n;
                naBrodu(r, kategorija, tip, z.naziv, z.n);
                relacija(r, kategorija).s_drugih += z.n;
            }
        }
        return { po_luci, relacije: [...poRelaciji.values()] };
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
            const datum = uIso(payload.sailing.departure || payload.sailing.departure_planed);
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

// --- Izvještaj plovidbi (Financije) --------------------------------------
//
// Isti brojevi kao Excel Kapetan modula, ali za razdoblje i (po izboru) brod:
// redak po plovidbi × luci × kategoriji × vrsti karte. Za svaku plovidbu se
// računa ista analitika (analitikaVrstaKarata), pa je razdoblje ograničeno.
const IZVJESTAJ_MAX_DANA = 31;
const ISTODOBNO = 4;

const daniURazdoblju = (od, doD) => {
    const dani = [];
    const d = new Date(`${od}T00:00:00Z`);
    const kraj = new Date(`${doD}T00:00:00Z`);
    while (d <= kraj && dani.length <= IZVJESTAJ_MAX_DANA) {
        dani.push(d.toISOString().slice(0, 10));
        d.setUTCDate(d.getUTCDate() + 1);
    }
    return dani;
};

const uParovima = async (stavke, n, fn) => {
    const rez = new Array(stavke.length);
    let i = 0;
    const radnik = async () => {
        while (i < stavke.length) {
            const k = i++;
            try { rez[k] = await fn(stavke[k]); } catch (e) { rez[k] = null; }
        }
    };
    await Promise.all(Array.from({ length: Math.min(n, stavke.length) }, radnik));
    return rez;
};

const uIsoDatum = (v) => {
    const t = String(v || '').trim();
    const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
    if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
    const dmy = /^(\d{1,2})[./](\d{1,2})[./](\d{4})/.exec(t);
    return dmy ? `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}` : '';
};

const vrijemeHHMM = (v) => {
    const m = /(\d{1,2}):(\d{2})/.exec(String(v || ''));
    return m ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
};

const handleSailingReportFeature = async (req, res) => {
    try {
        const { date_from, date_to, boat_uuid } = req.query || {};
        const jeDatum = (x) => /^\d{4}-\d{2}-\d{2}$/.test(String(x || ''));
        if (!jeDatum(date_from) || !jeDatum(date_to) || date_to < date_from) {
            return res.status(400).send({ status: 400, data: { message: 'Odaberite razdoblje (od – do).' } });
        }
        const dani = daniURazdoblju(date_from, date_to);
        if (dani.length > IZVJESTAJ_MAX_DANA) {
            return res.status(400).send({ status: 400, data: { message: `Razdoblje može imati najviše ${IZVJESTAJ_MAX_DANA} dana.` } });
        }

        const core = await getCoreServiceConfigData();
        const urlBoat = core?.services?.boat?.url;
        const urlB = core?.services?.booking?.url;
        const urlT = core?.services?.transactions?.url;
        const [brodoviR, kategorijeR, ruteR] = await Promise.all([
            axios.get(`${urlBoat}/boats`, { timeout: 10000, validateStatus: () => true }),
            urlB ? axios.get(`${urlB}/capacity_categories`, { timeout: 10000, validateStatus: () => true }) : null,
            axios.get(`${urlT}/ticket_routes_period`, { params: { date_from, date_to }, timeout: 20000, validateStatus: () => true }),
        ]);
        const brodovi = new Map((brodoviR.data?.data?.boats || []).map((b) => [b.uuid, b.name]));
        const kategorije = new Map((kategorijeR?.data?.data?.categories || kategorijeR?.data?.categories || [])
            .map((c) => [c.code, c.name_hr || c.name || c.code]));

        // Polasci s kartama ili validacijama: rute s kartama -> (red, slijed, datum).
        const ruteSKartama = ruteR.data?.data?.route_uuids || [];
        const kljuceviSKartama = new Set();
        if (ruteSKartama.length) {
            const r = await axios.post(`${urlBoat}/routes/lookup`, { uuids: ruteSKartama }, { timeout: 20000, validateStatus: () => true });
            for (const ru of (r.data?.data?.routes || [])) {
                kljuceviSKartama.add(`${ru.timetable_uuid}|${ru.sequence}|${uIsoDatum(ru.departure_date)}`);
            }
        }

        // Svi polasci u razdoblju (i oni bez putnika), po izboru jedan brod.
        const poDanima = await uParovima(dani, ISTODOBNO, async (dan) => {
            const r = await getSailingsController({ departure_date: dan, include: 'legs' });
            return (r?.data?.sailings || []).map((sv) => ({ ...sv, _dan: dan }));
        });
        const plovidbe = poDanima.flat().filter(Boolean)
            .filter((sv) => !boat_uuid || sv.boat_uuid === boat_uuid);

        const polasci = await uParovima(plovidbe, ISTODOBNO, async (sv) => {
            const etape = sv.legs || [];
            const relacija = etape.length
                ? `${etape[0].departure_harbor_name} → ${etape[etape.length - 1].arrival_harbor_name}`
                : [sv.departure_harbor_name, sv.arrival_harbor_name].filter(Boolean).join(' → ');
            const polazak = {
                uuid: sv.uuid,
                datum: sv._dan,
                polazak: vrijemeHHMM(sv.first_departure_time || sv.departure_planed || sv.departure),
                linija: [sv.line_code, sv.line_name].filter(Boolean).join(' · '),
                relacija,
                boat_uuid: sv.boat_uuid || '',
                brod: brodovi.get(sv.boat_uuid) || '',
                status: sv.sailing_status || '',
                ima_karata: kljuceviSKartama.has(`${sv.timetable_uuid}|${sv.sequence}|${sv._dan}`),
                ukupno: { ocekivano: 0, validirano: 0, s_drugih: 0, drugdje: 0, iskrcava: 0 },
                luke: [],
            };
            if (!polazak.ima_karata) return polazak;

            const raw = await getSailingDetailsController(sv.uuid);
            const payload = raw?.data || {};
            const poLuci = (await analitikaVrstaKarata(payload))?.po_luci || {};
            const luke = payload.harbors || [];
            // Kapacitet po luci i kategoriji: noga koja kreće iz luke.
            const kapacitet = {};
            for (const b of (payload.bookings || [])) {
                const code = b.category_code || b.category_uuid;
                (kapacitet[b.departure_harbor_id] ||= {})[code] =
                    (Number(b.capacity_base) || 0) + (Number(b.capacity_additional) || 0);
            }
            polazak.luke = luke.map((h, i) => {
                const prva = i === 0;
                const zadnja = i === luke.length - 1;
                const kat = Object.entries(poLuci[h.harbor_id] || {})
                    .filter(([kod]) => kod !== 'VIP') // skriven i u Kapetan modulu
                    .map(([kod, poTipu]) => {
                        const vrste = Object.values(poTipu).map((z) => ({
                            naziv: String(z.naziv || '').replace(/^Putna karta\s*-\s*/i, ''),
                            ocekivano: Number(z.ocekivano) || 0,
                            validirano: Number(z.validirano) || 0,
                            s_drugih: Number(z.s_drugih) || 0,
                            drugdje: Number(z.drugdje) || 0,
                            iskrcava: Number(z.iskrcava) || 0,
                            na_brodu: Number(z.na_brodu) || 0,
                        })).sort((x, y) => x.naziv.localeCompare(y.naziv));
                        const zb = (k) => vrste.reduce((t, v) => t + v[k], 0);
                        return {
                            kod,
                            naziv: kategorije.get(kod) || kod,
                            kapacitet: kapacitet[h.harbor_id]?.[kod] ?? null,
                            ocekivano: zb('ocekivano'), validirano: zb('validirano'), s_drugih: zb('s_drugih'),
                            drugdje: zb('drugdje'), iskrcava: zb('iskrcava'), na_brodu: zb('na_brodu'),
                            vrste,
                        };
                    })
                    .sort((x, y) => x.naziv.localeCompare(y.naziv));
                for (const k of kat) {
                    if (!zadnja) {
                        polazak.ukupno.ocekivano += k.ocekivano;
                        polazak.ukupno.validirano += k.validirano;
                        polazak.ukupno.s_drugih += k.s_drugih;
                        polazak.ukupno.drugdje += k.drugdje;
                    }
                    if (!prva) polazak.ukupno.iskrcava += k.iskrcava;
                }
                return { harbor_id: h.harbor_id, naziv: h.harbor_name, rb: i + 1, prva, zadnja, kategorije: kat };
            });
            return polazak;
        });

        const rez = polasci.filter(Boolean)
            .sort((x, y) => (x.datum + x.polazak + x.linija).localeCompare(y.datum + y.polazak + y.linija));
        res.send({ status: 200, data: { polasci: rez, days: dani.length } });
    } catch (error) {
        console.log('handleSailingReportFeature error:', error?.message || error);
        res.status(500).send({ status: 500, data: { message: error.message } });
    }
};

module.exports = {
    handleSailingReportFeature,
    handleGetSailingsFeature,
    handleGetSailingDetailsFeature,
    handleStartSailingFeature,
    handleUpdateLegStatusFeature,
    handleCancelHarborArrivalFeature,
    handleChangeBoatFeature,
};
