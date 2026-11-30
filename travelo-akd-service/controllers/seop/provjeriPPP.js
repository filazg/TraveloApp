const { pozoviSeop } = require('./restClient');
const { fmtSeopDatum } = require('./seopStringBuilders');
const { getIntegrationsConfigData } = require('../configSyncController');

// Mock odgovori dok ne dobijemo svježi p12. Brojevi iz AKD demo seta:
//   5xxxxxx — redovni otočanin (02P, 50% popust)
//   6xxxxxx — javna služba ili specijalno pravo (TR5KM, 100% popust)
//   7xxxxxx — vozilo (12P, 50%)
//   ostali — "nema prava".
function mockProvjeriPPP({ sBrOtIs, oznOtIs, iks, oib, regOzn }) {
    // Uzima se onaj identifikator koji je stigao — blagajna smije upisati broj
    // iskaznice, iksice ili OIB, pa mock mora reagirati na sve, inace se OIB na
    // testu uvijek vraca kao „nema prava" i ispada da je greska u aplikaciji.
    const id = String(sBrOtIs || oznOtIs || iks || oib || regOzn || '').trim();
    // Prva znamenka odlucuje o ishodu. Duljina je slobodna jer OIB ima 11
    // znamenki, a broj iskaznice sedam.
    const lead = /^[0-9]{6,13}$/.test(id) ? id[0] : null;

    if (lead === '5') {
        return {
            ok: true,
            ima_pravo: true,
            broj_osn_iskoristen: 0,
            broj_dod_iskoristen: 0,
            otok: 'Brač',
            pravo_na_pp: '02P',
            poruka: 'Korisnik ima pravo na dodatni/kumulativni povlašteni prijevoz (popust) između traženih luka. (SXVC3)',
            kategorija_popusta: 'SXVC3',
            popust_postotak: 50,
            mock: true,
        };
    }
    if (lead === '6') {
        return {
            ok: true,
            ima_pravo: true,
            broj_osn_iskoristen: 0,
            broj_dod_iskoristen: 0,
            otok: 'Svi otoci',
            pravo_na_pp: '21B',
            poruka: 'DJELATNICI JAVNIH ZDRAVSTVENIH SLUŽBI / POLICIJE imaju pravo na besplatni prijevoz. (TR5KM)',
            kategorija_popusta: 'TR5KM',
            popust_postotak: 100,
            mock: true,
        };
    }
    if (lead === '7') {
        return {
            ok: true,
            ima_pravo: true,
            broj_osn_iskoristen: 0,
            broj_dod_iskoristen: 0,
            otok: 'Hvar',
            pravo_na_pp: '12P',
            poruka: 'Korisnik (vozilo) ima pravo na osnovni povlašteni prijevoz (popust). (SXVC3)',
            kategorija_popusta: 'SXVC3',
            popust_postotak: 50,
            mock: true,
        };
    }
    if (id === '6999993' || id === '1004135') {
        return {
            ok: true,
            ima_pravo: true,
            broj_osn_iskoristen: 0,
            broj_dod_iskoristen: 0,
            otok: null,
            pravo_na_pp: '16B',
            poruka: 'Korisnici virtualne iskaznice imaju neograničena prava na PP. (TR5KM)',
            kategorija_popusta: 'TR5KM',
            popust_postotak: 100,
            mock: true,
        };
    }
    return {
        ok: true,
        ima_pravo: false,
        broj_osn_iskoristen: 0,
        broj_dod_iskoristen: 0,
        otok: null,
        pravo_na_pp: null,
        poruka: `Korisnik otočne iskaznice uopće nema pravo na povlašteni prijevoz. Iskaznica ${id} nije pronađena. (MXRF1)`,
        kategorija_popusta: 'MXRF1',
        popust_postotak: 0,
        mock: true,
    };
}

const prazno = (v) => v === null || v === undefined || v === '';
const broj = (v) => {
    if (prazno(v)) return null;
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : null;
};

// Provjera prava na povlašteni prijevoz — POST /provjera/ppp.
// Identifikacija putnika: jedno od (oznOtIs, sBrOtIs, regOzn, iks, oib).
// Obavezno: oznLuke1, oznLuke2, brLinije; datPut je samo datum.
async function provjeriPPP({
    oznOtIs = null,     // UID čipa (hex)
    sBrOtIs = null,     // serijski broj iskaznice (int)
    regOzn  = null,     // registarska oznaka vozila
    iks     = null,     // serijski broj iksice
    oib     = null,     // OIB korisnika
    oznLuke1,
    oznLuke2,
    brLinije,
    datPut,
    // Tko je provjeru izazvao — ide samo u zapis poziva, na sam upit ne utjece.
    kontekst = {},
}) {
    if (!oznLuke1 || !oznLuke2 || !brLinije || !datPut) {
        throw new Error('ProvjeriPPP: nedostaje oznLuke1/oznLuke2/brLinije/datPut');
    }
    if (!oznOtIs && !sBrOtIs && !regOzn && !iks && !oib) {
        throw new Error('ProvjeriPPP: barem jedan identifikator (oznOtIs, sBrOtIs, regOzn, iks, oib) je obavezan');
    }

    // Mock režim — sintetički odgovori za razvoj bez veze prema AKD-u.
    const cfg = getIntegrationsConfigData()?.akd?.seop || {};
    if (cfg.environment === 'mock') {
        return mockProvjeriPPP({ sBrOtIs, oznOtIs, iks, oib, regOzn });
    }

    // Sva četiri rezervna identifikatora idu van — bez njih bi upis OIB-a ili
    // broja iksice na blagajni tiho ostao neposlan i SEOP bi uvijek odgovarao
    // da prava nema.
    const tijelo = {
        otIsOzn: prazno(oznOtIs) ? null : String(oznOtIs),
        otIsSBr: broj(sBrOtIs),
        regOzn: prazno(regOzn) ? null : String(regOzn),
        iks: prazno(iks) ? null : String(iks),
        oib: prazno(oib) ? null : String(oib),
        oznLuke1,
        oznLuke2,
        brLinije: String(brLinije),
        datPut: fmtSeopDatum(datPut),
    };

    const odgovor = await pozoviSeop({ metoda: 'provjera/ppp', putanja: '/provjera/ppp', tijelo, kontekst });
    return protumaci(odgovor);
}

// 404 je poslovni ishod (iskaznica ne postoji / nije aktivna), ne kvar
// servisa — blagajna treba vidjeti da kartica ne vrijedi, a ne „veza pala".
function nemaPrava(poruka, seopKod) {
    return {
        ok: true,
        ima_pravo: false,
        broj_osn_iskoristen: 0,
        broj_dod_iskoristen: 0,
        max_osn: null,
        max_dod: null,
        otok: null,
        ozn_otoka: null,
        pravo_na_pp: null,
        poruka: poruka || 'Iskaznica nije pronađena ili nije aktivna.',
        kategorija_popusta: null,
        popust_postotak: 0,
        seop_kod: seopKod,
    };
}

// Odgovor je StanjePPP: imaPravoNaPP, brojOsn, maxOsn, brojDod, maxDod,
// pravoNaPP, oznOtoka, otok, poruka, iznosPopusta.
function protumaci(odgovor) {
    if (odgovor.httpStatus === 404) return nemaPrava(odgovor.problem?.opis, 404);
    const r = odgovor.podaci;
    if (odgovor.problem || !r || typeof r !== 'object') {
        return {
            ok: false,
            error: odgovor.problem?.opis || `HTTP ${odgovor.httpStatus}`,
            seop_kod: odgovor.problem?.status ?? odgovor.httpStatus,
            raw: { httpStatus: odgovor.httpStatus, problem: odgovor.problem },
        };
    }

    const poruka = String(r.poruka ?? '');
    // Šifra ishoda je sufiks poruke u zagradi (TR5KM, SXVC3, MXRF1).
    const kraj = poruka.trim().replace(/\)\s*$/, '');
    const kategorija = ['TR5KM', 'SXVC3', 'MXRF1'].find((k) => kraj.endsWith(k)) || null;
    const izPolja = broj(r.iznosPopusta);
    const izSufiksa =
        kategorija === 'TR5KM' ? 100 :
        kategorija === 'SXVC3' ? 50 :
        kategorija === 'MXRF1' ? 0 : null;

    return {
        ok: true,
        ima_pravo: r.imaPravoNaPP === true,
        broj_osn_iskoristen: broj(r.brojOsn) ?? 0,
        broj_dod_iskoristen: broj(r.brojDod) ?? 0,
        max_osn: broj(r.maxOsn),
        max_dod: broj(r.maxDod),
        otok: r.otok ?? null,
        ozn_otoka: broj(r.oznOtoka),
        pravo_na_pp: r.pravoNaPP ?? null,
        poruka,
        kategorija_popusta: kategorija,
        popust_postotak: izPolja !== null ? izPolja : izSufiksa,
        raw: { httpStatus: odgovor.httpStatus },
    };
}

module.exports = { provjeriPPP };
