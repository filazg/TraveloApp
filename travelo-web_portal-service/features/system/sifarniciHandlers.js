// Sistem → šifarnici koje održava samo administrator (podaci su u backoffice
// servisu). Ovdje je samo provjera korisnika i prolaz.
const axios = require('axios');
const { getCoreServiceConfigData } = require('../../controllers/configServices/configSyncController');

const ALLOWED_USERS = (process.env.DESK_UPDATER_USERS || 'nfilipec')
    .split(',').map((s) => s.trim()).filter(Boolean);
const TIMEOUT_MS = 20000;

const jeAdmin = (req) => ALLOWED_USERS.includes(req.body?.header?.username);

const prolaz = (method, putanja, opcenito) => async (req, res) => {
    try {
        if (!jeAdmin(req)) return res.status(403).send({ status: 403, data: { message: 'Pristup ograničen.' } });
        const config = await getCoreServiceConfigData();
        const r = await axios({
            method,
            url: config.services.backoffice.url + putanja,
            timeout: TIMEOUT_MS,
            ...(method === 'post' ? { data: { body: req.body?.body || {} } } : {}),
        });
        return res.send({ status: 200, data: r.data });
    } catch (error) {
        const st = error?.response?.status;
        const message = error?.response?.data?.message;
        if (st && st < 500 && message) return res.status(st).send({ status: st, data: { message } });
        console.log(opcenito, error?.message || error);
        return res.status(500).send({ status: 500, data: { message: opcenito } });
    }
};

module.exports = {
    handleListPaymentTypesAdmin: prolaz('get', '/admin/payment_types', 'Greška pri dohvatu tipova plaćanja.'),
    handleSavePaymentType: prolaz('post', '/admin/payment_types/save', 'Greška pri spremanju tipa plaćanja.'),
    handleDeletePaymentType: prolaz('post', '/admin/payment_types/delete', 'Greška pri brisanju tipa plaćanja.'),
    handleListDeviceSerialNumbersAdmin: prolaz('get', '/admin/device_serial_numbers', 'Greška pri dohvatu serijskih brojeva.'),
    handleSaveDeviceSerialNumber: prolaz('post', '/admin/device_serial_numbers/save', 'Greška pri spremanju serijskog broja.'),
    handleDeleteDeviceSerialNumber: prolaz('post', '/admin/device_serial_numbers/delete', 'Greška pri brisanju serijskog broja.'),
};
