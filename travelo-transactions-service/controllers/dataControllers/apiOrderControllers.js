const { qrPayload } = require("../../helpers/ticketQr");
const crypto = require("crypto");
const axios = require("axios");
const { Op } = require("sequelize");
const { getCoreServiceConfigData } = require("../configSyncController");
const { reserveBookings, releaseBookings } = require("../../helpers/bookingClient");
// API partner moze narucivati po nasoj cijeni bez PDV-a; karta nosi prodajnu.
const { izCijeneBezPdv } = require("../../helpers/provizija");
const { saljeBezPdva } = require("../../helpers/partneri");

// Broj karte kao u ostalim kanalima: 12 znakova, provjereno da nije zauzet.
const { jedinstvenBroj } = require("../../helpers/ticketCode");
const { rokDrzanja, stavkeZaBooking, otkaziNepotvrdenu } = require("../../helpers/apiOrderHold");

// Nepotvrdena narudzba kojoj je isteklo drzanje mjesta (otkazana ili upravo
// na isteku) — potvrda tada vise nije moguca.
const istekla = (order) => order.seats_reserved && !order.confirmed_at
    && (order.status === "CANCELED" || (order.hold_expires_at && new Date(order.hold_expires_at) <= new Date()));

const fetchRoute = async (route_uuid) => {
    const coreConfig = await getCoreServiceConfigData();
    const url = coreConfig.services.boat.url + "/routes/" + route_uuid;
    const response = await axios.get(url);
    if (response?.data?.status !== 200) return null;
    return response.data.data.route;
};

const fetchRoutesByDeparture = async (departure_uuid) => {
    const coreConfig = await getCoreServiceConfigData();
    const url = coreConfig.services.boat.url + "/departures/" + departure_uuid + "/routes";
    const response = await axios.get(url);
    if (response?.data?.status !== 200) return [];
    return response.data.data.routes || [];
};

const apiCreateOrderController = async (req, res) => {
    const { ApiOrdersModel } = req.app.locals.models;
    try {
        const { partner_uuid, api_user_uuid, order_number, order_items, total_amount } = req.body || {};
        if (!partner_uuid || !order_number || !Array.isArray(order_items) || !order_items.length) {
            return res.status(400).json({ status: 400, data: { msg: "partner_uuid, order_number, order_items required" } });
        }

        for (const tripUuid of [...new Set(order_items.map((i) => i.trip_uuid))]) {
            if (!tripUuid || !(await fetchRoute(tripUuid))) {
                return res.status(404).json({ status: 404, data: { msg: "trip not found: " + tripUuid } });
            }
        }

        const order_uuid = crypto.randomUUID().replace(/-/g, "");
        const draft = { order_uuid, order_items: JSON.stringify(order_items) };

        // Mjesta se zauzimaju vec ovdje i drze do potvrde (najdulje
        // HOLD_MINUTES); nema li ih dovoljno, narudzba se ne stvara (409).
        const reserveItems = stavkeZaBooking(draft);
        if (!reserveItems.length) {
            return res.status(400).json({ status: 400, data: { msg: "order_items quantity required" } });
        }
        try {
            await reserveBookings(reserveItems);
        } catch (err) {
            if (err.bookingRejection) {
                return res.status(409).json({ status: 409, data: { msg: err.message } });
            }
            throw err;
        }

        const hold_expires_at = rokDrzanja();
        try {
            await ApiOrdersModel.create({
                ...draft,
                partner_uuid,
                api_user_uuid: api_user_uuid || null,
                order_number,
                total_amount: Number(total_amount || 0),
                status: "DRAFT",
                seats_reserved: true,
                hold_expires_at,
            });
        } catch (err) {
            await releaseBookings(reserveItems);
            throw err;
        }

        return res.status(200).json({
            status: 200,
            data: { order_uuid, expires_at: hold_expires_at },
        });
    } catch (error) {
        console.log("apiCreateOrderController error:", error?.message || error);
        return res.status(500).json({ status: 500, data: { msg: "Internal error" } });
    }
};

const apiGetOrderController = async (req, res) => {
    const { ApiOrdersModel } = req.app.locals.models;
    try {
        const { order_uuid } = req.body || {};
        if (!order_uuid) return res.status(400).json({ status: 400, data: { msg: "order_uuid required" } });
        const order = await ApiOrdersModel.findOne({ where: { order_uuid } });
        if (!order) return res.status(404).json({ status: 404, data: { msg: "Order not found" } });
        return res.status(200).json({
            status: 200,
            data: {
                order_uuid: order.order_uuid,
                partner_uuid: order.partner_uuid,
                order_number: order.order_number,
                total_amount: Number(order.total_amount),
                status: order.status,
            },
        });
    } catch (error) {
        console.log("apiGetOrderController error:", error?.message || error);
        return res.status(500).json({ status: 500, data: { msg: "Internal error" } });
    }
};

const apiConfirmOrderController = async (req, res) => {
    const { ApiOrdersModel, TicketsModel } = req.app.locals.models;
    try {
        const { partner_uuid, order_uuid, tid } = req.body || {};
        if (!order_uuid) return res.status(400).json({ status: 400, data: { msg: "order_uuid required" } });

        const order = await ApiOrdersModel.findOne({ where: { order_uuid } });
        if (!order) return res.status(404).json({ status: 404, data: { msg: "Order not found" } });
        if (partner_uuid && order.partner_uuid !== partner_uuid) {
            return res.status(404).json({ status: 404, data: { msg: "Order not found" } });
        }
        if (istekla(order)) {
            if (order.status === "DRAFT") await otkaziNepotvrdenu(ApiOrdersModel, order);
            return res.status(400).json({ status: 400, data: { msg: "Order expired" } });
        }
        if (order.status !== "DRAFT") {
            return res.status(400).json({ status: 400, data: { msg: "Order not in DRAFT state" } });
        }

        let items;
        try {
            items = JSON.parse(order.order_items);
        } catch (_) {
            return res.status(500).json({ status: 500, data: { msg: "Corrupt order_items" } });
        }

        const routeCache = new Map();
        for (const item of items) {
            if (!routeCache.has(item.trip_uuid)) {
                const r = await fetchRoute(item.trip_uuid);
                if (!r) return res.status(404).json({ status: 404, data: { msg: "trip not found: " + item.trip_uuid } });
                routeCache.set(item.trip_uuid, r);
            }
        }

        // Ako partneru saljemo cijene bez PDV-a, narucio je po njima, pa se
        // primljeni iznos vraca na prodajnu cijenu — po njoj se obracunava
        // provizija i izdaje racun. Partneru koji dobiva cijene s PDV-om iznos
        // se ne dira.
        const bezPdva = await saljeBezPdva(order.partner_uuid);

        const ticketsToCreate = [];
        const responseTickets = [];
        for (const item of items) {
            const route = routeCache.get(item.trip_uuid);
            const qty = parseInt(item.quantity, 10) || 0;
            for (let i = 0; i < qty; i++) {
                const ticket_uuid = crypto.randomUUID().replace(/-/g, "");
                const ticket_code = await jedinstvenBroj(TicketsModel);
                const ticketRow = {
                    ticket_uuid,
                    ticket_code,
                    order_uuid,
                    order_number: order.order_number,
                    ticket_group_uuid: item.ticket_type_uuid,
                    ticket_type_uuid: item.ticket_type_uuid,
                    ticket_type_name: item.ticket_type_name,
                    single_price: bezPdva
                        ? izCijeneBezPdv(item.single_item_price)
                        : item.single_item_price,
                    is_active: true,
                    is_canceled: false,
                    route_uuid: item.trip_uuid,
                    departure_planed: route.actual_departure,
                    departure: route.actual_departure,
                    line_code: route.line_code,
                    line_name: route.line_name,
                    departure_harbor_id: route.departure_harbor_id,
                    departure_harbor_name: route.departure_harbor_name,
                    arrival_planed: route.actual_arrival,
                    arrival: route.actual_arrival,
                    arrival_harbor_id: route.arrival_harbor_id,
                    arrival_harbor_name: route.arrival_harbor_name,
                    deactivate: false,
                    status: "created",
                    ticket_qr: ticket_uuid,
                    partner_uuid: order.partner_uuid,
                    // Kod API prodaje prodavatelj nije osoba nego partnerov
                    // terminal, pa se biljezi njegov TID — obracun provizije
                    // razraduje promet po prodavatelju i inace bi API prodaja
                    // stajala pod crticom.
                    sold_by_username: tid || null,
                    partner_invoice_uuid: null,
                };
                ticketsToCreate.push(ticketRow);
                responseTickets.push({
                    ticket_uuid,
                    ticket_code,
                    order_uuid,
                    order_number: order.order_number,
                    ticket_type_name: item.ticket_type_name,
                    ticket_type_uuid: item.ticket_type_uuid,
                    ticket_single_price: Number(item.single_item_price),
                    ticket_is_active: true,
                    ticket_is_canceled: false,
                    ticket_departure_planed: route.actual_departure,
                    ticket_departure: route.actual_departure,
                    line_code: route.line_code,
                    line_name: route.line_name,
                    ticket_departure_harbor_id: route.departure_harbor_id,
                    ticket_departure_harbor_name: route.departure_harbor_name,
                    ticket_arrival_planed: route.actual_arrival,
                    ticket_arrival: route.actual_arrival,
                    ticket_arrival_harbor_id: route.arrival_harbor_id,
                    ticket_arrival_harbor_name: route.arrival_harbor_name,
                    // Sadrzaj QR koda — partner s njim moze sam ispisati kartu.
                    ticket_qr_code: qrPayload(ticketRow),
                });
            }
        }

        // Narudzba se preuzima uvjetnim prijelazom DRAFT -> CONFIRMED prije
        // izdavanja karata: istek drzanja i druga istovremena potvrda tada je
        // vise ne mogu dirati (inace bi dvostruka potvrda izdala karte dvaput).
        const uvjet = { order_uuid, status: "DRAFT" };
        if (order.seats_reserved) uvjet.hold_expires_at = { [Op.gt]: new Date() };
        const [preuzeta] = await ApiOrdersModel.update(
            { status: "CONFIRMED", confirmed_at: new Date() },
            { where: uvjet }
        );
        if (!preuzeta) {
            const sada = await ApiOrdersModel.findOne({ where: { order_uuid } });
            if (sada && istekla(sada)) {
                if (sada.status === "DRAFT") await otkaziNepotvrdenu(ApiOrdersModel, sada);
                return res.status(400).json({ status: 400, data: { msg: "Order expired" } });
            }
            return res.status(400).json({ status: 400, data: { msg: "Order not in DRAFT state" } });
        }
        const vratiUDraft = () => ApiOrdersModel.update(
            { status: "DRAFT", confirmed_at: null },
            { where: { order_uuid } }
        );

        // Mjesta su zauzeta vec pri /order. Samo starije narudzbe (bez
        // rezervacije) provjeravaju kapacitet tek ovdje.
        const reserveItems = stavkeZaBooking(order);
        if (!order.seats_reserved) {
            try {
                await reserveBookings(reserveItems);
            } catch (err) {
                await vratiUDraft();
                if (err.bookingRejection) {
                    return res.status(409).json({ status: 409, data: { msg: err.message } });
                }
                throw err;
            }
        }
        try {
            await TicketsModel.bulkCreate(ticketsToCreate);
        } catch (err) {
            // Karte nisu izdane: narudzba se vraca u DRAFT. Rezervirana i dalje
            // drzi mjesta do svog roka; starija ih je tek sad zauzela, pa ih vraca.
            await vratiUDraft();
            if (!order.seats_reserved) await releaseBookings(reserveItems);
            throw err;
        }

        return res.status(200).json({
            status: 200,
            data: { tickets: responseTickets },
        });
    } catch (error) {
        console.log("apiConfirmOrderController error:", error?.message || error);
        return res.status(500).json({ status: 500, data: { msg: "Internal error" } });
    }
};

const ticketResponseShape = (t) => ({
    ticket_uuid: t.ticket_uuid,
    ticket_code: t.ticket_code,
    order_uuid: t.order_uuid,
    order_number: t.order_number,
    ticket_type_name: t.ticket_type_name,
    ticket_type_uuid: t.ticket_type_uuid,
    ticket_single_price: Number(t.single_price),
    ticket_is_active: !!t.is_active,
    ticket_is_canceled: !!t.is_canceled,
    ticket_departure_planed: t.departure_planed,
    ticket_departure: t.departure,
    line_code: t.line_code,
    line_name: t.line_name,
    ticket_departure_harbor_id: t.departure_harbor_id,
    ticket_departure_harbor_name: t.departure_harbor_name,
    ticket_arrival_planed: t.arrival_planed,
    ticket_arrival: t.arrival,
    ticket_arrival_harbor_id: t.arrival_harbor_id,
    ticket_arrival_harbor_name: t.arrival_harbor_name,
    ticket_qr_code: qrPayload(t),
});

const apiCancelOrderController = async (req, res) => {
    const { ApiOrdersModel, TicketsModel } = req.app.locals.models;
    try {
        const { partner_uuid, order_uuid, tickets, trip } = req.body || {};
        if (!order_uuid) return res.status(400).json({ status: 400, data: { msg: "order_uuid required" } });

        const order = await ApiOrdersModel.findOne({ where: { order_uuid } });
        if (!order) return res.status(404).json({ status: 404, data: { msg: "Order not found" } });
        if (partner_uuid && order.partner_uuid !== partner_uuid) {
            return res.status(404).json({ status: 404, data: { msg: "Order not found" } });
        }

        // Nepotvrdena narudzba nema karata, ali drzi mjesta: otkazom ih odmah
        // vraca, bez cekanja na istek.
        if (order.status === "DRAFT" && order.seats_reserved
            && await otkaziNepotvrdenu(ApiOrdersModel, order)) {
            return res.status(200).json({
                status: 200,
                data: { msg: "order canceled", return_amount: 0, canceled_tickets: [] },
            });
        }

        const baseWhere = {
            order_uuid,
            is_active: true,
            is_canceled: false,
            status: { [Op.ne]: "CANCELED" },
        };
        if (Array.isArray(tickets) && tickets.length) {
            baseWhere.ticket_uuid = { [Op.in]: tickets.map((t) => t.ticket_uuid).filter(Boolean) };
        } else if (trip) {
            baseWhere.route_uuid = trip;
        }

        const toCancel = await TicketsModel.findAll({ where: baseWhere });
        if (!toCancel.length) {
            return res.status(400).json({ status: 400, data: { msg: "no tickets to cancel" } });
        }

        const releaseItems = toCancel.map((t) => ({
            route_uuid: t.route_uuid,
            ticket_type_uuid: t.ticket_type_uuid,
            qty: 1,
        }));
        try {
            await releaseBookings(releaseItems);
        } catch (err) {
            console.log("releaseBookings error:", err?.message || err);
        }

        const ticketUuids = toCancel.map((t) => t.ticket_uuid);
        await TicketsModel.update(
            {
                is_active: false,
                is_canceled: true,
                status: "CANCELED",
                deactivate: true,
                deactivate_data: new Date(),
            },
            { where: { ticket_uuid: { [Op.in]: ticketUuids } } }
        );

        const refreshed = await TicketsModel.findAll({ where: { ticket_uuid: { [Op.in]: ticketUuids } } });
        const refundAmount = refreshed.reduce((sum, t) => sum + Number(t.single_price || 0), 0);

        const remainingActive = await TicketsModel.count({
            where: { order_uuid, is_active: true, is_canceled: false },
        });
        if (remainingActive === 0) {
            await ApiOrdersModel.update(
                { status: "CANCELED", canceled_at: new Date() },
                { where: { order_uuid } }
            );
        }

        return res.status(200).json({
            status: 200,
            data: {
                msg: "tickets canceled",
                return_amount: Number(refundAmount.toFixed(2)),
                canceled_tickets: refreshed.map(ticketResponseShape),
            },
        });
    } catch (error) {
        console.log("apiCancelOrderController error:", error?.message || error);
        return res.status(500).json({ status: 500, data: { msg: "Internal error" } });
    }
};

const apiTripDetailsController = async (req, res) => {
    try {
        const { trip_uuid } = req.body || {};
        if (!trip_uuid) return res.status(400).json({ status: 400, data: { msg: "trip_uuid required" } });

        const route = await fetchRoute(trip_uuid);
        if (!route) return res.status(404).json({ status: 404, data: { msg: "trip not found" } });

        const stops = route.departure_uuid ? await fetchRoutesByDeparture(route.departure_uuid) : [route];
        const sorted = [...stops].sort(
            (a, b) => parseInt(a.departure_harbor_order, 10) - parseInt(b.departure_harbor_order, 10)
        );
        const trip_details = sorted.map((r) => ({
            departure_harbor_id: r.departure_harbor_id,
            departure_harbor_name: r.departure_harbor_name,
            departure_planed: r.departure || r.actual_departure,
            departure: r.actual_departure || r.departure,
            arrival_harbor_id: r.arrival_harbor_id,
            arrival_harbor_name: r.arrival_harbor_name,
            arrival_planed: r.arrival || r.actual_arrival,
            arrival: r.actual_arrival || r.arrival,
            harbor_order: parseInt(r.departure_harbor_order, 10) || 0,
        }));

        return res.status(200).json({
            status: 200,
            data: { trip_details },
        });
    } catch (error) {
        console.log("apiTripDetailsController error:", error?.message || error);
        return res.status(500).json({ status: 500, data: { msg: "Internal error" } });
    }
};

// Podaci o narudzbi za partnerski API: zaglavlje, stavke kako ih je partner
// narucio i sve karte (i stornirane, s ticket_is_canceled). Narudzba u DRAFT
// stanju jos nema karata pa je popis prazan. Partner vidi samo svoju narudzbu.
const apiOrderDetailsController = async (req, res) => {
    const { ApiOrdersModel, TicketsModel } = req.app.locals.models;
    try {
        const { partner_uuid, order_uuid } = req.body || {};
        if (!order_uuid) return res.status(400).json({ status: 400, data: { msg: "order_uuid required" } });

        const order = await ApiOrdersModel.findOne({ where: { order_uuid } });
        if (!order || (partner_uuid && order.partner_uuid !== partner_uuid)) {
            return res.status(404).json({ status: 404, data: { msg: "Order not found" } });
        }

        let order_items = [];
        try { order_items = JSON.parse(order.order_items || "[]"); } catch (_) { order_items = []; }

        const tickets = order.status === "DRAFT"
            ? []
            : await TicketsModel.findAll({ where: { order_uuid }, order: [["id", "ASC"]] });

        return res.status(200).json({
            status: 200,
            data: {
                order_uuid: order.order_uuid,
                order_number: order.order_number,
                order_status: order.status,
                total_amount: Number(order.total_amount),
                created_at: order.createdAt,
                confirmed_at: order.confirmed_at,
                canceled_at: order.canceled_at,
                // Do kada nepotvrdena narudzba drzi mjesta (null kad ne drzi).
                expires_at: order.status === "DRAFT" && order.seats_reserved ? order.hold_expires_at : null,
                order_items,
                tickets: tickets.map(ticketResponseShape),
            },
        });
    } catch (error) {
        console.log("apiOrderDetailsController error:", error?.message || error);
        return res.status(500).json({ status: 500, data: { msg: "Internal error" } });
    }
};

// PDF karata narudzbe za partnerski API. Partner smije samo svoju narudzbu, i
// tek kad je potvrdena — prije toga karte ne postoje. Stornirane karte se ne
// crtaju; ako ih je stornirano sve, PDF-a nema (404).
//
// Predlozak bira postavka kanala API (portal → Predlosci karata), kao i za
// ostale kanale; bez postavke vrijedi zadani.
const apiTicketsPdfController = async (req, res) => {
    const { ApiOrdersModel, TicketsModel } = req.app.locals.models;
    try {
        const { partner_uuid, order_uuid } = req.body || {};
        if (!order_uuid) return res.status(400).json({ status: 400, data: { msg: "order_uuid required" } });

        const order = await ApiOrdersModel.findOne({ where: { order_uuid } });
        if (!order || (partner_uuid && order.partner_uuid !== partner_uuid)) {
            return res.status(404).json({ status: 404, data: { msg: "Order not found" } });
        }
        if (order.status === "DRAFT") {
            return res.status(400).json({ status: 400, data: { msg: "Order not confirmed" } });
        }

        // Kasni require: ticketPdfController vuce puppeteer, koji ostatku ovog
        // modula ne treba.
        const { buildTicketsPdfBuffer } = require("./ticketPdfController");
        const buffer = await buildTicketsPdfBuffer({ TicketsModel, order_uuid, channel: "API" });
        if (!buffer) return res.status(404).json({ status: 404, data: { msg: "No active tickets" } });

        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", `inline; filename="tickets-${order.order_number || order_uuid}.pdf"`);
        return res.end(buffer);
    } catch (error) {
        console.log("apiTicketsPdfController error:", error?.message || error);
        return res.status(500).json({ status: 500, data: { msg: "Internal error" } });
    }
};

module.exports = {
    apiOrderDetailsController,
    apiTicketsPdfController,
    apiCreateOrderController,
    apiGetOrderController,
    apiConfirmOrderController,
    apiCancelOrderController,
    apiTripDetailsController,
};
