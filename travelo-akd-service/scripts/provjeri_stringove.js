// Provjera teksta za potpis prema AKD „Upute za brodare" ver2 (pogl. 3).
// Ne zove SEOP i ne treba certifikat — uspoređuje samo tekst koji potpisujemo.
//
// Pokretanje: npm test  (ili node scripts/provjeri_stringove.js)
const {
    fmtSeopDatum, fmtSeopVrijeme, zkbKaoGuid, zkbBezCrtica,
    prodajaPpkTekst, prodajaOpkTekst, utrosakTekst, stornoTekst, isplovljenjeTekst,
    potvrdaProdajeTekst, potvrdaAkcijeTekst,
} = require('../controllers/seop/seopStringBuilders');

let palo = 0;
const provjeri = (naziv, dobiveno, ocekivano) => {
    const ok = dobiveno === ocekivano;
    if (!ok) palo += 1;
    console.log(`${ok ? 'OK  ' : 'PALO'}  ${naziv}`);
    if (!ok) {
        console.log('      dobiveno : ' + dobiveno);
        console.log('      ocekivano: ' + ocekivano);
    }
};

// --- primjer iz uputa (3.): storno PPK/OPK --------------------------------
provjeri(
    'storno (primjer iz uputa)',
    stornoTekst({ ipk: '11111111-2222-3333-4444-555555555555', brodarOIB: '38453148181' }),
    '11111111-2222-3333-4444-55555555555538453148181'
);

// --- pravila pretvorbe ----------------------------------------------------
provjeri('datum-vrijeme iz hrvatskog zapisa', fmtSeopVrijeme('03.01.2027. 05:00'), '2027-01-03T05:00:00');
provjeri('samo datum', fmtSeopDatum('03.01.2027. 05:00'), '2027-01-03');
provjeri('ZKB u GUID', zkbKaoGuid('0DB7C9B6F4545E9236062236C5A19572'), '0db7c9b6-f454-5e92-3606-2236c5a19572');
provjeri('ZKB bez crtica', zkbBezCrtica('0db7c9b6-f454-5e92-3606-2236c5a19572'), '0db7c9b6f4545e9236062236c5a19572');

const zkb = '0db7c9b6-f454-5e92-3606-2236c5a19572';

// --- prodaja OPK ----------------------------------------------------------
provjeri('prodaja OPK', prodajaOpkTekst({
    kartaOzn: 'OBICNA01', oznLuke1: 'HR201', oznLuke2: 'HR205', brLinije: '431',
    datIzd: '2027-01-03T05:00:00', datPut: '2027-01-03', redovCijenaEUR: 10.5,
    namjena: 'V', zkb, visestruka: false, masa: null, oznPristupTocke: 'TOCKA01',
    brodarOIB: '38453148181', digSigProdaje: 'ne ulazi',
}), 'OBICNA01HR201HR2054312027-01-03T05:00:002027-01-0310.5V0db7c9b6f4545e9236062236c5a195720TOCKA0138453148181');

// --- prodaja PPK (null identifikatori su prazan tekst) ---------------------
provjeri('prodaja PPK', prodajaPpkTekst({
    otIsOzn: null, otIsSBr: 1004135, regOzn: null, iks: null, oib: null,
    kartaOzn: 'OZNAKAKARTE', oznLuke1: 'HR201', oznLuke2: 'HR205', brLinije: '431',
    datIzd: '2027-01-03T05:00:00', datPut: '2027-01-03', redovCijenaEUR: 10, povlaCijenaEUR: 5,
    namjena: 'O', oznOdobrenja: null, prodBezPPP: false, zkb, visestruka: false,
    oznPristupTocke: 'TOCKA01', brodarOIB: '38453148181',
}), '1004135OZNAKAKARTEHR201HR2054312027-01-03T05:00:002027-01-03105O00db7c9b6f4545e9236062236c5a195720TOCKA0138453148181');

// --- utrošak i isplovljenje -----------------------------------------------
provjeri('utrošak', utrosakTekst({
    ipk: '11111111-2222-3333-4444-555555555555', vremTros: '2027-01-03T05:10:00',
    voyageID: 'POLAZAK-1', brodarOIB: '38453148181',
}), '11111111-2222-3333-4444-5555555555552027-01-03T05:10:00POLAZAK-138453148181');

provjeri('isplovljenje', isplovljenjeTekst({
    jop: 'JOP1', oznLukeIsplov: 'HR201', oznLukeUplov: 'HR205', brLinije: '431',
    vremIsplov: '2027-01-03T05:00:00', vremUplov: '2027-01-03T06:00:00', imo: null, nib: '12345',
    brodarOIB: '38453148181',
}), 'JOP1HR201HR2054312027-01-03T05:00:002027-01-03T06:00:001234538453148181');

// --- odgovori -------------------------------------------------------------
provjeri('potvrda prodaje', potvrdaProdajeTekst({ txID: 123, ipk: '11111111-2222-3333-4444-555555555555' }),
    '12311111111-2222-3333-4444-555555555555');
provjeri('potvrda akcije (poruka null)', potvrdaAkcijeTekst({ txID: 77, poruka: null }), '77');

console.log(palo ? `\n${palo} provjera palo.` : '\nSve provjere prošle.');
process.exit(palo ? 1 : 0);
