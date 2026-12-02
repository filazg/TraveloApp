const { apiCreateOrder } = require("../../controllers/coreServiceControllers/transactionsServiceControllers");
const { getPricesController } = require("../../controllers/coreServiceControllers/salesServiceControllers");

const handleOrderFeature = async (req, res) => {
    try {
        const { order_number, order_items } = req.body || {};
        if (!order_number || !Array.isArray(order_items) || !order_items.length) {
            return res.status(400).json({ msg: "order_number/order_items required" });
        }

        // Otočne karte se preko API-ja ne prodaju (traže provjeru iskaznice u
        // SEOP-u). Pretraga ih ne vraća, a ovdje se odbija i narudžba koja bi
        // ih ipak navela.
        const pricesData = await getPricesController(req.partner.partner_uuid);
        const otocne = new Set((pricesData?.data?.prices || [])
            .filter((p) => p.is_island === true)
            .map((p) => p.ticket_type_uuid));
        if (order_items.some((i) => otocne.has(i.ticket_type_uuid))) {
            return res.status(400).json({ msg: "Ticket type not available via API" });
        }

        // Iznos narudžbe na dvije decimale — isti broj ulazi u control_code za
        // confirm/cancel/order_details/tickets_pdf, pa se vraća i partneru.
        const zbroj = order_items.reduce((sum, item) => sum + Number(item.total_item_price || 0), 0);
        const subtotal = Math.round((zbroj + Number.EPSILON) * 100) / 100;

        const result = await apiCreateOrder({
            partner_uuid: req.partner.partner_uuid,
            api_user_uuid: req.partner.api_user_uuid,
            order_number,
            order_items,
            total_amount: subtotal,
        });

        if (!result || result.status !== 200) {
            return res.status(result?.status || 500).json(result?.data || { msg: "Could not create order" });
        }

        return res.status(200).json({
            msg: "order created",
            order_uuid: result.data.order_uuid,
            order_number,
            order_items,
            total_amount: subtotal,
            // Mjesta su zauzeta do ovog trenutka (UTC); bez potvrde se narudzba
            // tada sama otkaze.
            expires_at: result.data.expires_at || null,
        });
    } catch (error) {
        console.log("orderFeature error:", error?.message || error);
        return res.status(500).json({ msg: "Internal error" });
    }
};

module.exports = { handleOrderFeature };
