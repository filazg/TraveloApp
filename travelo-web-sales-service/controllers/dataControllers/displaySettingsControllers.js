const axios = require('axios');
const { getCoreServiceConfigData } = require('../configSyncController');

// Tekstovi prikaza za web prodaju iz postavki kanala "web" (portal →
// Administracija → Web prodaja). Javno, bez tajni: van idu samo nazivi.
//
// Kratko se pamti da svako učitavanje stranice ne ide do backofficea; izmjena
// u portalu vidi se najkasnije nakon minute.
const TRAJANJE_MS = 60 * 1000;
let zapamceno = null;
let vrijeme = 0;

const prazno = { anchor_price_label: null, anchor_price_label_en: null };

const getDisplaySettingsController = async (req, res) => {
    if (zapamceno && Date.now() - vrijeme < TRAJANJE_MS) {
        return res.send({ status: 200, data: { display_settings: zapamceno } });
    }
    try {
        const coreConfigData = await getCoreServiceConfigData();
        const backofficeUrl = coreConfigData?.services?.backoffice?.url;
        if (!backofficeUrl) throw new Error('backoffice service URL not configured');
        const response = await axios.get(`${backofficeUrl}/channel_settings/web`, { timeout: 5000 });
        const cs = response.data?.data?.channel_settings || {};
        zapamceno = {
            anchor_price_label: cs.anchor_price_label || null,
            anchor_price_label_en: cs.anchor_price_label_en || null,
        };
        vrijeme = Date.now();
        res.send({ status: 200, data: { display_settings: zapamceno } });
    } catch (error) {
        // Bez postavki web prodaja koristi svoje zadane tekstove — kupcu se
        // zbog ovoga ne smije srušiti stranica.
        console.log('getDisplaySettingsController error:', error?.message || error);
        res.send({ status: 200, data: { display_settings: zapamceno || prazno } });
    }
};

module.exports = { getDisplaySettingsController };
