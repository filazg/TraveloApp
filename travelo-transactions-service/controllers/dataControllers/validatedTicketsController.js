const { Op, literal } = require("sequelize");

// Pregled validiranih karata (portal → Financije): karte koje su prošle
// validaciju u zadanom danu ili razdoblju, po trenutku validacije, opcionalno
// za jednu liniju.
//
// Dan se računa po hrvatskom vremenu, neovisno o zoni poslužitelja — VM radi
// u UTC-u, pa bi karta validirana iza ponoći inače pala u prethodni dan.
//
// Uz kartu ide i zadnja uspješna validacija iz evidencije (uređaj, operater,
// je li karta ušla s drugog polaska). Karta validirana pri samoj prodaji nema
// zapis u evidenciji, pa su ta polja prazna.
const DATUM = /^\d{4}-\d{2}-\d{2}$/;
const MAX_REDAKA = 10000;

const listValidatedTicketsController = async (req, res) => {
    const { TicketsModel, TicketValidationModel } = req.app.locals.models;
    try {
        const { date_from, date_to, line_code } = req.query || {};
        const od = String(date_from || "").trim();
        const doDana = String(date_to || date_from || "").trim();
        if (!DATUM.test(od) || !DATUM.test(doDana)) {
            return res.status(400).json({ status: 400, data: { message: "date_from (i opcionalno date_to) u obliku YYYY-MM-DD" } });
        }
        if (doDana < od) {
            return res.status(400).json({ status: 400, data: { message: "date_to je prije date_from" } });
        }

        // Vrijednosti su provjerene regexom, pa ih se smije umetnuti u izraz.
        const where = {
            [Op.and]: [
                literal(`lower("status") IN ('validated', 'validate')`),
                literal(`"validate_data" >= ('${od}'::date)::timestamp AT TIME ZONE 'Europe/Zagreb'`),
                literal(`"validate_data" < (('${doDana}'::date) + 1)::timestamp AT TIME ZONE 'Europe/Zagreb'`),
            ],
        };
        if (line_code) where.line_code = String(line_code);

        const rows = await TicketsModel.findAll({
            where,
            order: [["validate_data", "DESC"], ["id", "DESC"]],
            limit: MAX_REDAKA + 1,
        });
        const skraceno = rows.length > MAX_REDAKA;
        const karte = skraceno ? rows.slice(0, MAX_REDAKA) : rows;

        // Zadnja uspješna validacija po karti.
        const uuids = karte.map((t) => t.ticket_uuid).filter(Boolean);
        const zadnja = new Map();
        if (uuids.length && TicketValidationModel) {
            const zapisi = await TicketValidationModel.findAll({
                where: { ticket_uuid: { [Op.in]: uuids }, outcome: "validated" },
                attributes: ["ticket_uuid", "terminal_uuid", "terminal_tid", "terminal_name", "operator", "other_voyage", "validated_route_uuid", "validated_at"],
                order: [["validated_at", "ASC"]],
            });
            for (const z of zapisi) zadnja.set(z.ticket_uuid, z);
        }

        const tickets = karte.map((t) => {
            const z = zadnja.get(t.ticket_uuid);
            return {
                ...t.toJSON(),
                validated_terminal_uuid: z?.terminal_uuid || null,
                validated_terminal_tid: z?.terminal_tid || null,
                validated_terminal_name: z?.terminal_name || null,
                validated_operator: z?.operator || null,
                validated_other_voyage: z ? z.other_voyage === true : null,
            };
        });

        res.status(200).json({
            status: 200,
            data: { tickets, total: tickets.length, truncated: skraceno, limit: MAX_REDAKA },
        });
    } catch (error) {
        console.log("listValidatedTicketsController error:", error?.message || error);
        res.status(500).json({ status: 500, data: { message: error.message } });
    }
};

module.exports = { listValidatedTicketsController };
