const crypto = require("crypto");
const { Op } = require("sequelize");
const axios = require("axios");
const { getCoreServiceConfigData } = require("../configSyncController");
const { buildInvoicePdfBuffer } = require("./invoicePdfController");
const { buildTicketsPdfBuffer } = require("./ticketPdfController");
const { sendWebSaleEmail } = require("../../helpers/webSaleEmail");
const { reserveBookings } = require("../../helpers/bookingClient");
const { poljaNaplate } = require("../../helpers/naplata");
const { podigniSignal } = require("./syncSignalsController");
const { pomaknuteRute, poljaPomaka } = require("../../helpers/vremenaPolaska");
const { zabiljeziF2Gresku } = require("../../helpers/f2Greske");

const { jedinstvenBroj } = require("../../helpers/ticketCode");
const { poljaPovlastice } = require("../../helpers/povlastica");
const { dispatchProdaja, dojaviOtkaz } = require("../../helpers/seopDispatch");
const { suffixOriginala, qrSaSuffixom } = require("../../helpers/ticketCopyMark");
const { upsertKupcaUAdresar } = require("../../helpers/addressbookWriteThrough");
const { randomInvoiceCodeF2 } = require("./partnerInvoiceGeneratorController");

// Fiscal split — matches the legacy template:
//   port tax = 6% of amount
//   VAT base = (amount − port_tax) / 1.25   (25% PDV)
//   VAT      = (amount − port_tax) − VAT base
const HARBOR_RATE = 0.06;
const VAT_RATE = 0.25;
const splitAmount = (amount) => {
    const port = +(amount * HARBOR_RATE).toFixed(2);
    const net = amount - port;
    const base = +(net / (1 + VAT_RATE)).toFixed(2);
    const vat = +(net - base).toFixed(2);
    return { port, base, vat };
};

// HR fisk: broj računa mora biti kontinuirani unutar (uređaj × godina).
const nextInvoiceNo = async (InvoiceModel, year, billingDeviceUuid, transaction) => {
    const max = await InvoiceModel.max("invoice_no", {
        where: { invoice_year: year, invoice_billing_device_uuid: billingDeviceUuid },
        transaction,
    });
    return Number.isFinite(max) ? max + 1 : 1;
};

// Fiskalni broj — sekvencijalan samo za F1 račune (F2 ima NULL pa ga max ignorira).
const nextInvoiceFiskalNo = async (InvoiceModel, year, billingDeviceUuid, transaction) => {
    const max = await InvoiceModel.max("invoice_fiskal_no", {
        where: { invoice_year: year, invoice_billing_device_uuid: billingDeviceUuid },
        transaction,
    });
    return Number.isFinite(max) ? max + 1 : 1;
};

const loadFiscalContext = async () => {
    try {
        const coreConfig = await getCoreServiceConfigData();
        const backofficeUrl = coreConfig?.services?.backoffice?.url;
        if (!backofficeUrl) return {};

        const [companyResp, bpResp, bdResp, csResp] = await Promise.all([
            axios.get(`${backofficeUrl}/company`, { timeout: 5000, validateStatus: () => true }),
            axios.get(`${backofficeUrl}/business_premises`, { timeout: 5000, validateStatus: () => true }),
            axios.get(`${backofficeUrl}/billing_devices`, { timeout: 5000, validateStatus: () => true }),
            axios.get(`${backofficeUrl}/channel_settings/web`, { timeout: 5000, validateStatus: () => true }),
        ]);

        const company = companyResp.data?.data?.company || null;
        const bps = bpResp.data?.data?.business_premises || [];
        const bds = bdResp.data?.data?.billing_devices || [];

        // Postavke kanala (Administracija → Web prodaja) su mjerodavne ako su
        // postavljene. Tek ako nisu, vrijedi staro pravilo: JEDINI aktivni premise
        // tipa Web prodaja (WEB_OFFICE) + njegov JEDINI aktivni uređaj.
        const cs = csResp.data?.data?.channel_settings || null;
        if (cs && cs.is_active && cs.business_premise_uuid && cs.billing_device_uuid) {
            const bp = bps.find((x) => x.uuid === cs.business_premise_uuid);
            const bd = bds.find((x) => x.uuid === cs.billing_device_uuid);
            if (bp && bd) {
                return { company, businessPremise: bp, billingDevice: bd, channelSettings: cs };
            }
            console.log(
                "finalizeWebSale: postavke kanala pokazuju na nepostojeće prodajno mjesto ili uređaj — koristim zatečeno pravilo"
            );
        }

        const webBp = bps.find((bp) => bp.type === "WEB_OFFICE" && bp.is_active);
        if (!webBp) {
            throw new Error("Nema aktivnog prodajnog mjesta tipa Web prodaja. Dodajte ga u Backoffice → Prodajna mjesta.");
        }
        const webBd = bds.find((bd) => bd.business_premise_uuid === webBp.uuid && bd.is_active);
        if (!webBd) {
            throw new Error(`Prodajno mjesto "${webBp.name}" nema aktivan naplatni uređaj. Dodajte ga u Backoffice → Naplatni uređaji.`);
        }

        return { company, businessPremise: webBp, billingDevice: webBd };
    } catch (err) {
        console.log("loadFiscalContext error:", err?.message || err);
        return {};
    }
};

// Izdavanje web prodaje ide jedno po jedno, i između poslužitelja. Callback
// kartičarske kuće i povratak kupca stižu gotovo istovremeno i load balancer ih
// zna poslati na različite VM-ove: bez zajedničke brave oba prođu provjeru "je
// li već izdano" i kupac za jednu uplatu dobije dva računa i dvostruke karte.
//
// Brava je vezana uz transakciju (ne uz vezu) jer produkcijska baza stoji iza
// poolera. Red u procesu stoji ispred nje da istovremene kupnje ne zauzmu cijeli
// pool veza dok čekaju — na bravu uvijek čeka najviše jedna veza po procesu.
let redIzdavanja = Promise.resolve();
const izdajRedom = (sequelize, posao) => {
    const rezultat = redIzdavanja.then(() => sequelize.transaction(async (t) => {
        // Ostane li poslužitelj s bravom bez veze, baza je sama otpusti.
        await sequelize.query("SET LOCAL idle_in_transaction_session_timeout = '15s'", { transaction: t });
        await sequelize.query("SELECT pg_advisory_xact_lock(hashtext('web_sale_finalize'))", { transaction: t });
        return posao(t);
    }));
    redIzdavanja = rezultat.catch(() => {});
    return rezultat;
};

// Već izdana prodaja za te narudžbe, ili null.
const vecIzdano = async ({ TicketsModel, InvoiceModel }, orderUuids, transaction) => {
    if (!orderUuids.length) return null;
    const existingTicket = await TicketsModel.findOne({
        where: { order_uuid: { [Op.in]: orderUuids } },
        transaction,
    });
    if (!existingTicket) return null;
    const existingInvoice = await InvoiceModel.findOne({
        where: { order_uuid: { [Op.like]: `%${orderUuids[0]}%` } },
        order: [["id", "ASC"]],
        transaction,
    });
    return { invoice_uuid: existingInvoice?.invoice_uuid || null };
};

const finalizeWebSaleController = async (req, res) => {
    const models = req.app.locals.models;
    const { TicketsModel, InvoiceModel, InvoiceItemsModel, InvoiceItemDetailsModel } = models;
    try {
        const body = req.body || {};
        const {
            payment_reference,
            buyer = {},
            orders = [],
            language = "hr",
            monri_meta = {},
        } = body;

        if (!payment_reference || !orders.length) {
            return res.status(400).json({ status: 400, data: { message: "payment_reference and orders required" } });
        }

        // Idempotencija: povratak preglednika i webhook mogu stići oba, a kupac
        // zna i osvježiti stranicu — bez ove provjere svaki poziv izda novi
        // račun i nove karte za istu uplatu.
        const orderUuids = orders.map((o) => o.order_uuid).filter(Boolean);
        const odgovoriVecIzdano = (izdano) => {
            console.log("finalize_web_sale: već obrađeno za", payment_reference,
                "→ račun", izdano.invoice_uuid);
            return res.json({
                status: 200,
                data: {
                    invoice_uuid: izdano.invoice_uuid,
                    order_uuids: orderUuids,
                    already_finalized: true,
                },
            });
        };
        const ranijeIzdano = await vecIzdano({ TicketsModel, InvoiceModel }, orderUuids);
        if (ranijeIzdano) return odgovoriVecIzdano(ranijeIzdano);

        const fiscal = await loadFiscalContext();
        const company = fiscal.company || {};
        const bp = fiscal.businessPremise || {};
        const bd = fiscal.billingDevice || {};
        const cs = fiscal.channelSettings || {};
        // Jezik bira kupac na webu — ne uzima se iz postavki kanala.
        const invoiceLanguage = language || "hr";

        const invoice_uuid = crypto.randomUUID();
        const invoiceDate = new Date();
        let total_amount = 0;
        let total_vat_base = 0;
        let total_vat = 0;
        let total_harbor_tax = 0;

        const invoiceItemsToAdd = [];
        const invoiceItemDetailsToAdd = [];
        const ticketsToAdd = [];
        const orderLinks = [];

        // Pomaknuti polasci: karta i stavka računa nose stvarno vrijeme, i kad je
        // polazak pomaknut između narudžbe i uplate.
        const pomaknute = await pomaknuteRute(orders.map((o) => o.route_uuid));

        for (const order of orders) {
            const pomak = poljaPomaka(pomaknute.get(order.route_uuid));
            const items = Array.isArray(order.items) ? order.items : [];
            if (!items.length) continue;

            const itemUuid = crypto.randomUUID();
            const itemAmount = items.reduce((s, i) => s + Number(i.subtotal || 0), 0);
            const { port: itemHarborFee, base: itemVatBase, vat: itemVat } = splitAmount(itemAmount);

            total_amount += itemAmount;
            total_vat_base += itemVatBase;
            total_vat += itemVat;
            total_harbor_tax += itemHarborFee;

            invoiceItemsToAdd.push({
                item_uuid: itemUuid,
                invoice_uuid,
                route_uuid: order.route_uuid,
                line_code: order.line_code || "",
                line_name: order.line_name || "",
                departure: pomak.departure || `${order.departure_date || ""} ${order.departure_time || ""}`.trim(),
                departure_harbor_id: order.departure_harbor_code || "",
                departure_harbor_name: order.departure_harbor_name || "",
                // Ovdje je prije stajalo vrijeme POLASKA, pa je stavka racuna
                // tvrdila da brod stize u trenutku kad krece.
                arrival: pomak.arrival || order.arrival_planned || "",
                arrival_harbor_id: order.arrival_harbor_code || "",
                arrival_harbor_name: order.arrival_harbor_name || "",
                item_amount: itemAmount,
                item_vat_base: itemVatBase,
                item_vat: itemVat,
                item_harbor_fee: itemHarborFee,
            });

            // Dodatne karte (dojenče) vežu se uz karte roditelja iste narudžbe:
            // prvih max_qty uz prvu kartu roditelja, sljedeće uz drugu… (kao
            // desk i portal POS). Veza se upisuje kad su sve karte složene.
            const kartePoVrsti = new Map();
            const dodatneKarte = [];
            for (const it of items) {
                const qty = Number(it.qty || 0);
                const unit = Number(it.unit_price || 0);
                const subtotal = Number(it.subtotal || qty * unit);
                const { port: detailHarbor, base: detailVatBase, vat: detailVat } = splitAmount(subtotal);

                invoiceItemDetailsToAdd.push({
                    item_details_uuid: crypto.randomUUID(),
                    item_uuid: itemUuid,
                    ticket_type_name: it.ticket_type_name || "",
                    ticket_type_uuid: it.ticket_type_uuid || "",
                    quantity: qty,
                    single_price: unit,
                    item_amount: subtotal,
                    item_vat_base: detailVatBase,
                    item_vat: detailVat,
                    item_harbor_fee: detailHarbor,
                });

                const departurePlanned = `${order.departure_date || ""} ${order.departure_time || ""}`.trim();
                for (let i = 0; i < qty; i++) {
                    const ticket_uuid = crypto.randomUUID();
                    // Tri znaka koja razlikuju original od kopije; idu i u QR.
                    const ticket_code_suffix = suffixOriginala(ticket_uuid);
                    ticketsToAdd.push({
                        ticket_uuid,
                        ticket_code_suffix,
                        // Veza na račun — po njemu se čita kanal prodaje i
                        // sredstvo plaćanja u pregledu karata.
                        invoice_uuid,
                        ticket_code: await jedinstvenBroj(TicketsModel),
                        order_uuid: order.order_uuid,
                        order_number: `WS-${payment_reference.slice(0, 8)}`,
                        ticket_group_uuid: it.ticket_type_uuid,
                        ticket_type_uuid: it.ticket_type_uuid,
                        ticket_type_name: it.ticket_type_name,
                        single_price: unit,
                        is_active: true,
                        is_canceled: false,
                        route_uuid: order.route_uuid,
                        departure_planed: departurePlanned,
                        departure: departurePlanned,
                        line_code: order.line_code || null,
                        line_name: order.line_name || null,
                        departure_harbor_id: order.departure_harbor_code,
                        departure_harbor_name: order.departure_harbor_name,
                        // Vrijeme dolaska s plovidbenog reda; bez njega je karta imala
                        // prazan dolazak (ili, s ranijim fallbackom, vrijeme polaska).
                        arrival_planed: order.arrival_planned || null,
                        arrival: order.arrival_planned || null,
                        ...pomak,
                        arrival_harbor_id: order.arrival_harbor_code,
                        arrival_harbor_name: order.arrival_harbor_name,
                        deactivate: false,
                        status: "created",
                        ticket_qr: qrSaSuffixom(ticket_uuid, ticket_code_suffix),
                        passanger_email: buyer.summary_buyer_email || null,
                        passanger_name: buyer.summary_buyer_name || null,
                        // Otočna karta: blok povlastice putuje s itemom kroz
                        // orders → finalize, ispisuje se na karti za vizualnu
                        // provjeru pri ukrcaju i nosi sve za dojavu SEOP-u.
                        ...poljaPovlastice(it),
                        is_extra: it.is_extra === true,
                        extra_of_ticket_uuid: null,
                    });
                    const karta = ticketsToAdd[ticketsToAdd.length - 1];
                    if (it.is_extra === true) {
                        dodatneKarte.push({ karta, roditelj: it.extra_parent_type, max: Math.max(1, Number(it.extra_max_qty) || 1) });
                    } else {
                        if (!kartePoVrsti.has(it.ticket_type_uuid)) kartePoVrsti.set(it.ticket_type_uuid, []);
                        kartePoVrsti.get(it.ticket_type_uuid).push(karta);
                    }
                }
            }
            const brojac = new Map();
            for (const d of dodatneKarte) {
                const roditelji = kartePoVrsti.get(d.roditelj) || [];
                const kljuc = `${d.roditelj}|${d.karta.ticket_type_uuid}`;
                const k = brojac.get(kljuc) || 0;
                brojac.set(kljuc, k + 1);
                d.karta.extra_of_ticket_uuid = (roditelji[Math.floor(k / d.max)] || roditelji[0])?.ticket_uuid || null;
            }

            orderLinks.push(order.order_uuid);
        }

        if (!ticketsToAdd.length) {
            return res.status(400).json({ status: 400, data: { message: "no tickets to create" } });
        }

        total_amount = +total_amount.toFixed(2);
        total_vat_base = +total_vat_base.toFixed(2);
        total_vat = +total_vat.toFixed(2);
        total_harbor_tax = +total_harbor_tax.toFixed(2);

        const invoice_year = invoiceDate.getFullYear();
        // F2 (e-račun, YesCor) samo za račun na tvrtku (R1, kupac dao OIB) i samo
        // ako je na web kanalu dopušten (prekidač u postavkama kanala). Sve ostalo
        // — građani, ali i R1 kad F2 nije dopušten — ide kao F1 s fiskalnim brojem.
        const fiskalRequired = Boolean(buyer.summary_buyer_company_vat_id) && cs.fiskal_required === true;
        const naplata = await poljaNaplate({ payment_method_uuid: cs.payment_method_uuid, fiscal_mark: "K", invoice_date: invoiceDate });

        let invoice_no = null;
        let invoice_fiskal_no = null;
        let invoice_code = null;
        // Provjera, brojevi računa i upis idu pod istom bravom i u istoj
        // transakciji: ili se izda sve, ili ništa.
        const uMeduvremenuIzdano = await izdajRedom(InvoiceModel.sequelize, async (t) => {
            const izdano = await vecIzdano({ TicketsModel, InvoiceModel }, orderUuids, t);
            if (izdano) return izdano;

            invoice_no = await nextInvoiceNo(InvoiceModel, invoice_year, bd.uuid, t);
            invoice_fiskal_no = fiskalRequired
                ? null
                : await nextInvoiceFiskalNo(InvoiceModel, invoice_year, bd.uuid, t);
            // F2 nema NO/PP/NU nego vlastiti 8-znakovni kod, kao na blagajni,
            // mobilnoj i partnerskim racunima — izvan F1 numeracije.
            invoice_code = fiskalRequired
                ? randomInvoiceCodeF2()
                : (invoice_fiskal_no && bp.fiskal_mark && bd.fiscal_mark
                    ? `${invoice_fiskal_no}/${bp.fiskal_mark}/${bd.fiscal_mark}`
                    : null);

            await InvoiceModel.create({
                invoice_uuid,
                invoice_no,
                invoice_fiskal_no,
                invoice_code,
                invoice_year,
                invoice_date: invoiceDate,
                invoice_is_pay: true,
                // Web se placa karticom (Monri) prije izdavanja racuna.
                ...naplata,
                invoice_payment_data: monri_meta,
                invoice_payment_method_uuid: cs.payment_method_uuid || null,
                invoice_payment_method_name: cs.payment_method_name || "Monri",
                // Company (issuer) snapshot
                company_name: company.name || null,
                company_address: company.address || null,
                company_postal_code: company.postal_code || null,
                company_town: company.town || null,
                company_id: company.legal_id || null,
                company_vatid: company.vat_id || null,
                // Business premise + billing device (no JIR/ZKI yet — fiscalization TODO)
                invoice_business_premise_uuid: bp.uuid || null,
                invoice_business_premise_name: bp.name || null,
                invoice_business_premise_fiscal_mark: bp.fiskal_mark || null,
                invoice_billing_device_uuid: bd.uuid || null,
                invoice_billing_device_fiscal_mark: bd.fiscal_mark || null,
                invoice_operator_name: "WEB PRODAJA",
                // Buyer
                buyer_name: buyer.summary_buyer_name || null,
                buyer_email: buyer.summary_buyer_email || null,
                buyer_tel: buyer.summary_buyer_phone || null,
                buyer_company_name: buyer.summary_buyer_company_name || null,
                buyer_address: buyer.summary_buyer_company_address || null,
                buyer_oib: buyer.summary_buyer_company_vat_id || null,
                buyer_postal_code: buyer.summary_buyer_company_postal_code || null,
                buyer_town: buyer.summary_buyer_company_town || null,
                buyer_country: buyer.summary_buyer_company_country || null,
                // Totals
                invoice_amount: total_amount,
                invoice_vat_base: total_vat_base,
                invoice_vat: total_vat,
                invoice_harbor_tax: total_harbor_tax,
                order_uuid: orderLinks.join(","),
                language: invoiceLanguage,
                invoice_status: "paid",
                invoice_canceled: false,
                // F2 fiscalization: required when buyer submitted R1 (OIB present)
                fiskal_required: fiskalRequired,
            }, { transaction: t });
            await InvoiceItemsModel.bulkCreate(invoiceItemsToAdd, { transaction: t });
            await InvoiceItemDetailsModel.bulkCreate(invoiceItemDetailsToAdd, { transaction: t });
            await TicketsModel.bulkCreate(ticketsToAdd, { transaction: t });
            return null;
        });
        if (uMeduvremenuIzdano) return odgovoriVecIzdano(uMeduvremenuIzdano);

        // Write-through kupca u centralni adresar — samo ako kupac ima OIB.
        // Fire-and-forget: NE blokira odgovor ni ruši prodaju.
        upsertKupcaUAdresar({
            buyer_oib: buyer.summary_buyer_company_vat_id || null,
            buyer_name: buyer.summary_buyer_name || null,
            buyer_company_name: buyer.summary_buyer_company_name || null,
            buyer_address: buyer.summary_buyer_company_address || null,
            buyer_town: buyer.summary_buyer_company_town || null,
            buyer_postal_code: buyer.summary_buyer_company_postal_code || null,
            buyer_country: buyer.summary_buyer_company_country || null,
            buyer_email: buyer.summary_buyer_email || null,
            buyer_tel: buyer.summary_buyer_phone || null,
        }).catch(() => {});

        // F2 fiskalizacija preko YesCor — račun na tvrtku uz dopušten F2 na kanalu.
        if (fiskalRequired) {
            try {
                const { sendInvoiceToYescor } = require("../integrations/sendInvoiceToYescor");
                const result = await sendInvoiceToYescor({
                    // Modeli trebaju za PDF privitak (racun kupcu uz e-racun).
                    models: req.app.locals.models,
                    invoice: {
                        invoice_uuid,
                        invoice_no,
                        invoice_fiskal_no,
                        invoice_year,
                        invoice_date: invoiceDate,
                        invoice_code,
                        invoice_vat_base: total_vat_base,
                        invoice_vat: total_vat,
                        invoice_harbor_tax: total_harbor_tax,
                        invoice_amount: total_amount,
                    },
                    items: invoiceItemsToAdd,
                    company,
                    operator: { mark: "WEB", oib: company.legal_id || company.vat_id || "" },
                    buyer: {
                        buyer_name: buyer.summary_buyer_name,
                        buyer_oib: buyer.summary_buyer_company_vat_id,
                        buyer_company_name: buyer.summary_buyer_company_name,
                        buyer_address: buyer.summary_buyer_company_address,
                        buyer_postal_code: buyer.summary_buyer_company_postal_code,
                        buyer_town: buyer.summary_buyer_company_town,
                        buyer_country: buyer.summary_buyer_company_country || "HR",
                    },
                    paymentMeans: "48", // web = card (Monri)
                });
                const data = result.response?.data;
                const yescorDocId = typeof data === "string" ? data : data?.data;
                const ok = result.response?.status >= 200 && result.response?.status < 300;
                if (!ok) {
                    zabiljeziF2Gresku({ izvor: "web", invoice_uuid, http_status: result.response?.status, odgovor: data });
                }
                await InvoiceModel.update(
                    {
                        yescor_document_id: yescorDocId || null,
                        yescor_status: ok ? "submitted" : "failed",
                        yescor_last_sync_at: new Date(),
                        yescor_raw_response: data || null,
                    },
                    { where: { invoice_uuid } }
                );
                console.log("web-sale YesCor submit:", result.response?.status, yescorDocId || data?.error?.message);
            } catch (yescorErr) {
                console.log("web-sale YesCor submit failed:", yescorErr?.message || yescorErr);
                zabiljeziF2Gresku({ izvor: "web", invoice_uuid, greska: yescorErr });
                try {
                    await InvoiceModel.update(
                        { yescor_status: "failed", yescor_error_message: yescorErr?.message, yescor_last_sync_at: new Date() },
                        { where: { invoice_uuid } }
                    );
                } catch (_) { /* ignore */ }
            }
        }

        // Reserve capacity — one row per ticket row. Payment already succeeded so
        // overbooking is logged (not thrown); capacity should be reserved earlier.
        const reserveItems = ticketsToAdd
            .filter((t) => t.route_uuid && t.ticket_type_uuid)
            .map((t) => ({ route_uuid: t.route_uuid, ticket_type_uuid: t.ticket_type_uuid, qty: 1 }));
        if (reserveItems.length) {
            try {
                await reserveBookings(reserveItems);
            } catch (err) {
                console.log("web-sale finalize booking reserve failed:", err?.message || err);
            }
        }

        // SEOP dojava prodaje — web otočne karte. Best-effort, u pozadini: NE
        // blokira odgovor ni ruši prodaju. Šalju se samo karte označene za SEOP
        // (`seop_dojava=true`); gard (seopLifecycle) preskoči već dojavljene. Web
        // karte se ne validiraju pri prodaji, pa cvikanje ide kasnije na vratima.
        try {
            const datIzd = invoiceDate || new Date().toISOString();
            for (const t of ticketsToAdd) {
                if (t.seop_dojava === true) {
                    dispatchProdaja(TicketsModel, t, { datIzd, oznPristupTocke: "" })
                        // Storno je mogao stići dok je dojava trajala.
                        .then(() => dojaviOtkaz(TicketsModel, [t.ticket_uuid]))
                        .catch(() => {});
                }
            }
        } catch (e) {
            console.log("[seop] web-sale prodaja hook nije pokrenut:", e?.message || e);
        }

        // Fire-and-forget email with both PDFs attached. Email failures must not
        // fail the webhook — log and continue.
        (async () => {
            try {
                const [invoicePdf, ticketsPdf] = await Promise.all([
                    buildInvoicePdfBuffer({ models, invoice_uuid }),
                    buildTicketsPdfBuffer({ TicketsModel, order_uuids: orderLinks, channel: 'WEB' }),
                ]);
                await sendWebSaleEmail({
                    to: buyer.summary_buyer_email,
                    lang: invoiceLanguage === "en" ? "en" : "hr",
                    buyerName: buyer.summary_buyer_name,
                    invoicePdf,
                    ticketsPdf,
                });
            } catch (mailErr) {
                console.log("web-sale email failed:", mailErr?.message || mailErr);
            }
        })();

        // Nove karte na polasku vidi i drugi uredaj koji ga validira: bez ovoga
        // bi ih ondje nedostajalo dok se popis ne osvjezi rucno, pa bi putnika
        // s valjanom kartom odbio kao nepoznatog.
        try {
            await podigniSignal({
                SyncSignalsModel: req.app.locals.models.SyncSignalsModel,
                kind: "tickets",
                event: `web prodaja ${invoice_uuid}`,
            });
        } catch (e) {
            console.log("signal za prodaju nije zapisan:", e?.message || e);
        }

        res.status(200).json({
            status: 200,
            data: {
                invoice_uuid,
                total_amount,
                tickets_count: ticketsToAdd.length,
                order_uuids: orderLinks,
            },
        });
    } catch (error) {
        console.log("finalizeWebSaleController error:", error);
        res.status(500).json({ status: 500, data: { message: error.message } });
    }
};

module.exports = { finalizeWebSaleController };
