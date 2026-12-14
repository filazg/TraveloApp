const crypto = require("crypto");
const { Op } = require("sequelize");

// Plan plovidbe — vidi dbModels/voyagePlans.models.js.

const jeDatum = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const tijelo = (req) => (req.body && typeof req.body.body === "object" && req.body.body !== null ? req.body.body : req.body || {});

const uzClanove = async (models, planovi) => {
    const { VoyagePlanMembersModel } = models;
    const uuids = planovi.map((p) => p.uuid);
    const clanovi = uuids.length
        ? await VoyagePlanMembersModel.findAll({ where: { plan_uuid: { [Op.in]: uuids } }, order: [["id", "ASC"]] })
        : [];
    return planovi.map((p) => {
        const moji = clanovi.filter((c) => c.plan_uuid === p.uuid).map((c) => c.toJSON());
        return {
            ...p.toJSON(),
            kapetan: moji.find((c) => c.uloga === "KAPETAN") || null,
            posada: moji.filter((c) => c.uloga !== "KAPETAN"),
        };
    });
};

// GET /voyage_plans?date_from&date_to&boat_uuid&include_inactive
// Planovi koji se preklapaju s razdobljem (bez razdoblja: svi).
const listVoyagePlansController = async (req, res) => {
    const { VoyagePlansModel } = req.app.locals.models;
    try {
        const { date_from, date_to, boat_uuid, include_inactive } = req.query || {};
        const where = {};
        if (include_inactive !== "true") where.is_active = true;
        if (boat_uuid) where.boat_uuid = boat_uuid;
        if (jeDatum(date_to)) where.date_from = { [Op.lte]: date_to };
        if (jeDatum(date_from)) where.date_to = { [Op.gte]: date_from };
        const planovi = await VoyagePlansModel.findAll({ where, order: [["date_from", "DESC"], ["id", "DESC"]] });
        res.status(200).json({ status: 200, data: { plans: await uzClanove(req.app.locals.models, planovi) } });
    } catch (error) {
        console.log("listVoyagePlansController error:", error?.message || error);
        res.status(500).json({ status: 500, data: { message: error.message } });
    }
};

// POST /voyage_plans — novi ili izmjena postojećeg (uuid).
// body: { uuid?, boat_uuid, boat_name, date_from, date_to, note, is_active,
//         kapetan: { user_uuid, user_name }, posada: [{ user_uuid, user_name, funkcija }], updated_by }
const upsertVoyagePlanController = async (req, res) => {
    const models = req.app.locals.models;
    const { VoyagePlansModel, VoyagePlanMembersModel } = models;
    const d = tijelo(req);
    const odbij = (message) => res.status(400).json({ status: 400, data: { message } });
    try {
        if (!d.boat_uuid) return odbij("Odaberite brod.");
        if (!jeDatum(d.date_from) || !jeDatum(d.date_to)) return odbij("Razdoblje mora imati datum od i do.");
        if (d.date_to < d.date_from) return odbij("Datum do ne može biti prije datuma od.");
        if (!d.kapetan?.user_uuid) return odbij("Odaberite kapetana.");
        const posada = (Array.isArray(d.posada) ? d.posada : [])
            .filter((c) => c?.user_uuid && c.user_uuid !== d.kapetan.user_uuid);
        const jedinstveni = new Set(posada.map((c) => c.user_uuid));
        if (jedinstveni.size !== posada.length) return odbij("Isti član posade je naveden dvaput.");

        const aktivan = d.is_active !== false;
        // Isti brod ne može imati dva aktivna plana u istom razdoblju — inače
        // ne bi bilo jasno čija je posada na polasku.
        if (aktivan) {
            const preklapanje = await VoyagePlansModel.findOne({
                where: {
                    boat_uuid: d.boat_uuid,
                    is_active: true,
                    date_from: { [Op.lte]: d.date_to },
                    date_to: { [Op.gte]: d.date_from },
                    ...(d.uuid ? { uuid: { [Op.ne]: d.uuid } } : {}),
                },
            });
            if (preklapanje) {
                return res.status(409).json({ status: 409, data: {
                    message: `Brod ${d.boat_name || ""} već ima plan od ${preklapanje.date_from} do ${preklapanje.date_to}.`.replace("  ", " "),
                } });
            }
        }

        const uuid = d.uuid || crypto.randomUUID();
        const vrijednosti = {
            boat_uuid: d.boat_uuid,
            boat_name: d.boat_name || null,
            date_from: d.date_from,
            date_to: d.date_to,
            note: d.note || null,
            is_active: aktivan,
            updated_by: d.updated_by || null,
        };
        const postojeci = d.uuid ? await VoyagePlansModel.findOne({ where: { uuid } }) : null;
        if (postojeci) await postojeci.update(vrijednosti);
        else await VoyagePlansModel.create({ uuid, ...vrijednosti });

        // Članovi se zamjenjuju u cijelosti — plan je mali, a tako nema razlika.
        await VoyagePlanMembersModel.destroy({ where: { plan_uuid: uuid } });
        await VoyagePlanMembersModel.bulkCreate([
            { plan_uuid: uuid, user_uuid: d.kapetan.user_uuid, user_name: d.kapetan.user_name || null, uloga: "KAPETAN", funkcija: "Kapetan" },
            ...posada.map((c) => ({ plan_uuid: uuid, user_uuid: c.user_uuid, user_name: c.user_name || null, uloga: "POSADA", funkcija: c.funkcija || null })),
        ]);

        const [plan] = await uzClanove(models, [await VoyagePlansModel.findOne({ where: { uuid } })]);
        res.status(200).json({ status: 200, data: { plan } });
    } catch (error) {
        console.log("upsertVoyagePlanController error:", error?.message || error);
        res.status(500).json({ status: 500, data: { message: error.message } });
    }
};

// PATCH /voyage_plans/:uuid/active  { is_active }
const setVoyagePlanActiveController = async (req, res) => {
    const { VoyagePlansModel } = req.app.locals.models;
    try {
        const plan = await VoyagePlansModel.findOne({ where: { uuid: req.params.uuid } });
        if (!plan) return res.status(404).json({ status: 404, data: { message: "Plan nije pronađen." } });
        const aktivan = tijelo(req).is_active !== false;
        if (aktivan) {
            const preklapanje = await VoyagePlansModel.findOne({
                where: {
                    boat_uuid: plan.boat_uuid, is_active: true, uuid: { [Op.ne]: plan.uuid },
                    date_from: { [Op.lte]: plan.date_to }, date_to: { [Op.gte]: plan.date_from },
                },
            });
            if (preklapanje) {
                return res.status(409).json({ status: 409, data: {
                    message: `Brod već ima aktivan plan od ${preklapanje.date_from} do ${preklapanje.date_to}.`,
                } });
            }
        }
        await plan.update({ is_active: aktivan });
        res.status(200).json({ status: 200, data: { uuid: plan.uuid, is_active: aktivan } });
    } catch (error) {
        console.log("setVoyagePlanActiveController error:", error?.message || error);
        res.status(500).json({ status: 500, data: { message: error.message } });
    }
};

// GET /voyage_plans/for_user?user_uuid&date_from&date_to
// Aktivni planovi u kojima je korisnik kapetan ili član posade — po njima
// Kapetan modul filtrira plovidbe (brod + razdoblje).
const voyagePlansForUserController = async (req, res) => {
    const { VoyagePlansModel, VoyagePlanMembersModel } = req.app.locals.models;
    try {
        const { user_uuid, date_from, date_to } = req.query || {};
        if (!user_uuid) return res.status(400).json({ status: 400, data: { message: "user_uuid required" } });
        const clanstva = await VoyagePlanMembersModel.findAll({ where: { user_uuid } });
        const uuids = [...new Set(clanstva.map((c) => c.plan_uuid))];
        if (!uuids.length) return res.status(200).json({ status: 200, data: { plans: [] } });
        const where = { uuid: { [Op.in]: uuids }, is_active: true };
        if (jeDatum(date_to)) where.date_from = { [Op.lte]: date_to };
        if (jeDatum(date_from)) where.date_to = { [Op.gte]: date_from };
        const planovi = await VoyagePlansModel.findAll({ where });
        res.status(200).json({ status: 200, data: {
            plans: planovi.map((p) => ({
                uuid: p.uuid, boat_uuid: p.boat_uuid, boat_name: p.boat_name,
                date_from: p.date_from, date_to: p.date_to,
                uloga: clanstva.find((c) => c.plan_uuid === p.uuid)?.uloga || "POSADA",
            })),
        } });
    } catch (error) {
        console.log("voyagePlansForUserController error:", error?.message || error);
        res.status(500).json({ status: 500, data: { message: error.message } });
    }
};

module.exports = {
    listVoyagePlansController,
    upsertVoyagePlanController,
    setVoyagePlanActiveController,
    voyagePlansForUserController,
};
