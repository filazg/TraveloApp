const crypto = require("crypto");
const { getSequelize } = require("../../config/database");
const ticketsModels = require("../../dbModels/tickets.models");
const { sendInvoiceToYescor } = require("../integrations/sendInvoiceToYescor");
const { poljaNaplate } = require("../../helpers/naplata");
const { reserveBookings, releaseBookings } = require("../../helpers/bookingClient");
const { poljaPovlastice } = require("../../helpers/povlastica");
const { dispatchProdaja, dispatchCvikanje, dojaviOtkaz } = require("../../helpers/seopDispatch");
const { zabiljeziGreskuKartice } = require("../../helpers/seopGreske");
const { zabiljeziF2Gresku } = require("../../helpers/f2Greske");
const { upsertKupcaUAdresar } = require("../../helpers/addressbookWriteThrough");
const { poljaUredaja } = require("../../helpers/naplatniUredaj");
const { zabiljeziStorna } = require("../../helpers/stornoEvidencija");
const { prebaciKarte } = require("./ticketTransferControllers");
const { podigniSignal } = require("./syncSignalsController");
const { pomaknuteRute, poljaPomaka } = require("../../helpers/vremenaPolaska");
const sequelize = getSequelize();

// Terminal šalje svoje retke zajedno s lokalnim `id`-em (SQLite broji od 1 po
// uređaju). Ako se taj id proslijedi u insert, server ga upiše doslovno: sekvenca
// se ne pomakne i sljedeći upis pogodi postojeći ključ — a s drugim terminalom
// sudar je odmah, jer i on broji od 1. Identitet retka nosi uuid, pa id i
// vremenske oznake prepuštamo bazi.
const LOCAL_ONLY_KEYS = ["id", "createdAt", "updatedAt"];
const stripLocalKeys = (row) => {
    const out = { ...row };
    for (const k of LOCAL_ONLY_KEYS) delete out[k];
    return out;
};

// Boat-desk (i Sunmi mobile) su autoriteti za fiskalnu numeraciju jer moraju raditi
// offline. Računaju invoice_no/invoice_fiskal_no/invoice_code lokalno per (godina ×
// billing_device) i šalju ih ovamo. Backend ovdje samo PASIVNO sprema dolazni payload
// (idempotentno po invoice_uuid) i pokreće YesCor F2 kad je račun tako označen.
//
// F2 je odluka blagajnika, ne posljedica OIB-a: R1 račun bez te oznake je običan
// F1 račun koji samo nosi podatke o kupcu i NE ide u HRFISK20. Klijent tu odluku
// šalje u `is_f2`. Stariji boat-desk buildovi to polje ne šalju — kod njih je
// `fiskal_required` nosio istu ulogu, a ako ni njega nema, ostaje zatečeno
// ponašanje (svaki R1 je F2), da nijedan račun ne ispadne iz fiskalizacije.
const invoiceWantsF2 = (invoice) => {
    if (!invoice) return false;
    if (invoice.is_f2 != null) return Boolean(invoice.is_f2);
    if (invoice.fiskal_required != null) return Boolean(invoice.fiskal_required);
    return Boolean(invoice.buyer_oib);
};

const addTerminalSaleController = async(req,res)=>{
    try {
        const { InvoiceModel, InvoiceItemsModel, InvoiceItemDetailsModel, TicketsModel} = req.app.locals.models;
        const data = req.body?.body || req.body || {}
        let createdNewInvoice = false;
        // Podignuto iz transakcije da SEOP dojava (nakon commita) ima karte.
        let ticketsToAdd = [];
        // Otočne karte izdane bez provjere (greška s karticom) — upisuju se u
        // Kontrolu nakon commita, uz karte kojima pripadaju.
        let greskeKartica = [];
        // Za write-through kupca u centralni adresar nakon commita (fire-and-forget).
        let invoiceZaAdresar = null;
        // Izvan transakcije: dohvat sredstva placanja ide preko backoffice-a.
        // Storno racun (negativan iznos) nema naplate.
        const naplata = await poljaNaplate({
            payment_method_uuid: data.invoice?.invoice_payment_method_uuid,
            fiscal_mark: data.invoice?.invoice_payment_method_fiscal_mark,
            invoice_date: data.invoice?.invoice_date,
            storno: Number(data.invoice?.invoice_amount) < 0,
        });
        // Pomaknuti polasci: karta nosi planirano i stvarno vrijeme.
        const pomaknute = await pomaknuteRute((data.tickets || []).map((x) => x.sales_route_uuid));
        await sequelize.transaction(async (t)=>{
            const invoiceExist = await InvoiceModel.findOne({
                where:{
                    invoice_uuid:data.invoice.invoice_uuid
                }
            })
            if(invoiceExist){
                // Idempotentno — boat-desk može pokušati retry za isti invoice_uuid.
            }else{
                const isF2 = invoiceWantsF2(data.invoice);
                const invoiceToAdd = {
                    company_name:data.invoice.invoice_client_name,
                    company_address:data.invoice.invoice_client_address,
                    company_postal_code:data.invoice.invoice_client_postal_code,
                    company_town:data.invoice.invoice_client_town,
                    company_id:data.basic_data.client_legal_id,
                    company_vatid:data.basic_data.client_vat_id,
                    operater_uuid:data.invoice.invoice_operator_uuid,
                    operater_name:data.invoice.invoice_operator_name,
                    operator_id:data.invoice.invoice_operator_id,
                    operator_mark:data.invoice.invoice_operator_mark,
                    invoice_uuid:data.invoice.invoice_uuid,
                    invoice_no: data.invoice.invoice_no,
                    invoice_fiskal_no: data.invoice.invoice_fiskal_no ?? null,
                    invoice_code: data.invoice.invoice_code ?? null,
                    invoice_year:data.invoice.invoice_year,
                    invoice_date:data.invoice.invoice_date,
                    invoice_business_premise_uuid:data.invoice.invoice_business_premise_uuid,
                    invoice_business_premise_name:data.invoice.invoice_business_premise_name,
                    invoice_business_premise_fiscal_mark:data.invoice.invoice_business_premise_fiscal_mark,
                    invoice_billing_device_uuid:data.invoice.invoice_billing_device_uuid,
                    invoice_billing_device_fiscal_mark:data.invoice.invoice_billing_device_fiscal_mark,
                    invoice_is_pay:data.invoice.invoice_is_pay,
                    ...naplata,
                    invoice_payment_data:data.invoice.payment_data,
                    invoice_ZKI:data.invoice.invoice_ZKI,
                    invoice_JIR:data.invoice.invoice_JIR || '',
                    invoice_operator_name:data.invoice.invoice_operator_name,
                    invoice_payment_method_uuid:data.invoice.invoice_payment_method_uuid,
                    invoice_payment_method_name:data.invoice.invoice_payment_method_name,
                    invoice_payment_method_fiscal_mark:data.invoice.invoice_payment_method_fiscal_mark,
                    buyer_uuid:data.invoice.buyer_uuid,
                    buyer_name:data.invoice.buyer_name,
                    buyer_email:data.invoice.buyer_email,
                    buyer_tel:data.invoice.buyer_tel,
                    buyer_company_name:data.invoice.buyer_company_name,
                    buyer_address:data.invoice.buyer_address,
                    buyer_oib:data.invoice.buyer_oib,
                    buyer_postal_code:data.invoice.buyer_postal_code,
                    buyer_town:data.invoice.buyer_town,
                    buyer_country:data.invoice.buyer_country,
                    shift_uuid:data.invoice.shift_uuid,
                    invoice_status:data.invoice.invoice_status,
                    invoice_canceled:data.invoice.invoice_canceled,
                    invoice_canceled_pair:data.invoice.invoice_canceled_pair,
                    invoice_amount:data.invoice.invoice_amount,
                    invoice_vat_base:data.invoice.invoice_vat_base,
                    invoice_vat:data.invoice.invoice_vat,
                    invoice_harbor_tax:data.invoice.invoice_harbor_tax,
                    order_uuid:data.invoice.order_uuid || '',
                    language:data.invoice.language || 'cro',
                    fiskal_required: isF2,
                }
                let itemsToAdd = []
                let itemDetailsToAdd = []
                ticketsToAdd = []
                for(const item of data.items){
                    item.route_uuid = item.sales_route_uuid
                    itemsToAdd = [...itemsToAdd, stripLocalKeys(item)]
                    for(const detail of item.tickets_group){
                        console.log('DETAILS', detail)
                        detail.item_details_uuid = crypto.randomUUID()
                        detail.item_amount = detail.total_price
                        detail.item_vat_base = detail.total_vat_base
                        detail.item_vat = detail.total_vat
                        detail.item_harbor_fee = detail.total_harbor_tax
                        itemDetailsToAdd = [...itemDetailsToAdd, stripLocalKeys(detail)]
                    }
                }
                // Broj i naziv uredaja se razrjesavaju jednom po prodaji, ne po
                // svakoj karti — sifarnik je isti za sve karte istog racuna.
                const uredajZaKarte = await poljaUredaja(data.invoice?.invoice_billing_device_uuid);

                for(const ticket of data.tickets){
                    ticket.order_uuid = ticket.order_number,
                    ticket.single_price = ticket.ticket_single_price,
                    ticket.is_active = ticket.ticket_is_active,
                    ticket.is_canceled = ticket.ticket_is_canceled,
                    ticket.route_uuid = ticket.sales_route_uuid,
                    ticket.departure_planed = ticket.ticket_departure_planed,
                    ticket.departure = ticket.ticket_departure,
                    ticket.departure_harbor_id = ticket.ticket_departure_harbor_id,
                    ticket.departure_harbor_name = ticket.ticket_departure_harbor_name,
                    ticket.arrival_planed = ticket.ticket_arrival_planed,
                    ticket.arrival = ticket.ticket_arrival,
                    ticket.arrival_harbor_id = ticket.ticket_arrival_harbor_id,
                    ticket.arrival_harbor_name = ticket.ticket_arrival_harbor_name,
                    Object.assign(ticket, poljaPomaka(pomaknute.get(ticket.sales_route_uuid))),
                    ticket.deactivate = ticket.ticket_deactivate,
                    ticket.status = ticket.ticket_status,
                    // Veza na račun. Blagajne je ne šalju — one karte vežu
                    // lokalnim brojem narudžbe, koji na poslužitelju ne
                    // odgovara nijednom računu — pa se postavlja ovdje, iz
                    // računa koji je stigao u istom paketu.
                    ticket.invoice_uuid = data.invoice.invoice_uuid

                    // Blagajna auto-validira kartu u trenutku prodaje i tada je
                    // to ujedno i ukrcaj — druge prilike za cvikanje nema. Status
                    // stize njezinim rjecnikom ('VALIDATE'), pa se ovdje svodi na
                    // nas i prepisuje vrijeme validacije; bez njega dojava ukrcaja
                    // nema `vrRemIsc`.
                    if (String(ticket.status || '').toUpperCase() === 'VALIDATE') {
                        ticket.status = 'validated';
                        ticket.validate_data = ticket.ticket_validate_data || new Date();
                    }

                    // Povlastena karta: blok koji je blagajna dobila pri provjeri
                    // prevodi se u polja karte, ista kao na mobilnoj. `card_data`
                    // je sirovi sadrzaj cipa i ostaje samo za prikaz.
                    // Zapamti blok prije brisanja — treba za evidenciju greške s
                    // karticom (razlog+napomena kad je izdano bez provjere).
                    const povlasticaBloka = ticket.povlastica || null;
                    if (ticket.povlastica) {
                        Object.assign(ticket, poljaPovlastice({ povlastica: ticket.povlastica }));
                    } else if (ticket.is_extra === true) {
                        // Dodatna karta (dojenče uz kartu roditelja): obična karta
                        // svoje namjene, bez naplate — ide u SEOP dojavu.
                        ticket.seop_dojava = true;
                        ticket.seop_namjena = ticket.seop_namjena || null;
                    }
                    delete ticket.povlastica;

                    // Uredaj s kojeg je prodano. Blagajna ga salje na racunu, a
                    // karta ga dosad nije nosila — pa se s koje je blagajne
                    // karta izasla moglo saznati samo preko racuna.
                    Object.assign(ticket, uredajZaKarte);

                    const zaBazu = stripLocalKeys(ticket);
                    ticketsToAdd = [...ticketsToAdd, zaBazu];
                    if (povlasticaBloka?.greska?.razlog) {
                        greskeKartica.push({ ticket: zaBazu, povlastica: povlasticaBloka });
                    }
                 }
                console.log(itemsToAdd)
                await InvoiceModel.create(invoiceToAdd, { transaction: t })
                await InvoiceItemsModel.bulkCreate(itemsToAdd, { transaction: t })
                await InvoiceItemDetailsModel.bulkCreate(itemDetailsToAdd, { transaction: t })
                await TicketsModel.bulkCreate(ticketsToAdd, { transaction: t })
                createdNewInvoice = true;
                invoiceZaAdresar = invoiceToAdd;
            }
        })

        // SEOP dojava prodaje — best-effort, van transakcije i u pozadini: NE
        // blokira odgovor blagajni i NE ruši prodaju (karta je već lokalno
        // izdana). Šalju se samo karte označene za SEOP (`seop_dojava=true`);
        // gard (seopLifecycle) preskoči već dojavljene.
        if (createdNewInvoice) {
            try {
                const datIzd = new Date().toISOString();
                for (const t of ticketsToAdd) {
                    if (t.seop_dojava === true) {
                        // Kad terminal auto-validira pri prodaji (flag na uređaju,
                        // mobilni i desk), karta stigne već `validated` i drugog
                        // poziva za validaciju nema — pa se cvikanje mora okinuti
                        // odmah nakon prodaje, s upravo dobivenim IPK-om. Ako
                        // terminal NE auto-validira, karta je `active` i cvikanje
                        // ide kasnije kroz /validate_ticket. Lifecycle brana
                        // (traži seop_ipk, a da još nije cvikano) drži oboje
                        // idempotentnim.
                        const jeUkrcan = String(t.status || "").toLowerCase() === "validated";
                        dispatchProdaja(TicketsModel, t, { datIzd, oznPristupTocke: "" })
                            .then((ipk) => {
                                if (jeUkrcan && ipk) {
                                    return dispatchCvikanje(TicketsModel, { ...t, seop_ipk: ipk }, {
                                        vremTros: t.validate_data || datIzd,
                                        voyageID: t.route_uuid,
                                    });
                                }
                            })
                            // Storno je mogao stići dok je dojava trajala.
                            .then(() => dojaviOtkaz(TicketsModel, [t.ticket_uuid]))
                            .catch(() => {});
                    }
                }
            } catch (e) {
                console.log("[seop] hook (add_invoices) nije pokrenut:", e?.message || e);
            }
        }

        // Storno s blagajne: račun stiže bez karata (tickets: []), a koje su
        // karte stornirane nosi `data.storno`. Bez ovoga karte na poslužitelju
        // ostaju važeće — mogu se validirati i ne vide se u Kontroli.
        if (createdNewInvoice && Array.isArray(data.storno?.ticket_uuids) && data.storno.ticket_uuids.length) {
            try {
                const stornoAt = data.storno.storno_at ? new Date(data.storno.storno_at) : new Date();
                const redovi = await TicketsModel.findAll({ where: { ticket_uuid: data.storno.ticket_uuids } });
                if (redovi.length) {
                    await TicketsModel.update(
                        { is_canceled: true, status: "canceled", deactivate: true, deactivate_data: stornoAt },
                        { where: { id: redovi.map((r) => r.id) } }
                    );
                    // SEOP: u pozadini, storno ne čeka i ne pada zbog dojave.
                    dojaviOtkaz(TicketsModel, redovi.map((r) => r.ticket_uuid)).catch(() => {});
                    const karte = [];
                    const vidjene = new Set();
                    for (const r of redovi) {
                        if (vidjene.has(r.ticket_uuid)) continue;
                        vidjene.add(r.ticket_uuid);
                        karte.push(r.get({ plain: true }));
                    }
                    await zabiljeziStorna(karte, {
                        source: data.storno.source || "desk",
                        operator: data.invoice?.operater_name || data.invoice?.invoice_operator_name || null,
                        terminal_uuid: data.invoice?.invoice_billing_device_uuid || null,
                        storno_at: stornoAt,
                        polasci: data.storno.polasci || {},
                        percentage: data.storno.percentage ?? null,
                        storno_invoice_uuid: data.invoice?.invoice_uuid || null,
                        storno_invoice_code: data.invoice?.invoice_code || null,
                        slobodno_storniranje: data.storno.slobodno_storniranje,
                    });
                    await podigniSignal({
                        SyncSignalsModel: req.app.locals.models.SyncSignalsModel,
                        kind: "tickets",
                        event: `storno ${data.invoice?.invoice_code || data.invoice?.invoice_uuid}`,
                    }).catch(() => {});
                }
            } catch (e) {
                // Račun je već spremljen; karte će ostati aktivne dok se ne
                // storniraju drugim putem, ali prodaja se ne smije srušiti.
                console.log("[storno] karte s blagajne nisu označene:", e?.message || e);
            }
        }

        // Zamjena karte s blagajne: novi račun (nove karte + priznati iznos sa
        // stare) stiže kao obična prodaja, a `data.transfer` nosi parove
        // stara -> nova. Stara se zatvara i veže na novu, mjesto na starom
        // polasku se oslobađa. Ide uz račun, pa radi i kad je blagajna bila
        // bez mreže (račun stigne naknadno, zamjena s njim).
        if (createdNewInvoice && Array.isArray(data.transfer?.pairs) && data.transfer.pairs.length) {
            try {
                const ishod = await prebaciKarte(
                    TicketsModel,
                    data.transfer.pairs,
                    Number(data.transfer.percentage),
                    { bezStatusa: true },
                );
                if (!ishod.ok) {
                    console.log("[zamjena] stare karte nisu zatvorene:", JSON.stringify(ishod.problemi));
                } else {
                    await podigniSignal({
                        SyncSignalsModel: req.app.locals.models.SyncSignalsModel,
                        kind: "tickets",
                        event: `zamjena ${data.invoice?.invoice_code || data.invoice?.invoice_uuid}`,
                    }).catch(() => {});
                }
            } catch (e) {
                // Račun je spremljen; zamjena se ne smije srušiti prodaju.
                console.log("[zamjena] greška pri zatvaranju starih karata:", e?.message || e);
            }
        }

        // Write-through kupca u centralni adresar — samo ako kupac ima OIB.
        // Fire-and-forget: NE blokira odgovor ni ruši prodaju.
        if (createdNewInvoice && invoiceZaAdresar) {
            upsertKupcaUAdresar(invoiceZaAdresar).catch(() => {});
        }

        // Greške s povlaštenim karticama — otočne izdane bez provjere (razlog +
        // napomena). Best-effort, van transakcije; upisuje se u Kontrolu.
        if (createdNewInvoice && greskeKartica.length) {
            const ctx = {
                operator: data.invoice?.invoice_operator_name || null,
                terminal_uuid: data.invoice?.invoice_billing_device_uuid || null,
                invoice_uuid: data.invoice?.invoice_uuid || null,
                izdano_u: new Date().toISOString(),
            };
            for (const g of greskeKartica) {
                zabiljeziGreskuKartice(g.ticket, g.povlastica, ctx).catch(() => {});
            }
        }

        // Booking-service rezervacija/oslobađanje kapaciteta. Boat-desk je
        // autoritativno već lokalno ispisao karte, pa ovdje samo sinkroniziramo
        // booking-service stanje. Best-effort — log i nastavi (boat-desk neka
        // ipak završi response da klijent ažurira svoj UI).
        if (createdNewInvoice) {
            const reserveItems = []
            for (const item of (data.items || [])) {
                for (const group of (item.tickets_group || [])) {
                    const route_uuid = group.sales_route_uuid || group.route_uuid || item.sales_route_uuid || item.route_uuid;
                    const ticket_type_uuid = group.ticket_type_uuid;
                    const qty = Math.abs(parseInt(group.quantity, 10) || 0);
                    if (route_uuid && ticket_type_uuid && qty) {
                        reserveItems.push({ route_uuid, ticket_type_uuid, qty });
                    }
                }
            }
            if (reserveItems.length) {
                try {
                    if (data.invoice.invoice_canceled) {
                        await releaseBookings(reserveItems);
                    } else {
                        await reserveBookings(reserveItems);
                    }
                } catch (bookingErr) {
                    console.log('booking reserve/release failed (boat-desk add_invoices):', bookingErr?.message || bookingErr);
                }
            }
        }

        // F2 fiskalizacija (YesCor) — okida se samo za račune označene kao F2.
        // Fire-and-forget van transakcije: invoice je već spremljen, ako YesCor
        // padne yescor_status ostaje failed i poller će kasnije retry-ati.
        if (createdNewInvoice && invoiceWantsF2(data.invoice)) {
            (async () => {
                try {
                    const company = {
                        name: data.basic_data?.client_name || data.invoice.invoice_client_name,
                        address: data.basic_data?.client_address || data.invoice.invoice_client_address,
                        postal_code: data.basic_data?.client_postal_code || data.invoice.invoice_client_postal_code,
                        town: data.basic_data?.client_town || data.invoice.invoice_client_town,
                        legal_id: data.basic_data?.client_legal_id || data.invoice.invoice_client_oib,
                        vat_id: data.basic_data?.client_vat_id,
                        email: data.basic_data?.client_email || '',
                    };
                    const result = await sendInvoiceToYescor({
                        // Modeli trebaju za PDF privitak (racun kupcu uz e-racun).
                        models: req.app.locals.models,
                        invoice: data.invoice,
                        items: data.invoice.invoice_items || data.items || [],
                        company,
                        operator: {
                            mark: data.invoice.invoice_operator_mark,
                            oib: company.legal_id,
                        },
                        buyer: {
                            buyer_name: data.invoice.buyer_name,
                            buyer_company_name: data.invoice.buyer_company_name,
                            buyer_oib: data.invoice.buyer_oib,
                            buyer_address: data.invoice.buyer_address,
                            buyer_postal_code: data.invoice.buyer_postal_code,
                            buyer_town: data.invoice.buyer_town,
                            buyer_country: data.invoice.buyer_country,
                            buyer_email: data.invoice.buyer_email,
                        },
                        paymentMeans: data.invoice.invoice_payment_method_fiscal_mark === 'K' ? '48'
                            : data.invoice.invoice_payment_method_fiscal_mark === 'T' ? '30' : '10',
                    });
                    const respData = result.response?.data;
                    const yescorDocId = typeof respData === 'string' ? respData : respData?.data;
                    const ok = result.response?.status >= 200 && result.response?.status < 300;
                    await InvoiceModel.update({
                        yescor_document_id: yescorDocId || null,
                        yescor_status: ok ? 'submitted' : 'failed',
                        yescor_error_message: ok ? null : (respData?.error?.message || JSON.stringify(respData?.error || respData) || null),
                        yescor_last_sync_at: new Date(),
                        yescor_raw_response: respData || null,
                    }, { where: { invoice_uuid: data.invoice.invoice_uuid } });
                    console.log(`[yescor] invoice ${data.invoice.invoice_uuid} → ${ok ? 'submitted' : 'failed'} (HTTP ${result.response?.status}, doc=${yescorDocId || '—'})`);
                    if (!ok) {
                        await zabiljeziF2Gresku({ izvor: 'sinkronizacija', invoice_uuid: data.invoice.invoice_uuid, http_status: result.response?.status, odgovor: respData });
                    }
                } catch (yescorErr) {
                    console.log('[yescor] submit failed:', yescorErr?.message || yescorErr);
                    await zabiljeziF2Gresku({ izvor: 'sinkronizacija', invoice_uuid: data.invoice.invoice_uuid, greska: yescorErr });
                    try {
                        await InvoiceModel.update({
                            yescor_status: 'failed',
                            yescor_error_message: String(yescorErr?.message || yescorErr).slice(0, 500),
                            yescor_last_sync_at: new Date(),
                        }, { where: { invoice_uuid: data.invoice.invoice_uuid } });
                    } catch (_) {}
                }
            })();
        }

        // Vrati invoice_uuid + autoritativna fiskalna polja klijent može ažurirati
        // lokalnu kopiju (boat-desk sprema invoice prije response-a).
        const saved = await InvoiceModel.findOne({
            where: { invoice_uuid: data.invoice.invoice_uuid },
            attributes: ['invoice_uuid', 'invoice_no', 'invoice_fiskal_no', 'invoice_code', 'fiskal_required'],
        });
        res.send({
            status:200,
            data: saved ? saved.toJSON() : null,
        })
    } catch (error) {
        console.log(error)
        res.send({
            status:500,
            data:{
                error
            }
        })
    }
}

module.exports = {
    addTerminalSaleController
}