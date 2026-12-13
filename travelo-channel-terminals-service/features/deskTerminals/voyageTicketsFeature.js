const {
    listVoyageTicketsController,
    validateTicketController,
    listBuyersController,
    logTicketCopyPrintController,
} = require("../../controllers/coreServiceControllers/transactionsServiceControllers");
const { objaviValidaciju } = require("../../handlers/syncSignalWatcher");

// GET — vraća sve aktivne karte za odabrani polazak (svi prodajni kanali).
// Mobile poziva ovo prilikom ulaska u Validaciju da bi imao lokalnu listu
// za scan-lookup čak i bez veze.
// Query: date=DD/MM/YYYY (ili ISO), route_uuids=csv, line_code (opc.).
const handleVoyageTicketsFeature = async (req, res) => {
    try {
        const { status, body } = await listVoyageTicketsController(req.query || {});
        res.status(status).send(body);
    } catch (error) {
        console.log("handleVoyageTicketsFeature error:", error?.message || error);
        res.status(500).send({ status: 500, data: { message: error.message } });
    }
};

// POST — označi kartu validiranom. Body: { ticket_uuid|ticket_code, terminal_uuid, operator }.
const handleValidateTicketFeature = async (req, res) => {
    try {
        const payload = req.body?.body || req.body || {};
        const { status, body } = await validateTicketController(payload);
        res.status(status).send(body);
        // Uspjesna (ili vec postojeca) validacija ide odmah svim uredajima na
        // otvorenoj vezi — vidi objaviValidaciju.
        const d = body?.data || {};
        if (status === 200 && (d.validated || d.already_validated) && d.ticket?.ticket_uuid) {
            objaviValidaciju({
                ticket_uuid: d.ticket.ticket_uuid,
                ticket_code: d.ticket.ticket_code || null,
                route_uuid: d.ticket.route_uuid || null,
                validate_data: d.validate_data || d.ticket.validate_data || null,
                // Tko je kartu stvarno validirao: kod nove validacije uredaj koji
                // je poslao zahtjev, kod vec validirane onaj iz prve validacije.
                terminal_uuid: d.validated ? (payload.terminal_uuid || null) : (d.prva_validacija?.terminal_uuid || null),
                terminal_name: d.validated ? null : (d.prva_validacija?.terminal_name || null),
                operator: d.validated
                    ? (payload.operator?.name || payload.operator || null)
                    : (d.prva_validacija?.operator || null),
            });
        }
    } catch (error) {
        console.log("handleValidateTicketFeature error:", error?.message || error);
        res.status(500).send({ status: 500, data: { message: error.message } });
    }
};

// POST — blagajna javlja ispis kopije karte. Vraća redni broj i sufiks koji ide
// na papir. Body: { ticket_uuid, ticket_code, operator_*, billing_device_*, origin }
// ili { copies: [...] } kad se ispisuju kopije svih karata jednog računa.
const handleTicketCopyPrintFeature = async (req, res) => {
    try {
        const payload = req.body?.body || req.body || {};
        const { status, body } = await logTicketCopyPrintController(payload);
        res.status(status).send(body);
    } catch (error) {
        console.log("handleTicketCopyPrintFeature error:", error?.message || error);
        res.status(500).send({ status: 500, data: { message: error.message } });
    }
};

const handleBuyersListFeature = async (req, res) => {
    try {
        const { status, body } = await listBuyersController(req.query || {});
        res.status(status).send(body);
    } catch (error) {
        console.log("handleBuyersListFeature error:", error?.message || error);
        res.status(500).send({ status: 500, data: { message: error.message } });
    }
};

module.exports = {
    handleTicketCopyPrintFeature, handleVoyageTicketsFeature, handleValidateTicketFeature, handleBuyersListFeature };
