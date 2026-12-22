const express = require('express');

// Produkcija: tajne ne smiju pasti na rezervne vrijednosti iz koda (one su u
// repou). Bez njih servis odbija start — bolje glasan ispad nego tiha rupa.
if (process.env.APP_ENV === 'prod') {
    const nedostaje = ['JWT_SECRET'].filter((k) => !process.env[k]);
    if (nedostaje.length) {
        console.error('[channel-api] APP_ENV=prod, a nisu postavljeni: ' + nedostaje.join(', ') + ' — servis se ne pokreće.');
        process.exit(1);
    }
}
const bodyParser = require('body-parser');
const {
    syncChannelServiceConfigData,
    syncCoreServiceConfigData,
    syncMainServiceConfigData,
    getChannelServiceConfigData,
} = require('./controllers/configServices/configSyncController');

const app = express();

// Trust nginx (single hop) so req.ip / X-Forwarded-For is the real client.
app.set('trust proxy', 1);

// Log svakog zahtjeva partnera (Sistem → API partneri) — prije parsiranja
// tijela, da se zabilježi i zahtjev s neispravnim JSON-om.
const { apiLog } = require('./middlewares/apiLog');
app.use(apiLog);

app.use(express.json({ limit: "10mb" }));
app.use(bodyParser.json({ limit: "10mb" }));

const startService = async () => {
    try {
        await syncChannelServiceConfigData();
        await syncCoreServiceConfigData();
        await syncMainServiceConfigData();
        const config = await getChannelServiceConfigData();
        const router = require('./routes/routes');
        app.use('/', router);
        app.listen(config.services.api.port, () =>
            console.log('API SERVICE started on port ' + config.services.api.port)
        );
    } catch (error) {
        console.log(error);
    }
};

startService();
