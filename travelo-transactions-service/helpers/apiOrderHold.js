const { Op } = require("sequelize");
const { releaseBookings } = require("./bookingClient");

// Partnerska narudzba drzi mjesta od /order do potvrde. Ako potvrda ne stigne
// na vrijeme, narudzba se otkazuje i mjesta se vracaju u slobodna.
const HOLD_MINUTES = Math.max(1, parseInt(process.env.API_ORDER_HOLD_MINUTES, 10) || 10);
const PROLAZ_MS = 60 * 1000;

const rokDrzanja = (od = new Date()) => new Date(od.getTime() + HOLD_MINUTES * 60 * 1000);

const stavkeZaBooking = (order) => {
    let items = [];
    try { items = JSON.parse(order.order_items || "[]"); } catch (_) { items = []; }
    return items
        .map((i) => ({ route_uuid: i.trip_uuid, ticket_type_uuid: i.ticket_type_uuid, qty: parseInt(i.quantity, 10) || 0 }))
        .filter((i) => i.route_uuid && i.ticket_type_uuid && i.qty > 0);
};

// Vraca mjesta narudzbe u booking. Biljezi se tek kad booking potvrdi, pa
// neuspjelo vracanje (booking nedostupan) pokupi iduci prolaz.
async function oslobodiMjesta(ApiOrdersModel, order) {
    const items = stavkeZaBooking(order);
    if (items.length) {
        const r = await releaseBookings(items);
        if (r?.status !== 200) return false;
    }
    await ApiOrdersModel.update(
        { seats_released_at: new Date() },
        { where: { order_uuid: order.order_uuid, seats_released_at: null } }
    );
    return true;
}

// Otkazuje nepotvrdenu narudzbu s rezervacijom i oslobada mjesta. Prijelaz
// DRAFT -> CANCELED je uvjetan, pa ga potvrda koja stigne u istom trenu ne
// moze preteci (i obrnuto): uspije samo jedna strana.
async function otkaziNepotvrdenu(ApiOrdersModel, order) {
    const [n] = await ApiOrdersModel.update(
        { status: "CANCELED", canceled_at: new Date() },
        { where: { order_uuid: order.order_uuid, status: "DRAFT", seats_reserved: true } }
    );
    if (!n) return false;
    await oslobodiMjesta(ApiOrdersModel, order);
    return true;
}

async function prolazIsteklih(models) {
    const { ApiOrdersModel } = models;
    const sad = new Date();
    const istekle = await ApiOrdersModel.findAll({
        where: { status: "DRAFT", seats_reserved: true, hold_expires_at: { [Op.lte]: sad } },
        limit: 200,
    });
    for (const o of istekle) {
        try {
            if (await otkaziNepotvrdenu(ApiOrdersModel, o)) {
                console.log(`[apiOrderHold] narudzba ${o.order_number} (${o.order_uuid}) nije potvrdena na vrijeme — otkazana, mjesta oslobodena`);
            }
        } catch (e) {
            console.log("[apiOrderHold] otkaz nije uspio:", o.order_uuid, e?.message || e);
        }
    }
    // Otkazane narudzbe cija mjesta jos nisu vracena (booking nije odgovorio).
    const nevracene = await ApiOrdersModel.findAll({
        where: { status: "CANCELED", seats_reserved: true, confirmed_at: null, seats_released_at: null },
        limit: 200,
    });
    for (const o of nevracene) {
        try { await oslobodiMjesta(ApiOrdersModel, o); } catch (e) {
            console.log("[apiOrderHold] vracanje mjesta nije uspjelo:", o.order_uuid, e?.message || e);
        }
    }
}

// Vrti se uvijek (i lokalno): lokalni dev i VM dijele bazu, a uvjetni prijelaz
// stanja jamci da se narudzba otkaze i mjesta vrate samo jednom.
function startApiOrderHoldScheduler(models) {
    let radi = false;
    const korak = async () => {
        if (radi) return;
        radi = true;
        try { await prolazIsteklih(models); } catch (e) {
            console.log("[apiOrderHold] prolaz nije uspio:", e?.message || e);
        } finally { radi = false; }
    };
    setInterval(korak, PROLAZ_MS);
    setTimeout(korak, 5000);
    console.log(`[apiOrderHold] nepotvrdene API narudzbe drze mjesta ${HOLD_MINUTES} min`);
}

module.exports = { HOLD_MINUTES, rokDrzanja, stavkeZaBooking, oslobodiMjesta, otkaziNepotvrdenu, startApiOrderHoldScheduler };
