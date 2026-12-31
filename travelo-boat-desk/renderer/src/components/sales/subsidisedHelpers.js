// Zajednička logika povlaštenih (otočnih) karata — provjera prava, povlaštena
// cijena, blok povlastice i identifikator s kartice. Izdvojeno iz
// SubsidisedTicketsSelect da isti "money-kod" koriste i prodaja (Način 1) i
// povratna iz košarice (Način 2, IslandReturnFromCart) — bez dupliciranja.

import { v4 as uuid } from "uuid";

// Izgradi karte (glavnu + eventualnu pratnju) iz jednog `data` opisa. Ne dira
// nikakav state — `cardData` (očitana kartica) i `fallbackRoute` (polazna
// relacija kad `data.route` nije zadan) dolaze kao parametri. Koristi je prodaja
// (Način 1, fallbackRoute=selectedTrip) i povratna iz košarice (Način 2, route
// je uvijek u data).
// Razlozi zbog kojih se povlaštena karta izdaje bez potvrđenog prava, i popusti
// koje operater tada smije dati. Stoje ovdje, a ne u pojedinom ekranu, jer se
// ista karta može izdati na tri mjesta (prodaja, povratna uz prodaju, povratna
// iz košarice) — a razlog i postotak moraju svugdje značiti isto, i u Kontroli
// se broje kao jedno.
export const RAZLOZI_GRESKE = [
    { kljuc: "nemoguce_ocitati", naziv: "Nemoguće očitati karticu" },
    { kljuc: "kartica_ostecena", naziv: "Kartica oštećena" },
    { kljuc: "greska_oprema", naziv: "Greška na opremi" },
    { kljuc: "prekid_komunikacije", naziv: "Prekid u komunikaciji" },
];

// Dvije mogucnosti i nista izmedu: otocna cijena iz cjenika ili besplatno.
// Polovice nema, jer ni SEOP ne znaci polovicu (vidi seopStupanj).
export const POPUSTI_POVJERENJE = [
    { pct: 0, naziv: "Otočna cijena" },
    { pct: 100, naziv: "Besplatno" },
];

// Na liniji koja primjenjuje popust sa SEOP-a postotak nije mnozitelj nego
// stupanj prava (ocitovanje AKD-a, 2026-09):
//   0 %   — nema prava na otocnu kartu
//   50 %  — otocna karta po cijeni iz cjenika otocnih karata
//   100 % — besplatna karta
// MOSI postotak dolazi iz postavki linije i ostaje pravi popust.
const jeSeopStupanj = (ishod) =>
    ishod?.primjeni_popust === true && (ishod?.sustav || "SEOP") === "SEOP";

export const seopBezPrava = (ishod) =>
    jeSeopStupanj(ishod) && !(Number(ishod?.popust_postotak) > 0);

// Red cjenika po kojem se prodaje povlaštena karta za pravo. Pravu je u
// šifarniku popusta (portal: Integracije → AKD → SEOP → Popusti) pridružena
// vrsta karte; karta se tada prodaje po cijeni te vrste za relaciju i nosi tu
// vrstu. Ako relacija nema cijenu te vrste, cijene nema (null) — karta se ne
// prodaje po nekoj drugoj cijeni, a nemaCijeneZaPravo kaže zašto. Opća otočna
// cijena vrijedi samo za pravo bez pridružene vrste. `cijene` su redci
// cjenika jedne relacije.
const upisZaPravo = (popusti, pravo) => {
    const sifra = String(pravo || "").trim();
    return sifra ? (popusti || []).find((p) => String(p.code || "").trim() === sifra) || null : null;
};

export const otocnaCijenaZaPravo = (cijene = [], popusti = [], pravo = null) => {
    const upis = upisZaPravo(popusti, pravo);
    if (upis?.ticket_type_uuid) {
        return (cijene || []).find((c) => c.ticket_type_uuid === upis.ticket_type_uuid && c.is_active !== false) || null;
    }
    return (cijene || []).find((c) => c.is_island === true && c.is_active !== false) || null;
};

// Poruka kad pravu pridružena vrsta karte nema cijenu na relaciji; inače null.
export const nemaCijeneZaPravo = (cijene = [], popusti = [], pravo = null) => {
    const upis = upisZaPravo(popusti, pravo);
    if (!upis?.ticket_type_uuid) return null;
    if ((cijene || []).some((c) => c.ticket_type_uuid === upis.ticket_type_uuid && c.is_active !== false)) return null;
    const naziv = upis.ticket_type_name || "pridruženu pravu";
    return `Za vrstu karte „${naziv}" (pravo ${upis.code}) nema cijene na ovoj relaciji — karta se ne može izdati. Dodaj cijenu u cjenik plovidbenog reda.`;
};

// Kratki opis stupnja za prikaz uz podatke s kartice.
export const opisSeopStupnja = (pct) =>
    Number(pct) >= 100 ? "besplatno" : Number(pct) > 0 ? "otočna cijena" : "nema prava";

// Razlaganje naplacenog iznosa na lucku pristojbu, osnovicu i PDV — ista
// pravila kao na posluzitelju (`splitAmount` u finalizeTerminalSaleController):
// lucka je 6 % bruto iznosa, ostatak se dijeli po stopi PDV-a. Drzi se ovdje da
// povlastena karta ne bi imala razlaganje iz cjenika, a naplatu s popustom.
const LUCKA_STOPA = 0.06;
const PDV_STOPA = 0.25;

export const razloziIznos = (iznos) => {
    const bruto = Number(iznos) || 0;
    const lucka = +(bruto * LUCKA_STOPA).toFixed(2);
    const netoSPdvom = bruto - lucka;
    const osnovica = +(netoSPdvom / (1 + PDV_STOPA)).toFixed(2);
    const pdv = +(netoSPdvom - osnovica).toFixed(2);
    return { total_vat_base: osnovica, total_vat: pdv, total_harbor_tax: lucka };
};

export const buildIslandTickets = (data, { cardData = null, fallbackRoute = null } = {}) => {
    let cardDataToAdd = {};
    if (data.type === "VIRTUAL CARD") {
        cardDataToAdd = data.card;
        cardDataToAdd.odobrenje = data.odobrenje;
    } else {
        cardDataToAdd = cardData;
    }

    // Ruta iz data.route (povratna: obrnuta relacija / druga linija) ili fallback
    // (polazna prodaja: selectedTrip). sales_route_uuid MORA biti sales_routes.uuid
    // — inače bulkCreate stavki računa pukne na notNull i karta se ne kreira.
    const salesRoute = data.route || fallbackRoute;
    const newTicket = {
        id: 1,
        sales_route_uuid: salesRoute.uuid,
        line_code: salesRoute.line_code,
        line_name: salesRoute.line_name,
        // Karta nosi stvarno vrijeme polaska, a ono iz plovidbenog reda ide uz njega.
        departure: salesRoute.actual_departure || salesRoute.departure,
        departure_planed: salesRoute.departure,
        departure_harbor_id: salesRoute.departure_harbor_id,
        departure_harbor_name: salesRoute.departure_harbor_name,
        arrival: salesRoute.actual_arrival || salesRoute.arrival,
        arrival_planed: salesRoute.arrival,
        arrival_harbor_id: salesRoute.arrival_harbor_id,
        arrival_harbor_name: salesRoute.arrival_harbor_name,
        // Povlaštena karta zauzima normalno putničko mjesto (cjenik: tip "Otočani"
        // → kategorija PASSANGER), pa MORA nositi stvarni ticket_type iz cjenika
        // (data.price) — doslovni "SEOP"/"MOSI" nema mapping na kapacitet i booking
        // rezervacija pukne. Oznaku povlastice nose polja povlastica + is_island.
        ticket_type_name: data?.type ? data.type : data.price.ticket_type_name,
        ticket_type_id: data.price.ticket_type_id,
        ticket_type_uuid: data.price.ticket_type_uuid,
        ticket_group_uuid: uuid(),
        // Iznos je izracunat po pravilu linije; `price.price` je samo osnovica.
        single_price: data.free ? 0 : (data.iznos ?? data.price.price),
        total_price: data.free ? 0 : (data.iznos ?? data.price.price),
        // Razlaganje ide iz NAPLACENOG iznosa, ne iz cjenika. Dosad su se
        // osnovica, PDV i lucka pristojba prepisivali iz cjenika u punom
        // iznosu, pa je povlastena karta imala naplaceno 2,98 a razlozeno 5,97
        // — racun sam sebi nije stimao, a temeljnica prema SAOP-u nije mogla
        // biti uravnotezena. Popust umanjuje prihod, pa umanjuje i sve troje.
        ...razloziIznos(data.free ? 0 : (data.iznos ?? data.price.price)),
        quantity: 1,
        tickets: [{ uuid: uuid(), code: uuid() }],
        card_data: cardDataToAdd,
        is_island: true,
        povlastica: data.povlastica || null,
    };
    const karte = [newTicket];

    // MOSI: vlasnik kartice putuje s popustom, pratnja besplatno.
    if (data.pratnja) {
        karte.push({
            ...newTicket,
            ticket_group_uuid: uuid(),
            ticket_type_name: `${newTicket.ticket_type_name} — pratnja`,
            single_price: 0,
            total_price: 0,
            total_vat_base: 0,
            total_vat: 0,
            total_harbor_tax: 0,
            tickets: [{ uuid: uuid(), code: uuid() }],
            povlastica: { ...(data.povlastica || {}), pratnja: true },
        });
    }
    return karte;
};

// Identifikator s očitane kartice: SEOP nosi broj iskaznice, MOSI serijski broj.
export const identifikatorSKartice = (k) => {
    if (!k?.F2) return null;
    if (k.cardFamily === "SEOP_P") return { sustav: "SEOP", vrsta: "card_no", vrijednost: k.F2.CardNumber };
    if (k.cardFamily === "MOSI") return { sustav: "MOSI", vrsta: "card_no", vrijednost: k.F2.SBr };
    return null;
};

// Jezgra provjere prava — radi nad EKSPLICITNOM rutom (line_no + par luka +
// datum). Ne dira nikakav state; vraća ishod. Koristi je polazna prodaja,
// povratna (Način 1) i povratna iz košarice (Način 2).
export const provjeriKarticuNaRuti = async ({ vrsta, vrijednost, sustav = "SEOP", kartica = null, route, date }) => {
    const broj = String(vrijednost || "").trim();
    if (!broj) return null;
    if (!route?.line_no || !route?.departure_harbor_code || !route?.arrival_harbor_code) {
        return { ok: false, smije_se_prodati: false, poruka: "Nedostaje ruta za provjeru." };
    }
    try {
        const odgovor = await window.api.app.checkIslandCardIPC({
            sustav,
            [vrsta]: broj,
            kartica,
            route,
            date: date || new Date().toISOString(),
        });
        // IPC vraca { ok, data } ili { ok:false, error }.
        const podaci = odgovor?.data ?? odgovor;
        if (odgovor?.ok === false) {
            return { ok: false, offline: true, smije_se_prodati: false, poruka: odgovor.error || "Provjera nije uspjela." };
        }
        if (podaci?.ok === false) {
            return { ok: false, offline: true, smije_se_prodati: false, poruka: podaci.poruka || podaci.error || "Provjera nije uspjela." };
        }
        const ishod = { ok: true, offline: false, ...podaci, identifikator: podaci.identifikator || { vrsta, vrijednost: broj } };
        // SEOP je pravo priznao, ali s 0 % — po stupnjevima to znaci da otocne
        // karte nema. Posluzitelj to jos ne zna, pa se ovdje odbija isto kao
        // odbijena provjera: bez tokena, a operateru ostaje izdavanje uz razlog.
        if (ishod.smije_se_prodati === true && seopBezPrava(ishod)) {
            return {
                ...ishod,
                ima_pravo: false,
                smije_se_prodati: false,
                token: null,
                // Pokazuje se SEOP-ova poruka (npr. „…nije s otoka Hvara te nema pravo…"); vlastiti tekst samo kad je nema.
                razlog: ishod.poruka || "Korisnik nema pravo na otočnu kartu na ovoj relaciji.",
            };
        }
        return ishod;
    } catch (e) {
        return { ok: false, offline: true, smije_se_prodati: false, poruka: e?.message || "Provjera nije uspjela." };
    }
};

// Odluka o popustu kad se SEOP ne moze pitati.
//
// Online odluku donosi posluzitelj; ovo je jedini slucaj u kojem je blagajna
// donosi sama, i to samo zato sto bez mreze nema koga pitati. Sve sto joj za to
// treba doslo je sinkronizacijom: sifarnik popusta po pravu (basic_data),
// postavke linije (transport_data) i SEOP-otoci luka (transport_data). Cip daje
// sifru prava i otok — nista se ne nagada.
//
// Vraca `{ popust_postotak, primijenjen, razlog }`. Kad popusta nema, razlog
// kaze zasto, da blagajnik na ekranu vidi je li rijec o pravilu linije, o
// nepostavljenom popustu ili o kartici s krivog otoka.
export const popustBezMreze = ({
    popusti = [],
    pravo = null,
    otokKartice = null,
    linija = null,
    luke = [],
} = {}) => {
    // Tri moguca ishoda, i razlika medu njima odreduje sto blagajna nudi:
    //   odluceno + pravo_vrijedi  -> karta se prodaje po pravilima linije
    //   odluceno + !pravo_vrijedi -> kartica na ovoj relaciji nema pravo
    //   !odluceno                 -> nema se po cemu odluciti (ostaje izdavanje uz razlog)
    const neznam = (razlog) => ({ odluceno: false, pravo_vrijedi: false, primjeni_popust: false, popust_postotak: 0, primijenjen: false, razlog });
    const nema = (razlog) => ({ odluceno: true, pravo_vrijedi: false, primjeni_popust: false, popust_postotak: 0, primijenjen: false, razlog });

    if (!linija) {
        return neznam("Postavke linije nisu poznate, pa se pravo ne može odrediti.");
    }
    if (linija.seop_mode === "ne") {
        return nema("Na ovoj liniji otočne iskaznice se ne priznaju.");
    }

    const sifra = String(pravo || "").trim();
    if (!sifra) {
        return neznam("Pravo se nije očitalo s kartice, pa se ne može odrediti.");
    }

    const upis = popusti.find((p) => String(p.code || "").trim() === sifra) || null;

    // „Samo otocani s prebivalistem" — isto pravilo kao na posluzitelju:
    // iskaznica za „Svi otoci" prolazi svugdje, inace pravo mora biti
    // rezidentsko i otok s kartice mora biti otok jedne od luka relacije.
    if (linija.seop_mode === "prebivaliste") {
        const otok = String(otokKartice || "").trim();
        const sviOtoci = /^svi\s*otoci$/i.test(otok);
        if (!sviOtoci) {
            // Je li pravo rezidentsko pise samo u sifarniku; bez njega se ta
            // odluka ne smije nagadati ni u jednom smjeru.
            if (!upis) {
                return neznam(`Za pravo ${sifra} nema podataka u lokalnom šifarniku (Integracije → AKD → SEOP → Popusti).`);
            }
            if (upis.rezident !== true) {
                return nema(`Linija priznaje samo otočane s prebivalištem, a iskaznica nosi pravo ${sifra}.`);
            }
            const otociRelacije = (luke || [])
                .map((l) => String(l?.seop_island || "").trim())
                .filter(Boolean);
            const poklapa = otociRelacije.some((o) => o.toLowerCase() === otok.toLowerCase());
            if (otociRelacije.length && !poklapa) {
                return nema(`Iskaznica je za otok „${otok || "?"}", a linija priznaje otočane s: ${otociRelacije.join(", ")}.`);
            }
        }
    }

    // Pravo vrijedi. Kako se racuna cijena, odlucuje linija — isto pravilo kao s
    // mrezom: ili se na cijenu iz cjenika primijeni postotak, ili vrijedi
    // otocna cijena kakva jest.
    if (linija.seop_apply_discount !== true) {
        return {
            odluceno: true,
            pravo_vrijedi: true,
            primjeni_popust: false,
            popust_postotak: 0,
            primijenjen: false,
            razlog: `Pravo ${sifra} s kartice — linija ne primjenjuje SEOP popust, pa vrijedi otočna cijena iz cjenika.`,
        };
    }

    // Linija popust primjenjuje, ali se stupanj ne zna. 0 % u sifarniku je i
    // zadana vrijednost nepopunjenog retka, pa se iz njega ne zakljucuje da
    // prava nema — odluka ostaje operateru, uz razlog.
    if (!upis || !(Number(upis.discount_pct) > 0)) {
        return neznam(`Za pravo ${sifra} nije postavljen popust (Integracije → AKD → SEOP → Popusti).`);
    }

    const pct = Number(upis.discount_pct);
    return {
        odluceno: true,
        pravo_vrijedi: true,
        primjeni_popust: true,
        popust_postotak: pct,
        primijenjen: true,
        razlog: `${pct >= 100 ? "Besplatna karta" : "Otočna cijena"} po pravu ${sifra} — iz lokalnog šifarnika, bez provjere u SEOP-u.`,
    };
};

// Kako se racuna povlastena cijena, odlucuje linija (postavka u portalu), i to je
// striktno ili-ili:
//   primjeni_popust — SEOP: stupanj prava (100 % besplatno, inace otocna cijena);
//                     MOSI: na cijenu iz cjenika primijeni postotak
//   inace           — naplati cijenu iz cjenika, kakva jest
// Nema iznimke za pravo na besplatan prijevoz: kad se popust ne primjenjuje,
// vrijedi cjenik i za njega. Isto pravilo vrijedi i za lokalnu odluku bez
// mreze (popustBezMreze), koja uvijek znaci SEOP.
export const cijenaPovlastene = (ishod, cijenaRed) => {
    const osnovica = Number(cijenaRed?.price || 0);
    if (!ishod?.primjeni_popust) return +osnovica.toFixed(2);
    const pct = Number(ishod.popust_postotak || 0);
    if (jeSeopStupanj(ishod)) return pct >= 100 ? 0 : +osnovica.toFixed(2);
    return +(osnovica * (1 - pct / 100)).toFixed(2);
};

// Blok koji putuje uz stavku prodaje. Blagajna ga ne tumaci — `token` je
// zapecaceni zapis provjere s posluzitelja i ovdje se samo prenosi dalje. Zato
// nova polja u dojavi ne traze izmjenu blagajne.
//
// `redovnaCijena` se prosljeđuje eksplicitno (kod prodaje iz cjenika relacije,
// kod povratne iz košarice fallback na cijenaRed.price) — helper ne čita state.
//
// `bezMreze` je ishod lokalne odluke (popustBezMreze) kad provjera nije prošla.
// Tada pravo i otok dolaze s čipa, a postotak iz lokalnog šifarnika, pa se to
// mora i zapisati: `popust_izvor` razdvaja popust koji je dao SEOP od onoga koji
// je blagajna odredila sama. Bez te razlike se u Kontroli poslije ne bi znalo
// po čemu je karta naplaćena.
export const blokPovlastice = ({
    ishod,
    cijenaRed,
    redovnaCijena = null,
    pratnja = false,
    uvijekProdaj = false,
    bezMreze = null,
    kartica = null,
    popustNaPovjerenje = 0,
}) => {
    const lokalni = bezMreze?.primijenjen === true;
    // Na povjerenje popust ne dolazi ni od SEOP-a ni iz sifarnika nego ga
    // dodjeljuje operater, pa se i biljezi kao njegova odluka — u Kontroli se
    // mora vidjeti po cemu je karta naplacena.
    const povjerenje = uvijekProdaj && Number(popustNaPovjerenje) > 0;
    const popust = uvijekProdaj
        ? (povjerenje ? Number(popustNaPovjerenje) : 0)
        : (lokalni ? Number(bezMreze.popust_postotak) : Number(ishod?.popust_postotak || 0));

    return {
        sustav: ishod?.sustav || "SEOP",
        token: ishod?.token || null,
        identifikator: ishod?.identifikator || null,
        // Bez mreže provjere nema, pa pravo i otok dolaze s čipa.
        pravo: ishod?.pravo_na_pp || kartica?.BasicRight || null,
        otok: ishod?.otok || kartica?.IslandName || null,
        popust_postotak: popust,
        popust_izvor: popust > 0 ? (povjerenje ? "povjerenje" : lokalni ? "lokalni_katalog" : "seop") : null,
        namjena: cijenaRed?.seop_type || null,
        redovna_cijena: Number(redovnaCijena ?? cijenaRed?.price ?? 0),
        odobrenje: ishod?.odobrenje || null,
        uvijek_prodaj: uvijekProdaj,
        offline: ishod?.offline === true || lokalni,
        pratnja,
        // Linija moze koristiti SEOP samo za provjeru, bez dojave prodaje.
        dojava_seop: ishod?.dojava_seop !== false,
    };
};
