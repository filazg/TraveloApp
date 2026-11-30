// Sidrena (bazna) cijena po relaciji plovidbenog reda: anchor_price i
// anchor_price_date na timetable_prices. Servis se dize sa
// `sync({ alter: false })`, pa stupci iz modela ne nastaju sami. Isti stupci
// postoje u boat, sales i web-sales bazi — prodajne kopije ih dobivaju
// sinkronizacijom iz boat servisa.
//
// Pokretanje:  node migrate_timetable_prices_anchor.js
const { Sequelize, QueryTypes } = require("sequelize");
const { syncCoreServiceConfigData, syncDatabaseConfigData, getDatabaseConfigData } = require("./controllers/configSyncController");

(async () => {
    await syncCoreServiceConfigData();
    await syncDatabaseConfigData();
    const cfg = await getDatabaseConfigData();
    if (!cfg?.db_pass) {
        throw new Error("control-service nije vratio lozinku baze — provjeri DB_PASS u njegovoj okolini");
    }
    console.log(`baza: ${cfg.db_name} @ ${cfg.db_host}`);
    const sequelize = new Sequelize(cfg.db_name, cfg.db_username, cfg.db_pass, {
        host: cfg.db_host,
        port: cfg.db_port,
        dialect: "postgres",
        dialectOptions: { decimalNumbers: true, ssl: { require: true, rejectUnauthorized: false } },
        logging: false,
    });

    try {
        await sequelize.authenticate();
        await sequelize.query(`ALTER TABLE timetable_prices ADD COLUMN IF NOT EXISTS anchor_price DECIMAL;`);
        await sequelize.query(`ALTER TABLE timetable_prices ADD COLUMN IF NOT EXISTS anchor_price_date DATE;`);
        const [stanje] = await sequelize.query(
            `SELECT COUNT(*)::int AS ukupno, COUNT(anchor_price)::int AS sa_sidrenom FROM timetable_prices`,
            { type: QueryTypes.SELECT }
        );
        console.log(`timetable_prices: ${stanje.ukupno} redaka, sa sidrenom cijenom: ${stanje.sa_sidrenom}`);
    } finally {
        await sequelize.close();
    }
})().catch((e) => {
    console.error("migracija pukla:", e.message);
    process.exit(1);
});
