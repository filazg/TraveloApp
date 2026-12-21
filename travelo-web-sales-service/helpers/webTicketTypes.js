const axios = require('axios');
const { getCoreServiceConfigData } = require('../controllers/configSyncController');

// Vrste karata iz boat servisa (drži se minutu):
//  - koje se ne prodaju na webu (tickets_types.web_sale = false, npr. Djelatna
//    karta) — cjenik u web prodaji je kopija bez te oznake;
//  - dodatne karte (tickets_types.extra_tickets, npr. Redovna → dojenče): ne
//    nude se samostalno, nego uz kartu roditelja, do max_qty po karti, 0 €.
//    Isto kao desk/mobile (basic_data ticket_type_extras) i portal POS.
const TTL_MS = 60 * 1000;
let cache = { at: 0, uuids: new Set(), extras: { byParent: new Map(), extraUuids: new Set() } };

const izracunajDodatne = (list) => {
    const poUuid = new Map(list.map((t) => [t.uuid, t]));
    const byParent = new Map();
    const extraUuids = new Set();
    for (const v of list) {
        if (v.is_active === false || !Array.isArray(v.extra_tickets)) continue;
        for (const d of v.extra_tickets) {
            const dodatna = poUuid.get(d.ticket_type_uuid);
            if (!dodatna || dodatna.is_active === false) continue;
            extraUuids.add(dodatna.uuid);
            if (!byParent.has(v.uuid)) byParent.set(v.uuid, []);
            byParent.get(v.uuid).push({
                ticket_type_uuid: dodatna.uuid,
                ticket_type_name: dodatna.name,
                seop_type: dodatna.seop_type || null,
                max_qty: Math.max(1, Number(d.max_qty) || 1),
            });
        }
    }
    return { byParent, extraUuids };
};

const osvjezi = async () => {
    if (Date.now() - cache.at < TTL_MS) return cache;
    try {
        const core = await getCoreServiceConfigData();
        const resp = await axios.get(`${core.services.boat.url}/tickets_types`, { timeout: 5000 });
        const list = resp.data?.data?.ticketTypes || [];
        cache = {
            at: Date.now(),
            uuids: new Set(list.filter((t) => t.web_sale === false).map((t) => t.uuid)),
            extras: izracunajDodatne(list),
        };
    } catch (err) {
        // Boat servis nedostupan: zadnji poznati popis vrijedi dalje, da web
        // prodaja ne stane i da se vrsta „samo za desk" ne pojavi samo zato
        // što boat servis kratko ne odgovara.
        console.log('webTicketTypes: boat servis nedostupan —', err?.message || err);
    }
    return cache;
};

const desktopOnlyTicketTypes = async () => (await osvjezi()).uuids;

// { byParent: Map(parent uuid → [{ ticket_type_uuid, ticket_type_name, seop_type, max_qty }]), extraUuids: Set }
const ticketTypeExtras = async () => (await osvjezi()).extras;

module.exports = { desktopOnlyTicketTypes, ticketTypeExtras };
