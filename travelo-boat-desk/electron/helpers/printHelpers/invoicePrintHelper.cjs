const { ThermalPrinter, PrinterTypes, CharacterSet, BreakLine } = require('node-thermal-printer');
const { systemSettingsDataModel } = require('../../db/models/Settings.cjs');
const { companyModel } = require('../../db/models/BasicData.cjs');

const { runPrintJob, cutOrFeed } = require('./printJob.cjs');
const { qrSaSuffixom, brojZaIspis } = require('../ticketCopyMark.cjs');

// Logo u vrhu ispisa. Dolazi iz osnovnih podataka kao PNG u base64, onako kako
// je ucitan na naplatnom uredaju; prazno znaci da se ne ispisuje.
//
// Ne baca: racun i karta moraju izaci i kad logo ne prode. Papir bez loga je
// sitnica, papir koji nije izasao nije.
const printLogo = async (printer, base64) => {
    const podatak = String(base64 || '').trim();
    if (!podatak) return;
    try {
        // Podnosi i cisti base64 i data URI, jer se ucitana slika zna spremiti
        // u oba oblika.
        const cisto = podatak.replace(/^data:image\/[a-z+]+;base64,/i, '');
        printer.alignCenter();
        await printer.printImageBuffer(Buffer.from(cisto, 'base64'));
        // Razmak ide tek kad je slika stvarno otisnuta: inace bi racun bez
        // logotipa poceo praznim retkom.
        printer.newLine();
    } catch (error) {
        console.log('logo nije ispisan:', error?.message || error);
    }
};

// F2 (HRFISK20) račun se kupcu dostavlja kao e-račun — na blagajni se ne
// ispisuje ni pri izdavanju ni pri kopiji, na papir idu samo karte. Isto
// pravilo vrijedi na mobilnoj blagajni.
//
// `is_f2` postoji od Taska #91; stariji računi ga nemaju, pa tada vrijedi
// `fiskal_required` koji je do tada nosio istu ulogu.
const isF2Invoice = (invoice) => {
    if (!invoice) return false;
    if (invoice.is_f2 != null) return !!invoice.is_f2;
    if (invoice.fiskal_required != null) return !!invoice.fiskal_required;
    return !!invoice.buyer_oib;
};

// Ispiše redak samo ako ima što ispisati. Bez ovoga prazno polje (npr. adresa
// poslovnog prostora koja se ne popunjava) izađe kao prazan redak na papiru.
const printAko = (printer, value) => {
    const tekst = String(value ?? '').trim();
    if (!tekst) return;
    printer.println(tekst);
};

// Nadopuni tekst razmacima do pune širine retka i centriraj ga. Koristi se uz
// invert(): printer boji samo ono što je ispisano, pa bez nadopune crna
// pozadina stane oko same riječi umjesto preko cijelog retka.
const centriranPunRedak = (tekst, sirina) => {
    const t = String(tekst ?? '');
    if (t.length >= sirina) return t;
    const lijevo = Math.floor((sirina - t.length) / 2);
    return ' '.repeat(lijevo) + t + ' '.repeat(sirina - t.length - lijevo);
};


// Napomena s naplatnog uređaja na dnu ispisa. Definira se u administraciji, po
// uređaju, odvojeno za račun i za kartu — račun ide kupcu, karta putniku, pa
// tekst nije isti. Prazno polje ne ostavlja ni crtu ni prazan redak.
// Prelomi odlomak na zadanu širinu i razvuci ga od ruba do ruba: višak mjesta
// se razdijeli po razmacima između riječi. Zadnji redak odlomka ostaje kakav
// jest — razvučen bi izgledao kao greška, a ne kao poravnanje.
const poravnajObostrano = (odlomak, sirina) => {
    const rijeci = String(odlomak).trim().split(/\s+/).filter(Boolean);
    if (!rijeci.length) return [];
    const redci = [];
    let tekuci = [];
    for (const rijec of rijeci) {
        const duljina = tekuci.reduce((z, r) => z + r.length, 0) + tekuci.length + rijec.length;
        if (tekuci.length && duljina > sirina) {
            redci.push(tekuci);
            tekuci = [];
        }
        tekuci.push(rijec);
    }
    if (tekuci.length) redci.push(tekuci);

    return redci.map((redak, i) => {
        const zadnji = i === redci.length - 1;
        if (zadnji || redak.length === 1) return redak.join(' ');
        const slova = redak.reduce((z, r) => z + r.length, 0);
        const praznina = sirina - slova;
        const razmaka = redak.length - 1;
        const osnovni = Math.floor(praznina / razmaka);
        // Ostatak se dodaje slijeva, kao u tisku — inače bi zadnji razmak
        // pokupio sve i redak bi vizualno pukao na desnoj strani.
        let ostatak = praznina % razmaka;
        return redak.reduce((tekst, rijec, j) => {
            if (j === 0) return rijec;
            const dodatni = ostatak > 0 ? 1 : 0;
            if (ostatak > 0) ostatak -= 1;
            return tekst + ' '.repeat(osnovni + dodatni) + rijec;
        }, '');
    });
};

// Ispisuje se sitnijim fontom (font B, 9×17 umjesto 12×24): napomena je duga,
// a nije glavni sadržaj računa ni karte. Font se vraća na A jer isti printer
// nastavlja ispisivati — kod karata i sljedeću kartu u petlji.
//
// Širina se privremeno diže jer biblioteka prelama po broju znakova, a ne po
// otisku: u font B na istu traku stane oko trećina znakova više, pa bi se uz
// zatečenih 42 tekst lomio nasred papira i stajao kao uski stupac.
const printNapomena = (printer, tekst) => {
    const napomena = String(tekst ?? '').trim();
    if (!napomena) return;
    const sirinaA = Number(printer?.config?.width) || 42;
    const sirinaB = Math.floor(sirinaA * 4 / 3);
    printer.drawLine();
    printer.alignLeft();
    printer.setTypeFontB();
    printer.config.width = sirinaB;
    for (const odlomak of napomena.split(String.fromCharCode(10))) {
        for (const redak of poravnajObostrano(odlomak, sirinaB)) printer.println(redak);
    }
    printer.config.width = sirinaA;
    printer.setTypeFontA();
};

const printInvoice = async ({ invoice, items, copy }) => {
    console.log('PRINT INVOICE')
    //console.log(items)
    const settingsData = await systemSettingsDataModel.findOne()
    const osnovniPodaci = await companyModel.findOne()
    const sirinaIspisa = Number(settingsData.printer_width) || 42;
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    try {
        let printer = new ThermalPrinter({
            type: PrinterTypes.EPSON,
            //interface: '//localhost/posprinter1',
            interface: settingsData.printer_location,
            width: Number(settingsData.printer_width), // Number of characters in one line (default 48)
            //width: 48, // Number of characters in one line (default 48)
            characterSet: CharacterSet.SLOVENIA,
            removeSpecialCharacters: true, // Removes special characters - default: false
            lineCharacter: '-', // Use custom character for drawing lines
        });

        if(invoice.payment_data?.tid && settingsData.pos_print_on_app && settingsData.pos_print_additional_slip){
            if(invoice.payment_data?.tid ){
                printer.drawLine();
                printer.drawLine();
                printer.alignCenter();
                printer.println("ISPIS ZA TRGOVCA");
                printer.drawLine();
                printer.println("KARTIČNO TEREĆENJE / CARD PAYMENT");
                printer.alignLeft();
                printer.leftRight("TID: ", invoice.payment_data.tid)
                printer.leftRight("AID", invoice.payment_data.aid)
                printer.leftRight("Datum i vrijeme:", invoice.payment_data.transactionDate.match(/.{2}/g).join(".")+".  "+invoice.payment_data.transactionTime.match(/.{2}/g).join(":"))
                printer.newLine()
                printer.leftRight("Kartica:", invoice.payment_data.cardType)
                printer.leftRight("Br kartice:", invoice.payment_data.cardNumber)
                printer.leftRight("Broj odobrenja" + invoice.payment_data.cardType, invoice.payment_data.authCode)
                printer.bold(true);
                printer.newLine()
                printer.leftRight("IZNOS: ", invoice.invoice_amount.toFixed(2)+" EUR")
                printer.newLine()
                printer.setTextNormal();
                printer.alignCenter();
                printer.setTextDoubleHeight();
                printer.println(invoice.payment_data.displayMessage)
                printer.setTextNormal();
                printer.drawLine();
                printer.println("ISPIS ZA TRGOVCA");
                printer.drawLine();
                printer.drawLine();
                cutOrFeed(printer, settingsData.printer_cut);
                printer.beep();
                await sleep(5000); // pauza 1 sekunda
            }
        }
        printer.setCharacterSet(CharacterSet.SLOVENIA);
        printer.alignCenter();
        await printLogo(printer, osnovniPodaci?.billing_device_invoice_logo);
        // Prazna polja se preskaču. Poslovni prostor npr. često ima samo naziv,
        // a println('') ispiše prazan redak — na računu su to bili prazni redci
        // između naziva poslovnice i crte iznad broja računa.
        printAko(printer, invoice.invoice_client_name);
        printAko(printer, invoice.invoice_client_address);
        printAko(printer, [invoice.invoice_client_postal_code, invoice.invoice_client_town].filter(Boolean).join(' '));
        printAko(printer, invoice.invoice_client_country);
        printAko(printer, invoice.invoice_client_oib && ("OIB: " + invoice.invoice_client_oib));
        printer.drawLine();
        printAko(printer, invoice.invoice_business_premise_name);
        printAko(printer, invoice.invoice_business_premise_address);
        printAko(printer, [invoice.invoice_business_premise_postal_code, invoice.invoice_business_premise_postal_town].filter(Boolean).join(' '));
        // Jedna crta, ne dvije — druga je bila samo dvostruki razdjelnik prije
        // broja računa.
        printer.alignCenter();
        // Kopija se najavljuje IZNAD crte koja odvaja zaglavlje od broja računa,
        // pa ide vlastita crta, natpis, i tek onda crta ispred broja. Prije je
        // natpis stajao ispod te crte, između tri crte za redom.
        if (copy) {
            printer.drawLine();
            // Dvostruka visina, ista kao KOPIJA KARTE. Bold ide POSLIJE promjene
            // veličine — setTextDoubleHeight šalje ESC ! koji ima i bit za
            // podebljanje, pa bi obrnutim redoslijedom pregazio bold.
            printer.setTextDoubleHeight();
            printer.bold(true);
            printer.println("KOPIJA RAČUNA")
            printer.bold(false);
            printer.setTextNormal();
        }
        printer.drawLine();
        printer.bold(true);
        printer.setTextDoubleHeight();
        if (invoice.invoice_canceled) {
            // Tekst se nadopuni do pune širine retka: printer boji samo ono što
            // je ispisano, pa je crna pozadina inače stajala oko same riječi.
            printer.invert(true);
            printer.println(centriranPunRedak("STORNO", sirinaIspisa))
            printer.invert(false);
        }
        if (isF2Invoice(invoice)) {
            // F2 — vidljivi "Račun br" je 8-znakovni kod iz invoice_code; F1
            // sekvenca NO/PP/NU ovdje ne postoji. JIR stiže async od YesCor-a.
            printer.println("F2 RAČUN BR: " + (invoice.invoice_code || '-'))
            printer.setTextNormal();
            printer.println("R1 fiskalizirani račun (HRFISK20)")
            printer.setTextDoubleHeight();
        } else {
            // F1: oznaka "fiskalNo/BP/BD" (sekvenca per godina × billing_device).
            // R1 bez F2 nosi istu oznaku kao i obični račun — razlikuje ga samo
            // blok s podacima o kupcu niže.
            // Fallback (offline mode): složeno iz lokalnih invoice_no + BP + BD.
            const fiscalCode = invoice.invoice_code
                || (invoice.invoice_no + "/" + invoice.invoice_business_premise_fiscal_mark + "/" + invoice.invoice_billing_device_fiscal_mark);
            printer.println("RAČUN BR: " + fiscalCode)
        }
        printer.setTextNormal();
        printer.alignLeft();
        printer.bold(false);
        printer.drawLine();
        printer.leftRight("Datum izdavanja", invoice.invoice_date.toLocaleDateString("en-UK"))
        printer.leftRight("Vrijeme izdavanja", invoice.invoice_date.toLocaleTimeString())
        printer.leftRight("Izdao", invoice.invoice_operator_name)
        // Oznaka operatera ispod imena; stariji računi je možda nemaju zapisanu.
        if (invoice.invoice_operator_mark) printer.leftRight("Oznaka operatera", invoice.invoice_operator_mark)
        printer.leftRight("Sredstvo plaćanja", invoice.invoice_payment_method_name)
        printer.drawLine();
        printer.tableCustom([
            { text: "Stavka", align: "LEFT", },
        ]);
        printer.alignRight();
        printer.tableCustom([
            { text: "Kategorija", align: "LEFT", cols: 18 },
            { text: "Cijena", align: "RIGHT", cols: 12 },
            { text: "Kol", align: "RIGHT", cols: 4 }, //6
            { text: "Iznos", align: "RIGHT", cols: 8 } //12
        ]);
        printer.drawLine();
        printer.alignLeft();
        for (let n = 0; n < items.length; n++) {
            printer.bold(true);
            // Stavka bez polaska je priznati iznos sa stare karte (zamjena) —
            // umjesto praznog zaglavlja polaska ide natpis.
            const zaglavlje = items[n].line_name || items[n].departure_harbor_name
                ? items[n].line_name + ' / ' + items[n].departure_harbor_name + ' -- '+ items[n].arrival_harbor_name + '/' + items[n].departure
                : 'ZAMJENA KARTE';
            printer.tableCustom([
                { text: zaglavlje, align: "LEFT" },
            ]);
            for (let m = 0; m < items[n].tickets_group.length; m++) {
                printer.setTextNormal();
                printer.alignLeft();
                printer.tableCustom([
                    { text: items[n].tickets_group[m].ticket_type_name, align: "LEFT", cols: 18 },
                    { text: items[n].tickets_group[m].single_price.toFixed(2), align: "RIGHT", cols: 12 },
                    { text: items[n].tickets_group[m].quantity, align: "RIGHT", cols: 4 },
                    { text: items[n].tickets_group[m].total_price.toFixed(2), align: "RIGHT", cols: 8 }
                ]);
            }
            printer.alignLeft();
        }
        printer.drawLine();
        printer.alignRight();
        printer.tableCustom([
            { text: 'Osnovice', align: "LEFT", cols: 12 },
            { text: invoice.invoice_vat_base.toFixed(2) + ' EUR', align: "RIGHT", cols: 15 }
        ])
        printer.tableCustom([
            { text: 'PDV 25%', align: "LEFT", cols: 12 },
            { text: invoice.invoice_vat.toFixed(2) + ' EUR', align: "RIGHT", cols: 15 }
        ])
        printer.tableCustom([
            { text: 'Luč. nak', align: "LEFT", cols: 12 },
            { text: invoice.invoice_harbor_tax.toFixed(2) + ' EUR', align: "RIGHT", cols: 15 }
        ])
        printer.setTextDoubleHeight();
        printer.bold(true);
        printer.tableCustom([
            { text: 'Iznos', align: "LEFT", cols: 12 },
            { text: invoice.invoice_amount.toFixed(2) + ' EUR', align: "RIGHT", cols: 15 }
        ])
        printer.setTextNormal();
        printer.alignLeft();
        printer.drawLine();
        if (invoice.buyer_name) {
            printer.println('Kupac:')
            if (invoice.buyer_name) {
                printer.println(invoice.buyer_name)
            }
            if (invoice.buyer_email) {
                printer.println(invoice.buyer_email)
            }
            // Kod većine kupaca ime i naziv tvrtke su isti — ispisuje se jednom.
            if (invoice.buyer_company_name && String(invoice.buyer_company_name).trim() !== String(invoice.buyer_name || '').trim()) {
                printer.println(invoice.buyer_company_name)
            }
            if (invoice.buyer_address) {
                printer.println(invoice.buyer_address)
            }
            if (invoice.buyer_oib) {
                printer.println(invoice.buyer_oib)
            }
        }
        if(invoice.payment_data?.tid && settingsData.pos_print_on_app){
            if(invoice.payment_data?.tid ){
                printer.drawLine();
                printer.drawLine();
                printer.alignCenter();
                printer.println("KARTIČNO TEREĆENJE / CARD PAYMENT");
                printer.alignLeft();
                printer.leftRight("TID: ", invoice.payment_data.tid)
                printer.leftRight("AID", invoice.payment_data.aid)
                printer.leftRight("Datum i vrijeme:", invoice.payment_data.transactionDate.match(/.{2}/g).join(".")+".  "+invoice.payment_data.transactionTime.match(/.{2}/g).join(":"))
                printer.newLine()
                printer.leftRight("Kartica:", invoice.payment_data.cardType)
                printer.leftRight("Br kartice:", invoice.payment_data.cardNumber)
                printer.leftRight("Broj odobrenja" + invoice.payment_data.cardType, invoice.payment_data.authCode)
                printer.bold(true);
                printer.newLine()
                printer.leftRight("IZNOS: ", invoice.invoice_amount.toFixed(2)+" EUR")
                printer.newLine()
                printer.setTextNormal();
                printer.alignCenter();
                printer.setTextDoubleHeight();
                printer.println(invoice.payment_data.displayMessage)
                printer.setTextNormal();
            }
        }
        printNapomena(printer, osnovniPodaci?.billing_device_footer);
        cutOrFeed(printer, settingsData.printer_cut);
        printer.beep();

        return await runPrintJob(printer, 'RAČUN');
    } catch (error) {
        console.log('PRINT RAČUN — greška pri pripremi ispisa:', error?.message || error)
        return false;
    }
}

const printTickets = async ({ tickets,copy }) => {
    console.log('PRINT TICKETS')
    // Dodatne karte (dojenče) se ne ispisuju zasebno, bez QR-a su — ispisuju
    // se kao redak „+ Dodatno" na karti roditelja.
    const dodatne = (tickets || []).filter((t) => t.is_extra);
    tickets = (tickets || []).filter((t) => !t.is_extra);
    const settingsData = await systemSettingsDataModel.findOne()
    const osnovniPodaci = await companyModel.findOne()
    try {
        let printer = new ThermalPrinter({
            type: PrinterTypes.EPSON,
            //interface: '//localhost/posprinter1',
            interface: settingsData.printer_ticket_location,
            width: Number(settingsData.printer_width), // Number of characters in one line (default 48)
            characterSet: CharacterSet.SLOVENIA,
            removeSpecialCharacters: true, // Removes special characters - default: false
            lineCharacter: '-', // Use custom character for drawing lines
        });
        for (let t = 0; t < tickets.length; t++) {
            // Zaglavlje karte je skraćeno: maknut je prazan redak ispod naslova
            // i prazan redak s drugom crtom prije polaska. KOPIJA i STORNO
            // ostaju — ispisuju se samo kad vrijede, a bez njih se stornirana
            // karta ne razlikuje od važeće.
            //
            // Naziv tvrtke ide iz osnovnih podataka, kao i na računu. Prije je
            // bio upisan rukom, pa bi svaka druga instalacija na kartama i
            // dalje ispisivala tuđe ime.
            printer.alignCenter();
            await printLogo(printer, osnovniPodaci?.billing_device_ticket_logo);
            printer.setTextDoubleHeight();
            printer.println(String(osnovniPodaci?.client_name || 'TRAVELO').trim());
            printer.setTextNormal();
            printer.println('P R I J E V O Z N A   K A R T A');
            printer.drawLine();
            if (copy) {
                printer.setTextDoubleHeight();
                printer.println("KOPIJA KARTE")
                printer.setTextNormal();
                printer.drawLine();
            }
            if (tickets[t].ticket_deactivate) {
                printer.setTextDoubleHeight();
                printer.invert(true);
                printer.println("    KARTA JE STORNIRANA    ")
                printer.invert(false);
                printer.setTextNormal();
            }
            // Polazak i dolazak u po jednom retku: oznaka lijevo, luka i vrijeme
            // desno. Prije je svaki zauzimao dva retka jer je oznaka bila u
            // svom, a podatak poravnat desno u sljedećem.
            printer.alignLeft();
            printer.leftRight("Dep/Pol", tickets[t].ticket_departure_harbor_name + ' / ' + tickets[t].ticket_departure);
            printer.leftRight("Arr/Dol", tickets[t].ticket_arrival_harbor_name + ' / ' + tickets[t].ticket_arrival);
            // Bez crta oko retka s putnikom: polazak, dolazak, putnik i linija
            // su jedna cjelina, pa su crte samo trošile papir i razbijale je.
            printer.leftRight("Passanger/Putnik", tickets[t].ticket_type_name);
            printer.leftRight("Line/Linija", tickets[t].line_name);
            for (const d of dodatne.filter((x) => x.extra_of_ticket_uuid === tickets[t].ticket_uuid)) {
                printer.leftRight("+ Dodatno/Extra", d.ticket_type_name);
            }
            printer.drawLine();
            // Karta za pratnju (MOSI: pratnja putuje besplatno) - jasno oznaci da
            // se na vratima odmah vidi da je rijec o pratnji, a ne o nositelju.
            const jePratnja = tickets[t].povlastica?.pratnja || tickets[t].seop_pratnja
                || /pratnja/i.test(tickets[t].ticket_type_name || "");
            if (jePratnja) {
                printer.alignCenter();
                printer.setTextDoubleHeight();
                printer.bold(true);
                printer.println("PRATNJA");
                printer.bold(false);
                printer.setTextNormal();
                printer.alignLeft();
                printer.drawLine();
            }
            // Podaci s iskaznice mogu izostati kad se pravo nije moglo provjeriti
            // (SEOP ne nađe karticu, oštećena, kvar opreme…) — tada je card_data
            // prazan. Pristup `card_data.F2.X` bi tada bacio TypeError i cijeli
            // ispis karte bi pukao. Zato safe pristup: što fali ide kao „Nepoznato".
            const cd = tickets[t].card_data || {};
            const F2 = cd.F2 || {};
            const nz = (v) => (v === undefined || v === null || v === "" ? "Nepoznato" : v);
            const datum = (d) => (d && (d.Day || d.Month || d.Year) ? `${d.Day}/${d.Month}/${d.Year}` : "Nepoznato");
            if(tickets[t].ticket_type_name === "MOSI"){
                printer.alignCenter();
                printer.println("PODACI O POVLAŠTENOJ KARTI");
                printer.println("MOSI");
                printer.leftRight("Ime i prezime:", nz([F2.Ime, F2.Prezime].filter(Boolean).join(' ')))
                printer.leftRight("OIB:", nz(F2.OIB))
                printer.leftRight("Ser. br. iskaznice:", nz(F2.SBr))
                printer.leftRight("Datum izdavanja:", datum(F2.DatIzdavanja))
                printer.leftRight("Vrijedi do:", datum(F2.DatIsteka))
                printer.newLine();
                printer.drawLine();
            }
            if(tickets[t].ticket_type_name === "SEOP"){
                printer.alignCenter();
                printer.println("PODACI O POVLAŠTENOJ KARTI");
                printer.println("SEOP");
                printer.leftRight("Ime i prezime:", nz([F2.FirstName, F2.Surname].filter(Boolean).join(' ')))
                printer.leftRight("OIB:", nz(F2.OIB))
                printer.leftRight("Adresa:", nz(F2.PermResAddress))
                printer.leftRight("Mjesto:", nz(F2.PermResName))
                printer.leftRight("Otok:", nz(F2.IslandName))
                printer.leftRight("Ser. br. iskaznice:", nz(F2.CardNumber))
                printer.leftRight("Osnovno pravo:", nz(F2.BasicRight))
                printer.leftRight("Datum izdavanja:", datum(F2.IssuanceDate))
                printer.leftRight("Vrijedi do:", datum(F2.ExpirationDate))
                printer.newLine();
                printer.drawLine();
            }
            if(tickets[t].ticket_type_name === "VIRTUAL CARD"){
                printer.alignCenter();
                printer.println("PODACI O POVLAŠTENOJ KARTI");
                printer.println("VIRTUALNA KARTICA");
                printer.leftRight("Kod:", nz(cd.code))
                printer.leftRight("Osnovno pravo:", nz(cd.label))
                printer.leftRight("Broj odobrenja:", nz(cd.odobrenje))
                printer.alignLeft();
                printer.println("Opis:")
                printer.println(nz(cd.description))
                printer.newLine();
                printer.drawLine();
            }
            printer.alignCenter();
            // Sufiks ide kao osmo polje QR-a i uz broj karte. Na kopiji nosi
            // redni broj kopije, na originalu ne znači ništa — ali mora stajati
            // i ondje, inače bi se po samom QR-u vidjelo koje su karte kopije.
            const suffix = tickets[t].ticket_code_suffix || "";
            printer.printQR(
                qrSaSuffixom(
                    tickets[t].ticket_uuid
                    + ";" + tickets[t].line_code
                    + ";" + tickets[t].ticket_departure_harbor_name
                    + ";" + tickets[t].ticket_arrival_harbor_name
                    + ";" + tickets[t].ticket_departure_planed
                    + ";" + tickets[t].sales_route_uuid
                    + ";" + tickets[t].ticket_type_uuid,
                    suffix,
                )
                , {
                    // Smanjen sa 7. QR nosi dosta podataka (uuid, linija, luke,
                    // vrijeme, ruta, tip karte) pa je bio velik dio karte.
                    cellSize: 5,
                    correction: 'M',
                    model: 2
                });
            printer.println(brojZaIspis(tickets[t].ticket_code, suffix))
            printer.alignLeft();
            printNapomena(printer, osnovniPodaci?.billing_device_ticket_footer);
            cutOrFeed(printer, settingsData.printer_cut);
        }
        printer.beep();

        return await runPrintJob(printer, 'KARTE');
    } catch (error) {
        // Prije je ovaj catch bio prazan, pa neispisana karta nije ostavljala
        // nikakav trag — ni u logu ni na ekranu.
        console.log('PRINT KARTE — greška pri pripremi ispisa:', error?.message || error);
        return false;
    }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const invoicePrintHelper = async (data) => {
    try {
        // Račun i karte idu na isti printer. Prije se drugi posao slao dok je
        // prvi još bio u prijenosu (execute se nije čekao), pa je karta znala
        // ispasti bez ijedne poruke.
        const skipInvoice = isF2Invoice(data?.invoice);
        if (skipInvoice) {
            console.log('PRINT RAČUN — F2 račun ide kupcu kao e-račun, ispis preskočen.');
        }
        const invoiceOk = skipInvoice ? true : await printInvoice(data)
        await sleep(800);
        const ticketCount = Array.isArray(data?.tickets) ? data.tickets.length : 0;
        if (!ticketCount) {
            console.log('PRINT KARTE — nema karata u računu, ispis preskočen.');
            return { invoice: invoiceOk, tickets: true };
        }
        const ticketsOk = await printTickets(data)
        if (!ticketsOk) {
            console.log('PRINT KARTE — karte nisu ispisane; ponovni ispis je moguć preko kopije karte.');
        }
        return { invoice: invoiceOk, tickets: ticketsOk };
    } catch (error) {
        console.log('invoicePrintHelper greška:', error?.message || error)
        return { invoice: false, tickets: false };
    }
}

// Svaki ispis vraća je li izašao (true/false), da sučelje može javiti
// "Pisač nije spojen" umjesto da šuti.
const cancelInvoicePrint = async (data) => {
    try {
        console.log('CANCEL INVOICE PRINT......')
        return !!(await printInvoice(data))
    } catch (error) {
        console.log(error)
        return false
    }
}

const copyInvoicePrint = async (data) => {
    try {
        console.log('cOPY INVOICE PRINT......')
        if (isF2Invoice(data?.invoice)) {
            console.log('KOPIJA RAČUNA — F2 račun se ne ispisuje, kupac ga dobiva kao e-račun.');
            return { printed: false, reason: 'f2' };
        }
        const ok = !!(await printInvoice(data))
        return ok ? { printed: true } : { printed: false, reason: 'printer' };
    } catch (error) {
        console.log(error)
        return { printed: false, reason: 'error' };
    }
}

const copyAllTickets = async (data) => {
    try {
        console.log('cOPY ALL TICKETS......')
        return !!(await printTickets(data))
    } catch (error) {
        console.log(error)
        return false
    }
}

module.exports = {
    invoicePrintHelper,
    cancelInvoicePrint,
    copyInvoicePrint,
    copyAllTickets,
}