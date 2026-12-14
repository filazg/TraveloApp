const { getSequelize } = require("../../config/database");

// GET /ticket_routes_period?date_from=YYYY-MM-DD&date_to=YYYY-MM-DD
//
// Rute (noge putnika) na kojima u razdoblju ima nestorniranih karata ili
// validacija. Izvještaj plovidbi (Financije) po ovome računa analitiku samo za
// polaske koji uopće imaju karte — bez toga se računala za svaki polazak.
//
// Polazak na karti je tekst ("DD.MM.YYYY. HH:mm", "DD/MM/YYYY HH:mm" ili ISO),
// pa se datum izvlači u samom upitu. U izrazima je [0-9], ne \d: baza bez
// standard_conforming_strings obrnutu kosu crtu u '...' tumači kao escape.
const ticketRoutesPeriodController = async (req, res) => {
    try {
        const { date_from, date_to } = req.query || {};
        const jeDatum = (x) => /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(String(x || ""));
        if (!jeDatum(date_from) || !jeDatum(date_to)) {
            return res.status(400).json({ status: 400, data: { message: "date_from i date_to (YYYY-MM-DD) su obavezni" } });
        }
        const [redovi] = await getSequelize().query(`
            WITH karte AS (
                SELECT route_uuid,
                    CASE
                        WHEN departure_planed ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN substring(departure_planed from 1 for 10)::date
                        WHEN departure_planed ~ '^[0-9]{1,2}[./][0-9]{1,2}[./][0-9]{4}' THEN to_date(
                            regexp_replace(substring(departure_planed from '^([0-9]{1,2}[./][0-9]{1,2}[./][0-9]{4})'), '[./]', '.', 'g'),
                            'DD.MM.YYYY')
                    END AS dan
                FROM tickets
                WHERE COALESCE(is_canceled, false) = false AND route_uuid IS NOT NULL
            )
            SELECT DISTINCT route_uuid FROM karte WHERE dan BETWEEN :od AND :do
            UNION
            SELECT DISTINCT validated_route_uuid AS route_uuid FROM ticket_validations
            WHERE outcome = 'validated' AND validated_route_uuid IS NOT NULL
              AND validated_at::date BETWEEN (:od::date - 1) AND (:do::date + 1)
        `, { replacements: { od: date_from, do: date_to } });
        res.status(200).json({ status: 200, data: { route_uuids: redovi.map((r) => r.route_uuid).filter(Boolean) } });
    } catch (error) {
        console.log("ticketRoutesPeriodController error:", error?.message || error);
        res.status(500).json({ status: 500, data: { message: error.message } });
    }
};

module.exports = { ticketRoutesPeriodController };
