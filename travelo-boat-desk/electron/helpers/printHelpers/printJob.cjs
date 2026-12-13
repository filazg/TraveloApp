const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Koliko čekamo jedan execute() prije nego ga proglasimo neuspjelim. Bez ovoga
// je execute na nespojenom pisaču znao visjeti bez odgovora (ni greška ni
// timeout iz biblioteke), pa se cijeli ispis računa "vrtio u nedogled" —
// renderer je stajao na spinneru dok createInvoice čeka ispis.
//
// Skraćeno s 8 s × 3 pokušaja (≈27 s po ispisu, ≈55 s za račun + karte) na
// 5 s × 2. Kad ispis jednom ne uspije ni iz drugog pokušaja, pisač se smatra
// nespojenim idućih minutu: sljedeći ispisi (npr. karte odmah iza računa)
// pokušaju samo jednom, kratko — prodaja bez pisača tako traje ~14 s.
const EXEC_TIMEOUT_MS = 5000;
const NESPOJEN_TIMEOUT_MS = 3000;
const NESPOJEN_VRIJEDI_MS = 60 * 1000;
let nespojenDo = 0;

// Poruka za blagajnika kad ispis ne uspije.
const PORUKA_PISAC_NIJE_SPOJEN = 'Pisač nije spojen';

// Odustane od promisea ako ne završi u zadanom roku. Napomena: ne PREKIDA posao
// u biblioteci (nema API za to), samo nas oslobodi čekanja; eventualni kasni
// ishod se ignorira.
const withTimeout = (promise, ms) => Promise.race([
    Promise.resolve().then(() => promise),
    new Promise((_, reject) => setTimeout(() => reject(new Error(`timeout ${ms}ms`)), ms)),
]);

// Koliko praznih redova izvuci kad se ne reze — glava printera je nekoliko
// centimetara iznad ruba kucista, pa bez ovoga zadnji redovi ispisa ostanu
// unutra i potrga se preko teksta.
//
// Podignuto sa 6 na 8: sa 6 je zadnji redak jos znao zavrsiti pretijesno uz
// rub, pa nije bilo gdje uhvatiti papir za trganje.
const FEED_LINES = 8;

// Umjesto printer.cut(). Rez se ukljucuje/iskljucuje u postavkama sustava
// (printer_cut) — iskljuci ga kad je cutter u kvaru pa se papir trga rucno.
// Postavka koja jos nije upisana (NULL na staroj instalaciji) znaci ukljucen
// rez, jer je to normalno stanje printera.
const cutOrFeed = (printer, cutEnabled) => {
    if (cutEnabled !== false) {
        printer.cut();
        return;
    }
    for (let i = 0; i < FEED_LINES; i++) {
        printer.newLine();
    }
};

/**
 * Šalje pripremljeni ispis na printer i čeka ishod.
 *
 * Ispis ide na Windows share, a biblioteka odustaje nakon 5 sekundi. Dok se
 * prethodni posao još prenosi, sljedeći zna puknuti na tom timeoutu — tako je
 * račun izlazio, a karta ne. Zato se čeka izvršenje, greška se zapisuje i posao
 * se ponovi umjesto da nestane u praznom catchu.
 *
 * Vraća true/false; pozivatelj odlučuje hoće li javiti operateru.
 */
const runPrintJob = async (printer, label, attempts = 2) => {
    // UVIJEK pokušavamo ispis — ne oslanjamo se na isPrinterConnected() jer za dio
    // sučelja (Windows share, mrežni) zna vratiti false i kad pisač radi, pa bi
    // ispis bio lažno preskočen ("pisač nije spojen"). Timeout na execute() dolje
    // sprječava vješanje na stvarno nespojenom pisaču.
    const vecNespojen = Date.now() < nespojenDo;
    const pokusaja = vecNespojen ? 1 : attempts;
    const rok = vecNespojen ? NESPOJEN_TIMEOUT_MS : EXEC_TIMEOUT_MS;
    for (let i = 1; i <= pokusaja; i++) {
        try {
            await withTimeout(printer.execute(), rok);
            nespojenDo = 0;
            return true;
        } catch (error) {
            console.log(`PRINT ${label} — pokušaj ${i}/${pokusaja} nije uspio:`, error?.message || error);
            if (i < pokusaja) await wait(1000);
        }
    }
    nespojenDo = Date.now() + NESPOJEN_VRIJEDI_MS;
    console.log(`PRINT ${label} — ispis nije uspio (${pokusaja} pokušaja) — pisač se smatra nespojenim.`);
    return false;
};

module.exports = { runPrintJob, wait, cutOrFeed, PORUKA_PISAC_NIJE_SPOJEN };
