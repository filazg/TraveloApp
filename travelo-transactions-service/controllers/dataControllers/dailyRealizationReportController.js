// Dnevni izvještaj realizacije — agregira `invoices` + `invoice_items` po danu,
// cost-centru i liniji. Logika prihoda:
//   - Stavke karte čiji je polazak u istom mjesecu kao i račun → 7514 (Prihod
//     od karata).
//   - Stavke karte čiji je polazak u sljedećem mjesecu → 2250 (Predujam) s
//     analitikom AdvancePeriod = "YYYY-MM" (obračunsko razdoblje polaska).
//   - Stavke karte koje se "koriste" na dan D (departure::date == D) a račun je
//     iz prijašnjeg mjeseca → reklasifikacija (debit 2250 / credit 7514) s
//     istom AdvancePeriod analitikom.
//   - Lučka pristojba prati istu podjelu kao i prihod: dio koji pripada kartama
//     za tekući mjesec ide na HARBOR_TAX, a dio za buduće razdoblje na
//     PREDUJAM_HARBOR_TAX, uz istu AdvancePeriod analitiku i istu
//     reklasifikaciju na dan polaska. Pristojba se naplaćuje zajedno s kartom,
//     pa bi priznavanje cijelog iznosa odmah preteglo mjesec u kojem je karta
//     samo prodana.
// VAT se priznaje na datum računa (ne deferira se).
// Plaćanje se rasporedi po (cc, payment_method, clerk) — osim R1 i F2 računa
// plaćenih virmanom, koji idu svaki u svoj redak i nose OIB kupca. Svaki R1/F2
// račun (i gotovinski i kartični) knjiži se u vlastitoj temeljnici s kupcem.
const axios = require("axios");
const { Op } = require("sequelize");
const { getCoreServiceConfigData } = require("../configSyncController");
const { addJournal, organizacija } = require("../integrations/seyforClient");
const { izgradiNalog, provjeriRavnotezu, oznakaDokumenta } = require("../integrations/seyforJournalBuilder");

// Sifarnici se dohvacaju iz drugih servisa. `/billing_devices` nosi i logotipe
// u base64, pa zna trajati i dvadesetak sekundi — uz 15 s je izvjestaj padao na
// timeout prije nego sto je uopce dosao do racuna.
const httpGet = async (url) => {
    const r = await axios.get(url, { timeout: 60000, validateStatus: () => true });
    return r.data?.data || r.data || {};
};

// Pull supporting reference data: backoffice + boat-service (linije + nositelji).
const fetchReferences = async () => {
    const core = getCoreServiceConfigData() || {};
    const boUrl = core?.services?.backoffice?.url;
    const btUrl = core?.services?.boat?.url;
    if (!boUrl) throw new Error("backoffice URL not configured");

    const [bd, pm, us, ac, am, co, ln, ab] = await Promise.all([
        httpGet(`${boUrl}/billing_devices`),
        httpGet(`${boUrl}/payment_methods`),
        httpGet(`${boUrl}/users`),
        httpGet(`${boUrl}/accounts`),
        httpGet(`${boUrl}/account_mappings`),
        httpGet(`${boUrl}/company`),
        btUrl ? httpGet(`${btUrl}/lines`) : Promise.resolve({}),
        httpGet(`${boUrl}/addressbook`),
    ]);

    const billingDevices = new Map();
    for (const r of bd?.billing_devices || bd?.data?.billing_devices || []) {
        billingDevices.set(r.uuid, r);
    }
    const paymentMethods = new Map();
    for (const r of pm?.payment_methods || pm?.data?.payment_methods || []) {
        paymentMethods.set(r.uuid, r);
    }
    const users = new Map();
    // Stariji računi s POS-a nemaju operater_uuid (terminal ga je počeo slati
    // naknadno), pa korisnika indeksiramo i po oznaci i po korisničkom imenu —
    // inače isti operater ispadne u dva reda razrade, jedan bez SAOP referenta.
    const usersByMark = new Map();
    for (const r of us?.users || us?.data?.users || []) {
        users.set(r.uuid, r);
        if (r.mark) usersByMark.set(String(r.mark).toLowerCase(), r);
        if (r.username) usersByMark.set(String(r.username).toLowerCase(), r);
    }
    const accounts = new Map();
    for (const r of ac?.accounts || []) accounts.set(r.uuid, r);
    const mappings = new Map();
    for (const r of am?.account_mappings || []) mappings.set(r.mapping_key, r);
    const company =
        (Array.isArray(co?.company) ? co.company[0] : co?.company) ||
        co?.data?.company ||
        null;
    const lines = new Map();
    for (const r of ln?.lines || ln?.data?.lines || []) {
        lines.set(r.code, r);
    }

    // Kupci iz centralnog adresara. SAOP stranku na stavci veze samo preko
    // svoje sifre (SifraStranke), a nju adresar dobiva pri spremanju kupca.
    // Racun se s kupcem povezuje po uuid-u, a stariji racuni bez njega po OIB-u.
    const kupci = new Map();
    const kupciPoOib = new Map();
    for (const r of ab?.addressbook || ab?.data?.addressbook || []) {
        if (r.uuid) kupci.set(r.uuid, r);
        for (const o of [r.buyer_legal_id, r.buyer_vat_id]) {
            const k = samoOib(o);
            if (k && !kupciPoOib.has(k)) kupciPoOib.set(k, r);
        }
    }

    return { billingDevices, paymentMethods, users, usersByMark, accounts, mappings, company, lines, kupci, kupciPoOib };
};

// OIB bez prefiksa drzave i razmaka ("HR 123..." → "123...").
const samoOib = (v) => String(v || "").replace(/[^0-9]/g, "");

// Sifre analitike iCenter drzi kao sedmeroznamenkaste, s vodecim nulama
// (kupac 0000556, a u prvom prototipu i mjesto troska 0000016). Nasi sifarnici
// drze isti broj bez nula ("24"), pa se dopunjuje ovdje — jednom, na izlazu
// prema SAOP-u, umjesto da se prepisuje sifarnik i rijec "24" prestane biti
// citljiva u portalu. Nebrojcana sifra se ne dira, prazno ostaje prazno.
const sifraAnalitike = (v) => {
    const s = String(v ?? "").trim();
    if (!s) return "";
    return /^[0-9]+$/.test(s) ? s.padStart(7, "0") : s;
};

// iCenter prima opis stavke do 36 znakova. Opis se zato slaže tako da je bitno
// naprijed (vrsta, razdoblje), a naziv linije na kraju — ako se reže, reže se on.
const MAX_OPIS = 36;
const kratko = (s) => {
    const t = String(s || "").replace(/\s+/g, " ").trim();
    return t.length > MAX_OPIS ? t.slice(0, MAX_OPIS - 1).trimEnd() + "…" : t;
};

// Razdoblje prometa stavke (TransactionDate–TransactionDateTo). Predujam i
// reklasifikacija nose razdoblje polaska ("YYYY-MM" → prvi i zadnji dan tog
// mjeseca); sve ostalo je promet samog dana temeljnice.
const razdobljeStavke = (day, period) => {
    const m = /^(\d{4})-(\d{2})$/.exec(String(period || ""));
    if (!m) return { TransactionDate: day, TransactionDateTo: day };
    const zadnji = new Date(Date.UTC(+m[1], +m[2], 0)).getUTCDate();
    return { TransactionDate: `${m[1]}-${m[2]}-01`, TransactionDateTo: `${m[1]}-${m[2]}-${String(zadnji).padStart(2, "0")}` };
};

const resolveAccount = (mappingKey, mappings, accounts) => {
    const m = mappings.get(mappingKey);
    if (!m) return null;
    const acc = accounts.get(m.account_uuid);
    if (!acc) return null;
    return { code: acc.code, name: acc.name, direction: m.direction || "credit" };
};

// Dan i mjesec knjizenja su po lokalnom vremenu, kao na samom racunu. Po UTC-u
// bi racun izdan prvi sat iza ponoci (ljeti dva) usao u temeljnicu prethodnog
// dana, a 1. sijecnja i u krivu poslovnu godinu.
const toDateKey = (d) => {
    const dt = d instanceof Date ? d : new Date(d);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, "0");
    const day = String(dt.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
};

const toMonthKey = (d) => {
    const dt = d instanceof Date ? d : new Date(d);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, "0");
    return `${y}-${m}`;
};

// "YYYY-MM-DD" → lokalna ponoc tog dana (new Date() bi ga procitao kao UTC).
const lokalniDan = (v) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ""));
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(v);
};

const parseDate = (v) => {
    if (!v) return null;
    if (v instanceof Date) return v;
    if (typeof v === "string") {
        // Polazak se zapisuje u dva oblika: POS i boat servis kao
        // "DD.MM.YYYY. HH:mm", a web prodaja kao "DD/MM/YYYY HH:mm" (dan i mjesec
        // znaju biti bez vodeće nule). new Date() ne zna pročitati ni jedan od
        // njih i vrati Invalid Date — a tada polazak ispadne u tekući mjesec i
        // predujam za buduće razdoblje se nikad ne iskaže.
        const hr = /^(\d{1,2})[./](\d{1,2})[./](\d{4})\.?(?:\s+(\d{1,2}):(\d{2}))?/.exec(v.trim());
        if (hr) {
            const [, d, mo, y, hh = "0", mm = "0"] = hr;
            return new Date(+y, +mo - 1, +d, +hh, +mm);
        }
    }
    // ISO "YYYY-MM-DDTHH:MM:SS" ili "YYYY-MM-DD HH:MM:SS"
    const d = new Date(typeof v === "string" ? v.replace(" ", "T") : v);
    return isNaN(d.getTime()) ? null : d;
};

// Empty bucket helper for one (day, cost-centre) cell.
const emptyBucket = (cost_center, billing_device_name) => ({
    cost_center,
    billing_device_name,
    invoice_count: 0,
    invoice_uuids: new Set(),
    totals: { harbor_tax: 0, vat_base: 0, vat: 0, amount: 0 },
    // Per-line revenue split: { [line_code]: { line_name, saop_cost_bearer, vat_base_current, vat, harbor_tax, vat_base_future: {YYYY-MM: amount}, item_count } }
    lines: new Map(),
    // Per (pm_uuid, clerk_id) → amount for the debit side
    byPaymentClerk: new Map(),
    // R1 i F2 računi plaćeni virmanom. Ne ulaze u zbroj gore: knjigovodstvo ih
    // mora vidjeti pojedinačno da ih može upariti s izvodom i s kupcem, pa
    // svaki dobiva vlastiti redak i nosi OIB.
    virmanInvoices: [],
    // Reklasifikacije: items čiji je departure dan D ali račun je iz starijeg mjeseca
    // { [line_code|src_period]: { line_code, line_name, saop_cost_bearer, src_period, vat_base, harbor_tax } }
    reclassifications: new Map(),
    // R1/F2 računi (svi načini plaćanja): svaki u svojoj temeljnici, jer iCenter
    // kupca stavke uzima iz zaglavlja temeljnice (Customer), a ne sa stavke.
    // { [invoice_uuid]: bucket istog oblika + `racun` }
    racuni: new Map(),
});

const ensureLine = (bucket, item, refs) => {
    const code = item.line_code || "—";
    if (!bucket.lines.has(code)) {
        const line = refs.lines.get(code);
        bucket.lines.set(code, {
            line_code: code,
            line_name: item.line_name || line?.name || "",
            saop_cost_bearer: line?.saop_cost_bearer || null,
            vat_base_current: 0,
            vat: 0,
            // harbor_tax je zbroj tekućeg i budućeg — služi prikazu ukupnog
            // iznosa po liniji; knjiženje ide iz razdvojenih polja ispod.
            harbor_tax: 0,
            harbor_tax_current: 0,
            vat_base_future: new Map(), // YYYY-MM → vat_base
            harbor_tax_future: new Map(), // YYYY-MM → lučka pristojba
            item_count: 0,
        });
    }
    return bucket.lines.get(code);
};

// Linije svih dijelova uređaja (temeljnica uređaja + računi) zbrojene za
// prikaz razrade po liniji — u portalu se uređaj i dalje vidi kao cjelina.
const spojiLinije = (bucketi) => {
    const out = new Map();
    const zbrojiMapu = (cilj, izvor) => {
        for (const [k, v] of izvor) cilj.set(k, (cilj.get(k) || 0) + v);
    };
    for (const b of bucketi) {
        for (const [code, l] of b.lines) {
            if (!out.has(code)) {
                out.set(code, { ...l, vat_base_future: new Map(l.vat_base_future), harbor_tax_future: new Map(l.harbor_tax_future) });
                continue;
            }
            const o = out.get(code);
            for (const k of ["vat_base_current", "vat", "harbor_tax", "harbor_tax_current", "item_count"]) o[k] += l[k];
            zbrojiMapu(o.vat_base_future, l.vat_base_future);
            zbrojiMapu(o.harbor_tax_future, l.harbor_tax_future);
        }
    }
    return [...out.values()];
};

// Stari model: predujam se zatvarao na dan polaska (reklasifikacija). Sada se
// prenosi vec pri prodaji, pa je ovo iskljuceno.
const REKLASIFIKACIJA_NA_DAN_POLASKA = false;

const buildJournalEntries = (day, bucket, refs) => {
    const ref = `${day}/${bucket.cost_center || "n/a"}`;
    const entries = [];
    const warnings = [];

    const accFor = (key) => {
        const a = resolveAccount(key, refs.mappings, refs.accounts);
        if (!a) warnings.push(`Nedostaje mapiranje konta za ${key}`);
        return a;
    };
    const accVAT = accFor("VAT");
    const accHARBOR = accFor("HARBOR_TAX");
    const accNET = accFor("NET_REVENUE");
    const accPRED = accFor("PREDUJAM");
    // Predujam za lučke naknade traži se tek kad postoji karta za buduće
    // razdoblje. Da dan bez takvih karata ne javlja upozorenje za mapiranje koje
    // mu ne treba, konto se dohvaća lijeno i pamti.
    let accPredHarborCached;
    const accPredHarbor = () => {
        if (accPredHarborCached === undefined) accPredHarborCached = accFor("PREDUJAM_HARBOR_TAX");
        return accPredHarborCached;
    };

    // Dijeljenje lučke pristojbe ima smisla samo ako ima karata za buduće
    // razdoblje; tek tada se traži konto predujma i tek tada se javlja ako ga
    // nema. Dan bez takvih karata ne dobiva upozorenje za mapiranje koje mu ne
    // treba, a i ne mijenja ponašanje.
    const imaBuducuLucku =
        [...bucket.lines.values()].some((l) =>
            [...l.harbor_tax_future.values()].some((a) => Math.abs(a) > 0.005),
        ) ||
        [...bucket.reclassifications.values()].some((r) => Math.abs(r.harbor_tax || 0) > 0.005);
    const dijeliLucku = imaBuducuLucku && !!accPredHarbor();

    // Per-line revenue side
    for (const [, lineBucket] of bucket.lines) {
        const analyticsBase = {
            CostCentre: sifraAnalitike(bucket.cost_center),
            CostUnit: sifraAnalitike(lineBucket.saop_cost_bearer),
        };
        // PDV per line
        if (accVAT && Math.abs(lineBucket.vat) > 0.005) {
            entries.push({
                JournalEntryDate: day,
                JournalEntryDescription: kratko(`PDV ${lineBucket.line_name}`),
                ...razdobljeStavke(day),
                Account: accVAT.code,
                DebitAmountInDomesticCurrency: 0,
                CreditAmountInDomesticCurrency: Number(lineBucket.vat.toFixed(2)),
                JournalType: "IRA",
                ReferenceDocument: ref,
                Analytics: { ...analyticsBase },
            });
        }
        // Lučka pristojba. Dok konto predujma nije mapiran, cijeli iznos ide na
        // HARBOR_TAX kao i prije — inače bi dio pristojbe ispao iz knjiženja i
        // dan ne bi štimao. Upozorenje iz accFor kaže da mapiranje nedostaje.
        const harborCurrent = dijeliLucku
            ? lineBucket.harbor_tax_current
            : lineBucket.harbor_tax;
        if (accHARBOR && Math.abs(harborCurrent) > 0.005) {
            entries.push({
                JournalEntryDate: day,
                JournalEntryDescription: kratko(`Lučka pristojba ${lineBucket.line_name}`),
                ...razdobljeStavke(day),
                Account: accHARBOR.code,
                DebitAmountInDomesticCurrency: 0,
                CreditAmountInDomesticCurrency: Number(harborCurrent.toFixed(2)),
                JournalType: "IRA",
                ReferenceDocument: ref,
                Analytics: { ...analyticsBase },
            });
        }
        // Lučka pristojba za karte budućeg razdoblja — predujam, po razdoblju
        if (dijeliLucku) {
            for (const [period, amt] of lineBucket.harbor_tax_future) {
                if (Math.abs(amt) < 0.005) continue;
                entries.push({
                    JournalEntryDate: day,
                    JournalEntryDescription: kratko(`Predujam LN ${period} ${lineBucket.line_name}`),
                    // Na dan prodaje predujam nosi tekuce razdoblje — temeljnica se
                    // poravnava po mjesecu. U mjesec polaska ga prebacuje
                    // "prijenos predujma" nize.
                    ...razdobljeStavke(day),
                    Account: accPredHarbor().code,
                    DebitAmountInDomesticCurrency: 0,
                    CreditAmountInDomesticCurrency: Number(amt.toFixed(2)),
                    JournalType: "IRA",
                    ReferenceDocument: ref,
                    Analytics: { ...analyticsBase, AdvancePeriod: period },
                });
            }
        }
        // Netto prihod (current period) per line
        if (accNET && Math.abs(lineBucket.vat_base_current) > 0.005) {
            entries.push({
                JournalEntryDate: day,
                JournalEntryDescription: kratko(`Prihod ${lineBucket.line_name}`),
                ...razdobljeStavke(day),
                Account: accNET.code,
                DebitAmountInDomesticCurrency: 0,
                CreditAmountInDomesticCurrency: Number(lineBucket.vat_base_current.toFixed(2)),
                JournalType: "IRA",
                ReferenceDocument: ref,
                Analytics: { ...analyticsBase },
            });
        }
        // Predujam (per future period) per line
        if (accPRED) {
            for (const [period, amt] of lineBucket.vat_base_future) {
                if (Math.abs(amt) < 0.005) continue;
                entries.push({
                    JournalEntryDate: day,
                    JournalEntryDescription: kratko(`Predujam ${period} ${lineBucket.line_name}`),
                    ...razdobljeStavke(day),
                    Account: accPRED.code,
                    DebitAmountInDomesticCurrency: 0,
                    CreditAmountInDomesticCurrency: Number(amt.toFixed(2)),
                    JournalType: "IRA",
                    ReferenceDocument: ref,
                    Analytics: { ...analyticsBase, AdvancePeriod: period },
                });
            }
        }
    }

    // Debit side: po (pm, clerk)
    for (const [pmUuid, byClerk] of bucket.byPaymentClerk.entries()) {
        const pm = refs.paymentMethods.get(pmUuid);
        const pmKey = `PAYMENT:${pmUuid}`;
        const pmName = pm?.name || pmUuid;
        for (const [clerkId, amount] of byClerk.entries()) {
            const acc = accFor(pmKey);
            if (!acc) continue;
            entries.push({
                JournalEntryDate: day,
                JournalEntryDescription: kratko(`Naplata ${pmName}`),
                ...razdobljeStavke(day),
                Account: acc.code,
                DebitAmountInDomesticCurrency: Number(amount.toFixed(2)),
                CreditAmountInDomesticCurrency: 0,
                JournalType: "IRA",
                ReferenceDocument: ref,
                Analytics: { CostCentre: sifraAnalitike(bucket.cost_center), Clerk: sifraAnalitike(clerkId) },
            });
        }
    }

    // R1 i F2 računi plaćeni virmanom — svaki u vlastitom retku. Stranka se
    // veže šifrom kupca iz SAOP-a (SifraStranke, iz centralnog adresara): tako
    // iCenter otvori stavku kupca koju zatvara izvod. Naziv i OIB ostaju na
    // stavci samo za pregled u portalu; u SAOP ne idu (builder šalje samo polja
    // iz specifikacije).
    for (const v of bucket.virmanInvoices) {
        if (Math.abs(v.amount) < 0.005) continue;
        const acc = accFor(`PAYMENT:${v.payment_method_uuid}`);
        if (!acc) continue;
        const oznaka = v.invoice_code || v.invoice_uuid;
        const kupac =
            (v.buyer_uuid && refs.kupci?.get(v.buyer_uuid)) ||
            refs.kupciPoOib?.get(samoOib(v.buyer_oib)) ||
            null;
        const sifraStranke = kupac?.saop_customer_code || "";
        entries.push({
            JournalEntryDate: day,
            // Kupac ide u CustomerName i OIB, pa u opisu ostaje samo račun.
            JournalEntryDescription: kratko(`Virman ${v.doc_type} ${oznaka}`),
            ...razdobljeStavke(day),
            Account: acc.code,
            DebitAmountInDomesticCurrency: Number(v.amount.toFixed(2)),
            CreditAmountInDomesticCurrency: 0,
            JournalType: "IRA",
            ReferenceDocument: ref,
            Document: oznaka,
            // Bez sifre se polje ne salje — prazna stranka nije isto sto i nikakva.
            ...(sifraStranke ? { SifraStranke: sifraStranke } : {}),
            DueDate: day,
            FiscalizationDocument: oznaka,
            CustomerName: v.buyer_name || "",
            VATIdentificationNumber: v.buyer_oib || "",
            Analytics: {
                CostCentre: sifraAnalitike(bucket.cost_center),
                Clerk: sifraAnalitike(v.saop_clerk_id),
            },
        });
        if (!v.buyer_oib) {
            warnings.push(`${v.doc_type} račun ${oznaka} plaćen virmanom nema OIB kupca`);
        } else if (!kupac) {
            warnings.push(`${v.doc_type} račun ${oznaka}: kupac OIB ${v.buyer_oib} nije u adresaru — nema SAOP šifre`);
        } else if (!sifraStranke) {
            warnings.push(`${v.doc_type} račun ${oznaka}: kupac ${kupac.buyer_company_name || kupac.buyer_name || v.buyer_oib} nema SAOP šifru u adresaru`);
        }
    }

    // Prijenos predujma u prihod mjeseca polaska. Knjizi se odmah, u istoj
    // temeljnici, ali s razdobljem mjeseca polaska: predujam se tamo zatvara
    // (duguje 2250) i priznaje prihod odnosno lucka naknada. Svaki mjesec je
    // tako uravnotezen za sebe — tekuci (naplata = PDV + prihod + predujam) i
    // mjesec polaska (predujam = prihod + lucka naknada).
    for (const [, lineBucket] of bucket.lines) {
        const analyticsBase = {
            CostCentre: sifraAnalitike(bucket.cost_center),
            CostUnit: sifraAnalitike(lineBucket.saop_cost_bearer),
        };
        const razdoblja = new Set([
            ...(dijeliLucku ? lineBucket.harbor_tax_future.keys() : []),
            ...(accPRED && accNET ? lineBucket.vat_base_future.keys() : []),
        ]);
        for (const period of [...razdoblja].sort()) {
            const lucka = dijeliLucku ? Number(lineBucket.harbor_tax_future.get(period) || 0) : 0;
            const neto = accPRED && accNET ? Number(lineBucket.vat_base_future.get(period) || 0) : 0;
            const stavka = (konto, opis, duguje, potrazuje) => entries.push({
                JournalEntryDate: day,
                JournalEntryDescription: kratko(opis),
                ...razdobljeStavke(day, period),
                Account: konto,
                DebitAmountInDomesticCurrency: Number(duguje.toFixed(2)),
                CreditAmountInDomesticCurrency: Number(potrazuje.toFixed(2)),
                JournalType: "IRA",
                ReferenceDocument: ref,
                Analytics: { ...analyticsBase, AdvancePeriod: period },
            });
            if (Math.abs(lucka) >= 0.005) stavka(accPredHarbor().code, `Predujam LN ${period} ${lineBucket.line_name}`, lucka, 0);
            if (Math.abs(neto) >= 0.005) stavka(accPRED.code, `Predujam ${period} ${lineBucket.line_name}`, neto, 0);
            if (Math.abs(lucka) >= 0.005 && accHARBOR) stavka(accHARBOR.code, `Lučka pristojba ${period} ${lineBucket.line_name}`, 0, lucka);
            if (Math.abs(neto) >= 0.005) stavka(accNET.code, `Prihod ${period} ${lineBucket.line_name}`, 0, neto);
        }
    }

    // Reklasifikacije: debit 2250 / credit 7514 po liniji + src_period
    if (bucket.reclassifications.size > 0) {
        for (const [, r] of bucket.reclassifications) {
            if (Math.abs(r.vat_base) < 0.005) continue;
            const analyticsBase = {
                CostCentre: sifraAnalitike(bucket.cost_center),
                CostUnit: sifraAnalitike(r.saop_cost_bearer),
                AdvancePeriod: r.src_period,
            };
            if (accPRED) {
                entries.push({
                    JournalEntryDate: day,
                    JournalEntryDescription: kratko(`Reklas. ${r.src_period} ${r.line_name}`),
                    ...razdobljeStavke(day, r.src_period),
                    Account: accPRED.code,
                    DebitAmountInDomesticCurrency: Number(r.vat_base.toFixed(2)),
                    CreditAmountInDomesticCurrency: 0,
                    JournalType: "IRA",
                    ReferenceDocument: ref,
                    Analytics: { ...analyticsBase },
                });
            }
            if (accNET) {
                entries.push({
                    JournalEntryDate: day,
                    JournalEntryDescription: kratko(`Reklas. ${r.src_period} ${r.line_name}`),
                    ...razdobljeStavke(day, r.src_period),
                    Account: accNET.code,
                    DebitAmountInDomesticCurrency: 0,
                    CreditAmountInDomesticCurrency: Number(r.vat_base.toFixed(2)),
                    JournalType: "IRA",
                    ReferenceDocument: ref,
                    Analytics: { ...analyticsBase },
                });
            }
        }

        // Ista reklasifikacija za lučku pristojbu — bez nje bi predujam za
        // lučke naknade rastao i nikad se ne bi zatvorio. Preskače se dok konto
        // predujma nije mapiran, jer tada pristojba nikad nije ni odgođena.
        for (const [, r] of dijeliLucku ? bucket.reclassifications : []) {
            if (Math.abs(r.harbor_tax || 0) < 0.005) continue;
            const analyticsBase = {
                CostCentre: sifraAnalitike(bucket.cost_center),
                CostUnit: sifraAnalitike(r.saop_cost_bearer),
                AdvancePeriod: r.src_period,
            };
            {
                entries.push({
                    JournalEntryDate: day,
                    JournalEntryDescription: kratko(`Reklas. LN ${r.src_period} ${r.line_name}`),
                    ...razdobljeStavke(day, r.src_period),
                    Account: accPredHarbor().code,
                    DebitAmountInDomesticCurrency: Number(r.harbor_tax.toFixed(2)),
                    CreditAmountInDomesticCurrency: 0,
                    JournalType: "IRA",
                    ReferenceDocument: ref,
                    Analytics: { ...analyticsBase },
                });
            }
            if (accHARBOR) {
                entries.push({
                    JournalEntryDate: day,
                    JournalEntryDescription: kratko(`Reklas. LN ${r.src_period} ${r.line_name}`),
                    ...razdobljeStavke(day, r.src_period),
                    Account: accHARBOR.code,
                    DebitAmountInDomesticCurrency: 0,
                    CreditAmountInDomesticCurrency: Number(r.harbor_tax.toFixed(2)),
                    JournalType: "IRA",
                    ReferenceDocument: ref,
                    Analytics: { ...analyticsBase },
                });
            }
        }
    }

    return { entries, warnings };
};

// Izracun izvjestaja, odvojen od HTTP sloja: isti nalog koji se prikazuje u
// pregledu mora se i poslati u SAOP. Da se slanje ne oslanja na ono sto je
// preglednik zatekao na ekranu (podaci se u meduvremenu mogu promijeniti),
// racuna se ispocetka, iz baze.
const izracunajIzvjestaj = async (models, from, to) => {
    const { InvoiceModel, InvoiceItemsModel } = models;
    const sequelize = InvoiceModel.sequelize;
    {
        to.setHours(23, 59, 59, 999);

        const refs = await fetchReferences();

        // (1) Računi izdani u rasponu
        const invoicesIssued = await InvoiceModel.findAll({
            where: {
                invoice_date: { [Op.gte]: from, [Op.lte]: to },
                invoice_canceled: false,
                invoice_is_pay: true,
            },
            order: [["invoice_date", "ASC"]],
        });
        const invByUuid = new Map();
        for (const inv of invoicesIssued) invByUuid.set(inv.invoice_uuid, inv);

        const issuedUuids = [...invByUuid.keys()].filter(Boolean);
        const itemsForIssued = issuedUuids.length
            ? await InvoiceItemsModel.findAll({
                  where: { invoice_uuid: { [Op.in]: issuedUuids } },
              })
            : [];

        // (2) Items čiji je departure u rasponu (za reklasifikacije) —
        //     za svaki item nam treba i invoice meta (date, billing_device, operator).
        const fromDateStr = toDateKey(from);
        const toDateStr = toDateKey(to);
        const reclassRows = await sequelize.query(
            `SELECT it.*, i.invoice_date AS i_invoice_date,
                    i.invoice_billing_device_uuid AS i_bd_uuid,
                    i.operater_uuid AS i_operater_uuid
             FROM invoice_items it
             JOIN invoices i ON i.invoice_uuid = it.invoice_uuid
             WHERE LEFT(it.departure, 10) BETWEEN :from AND :to
               AND i.invoice_canceled = false
               AND i.invoice_is_pay = true`,
            {
                replacements: { from: fromDateStr, to: toDateStr },
                type: sequelize.QueryTypes.SELECT,
            },
        );

        // byDay → byCC → bucket
        const byDay = new Map();
        const ensureBucket = (day, ccKey, cost_center, billing_device_name) => {
            if (!byDay.has(day)) byDay.set(day, new Map());
            const byCC = byDay.get(day);
            if (!byCC.has(ccKey)) byCC.set(ccKey, emptyBucket(cost_center, billing_device_name));
            return byCC.get(ccKey);
        };

        // === Pass 1: stavke za račune izdane u rasponu ===
        for (const item of itemsForIssued) {
            const inv = invByUuid.get(item.invoice_uuid);
            if (!inv) continue;
            const day = toDateKey(inv.invoice_date);
            const bd = refs.billingDevices.get(inv.invoice_billing_device_uuid);
            const cost_center = bd?.cost_center || "";
            const bdName = bd?.name || "";
            const ccKey = cost_center || "_unknown";
            const bucket = ensureBucket(day, ccKey, cost_center, bdName);

            // Ako je ovo prvi item za ovaj invoice → broji ga + accumuliraj invoice-level totals
            if (!bucket.invoice_uuids.has(inv.invoice_uuid)) {
                bucket.invoice_uuids.add(inv.invoice_uuid);
                bucket.invoice_count += 1;
                bucket.totals.amount += Number(inv.invoice_amount || 0);
                bucket.totals.harbor_tax += Number(inv.invoice_harbor_tax || 0);
                bucket.totals.vat += Number(inv.invoice_vat || 0);
                bucket.totals.vat_base += Number(inv.invoice_vat_base || 0);

                // Prvo po uuid-u; ako ga račun nema, po oznaci pa po imenu operatera.
                const user =
                    refs.users.get(inv.operater_uuid) ||
                    refs.usersByMark.get(String(inv.operator_mark || "").toLowerCase()) ||
                    refs.usersByMark.get(String(inv.operater_name || "").toLowerCase());
                const clerkId = user?.saop_clerk_id || "";
                const pmUuid = inv.invoice_payment_method_uuid || "";

                // Virman se prepoznaje po vrsti sredstva plaćanja ("T" —
                // transakcijski račun), ne po nazivu: naziv je slobodan tekst i
                // po klijentima se razlikuje.
                const pm = refs.paymentMethods.get(pmUuid);
                const isVirman = String(pm?.payment_type_acr || "").toUpperCase() === "T";
                // F2 ima prednost nad R1: račun koji traži fiskalizaciju je F2 i
                // kad uz njega stoji OIB kupca.
                const docType = inv.fiskal_required ? "F2" : (inv.buyer_oib ? "R1" : null);

                // Svaki R1/F2 račun ide u svoju temeljnicu s kupcem u zaglavlju,
                // kako god je plaćen — na „krajnjem kupcu" u zbirnoj temeljnici
                // uređaja knjigovodstvo ga ne bi moglo vezati uz kupca.
                const racun = docType ? emptyBucket(cost_center, bdName) : null;
                if (racun) {
                    racun.racun = {
                        invoice_uuid: inv.invoice_uuid,
                        invoice_code: inv.invoice_code || "",
                        buyer_uuid: inv.buyer_uuid || "",
                        buyer_oib: inv.buyer_oib || "",
                        buyer_name: inv.buyer_company_name || inv.buyer_name || "",
                        doc_type: docType,
                        payment_method_name: pm?.name || "",
                        amount: Number(inv.invoice_amount || 0),
                    };
                    bucket.racuni.set(inv.invoice_uuid, racun);
                }

                if (isVirman && racun) {
                    racun.virmanInvoices.push({
                        invoice_uuid: inv.invoice_uuid,
                        invoice_code: inv.invoice_code || "",
                        doc_type: docType,
                        payment_method_uuid: pmUuid,
                        payment_method_name: pm?.name || "",
                        saop_clerk_id: clerkId,
                        buyer_name: inv.buyer_company_name || inv.buyer_name || "",
                        buyer_oib: inv.buyer_oib || "",
                        buyer_uuid: inv.buyer_uuid || "",
                        amount: Number(inv.invoice_amount || 0),
                    });
                } else {
                    // Gotovina/kartica: R1/F2 račun nosi naplatu u svojoj
                    // temeljnici, ostali promet u zbirnoj temeljnici uređaja.
                    const cilj = racun || bucket;
                    if (!cilj.byPaymentClerk.has(pmUuid))
                        cilj.byPaymentClerk.set(pmUuid, new Map());
                    const m = cilj.byPaymentClerk.get(pmUuid);
                    m.set(clerkId, (m.get(clerkId) || 0) + Number(inv.invoice_amount || 0));
                }
            }

            // Per-line accumulate. Stavke R1/F2 računa idu u temeljnicu računa.
            const lineBucket = ensureLine(bucket.racuni.get(inv.invoice_uuid) || bucket, item, refs);
            lineBucket.item_count += 1;
            lineBucket.vat += Number(item.item_vat || 0);

            // Predujam logika: gdje ide osnovica, a gdje lučka pristojba?
            // Obje prate polazak karte, ne datum računa.
            const dep = parseDate(item.departure);
            const invMonth = toMonthKey(inv.invoice_date);
            const depMonth = dep ? toMonthKey(dep) : invMonth;
            const itemNet = Number(item.item_vat_base || 0);
            const itemHarbor = Number(item.item_harbor_fee || 0);
            lineBucket.harbor_tax += itemHarbor;
            if (depMonth === invMonth) {
                lineBucket.vat_base_current += itemNet;
                lineBucket.harbor_tax_current += itemHarbor;
            } else {
                lineBucket.vat_base_future.set(
                    depMonth,
                    (lineBucket.vat_base_future.get(depMonth) || 0) + itemNet,
                );
                lineBucket.harbor_tax_future.set(
                    depMonth,
                    (lineBucket.harbor_tax_future.get(depMonth) || 0) + itemHarbor,
                );
            }
        }

        // === Pass 2: reklasifikacije ===
        // Iskljuceno: predujam se u mjesec polaska prenosi vec u temeljnici dana
        // prodaje (vidi "prijenos predujma" u buildJournalEntries). Reklasifikacija
        // na dan polaska knjizila bi isti iznos drugi put.
        // Za svaki item gdje departure_date::date == day i invoice month != day month → debit predujam, credit prihod
        for (const row of REKLASIFIKACIJA_NA_DAN_POLASKA ? reclassRows : []) {
            const dep = parseDate(row.departure);
            if (!dep) continue;
            const day = toDateKey(dep);
            const invMonth = toMonthKey(row.i_invoice_date);
            const dayMonth = day.slice(0, 7);
            if (invMonth >= dayMonth) continue; // nije reklasifikacija (isti ili kasniji mjesec računa)

            const bd = refs.billingDevices.get(row.i_bd_uuid);
            const cost_center = bd?.cost_center || "";
            const bdName = bd?.name || "";
            const ccKey = cost_center || "_unknown";
            const bucket = ensureBucket(day, ccKey, cost_center, bdName);

            const code = row.line_code || "—";
            const line = refs.lines.get(code);
            const reclassKey = `${code}|${invMonth}`;
            if (!bucket.reclassifications.has(reclassKey)) {
                bucket.reclassifications.set(reclassKey, {
                    line_code: code,
                    line_name: row.line_name || line?.name || "",
                    saop_cost_bearer: line?.saop_cost_bearer || null,
                    src_period: invMonth,
                    vat_base: 0,
                    harbor_tax: 0,
                });
            }
            const rec = bucket.reclassifications.get(reclassKey);
            rec.vat_base += Number(row.item_vat_base || 0);
            rec.harbor_tax += Number(row.item_harbor_fee || 0);
        }

        // === Output ===
        const days = [];
        for (const [day, byCC] of [...byDay.entries()].sort()) {
            const costCenters = [];
            for (const [, bucket] of byCC.entries()) {
                // Temeljnica uređaja (bez R1/F2 računa) + po jedna za svaki
                // takav račun, s kupcem u zaglavlju.
                const temeljnice = [];
                const warnings = [];
                const glavna = buildJournalEntries(day, bucket, refs);
                warnings.push(...glavna.warnings);
                if (glavna.entries.length) {
                    temeljnice.push({
                        document: oznakaDokumenta(day, bucket.cost_center),
                        customer: null,
                        description: null,
                        entries: glavna.entries,
                    });
                }
                for (const [, racun] of bucket.racuni) {
                    const r = buildJournalEntries(day, racun, refs);
                    warnings.push(...r.warnings);
                    const kupac =
                        (racun.racun.buyer_uuid && refs.kupci?.get(racun.racun.buyer_uuid)) ||
                        refs.kupciPoOib?.get(samoOib(racun.racun.buyer_oib)) ||
                        null;
                    // Virman ovo već javlja sa svoje stavke; za gotovinu i
                    // karticu je ovo jedino upozorenje da će račun otići na
                    // zadanog kupca umjesto na pravog.
                    if (!kupac?.saop_customer_code && !racun.virmanInvoices.length) {
                        const oznaka = racun.racun.invoice_code || racun.racun.invoice_uuid;
                        warnings.push(kupac
                            ? `R1/F2 račun ${oznaka}: kupac ${racun.racun.buyer_name || racun.racun.buyer_oib} nema SAOP šifru u adresaru`
                            : `R1/F2 račun ${oznaka}: kupac OIB ${racun.racun.buyer_oib || "—"} nije u adresaru — nema SAOP šifre`);
                    }
                    temeljnice.push({
                        document: `${oznakaDokumenta(day, bucket.cost_center)}_${racun.racun.invoice_code || racun.racun.invoice_uuid}`,
                        customer: kupac?.saop_customer_code || null,
                        description: kratko(`Račun ${racun.racun.invoice_code} ${racun.racun.buyer_name}`),
                        invoice_code: racun.racun.invoice_code,
                        // Za prikaz u portalu — tko je kupac i kako je platio.
                        doc_type: racun.racun.doc_type,
                        buyer_name: racun.racun.buyer_name,
                        buyer_oib: racun.racun.buyer_oib,
                        payment_method_name: racun.racun.payment_method_name,
                        amount: Number(racun.racun.amount.toFixed(2)),
                        entries: r.entries,
                    });
                }
                const entries = temeljnice.flatMap((t) => t.entries);
                const sviDijelovi = [bucket, ...bucket.racuni.values()];
                const lineBreakdown = spojiLinije(sviDijelovi).map((l) => ({
                    line_code: l.line_code,
                    line_name: l.line_name,
                    saop_cost_bearer: l.saop_cost_bearer,
                    item_count: l.item_count,
                    vat_base_current: Number(l.vat_base_current.toFixed(2)),
                    vat_base_future: [...l.vat_base_future.entries()].map(([p, a]) => ({
                        period: p,
                        amount: Number(a.toFixed(2)),
                    })),
                    vat: Number(l.vat.toFixed(2)),
                    harbor_tax: Number(l.harbor_tax.toFixed(2)),
                    harbor_tax_current: Number(l.harbor_tax_current.toFixed(2)),
                    harbor_tax_future: [...l.harbor_tax_future.entries()].map(([p, a]) => ({
                        period: p,
                        amount: Number(a.toFixed(2)),
                    })),
                }));
                const reclassifications = [...bucket.reclassifications.values()].map((r) => ({
                    line_code: r.line_code,
                    line_name: r.line_name,
                    saop_cost_bearer: r.saop_cost_bearer,
                    src_period: r.src_period,
                    vat_base: Number(r.vat_base.toFixed(2)),
                    harbor_tax: Number((r.harbor_tax || 0).toFixed(2)),
                }));
                costCenters.push({
                    cost_center: bucket.cost_center,
                    billing_device_name: bucket.billing_device_name,
                    invoice_count: bucket.invoice_count,
                    totals: {
                        harbor_tax: Number(bucket.totals.harbor_tax.toFixed(2)),
                        vat_base: Number(bucket.totals.vat_base.toFixed(2)),
                        vat: Number(bucket.totals.vat.toFixed(2)),
                        amount: Number(bucket.totals.amount.toFixed(2)),
                    },
                    byPaymentClerk: [...bucket.byPaymentClerk.entries()].map(
                        ([pmUuid, clerks]) => {
                            const acc = resolveAccount(`PAYMENT:${pmUuid}`, refs.mappings, refs.accounts);
                            return {
                                payment_method_uuid: pmUuid,
                                payment_method_name: refs.paymentMethods.get(pmUuid)?.name || "",
                                account_code: acc?.code || null,
                                account_name: acc?.name || null,
                                clerks: [...clerks.entries()].map(([clerk, amt]) => ({
                                    saop_clerk_id: clerk,
                                    amount: Number(amt.toFixed(2)),
                                })),
                            };
                        },
                    ),
                    lineBreakdown,
                    reclassifications,
                    virmanInvoices: sviDijelovi.flatMap((b) => b.virmanInvoices).map((v) => ({
                        ...v,
                        amount: Number(v.amount.toFixed(2)),
                        account_code:
                            resolveAccount(`PAYMENT:${v.payment_method_uuid}`, refs.mappings, refs.accounts)?.code || null,
                    })),
                    journalEntries: entries,
                    temeljnice,
                    warnings: [...new Set(warnings)],
                });
            }
            days.push({ date: day, costCenters });
        }

        return {
            from: toDateKey(from),
            to: toDateKey(to),
            company_saop: {
                organization_id: refs.company?.saop_organization_id || null,
                link_to_book: refs.company?.saop_link_to_book || null,
                default_customer: refs.company?.saop_default_customer || null,
            },
            days,
        };
    }
};

const dailyRealizationReportController = async (req, res) => {
    try {
        const from = req.query.from ? lokalniDan(req.query.from) : null;
        const to = req.query.to ? lokalniDan(req.query.to) : null;
        if (!from || !to || isNaN(from) || isNaN(to)) {
            return res
                .status(400)
                .send({ status: 400, error: "from/to required (YYYY-MM-DD)" });
        }
        const data = await izracunajIzvjestaj(req.app.locals.models, from, to);
        res.send({ status: 200, data });
    } catch (error) {
        console.error("dailyRealizationReportController error:", error);
        res.status(500).send({ status: 500, error: error.message });
    }
};

// Slanje temeljnice u SAOP — jedan poziv = jedan dan JEDNOG naplatnog uređaja.
// Prima `{ date: "YYYY-MM-DD", cost_center }`. Dan sa svim uređajima portal
// šalje kao niz ovakvih poziva, da su svi pozivi istog oblika i da neuspjeh
// jednog uređaja ne ruši ostale.
//
// Ishod se nigdje ne pamti: prikazuje se odgovor iCentera i to je to. Ponovno
// slanje istog dana je time moguće — i namjerno, dok se ne dogovori evidencija
// poslanog.
const sendDailyRealizationToErpController = async (req, res) => {
    const body = req.body?.body || req.body || {};
    const date = String(body.date || "").trim();
    const costCenter = String(body.cost_center ?? "").trim();

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return res.status(400).send({ status: 400, message: "Očekujem { date: YYYY-MM-DD, cost_center }." });
    }

    try {
        // Izvještaj se računa iznova, za taj jedan dan: šalje se ono što je u
        // bazi u trenutku slanja, a ne ono što je netko zatekao na ekranu.
        const izvjestaj = await izracunajIzvjestaj(req.app.locals.models, lokalniDan(date), lokalniDan(date));
        const dan = (izvjestaj.days || []).find((d) => d.date === date);
        const cc = (dan?.costCenters || []).find((c) => String(c.cost_center ?? "") === costCenter);

        if (!cc) {
            return res.status(404).send({
                status: 404,
                message: `Za ${date} nema prometa na naplatnom uređaju ${costCenter || "(bez oznake)"}.`,
            });
        }
        if ((cc.warnings || []).length) {
            // Nedostaje mapiranje konta: temeljnica bi bila nepotpuna, a iCenter
            // bi je ionako odbio. Bolje da se vidi što nedostaje.
            return res.status(409).send({
                status: 409,
                message: "Riješi upozorenja prije slanja.",
                warnings: cc.warnings,
            });
        }
        if (!(cc.journalEntries || []).length) {
            return res.status(400).send({ status: 400, message: "Temeljnica je prazna — nema stavki za knjiženje." });
        }

        // Uređaj ima temeljnicu prometa i po jednu za svaki R1/F2 račun.
        // Svaka mora biti uravnotežena sama za sebe; provjera ide prije
        // slanja ičega, da se ne pošalje pola dana.
        const temeljnice = cc.temeljnice || [];
        for (const t of temeljnice) {
            const r = provjeriRavnotezu(t.entries);
            if (!r.uravnotezena) {
                return res.status(409).send({
                    status: 409,
                    message: `Temeljnica ${t.document} nije uravnotežena (duguje ${r.duguje} / potražuje ${r.potrazuje}).`,
                });
            }
        }

        // Organizacija iz postavki tvrtke vrijedi i za zaglavlje i za
        // OrganizationId_DK, pa se odreduje jednom.
        const org = organizacija(izvjestaj.company_saop?.organization_id);
        const company = { ...izvjestaj.company_saop, organization_id: org };
        const poslano = [];
        for (const t of temeljnice) {
            const nalog = izgradiNalog({ datum: date, cc, company, temeljnica: t });
            console.log(`[daily-realization] SAOP AddJournal ${t.document} (org ${org}, kupac ${t.customer || company.default_customer || "-"}, stavki: ${t.entries.length})`);
            try {
                const odgovor = await addJournal(nalog, { organisationId: org });
                poslano.push({ document: t.document, customer: t.customer, entries: t.entries.length, totals: provjeriRavnotezu(t.entries), message: odgovor.message, response: odgovor.raw });
            } catch (err) {
                // Ono što je već prošlo ostaje u iCenteru; javlja se točno što
                // je poslano, a što nije, da se ponovno slanje može ograničiti.
                return res.status(502).send({
                    status: 502,
                    date,
                    cost_center: cc.cost_center,
                    message: `${t.document}: ${err?.message || "slanje nije uspjelo"}${poslano.length ? ` (prije toga poslano: ${poslano.map((p) => p.document).join(", ")})` : ""}`,
                    sent: poslano,
                    response: err?.raw || null,
                });
            }
        }
        return res.send({
            status: 200,
            message: `Poslano: ${poslano.map((p) => `${p.document} — ${p.message}`).join("; ")}`,
            date,
            cost_center: cc.cost_center,
            billing_device_name: cc.billing_device_name,
            document: poslano.map((p) => p.document).join(", "),
            entries: cc.journalEntries.length,
            totals: provjeriRavnotezu(cc.journalEntries),
            sent: poslano,
            response: poslano.length === 1 ? poslano[0].response : poslano.map((p) => p.response),
        });
    } catch (error) {
        console.error("sendDailyRealizationToErpController error:", error?.message || error);
        return res.status(502).send({
            status: 502,
            date,
            cost_center: costCenter,
            message: error?.message || "Slanje u SAOP nije uspjelo.",
            // Sirovi odgovor ide uz poruku: kad odbijenica ima vise stavki ili
            // kad poruka ne objasni dovoljno, mora se imati sto pogledati.
            response: error?.raw || null,
        });
    }
};

module.exports = {
    buildJournalEntries,
    dailyRealizationReportController,
    sendDailyRealizationToErpController,
};
