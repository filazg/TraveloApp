const express = require('express')
const app = express()
const cors = require('cors');
const bodyParser = require('body-parser');
require('dotenv').config();

// Produkcija: tajne ne smiju pasti na rezervne vrijednosti iz koda (one su u
// repou). Bez njih servis odbija start — bolje glasan ispad nego tiha rupa.
if (process.env.APP_ENV === 'prod') {
    const nedostaje = ['MONRI_MERCHANT_KEY', 'MONRI_AUTHENTICITY_TOKEN'].filter((k) => !process.env[k]);
    if (nedostaje.length) {
        console.error('[web-sales] APP_ENV=prod, a nisu postavljeni: ' + nedostaje.join(', ') + ' — servis se ne pokreće.');
        process.exit(1);
    }
}

const { syncDatabaseConfigData, getDatabaseConfigData, syncCoreServiceConfigData, getCoreServiceConfigData, syncChannelServiceConfigData, getChannelServiceConfigData } = require('./controllers/configSyncController');
const { initSequelize } = require('./config/database');
const { syncModels, initModels } = require('./dbModels');
const { travelo_subscriber } = require('./controllers/subscriberController');
const { syncHarborsDataController, syncLinesDataController, syncAllRoutesDataController } = require('./controllers/syncControllers/syncBoatServiceController');
const { syncBusinessPremisesController } = require('./controllers/syncControllers/syncBackofficeControllers');

app.use(express.json({ limit: "10mb" }))
app.use(bodyParser.json({ limit: "10mb" }))
app.set('trust proxy', 1);

app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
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