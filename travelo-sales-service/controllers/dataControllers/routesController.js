const { Op } = require("sequelize");
const { getSequelize } = require("../../config/database");
const { pomakni, stvarniPolazak } = require("../../helpers/voyageTime");
const { dopuniRute } = require("../../helpers/dopuniRute");

// Stupci koje treba portalska POS prodaja. Ostalo (šifre plovidbenog reda, oznake,
// smjer, zastavice) ondje se ne koristi, a plovidbeni red je nekoliko tisuća redaka
// pa svaki stupac košta. Popis je fiksan namjerno — klijent ne bira stupce.
const POS_STUPCI = [
    "id", "uuid", "timetable_uuid", "departure_uuid", "sequence",
    "departure", "departure_date", "departure_time", "actual_departure",
    "arrival", "actual_arrival",
    "departure_harbor_order", "departure_harbor_id", "departure_harbor_name",
    "arrival_harbor_order", "arrival_harbor_id", "arrival_harbor_name",
    "line_code", "line_name", "sale_status",
];

// `po_stvarnom=1`: pomaknut polazak izlazi s datumom i satom kad stvarno kreće
// (`departure_date`, `departure_time`), jer po njima svi prodajni kanali slažu
// polaske po danima. Plovidbeni red ostaje čitljiv u `departure`. Traži se
// izričito — izvještaji grupiraju po satu iz plovidbenog reda.
const poStvarnomPolasku = (ruta) => {
    const stvarno = stvarniPolazak(ruta);
    return stvarno ? { ...ruta, departure_date: stvarno.dan, departure_time: stvarno.vrijeme } : ruta;
};

const getRoutesDataController = async (req, res) => {
    const sequelize = getSequelize();
    const { RoutesModel } = req.app.locals.models;
    try {
        const result = await sequelize.transaction(async (t) => {
            // Ovo je izvor polazaka za blagajne (desk i mobilna preko
            // transport_data). Ni jedna ni druga ne filtriraju rute same, pa se
            // otkazani polazak filtrira ovdje — inače ostaje u prodaji na
            // blagajni iako je dispečer otkazao putovanje.
            // Neobavezni `from_date` (YYYY-MM-DD) odbacuje prošle polaske.
            // Bez njega se vraća sve, jer desk i mobilna kroz transport_data
            // očekuju cijeli plovidbeni red — filtrira samo onaj tko to traži.
            // `departure_date` je tekst "DD/MM/YYYY", pa se uspoređuje preko
            // to_date, ne po abecedi.
            const odDatuma = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query?.from_date || ""))
                ? req.query.from_date
                : null;

            const poStvarnom = req.query?.po_stvarnom === "1";
            const danPolaska = poStvarnom
                ? `(CASE WHEN actual_departure ~ '^[0-9]{2}[.][0-9]{2}[.][0-9]{4}'
                     THEN to_date(left(actual_departure, 10), 'DD.MM.YYYY')
                     ELSE to_date(departure_date, 'DD/MM/YYYY') END)`
                : "to_date(departure_date, 'DD/MM/YYYY')";

            const routesData = await RoutesModel.findAll({
                where: {
                    is_active: true,
                    [Op.or]: [
                        { sale_status: { [Op.ne]: "CANCELED" } },
                        { sale_status: { [Op.is]: null } },
                    ],
                    ...(odDatuma ? {
                        [Op.and]: sequelize.literal(
                            `${danPolaska} >= '${odDatuma}'::date`
                        ),
                    } : {}),
                },
                // `fields=pos` vraća samo ono što portalska prodaja koristi;
                // bez njega ide cijeli redak, jer desk i mobilna kroz
                // transport_data očekuju sve.
                attributes: req.query?.fields === "pos"
                    ? POS_STUPCI
                    : { exclude: ["createdAt", "updatedAt"] },
                order: [["id", "ASC"]],
            });
            res.send({
                status: 200,
                data: { routes: poStvarnom ? routesData.map((r) => poStvarnomPolasku(r.toJSON())) : routesData },
            });
        });
    } catch (error) {
        console.log(error);
        res.send({ status: 500, data: { error } });
    }
};

// PATCH /routes/cancel_batch — body: { route_uuids: [], canceled: true|false }
//
// Ovo je kopija ruta za blagajne; matični zapis je u boat-serviceu i ondje se
// otkaz upisuje prvi. Ovdje se isti upis ponavlja da otkaz vrijedi odmah, bez
// čekanja na sinkronizaciju plovidbenog reda.
//
// Uz sale_status gasi se i is_active jer terminali polaske filtriraju po njemu
// (mobilna: LineSelectScreen). Sam sale_status nitko na blagajni ne gleda, pa
// je otkazani polazak dosad ostajao u prodaji.
const cancelRoutesBatchController = async (req, res) => {
    const { RoutesModel } = req.app.locals.models;
    try {
        const data = req.body?.body || req.body || {};
        const uuids = Array.isArray(data.route_uuids) ? data.route_uuids : [];
        const otkazan = data.canceled !== false;
        if (!uuids.length) {
            return res.send({ status: 400, data: { message: "route_uuids required" } });
        }
        const [affected] = await RoutesModel.update(
            otkazan
                ? { sale_status: "CANCELED", is_active: false }
                : { sale_status: null, is_active: true },
            { where: { uuid: { [Op.in]: uuids } } }
        );
        const added = otkazan ? 0 : await dopuniRute(RoutesModel, uuids);
        res.send({ status: 200, data: { affected: affected + added, added, canceled: otkazan } });
    } catch (error) {
        console.log("cancelRoutesBatchController error:", error?.message || error);
        res.send({ status: 500, data: { error: error.message } });
    }
};


// PATCH /routes/reschedule_batch — body: { route_uuids: [], delta_minutes }
//
// Pomak polaska. Planirano vrijeme ostaje netaknuto; aktualno se racuna kao
// planirano + razlika, pa je operacija idempotentna, a delta_minutes = 0 vraca
// polazak na plovidbeni red. Razliku racuna boat-service (maticni podaci) i salje je
// ovamo, da isti racun ne postoji na tri mjesta.
const rescheduleRoutesBatchController = async (req, res) => {
    const { RoutesModel } = req.app.locals.models;
    try {
        const data = req.body?.body || req.body || {};
        const uuids = Array.isArray(data.route_uuids) ? data.route_uuids : [];
        const delta = Number(data.delta_minutes) || 0;
        if (!uuids.length) {
            return res.send({ status: 400, data: { message: "route_uuids required" } });
        }
        const rute = await RoutesModel.findAll({ where: { uuid: uuids } });
        for (const r of rute) {
            await r.update({
                actual_departure: pomakni(r.departure, delta),
                actual_arrival: pomakni(r.arrival, delta),
            });
        }
        const added = await dopuniRute(RoutesModel, uuids);
        res.send({ status: 200, data: { affected: rute.length + added, added, delta_minutes: delta } });
    } catch (error) {
        console.log("rescheduleRoutesBatchController error:", error?.message || error);
        res.send({ status: 500, data: { error: error.message } });
    }
};

module.exports = {
    getRoutesDataController,
    cancelRoutesBatchController,
    rescheduleRoutesBatchController,
};
