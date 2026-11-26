const { qrSaSuffixom } = require("./ticketCopyMark");

// Sadrzaj QR koda karte — isti niz koji crta PDF karte i koji citaju skeneri
// na desku i mobilnom: ticket_uuid;line_code;polazna luka;dolazna luka;
// planirani polazak;route_uuid;ticket_type_uuid. Oznaka kopije ide kao osmo
// polje ako je karta ima; starije karte ostaju sedmeroclane.
//
// Zajednicko je PDF-u i partnerskom API-ju (ticket_qr_code), da karta koju
// partner sam ispise prolazi na ukrcaju jednako kao nasa.
const qrPayload = (t) =>
    qrSaSuffixom(
        [
            t.ticket_uuid,
            t.line_code,
            t.departure_harbor_name,
            t.arrival_harbor_name,
            t.departure_planed,
            t.route_uuid,
            t.ticket_type_uuid,
        ]
            .map((v) => (v == null ? "" : String(v)))
            .join(";"),
        t.ticket_code_suffix,
    );

module.exports = { qrPayload };
