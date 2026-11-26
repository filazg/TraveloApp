const { apiTicketsPdf } = require("../../controllers/coreServiceControllers/transactionsServiceControllers");

// PDF karata potvrdjene narudzbe. Partner salje order_uuid i control_code
// (isti izracun kao confirm_order/cancel_order); vraca se application/pdf.
const handleTicketsPdfFeature = async (req, res) => {
    try {
        const { order_uuid } = req.body || {};
        if (!order_uuid) {
            return res.status(400).json({ msg: "order_uuid required" });
        }
        const result = await apiTicketsPdf({ partner_uuid: req.partner.partner_uuid, order_uuid });
        if (result.status === 200 && result.contentType.includes("application/pdf")) {
            res.setHeader("Content-Type", "application/pdf");
            res.setHeader("Content-Disposition", `attachment; filename="tickets-${order_uuid}.pdf"`);
            return res.status(200).end(result.body);
        }
        // Greska jezgre stize kao { status, data: { msg } }; partneru ide samo poruka.
        let msg = "Could not get tickets pdf";
        try { msg = JSON.parse(result.body.toString("utf8"))?.data?.msg || msg; } catch (_) { /* nije JSON */ }
        return res.status(result.status >= 400 ? result.status : 500).json({ msg });
    } catch (error) {
        console.log("ticketsPdfFeature error:", error?.message || error);
        return res.status(500).json({ msg: "Internal error" });
    }
};

module.exports = { handleTicketsPdfFeature };
