const { apiGetOrderDetails } = require("../../controllers/coreServiceControllers/transactionsServiceControllers");

// Podaci o narudzbi po order_uuid: stanje, iznos, vremena, stavke i karte.
// control_code kao confirm_order/cancel_order.
const handleOrderDetailsFeature = async (req, res) => {
    try {
        const { order_uuid } = req.body || {};
        if (!order_uuid) {
            return res.status(400).json({ msg: "order_uuid required" });
        }
        const result = await apiGetOrderDetails({ partner_uuid: req.partner.partner_uuid, order_uuid });
        if (!result || result.status !== 200) {
            return res.status(result?.status || 500).json(result?.data || { msg: "Could not get order details" });
        }
        return res.status(200).json(result.data);
    } catch (error) {
        console.log("orderDetailsFeature error:", error?.message || error);
        return res.status(500).json({ msg: "Internal error" });
    }
};

module.exports = { handleOrderDetailsFeature };
