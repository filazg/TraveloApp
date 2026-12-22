// Vodstvo za zakazane poslove kad isti servis radi na više poslužitelja (iza
// load balancera). Noćni prolazi i periodični uvozi smiju raditi samo na
// jednoj instanci: brojevi partnerskih računa i izvještaja dodjeljuju se kao
// max(...)+1 bez zaključavanja, pa bi dva istovremena prolaza dala isti broj.
//
// Kako radi: instanca na ZASEBNOJ vezi s bazom (ne iz poola Sequelizea) uzme
// `pg_try_advisory_lock` i drži ga dok god radi. Samo ona je voda i samo ona
// pokreće poslove; ostale svakih RAZMAK_MS pokušavaju preuzeti. Ispadne li voda
// (proces, stroj, mreža), veza se prekine, baza oslobodi bravu i druga instanca
// je uzme.
//
// Jednokratni try-lock po prolazu NE bi bio dovoljan: ako jedna instanca
// završi posao prije nego druga uopće pokuša, druga dobije bravu i odradi isti
// posao još jednom.
//
// Sigurnost ispred dostupnosti: dok se ne zna je li veza živa, instanca se ne
// smatra vodom. Kratko nitko ne radi — poslovi ionako hvataju zaostatak u
// sljedećem prolazu — ali nikad ne rade dvije.
//
// Ista datoteka postoji u svakom servisu koji ima zakazane poslove (servisi ne
// dijele kod) — izmjene raditi u svima.
const { Client } = require("pg");

const RAZMAK_MS = 30 * 1000;

function pokreniVodstvo({ dbConfig, kljuc, naziv = kljuc }) {
    let voda = false;
    let klijent = null;
    let zaustavljeno = false;
    let pokusaj = null;
    let provjera = null;

    const izgubi = (razlog) => {
        if (voda) console.log(`[vodstvo ${naziv}] izgubljeno vodstvo: ${razlog}`);
        voda = false;
        clearInterval(provjera);
        provjera = null;
        const k = klijent;
        klijent = null;
        if (k) k.end().catch(() => {});
    };

    const probaj = async () => {
        if (zaustavljeno || voda) return;
        let k = null;
        try {
            k = new Client({
                host: dbConfig.db_host,
                port: dbConfig.db_port,
                database: dbConfig.db_name,
                user: dbConfig.db_username,
                password: dbConfig.db_pass,
                ssl: { require: true, rejectUnauthorized: false },
                keepAlive: true,
                connectionTimeoutMillis: 10000,
            });
            k.on("error", (e) => izgubi(e?.message || "greška veze"));
            await k.connect();
            const r = await k.query("SELECT pg_try_advisory_lock(hashtext($1)) AS ok", [kljuc]);
            if (!r.rows[0]?.ok) {
                await k.end().catch(() => {});
                return;
            }
            klijent = k;
            voda = true;
            console.log(`[vodstvo ${naziv}] ova instanca je voda — zakazani poslovi rade ovdje`);
            // Veza zna umrijeti bez događaja (mreža) — tada vodstvo predajemo.
            provjera = setInterval(() => {
                if (!klijent) return;
                klijent.query("SELECT 1").catch((e) => izgubi(e?.message || "veza ne odgovara"));
            }, RAZMAK_MS);
            provjera.unref?.();
            k.on("end", () => izgubi("veza zatvorena"));
        } catch (e) {
            if (k && k !== klijent) await k.end().catch(() => {});
            console.log(`[vodstvo ${naziv}] pokušaj nije uspio: ${e?.message || e}`);
        }
    };

    probaj();
    pokusaj = setInterval(probaj, RAZMAK_MS);
    pokusaj.unref?.();

    return {
        jeVoda: () => voda,
        zaustavi: () => {
            zaustavljeno = true;
            clearInterval(pokusaj);
            izgubi("zaustavljeno");
        },
    };
}

module.exports = { pokreniVodstvo };
