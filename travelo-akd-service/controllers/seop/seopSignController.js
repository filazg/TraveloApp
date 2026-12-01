const path = require('path');
const { loadP12, potpisiTekst, zastitniKod } = require('./seopCrypto');
const { dohvatiPostavke } = require('./seopSettings');
const { pozoviSeop } = require('./restClient');
const { koristiSoap } = require('./seopProtokol');
const soapSign = require('./soap/seopSignController');
const {
    fmtSeopDatum, fmtSeopVrijeme, zkbKaoGuid,
    prodajaOpkTekst, prodajaPpkTekst, utrosakTekst, stornoTekst, isplovljenjeTekst,
} = require('./seopStringBuilders');

const MAPA_CERT = path.join(__dirname, '..', '..', 'cert');

// Vrsta → graditelj teksta, polje potpisa i metoda daljinskog potpisivanja.
const VRSTE = {
    opk: { tekst: prodajaOpkTekst, polje: 'digSigProdaje', daljinski: '/daljinski-digsig/karta/prodaja/opk', zkb: true },
    ppk: { tekst: prodajaPpkTekst, polje: 'digSigProdaje', daljinski: '/daljinski-digsig/karta/prodaja/ppk', zkb: true },
    utrosak: { tekst: utrosakTekst, polje: 'digSigUtroska', daljinski: '/daljinski-digsig/karta/utrosak' },
    storno: { tekst: stornoTekst, polje: 'digSigDojave', daljinski: '/daljinski-digsig/karta/prodaja/storno' },
    storno_utroska: { tekst: stornoTekst, polje: 'digSigDojave', daljinski: '/daljinski-digsig/karta/utrosak/storno' },
    isplovljenje: { tekst: isplovljenjeTekst, polje: 'digSigDojave', daljinski: '/daljinski-digsig/isplovljenje' },
};

// Datumska polja u tijelu svode se na zapis koji se i potpisuje.
const DATUM_VRIJEME = ['datIzd', 'vremTros', 'vremIsplov', 'vremUplov'];

// Dijagnostika: POST /seop/sign-test
// Tijelo: { type: opk|ppk|utrosak|storno|storno_utroska|isplovljenje, params: {...}, daljinski?: true }
// params su polja tijela zahtjeva prema AKD-u (imena iz OpenAPI-ja). Vraća
// tekst koji potpisujemo i potpis. S `daljinski: true` isto tijelo šalje i na
// daljinsko potpisivanje AKD-a, koje vraća SVOJ tekst — tako se provjerava da
// spajamo polja točno kao SEOP.
const seopSignTestController = async (req, res) => {
    if (await koristiSoap()) return soapSign.seopSignTestController(req, res);
    try {
        const { type = 'opk', params = {}, daljinski = false } = req.body || {};
        const vrsta = VRSTE[type];
        if (!vrsta) return res.status(400).json({ status: 400, data: { message: `type mora biti jedan od: ${Object.keys(VRSTE).join(', ')}` } });

        const postavke = await dohvatiPostavke();
        if (!postavke.p12_file) return res.status(400).json({ status: 400, data: { message: 'Klijentski certifikat nije postavljen' } });
        const { key, cert } = loadP12(path.join(MAPA_CERT, path.basename(postavke.p12_file)), postavke.p12_password || '');

        const tijelo = { brodarOIB: postavke.brodarev_oib, ...params, [vrsta.polje]: null };
        for (const p of DATUM_VRIJEME) if (tijelo[p]) tijelo[p] = fmtSeopVrijeme(tijelo[p]);
        if (tijelo.datPut) tijelo.datPut = fmtSeopDatum(tijelo.datPut);
        if (vrsta.zkb && !tijelo.zkb) tijelo.zkb = zkbKaoGuid(zastitniKod(vrsta.tekst({ ...tijelo, zkb: null }), key));

        const tekst = vrsta.tekst(tijelo);
        tijelo[vrsta.polje] = potpisiTekst(tekst, key);

        let akd = null;
        if (daljinski) {
            const odgovor = await pozoviSeop({
                metoda: vrsta.daljinski.slice(1), putanja: vrsta.daljinski, tijelo: { ...tijelo, [vrsta.polje]: null },
            });
            akd = {
                http: odgovor.httpStatus,
                tekst: odgovor.podaci?.tekst ?? null,
                potpis: odgovor.podaci?.potpis ?? null,
                problem: odgovor.problem,
                tekst_isti: odgovor.podaci?.tekst != null ? odgovor.podaci.tekst === tekst : null,
            };
        }

        res.json({
            status: 200,
            data: {
                cert_subject: cert.subject.attributes.map(a => `${a.shortName}=${a.value}`).join(', '),
                cert_valid_to: cert.validity.notAfter.toISOString(),
                tekst,
                tijelo,
                daljinski: akd,
            },
        });
    } catch (err) {
        console.log('seopSignTestController error:', err?.message || err);
        res.status(500).json({ status: 500, data: { message: err.message } });
    }
};

module.exports = { seopSignTestController };
