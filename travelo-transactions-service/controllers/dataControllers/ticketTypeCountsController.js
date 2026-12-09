// Analitika kapetanskog modula po vrsti karte (Redovna, Djeca, Otočna…).
//
// counts[route][vrsta] = { naziv, prodano, validirano, drugdje }
//   prodano     — sve prodane karte relacije osim storniranih; kao i
//                 /ticket_counts (za "Očekivano") uključuje i karte iskorištene
//                 na drugom polasku, jer su prodane za ovaj.
//   validirano  — od toga očitane NA OVOM polasku (očitanje bez other_voyage).
//   drugdje     — od toga očitane na DRUGOM polasku (putnik ušao na drugi brod;
//                 "Validirano na drugom polasku").
//
// drugi[route][vrsta] = { naziv, n }
//   karte s drugih polazaka očitane na ovoj relaciji (other_voyage) — putnici
//   su fizički na ovom brodu ("S drugih polazaka").
const { Op } = require("sequelize");
const { getModels } = require("../../dbModels");

const ticketTypeCountsController = async (req, res) => {
    try {
        const { TicketsModel, TicketValidationModel } = getModels();
        const sirovo = String(req.query.route_uuids || "").trim();
        if (!sirovo) {
            return res.status(400).send({ status: 400, data: { message: "route_uuids required" } });
        }
        const rute = sirovo.split(",").map((s) => s.trim()).filter(Boolean);

        const redci = await TicketsModel.findAll({
            where: { route_uuid: { [Op.in]: rute }, is_canceled: { [Op.not]: true } },
            attributes: ["ticket_uuid", "route_uuid", "ticket_type_uuid", "ticket_type_name"],
        });

        // Ista karta zna postojati u više redaka (dvostruko zapisana prodaja) —
        // broji se karta, ne redak.
        const karte = new Map();
        for (const t of redci) {
            if (t.ticket_uuid && !karte.has(t.ticket_uuid)) karte.set(t.ticket_uuid, t);
        }

        const ocitaneOvdje = new Set();
        const ocitaneDrugdje = new Set();
        if (karte.size) {
            const validacije = await TicketValidationModel.findAll({
                where: { ticket_uuid: { [Op.in]: [...karte.keys()] }, outcome: "validated" },
                attributes: ["ticket_uuid", "other_voyage"],
            });
            for (const v of validacije) (v.other_voyage ? ocitaneDrugdje : ocitaneOvdje).add(v.ticket_uuid);
        }

        const counts = {};
        for (const [uuid, t] of karte) {
            const tip = t.ticket_type_uuid || "bez_tipa";
            const z = ((counts[t.route_uuid] ||= {})[tip] ||= { naziv: t.ticket_type_name || "—", prodano: 0, validirano: 0, drugdje: 0 });
            z.prodano += 1;
            if (ocitaneOvdje.has(uuid)) z.validirano += 1;
            else if (ocitaneDrugdje.has(uuid)) z.drugdje += 1;
        }

        // Karte drugih polazaka očitane na ovim relacijama.
        const tudja = await TicketValidationModel.findAll({
            where: { validated_route_uuid: { [Op.in]: rute }, outcome: "validated", other_voyage: true },
            attributes: ["ticket_uuid", "validated_route_uuid"],
        });
        const drugi = {};
        if (tudja.length) {
            const uuidi = [...new Set(tudja.map((v) => v.ticket_uuid).filter(Boolean))];
            const tipovi = await TicketsModel.findAll({
                where: { ticket_uuid: { [Op.in]: uuidi }, is_canceled: { [Op.not]: true } },
                attributes: ["ticket_uuid", "ticket_type_uuid", "ticket_type_name"],
            });
            const tipKarte = new Map(tipovi.map((t) => [t.ticket_uuid, t]));
            const brojane = new Set();
            for (const v of tudja) {
                const t = tipKarte.get(v.ticket_uuid);
                if (!t || brojane.has(v.ticket_uuid)) continue;
                brojane.add(v.ticket_uuid);
                const tip = t.ticket_type_uuid || "bez_tipa";
                const z = ((drugi[v.validated_route_uuid] ||= {})[tip] ||= { naziv: t.ticket_type_name || "—", n: 0 });
                z.n += 1;
            }
        }

        res.send({ status: 200, data: { counts, drugi } });
    } catch (error) {
        console.log("ticketTypeCountsController error:", error?.message || error);
        res.status(500).send({ status: 500, data: { message: error.message } });
    }
};

module.exports = { ticketTypeCountsController };
