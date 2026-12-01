const { fmtSeopDate } = require('./seopCrypto');

// Tekst koji se potpisuje — AKD „Upute za brodare" ver2, poglavlje 3.
//
// Vrijednosti JSON polja spajaju se točno navedenim redoslijedom, bez
// razdjelnika. Pravila pretvorbe:
//   null → prazan tekst; datum-vrijeme yyyy-MM-ddTHH:mm:ss; samo datum
//   yyyy-MM-dd; logičke 1/0; brojevi s decimalnom točkom, bez razdjelnika
//   tisućica; ZKB je GUID bez crtica, ostali GUID-ovi s crticama.
//
// Graditelji primaju tijelo zahtjeva kakvo ide AKD-u (ista imena polja), pa se
// potpisuje upravo ono što se šalje.

const prazno = (v) => v === null || v === undefined || v === '';
const asStr = (v) => (prazno(v) ? '' : String(v));
const asBool = (v) => ((v === true || v === 'true' || v === 1 || v === '1') ? '1' : '0');
const asNum = (v) => {
    if (prazno(v)) return '';
    const n = Number(v);
    return Number.isFinite(n) ? String(n) : String(v);
};

// Samo datum. Prima isto što i fmtSeopDate (hrvatski zapis, ISO, Date).
const fmtSeopDatum = (d) => (prazno(d) ? null : fmtSeopDate(d).slice(0, 10));
const fmtSeopVrijeme = (d) => (prazno(d) ? null : fmtSeopDate(d));

const zkbBezCrtica = (v) => asStr(v).replace(/-/g, '').toLowerCase();
// 32 heks znaka → GUID s crticama, kako ga JSON (format uuid) traži.
const zkbKaoGuid = (hex) => {
    const h = zkbBezCrtica(hex);
    if (!/^[0-9a-f]{32}$/.test(h)) return asStr(hex);
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

const spoji = (dijelovi) => dijelovi.join('');

// Prodaja PPK: otIsOzn, otIsSBr, regOzn, iks, oib, kartaOzn, oznLuke1, oznLuke2,
// brLinije, datIzd, datPut, redovCijenaEUR, povlaCijenaEUR, namjena,
// oznOdobrenja, prodBezPPP, zkb, visestruka, oznPristupTocke, brodarOIB
const prodajaPpkTekst = (b) => spoji([
    asStr(b.otIsOzn),
    asNum(b.otIsSBr),
    asStr(b.regOzn),
    asStr(b.iks),
    asStr(b.oib),
    asStr(b.kartaOzn),
    asStr(b.oznLuke1),
    asStr(b.oznLuke2),
    asStr(b.brLinije),
    asStr(b.datIzd),
    asStr(b.datPut),
    asNum(b.redovCijenaEUR),
    asNum(b.povlaCijenaEUR),
    asStr(b.namjena),
    asStr(b.oznOdobrenja),
    asBool(b.prodBezPPP),
    zkbBezCrtica(b.zkb),
    asBool(b.visestruka),
    asStr(b.oznPristupTocke),
    asStr(b.brodarOIB),
]);

// Prodaja OPK: kartaOzn, oznLuke1, oznLuke2, brLinije, datIzd, datPut,
// redovCijenaEUR, namjena, zkb, visestruka, masa, oznPristupTocke, brodarOIB
const prodajaOpkTekst = (b) => spoji([
    asStr(b.kartaOzn),
    asStr(b.oznLuke1),
    asStr(b.oznLuke2),
    asStr(b.brLinije),
    asStr(b.datIzd),
    asStr(b.datPut),
    asNum(b.redovCijenaEUR),
    asStr(b.namjena),
    zkbBezCrtica(b.zkb),
    asBool(b.visestruka),
    asNum(b.masa),
    asStr(b.oznPristupTocke),
    asStr(b.brodarOIB),
]);

// Utrošak: ipk, vremTros, voyageID, brodarOIB
const utrosakTekst = (b) => spoji([asStr(b.ipk), asStr(b.vremTros), asStr(b.voyageID), asStr(b.brodarOIB)]);

// Storno prodaje i storno utroška (PPK ili OPK): ipk, brodarOIB
const stornoTekst = (b) => spoji([asStr(b.ipk), asStr(b.brodarOIB)]);

// Isplovljenje: jop, oznLukeIsplov, oznLukeUplov, brLinije, vremIsplov,
// vremUplov, imo, nib, brodarOIB
const isplovljenjeTekst = (b) => spoji([
    asStr(b.jop),
    asStr(b.oznLukeIsplov),
    asStr(b.oznLukeUplov),
    asStr(b.brLinije),
    asStr(b.vremIsplov),
    asStr(b.vremUplov),
    asStr(b.imo),
    asStr(b.nib),
    asStr(b.brodarOIB),
]);

// Odgovori (3.2): potvrda prodaje txID + ipk; potvrda akcije txID + poruka.
const potvrdaProdajeTekst = (o) => spoji([asStr(o.txID), asStr(o.ipk)]);
const potvrdaAkcijeTekst = (o) => spoji([asStr(o.txID), asStr(o.poruka)]);

module.exports = {
    fmtSeopDatum,
    fmtSeopVrijeme,
    zkbKaoGuid,
    zkbBezCrtica,
    prodajaPpkTekst,
    prodajaOpkTekst,
    utrosakTekst,
    stornoTekst,
    isplovljenjeTekst,
    potvrdaProdajeTekst,
    potvrdaAkcijeTekst,
};
