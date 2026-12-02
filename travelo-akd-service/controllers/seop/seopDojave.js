const fs = require('fs');
const path = require('path');

const { pozoviSeop } = require('./restClient');
const { loadP12, potpisiTekst, zastitniKod, verifySeopSignature } = require('./seopCrypto');
const { dohvatiPostavke, smijeSlati } = require('./seopSettings');
const {
    fmtSeopDatum, fmtSeopVrijeme, zkbKaoGuid,
    prodajaPpkTekst, prodajaOpkTekst, utrosakTekst, stornoTekst, isplovljenjeTekst,
    potvrdaProdajeTekst, potvrdaAkcijeTekst,
} = require('./seopStringBuilders');

// Dojave prema SEOP-u (REST, upute ver2): prodaja obične i povlaštene karte,
// utrošak, storno prodaje, storno utroška, isplovljenje.
//
// Pozivatelj (transactions servis) šalje naše podatke pod dosadašnjim imenima;
// ovdje se slaže tijelo zahtjeva, zaštitni kod, potpis i provjera potpisa
// odgovora.

const MAPA_CERT = path.join(__dirname, '..', '..', 'cert');

function kljuc(postavke) {
    const ime = postavke.p12_file;
    if (!ime) throw new Error('Klijentski certifikat za SEOP nije postavljen');
    const putanja = ime.includes('/') || ime.includes('\\')
        ? path.resolve(__dirname, '..', '..', ime)
        : path.join(MAPA_CERT, ime);
    return loadP12(putanja, postavke.p12_password || '').key;
}

const prazno = (v) => v === null || v === undefined || v === '';
const iliNull = (v) => (prazno(v) ? null : v);
const cijeli = (v) => {
    if (prazno(v)) return null;
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : null;
};
// Cijena na dvije decimale, kao broj — da se u JSON-u i u potpisanom tekstu
// pojavi isti zapis (10, 10.5, 12.3).
const cijena = (v) => {
    if (prazno(v)) return null;
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
};

// SEOP potpisuje svoje odgovore; provjerava se javnim certifikatom SEOP-a.
// Bez njega provjera izostaje — to nije greška dojave, nego podatak uz zapis.
function provjeriPotpisOdgovora(postavke, tekst, potpis) {
    if (!postavke.sign_cert_file || !potpis) return null;
    try {
        const putanja = path.join(MAPA_CERT, path.basename(postavke.sign_cert_file));
        return verifySeopSignature(tekst, potpis, fs.readFileSync(putanja, 'utf8'));
    } catch (e) {
        console.log('[seop] potpis odgovora nije provjeren:', e?.message || e);
        return null;
    }
}

// Zajednička priprema: postavke, prekidači i OIB brodara.
async function pripremi(metoda, opcije = {}) {
    const postavke = await dohvatiPostavke();
    const dopusteno = smijeSlati(postavke, metoda, opcije);
    if (!dopusteno.smije) {
        return { postavke, preskoci: { ok: false, preskoceno: true, poruka: dopusteno.razlog } };
    }
    if (!postavke.brodarev_oib) {
        return { postavke, preskoci: { ok: false, preskoceno: true, poruka: 'OIB brodara nije postavljen' } };
    }
    return { postavke, preskoci: null };
}

const neuspjeh = (odgovor) => ({
    ok: false,
    poruka: odgovor.problem?.opis || odgovor.podaci?.poruka || `HTTP ${odgovor.httpStatus}`,
    seop_kod: odgovor.problem?.status ?? null,
    http: odgovor.httpStatus,
});

// --- prodaja obične karte -------------------------------------------------

async function dojaviProdajuOPK(p) {
    const { postavke, preskoci } = await pripremi('DojaviProdajuOPKEur');
    if (preskoci) return preskoci;
    const k = kljuc(postavke);

    const tijelo = {
        // AKD je 1.12.2026. polje preimenovao iz otIsOzn u kartaOzn (kao kod PPK).
        kartaOzn: p.kartaOzn ?? p.otIsOzn ?? p.oznPlovKarte,
        oznLuke1: p.oznLuke1,
        oznLuke2: p.oznLuke2,
        brLinije: p.brLinije != null ? String(p.brLinije) : p.brLinije,
        datIzd: fmtSeopVrijeme(p.datIzd),
        datPut: fmtSeopDatum(p.datPut),
        redovCijenaEUR: cijena(p.redovCijenaEUR ?? p.redovCijena),
        namjena: p.namjena,
        zkb: null,
        visestruka: !!p.visestruka,
        masa: cijeli(p.masa),
        oznPristupTocke: p.oznPristupTocke || postavke.ozn_pristup_tocke_fixed || '',
        brodarOIB: postavke.brodarev_oib,
        digSigProdaje: null,
    };
    tijelo.zkb = zkbKaoGuid(zastitniKod(prodajaOpkTekst(tijelo), k));
    tijelo.digSigProdaje = potpisiTekst(prodajaOpkTekst(tijelo), k);

    const odgovor = await pozoviSeop({
        metoda: 'karta/prodaja/opk', putanja: '/karta/prodaja/opk', tijelo, kontekst: p.kontekst || {},
    });
    return citajProdaju(odgovor, postavke, tijelo.zkb);
}

// --- prodaja povlaštene karte ---------------------------------------------

async function dojaviProdajuPPK(p) {
    const { postavke, preskoci } = await pripremi('DojaviProdajuPPK_3Eur');
    if (preskoci) return preskoci;
    const k = kljuc(postavke);

    const tijelo = {
        otIsOzn: iliNull(p.otIsOzn ?? p.oznOtIs),
        otIsSBr: cijeli(p.otIsSBr ?? p.sBrOtIs),
        regOzn: iliNull(p.regOzn),
        iks: iliNull(p.iks),
        oib: iliNull(p.oib),
        kartaOzn: p.kartaOzn ?? p.oznPlovKarte,
        oznLuke1: p.oznLuke1,
        oznLuke2: p.oznLuke2,
        brLinije: p.brLinije != null ? String(p.brLinije) : p.brLinije,
        datIzd: fmtSeopVrijeme(p.datIzd),
        datPut: fmtSeopDatum(p.datPut),
        redovCijenaEUR: cijena(p.redovCijenaEUR ?? p.redovCijena),
        povlaCijenaEUR: cijena(p.povlaCijenaEUR ?? p.povlaCijena),
        namjena: iliNull(p.namjena),
        oznOdobrenja: iliNull(p.oznOdobrenja),
        prodBezPPP: !!(p.prodBezPPP ?? p.uvijekProdaj),
        zkb: null,
        visestruka: !!p.visestruka,
        oznPristupTocke: p.oznPristupTocke || postavke.ozn_pristup_tocke_fixed || '',
        brodarOIB: postavke.brodarev_oib,
        digSigProdaje: null,
    };
    tijelo.zkb = zkbKaoGuid(zastitniKod(prodajaPpkTekst(tijelo), k));
    tijelo.digSigProdaje = potpisiTekst(prodajaPpkTekst(tijelo), k);

    const odgovor = await pozoviSeop({
        metoda: 'karta/prodaja/ppk', putanja: '/karta/prodaja/ppk', tijelo, kontekst: p.kontekst || {},
    });
    return citajProdaju(odgovor, postavke, tijelo.zkb);
}

// Potvrda prodaje: { txID, ipk, digSigOdgovora }.
function citajProdaju(odgovor, postavke, zkb) {
    const r = odgovor.podaci;
    if (odgovor.problem || !r?.ipk) return neuspjeh(odgovor);
    const transakcija = r.txID != null ? String(r.txID) : null;
    return {
        ok: true,
        transakcija,
        ipk: r.ipk,
        zkb,
        potpis_ok: provjeriPotpisOdgovora(postavke, potvrdaProdajeTekst({ txID: transakcija, ipk: r.ipk }), r.digSigOdgovora),
        http: odgovor.httpStatus,
    };
}

// --- utrošak i storno prodaje ---------------------------------------------

// Jedno ulazno mjesto kao i dosad: s vremenom utroška je utrošak, bez njega
// storno prodaje (neutrošene karte).
async function dojaviCvikanje({ ipk, vremTros = null, voyageID = null, povlastena = false, kontekst = {} }) {
    const metoda = vremTros ? 'DojaviCvikanje' : 'Storno';
    const { postavke, preskoci } = await pripremi(metoda, { povlastena });
    if (preskoci) return preskoci;
    const k = kljuc(postavke);

    if (!vremTros) return stornoKarte({ ipk, postavke, k, putanja: '/karta/prodaja/storno', kontekst });

    const tijelo = {
        ipk,
        vremTros: fmtSeopVrijeme(vremTros),
        voyageID: voyageID != null ? String(voyageID) : voyageID,
        brodarOIB: postavke.brodarev_oib,
        digSigUtroska: null,
    };
    tijelo.digSigUtroska = potpisiTekst(utrosakTekst(tijelo), k);

    const odgovor = await pozoviSeop({ metoda: 'karta/utrosak', putanja: '/karta/utrosak', tijelo, kontekst });
    return citajAkciju(odgovor, postavke);
}

// Storno utroška (dosadašnje „poništenje cvika").
async function ponistiCvikanje({ ipk, povlastena = false, kontekst = {} }) {
    const { postavke, preskoci } = await pripremi('PonistiCvikanjePojedinacna', { povlastena });
    if (preskoci) return preskoci;
    return stornoKarte({ ipk, postavke, k: kljuc(postavke), putanja: '/karta/utrosak/storno', kontekst });
}

async function stornoKarte({ ipk, postavke, k, putanja, kontekst }) {
    const tijelo = { ipk, brodarOIB: postavke.brodarev_oib, digSigDojave: null };
    tijelo.digSigDojave = potpisiTekst(stornoTekst(tijelo), k);
    const odgovor = await pozoviSeop({ metoda: putanja.slice(1), putanja, tijelo, kontekst });
    return citajAkciju(odgovor, postavke);
}

// --- isplovljenje ---------------------------------------------------------

async function dojaviIsplovljenje(p) {
    const { postavke, preskoci } = await pripremi('DojaviIsplovljenje');
    if (preskoci) return preskoci;
    const k = kljuc(postavke);

    const tijelo = {
        jop: p.jop != null ? String(p.jop) : p.jop,
        oznLukeIsplov: p.oznLukeIsplov,
        oznLukeUplov: p.oznLukeUplov,
        brLinije: p.brLinije != null ? String(p.brLinije) : p.brLinije,
        vremIsplov: fmtSeopVrijeme(p.vremIsplov),
        vremUplov: fmtSeopVrijeme(p.vremUplov),
        imo: iliNull(p.imo),
        nib: iliNull(p.nib),
        brodarOIB: postavke.brodarev_oib,
        digSigDojave: null,
    };
    tijelo.digSigDojave = potpisiTekst(isplovljenjeTekst(tijelo), k);

    const odgovor = await pozoviSeop({
        metoda: 'isplovljenje', httpMetoda: 'PUT', putanja: '/isplovljenje', tijelo, kontekst: p.kontekst || {},
    });
    return citajAkciju(odgovor, postavke);
}

// Potvrda akcije: { txID, poruka, digSigOdgovora }. Neuspjeh SEOP javlja
// praznim txID-om i porukom o razlogu — ali i uz 200 s porukom i ponovljenim
// txID-om ranije transakcije (npr. „Za kartu je već evidentiran storno prodaje
// ili utroška."). Uspjeh je zato samo txID bez poruke.
function citajAkciju(odgovor, postavke) {
    const r = odgovor.podaci;
    if (odgovor.problem || !r || typeof r !== 'object') return neuspjeh(odgovor);
    const transakcija = r.txID != null ? String(r.txID) : null;
    const poruka = r.poruka ?? null;
    const imaPoruku = typeof poruka === 'string' ? poruka.trim() !== '' : poruka != null;
    return {
        ok: !!transakcija && !imaPoruku,
        transakcija,
        poruka,
        potpis_ok: provjeriPotpisOdgovora(postavke, potvrdaAkcijeTekst({ txID: transakcija, poruka }), r.digSigOdgovora),
        http: odgovor.httpStatus,
    };
}

module.exports = {
    dojaviProdajuOPK,
    dojaviProdajuPPK,
    dojaviCvikanje,
    ponistiCvikanje,
    dojaviIsplovljenje,
};
