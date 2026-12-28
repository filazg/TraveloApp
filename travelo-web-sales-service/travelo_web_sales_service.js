const express = require('express')
const app = express()
const cors = require('cors');
const bodyParser = require('body-parser');
require('dotenv').config();

// Produkcija bez Monri podataka: servis radi (sinkronizacija, javna stranica,
// webshop pregled), ali plaćanje je isključeno i povratni pozivi se odbijaju —
// rezervne testne vrijednosti iz koda se na produkciji NE koriste
// (helpers/monriPayment.js). Upis env-a + restart uključuje plaćanje.
if (process.env.APP_ENV === 'prod') {
    const nedostaje = ['MONRI_MERCHANT_KEY', 'MONRI_AUTHENTICITY_TOKEN', 'MONRI_FORM_URL'].filter((k) => !process.env[k]);
    if (nedostaje.length) {
        console.error('[web-sales] UPOZORENJE: nisu postavljeni ' + nedostaje.join(', ') + ' — plaćanje karticom u webshopu je ISKLJUČENO.');
    }
}

const { syncDatabaseConfigData, getDatabaseConfigData, syncCoreServiceConfigData, getCoreServiceConfigData, syncChannelServiceConfigData, getChannelServiceConfigData, syncMainServiceConfigData } = require('./controllers/configSyncController');
const { initSequelize } = require('./config/database');
const { syncModels, initModels } = require('./dbModels');
const { travelo_subscriber } = require('./controllers/subscriberController');
const { syncHarborsDataController, syncLinesDataController, syncAllRoutesDataController } = require('./controllers/syncControllers/syncBoatServiceController');
const { syncBusinessPremisesController } = require('./controllers/syncControllers/syncBackofficeControllers');

app.use(express.json({ limit: "10mb" }))
app.use(bodyParser.json({ limit: "10mb" }))
app.set('trust proxy', 1);

// Na produkciji (APP_ENV=prod) samo PUBLIC_ORIGINS; lokalne mreže i testne
// domene samo izvan produkcije.
const PROD = process.env.APP_ENV === 'prod';
const JAVNI_ORIGINI = String(process.env.PUBLIC_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);
app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    if (JAVNI_ORIGINI.includes(origin)) return callback(null, true);
    if (PROD) return callback(null, false);
    if (/^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?$/.test(origin)) {
      return callback(null, true);
    }
    if (/^https:\/\/(bookingtest|webbookingtest)\.krilo\.hr(:\d+)?$/.test(origin)) {
      return callback(null, true);
    }
    return callback(null, false);
  },
  credentials: true,
}));

const syncData = ()=>{
    syncHarborsDataController()
    syncLinesDataController()
    syncAllRoutesDataController()
    syncBusinessPremisesController()
}

const startService = async ()=>{
    try {
        await syncChannelServiceConfigData()
        await syncMainServiceConfigData()
        await syncCoreServiceConfigData()
        await syncDatabaseConfigData()
        const config = await getChannelServiceConfigData()
        const databseConfig = await getDatabaseConfigData()
        await initSequelize(databseConfig);
        const models = initModels();
        app.locals.models = models;
        await syncModels({ alter: false });
        const router = require('./routes/routes');
        app.use('/', router);
        // Ključevi Web Page API-ja iz portala (Sistem → Web Page API) — osvježavanje svake minute.
        require('./helpers/webPageKljucevi').pokreni()
        travelo_subscriber('travelo_web_sales_service')
        syncData()
        app.listen(config.services.web_sales.port, console.log('WEB SALES SERVICE started on port ' + config.services.web_sales.port));
    } catch (error) {
        console.log(error)
        // Start nije uspio (najčešće baza) — izađi da ga pm2 restarta.
        // Bez ovoga proces ostaje "online", ali nikad ne otvori svoj port,
        // pa svaki poziv puca s 500 i izgleda kao greška u aplikaciji.
        process.exit(1);
    }
}

startService()