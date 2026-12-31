const axios = require("axios");
const { getCoreServiceConfigData } = require("../controllers/configSyncController");
const { uMinute } = require("./voyageTime");

// Vremena ruta iz matičnog plovidbenog reda (boat servis).
//
// Karta nosi planirano vrijeme (`departure_planed`, plovidbeni red) i stvarno
// (`departure`). Prodajni kanali šalju samo jedno, pa bi karta prodana nakon
// pomaka polaska zapisala staro vrijeme kao stvarno. Zato se kod prodaje oba
// čitaju ovdje, po ruti.

// Map route_uuid -> { planirano, stvarno, dolazak_planirano, dolazak_stvarno, pomaknut }.
// Baca grešku kad servis nije dostupan.
const vremenaRuta = async (route_uuids) => {
    const uuids = [...new Set((route_uuids || []).filter(Boolean))];
    if (!uuids.length) return new Map();
    const core = await getCoreServiceConfigData();
    const url = core?.services?.boat?.url;
    if (!url) throw new Error("boat servis nije postavljen");
    const r = await axios.post(`${url}/routes/lookup`, { uuids }, { timeout: 5000 });
    const rute = r.data?.data?.routes || [];
    return new Map(rute.map((x) => {
        const planirano = uMinute(x.departure);
        const stvarno = uMinute(x.actual_departure);
        return [x.uuid, {
            planirano: x.departure,
            stvarno: x.actual_departure,
            dolazak_planirano: x.arrival,
            dolazak_stvarno: x.actual_arrival,
            pomaknut: planirano !== null && stvarno !== null && planirano !== stvarno,
        }];
    }));
};

// Samo pomaknute rute. Prodaja se zbog ovoga ne smije zaustaviti: kad se
// vremena ne mogu dohvatiti, karta zadrži ono što je poslao prodajni kanal.
const pomaknuteRute = async (route_uuids) => {
    try {
        const sve = await vremenaRuta(route_uuids);
        return new Map([...sve].filter(([, v]) => v.pomaknut));
    } catch (error) {
        console.log("vremena polaska nisu dohvacena:", error?.message || error);
        return new Map();
    }
};

// Polja karte za pomaknutu rutu; prazno kad polazak nije pomaknut.
const poljaPomaka = (v) => (v ? {
    departure_planed: v.planirano,
    departure: v.stvarno,
    ...(v.dolazak_planirano ? { arrival_planed: v.dolazak_planirano } : {}),
    ...(v.dolazak_stvarno ? { arrival: v.dolazak_stvarno } : {}),
} : {});

module.exports = { vremenaRuta, pomaknuteRute, poljaPomaka };
