// Naziv sidrene cijene na web prodaji: channel_settings.anchor_price_label i
// anchor_price_label_en (Administracija → Web prodaja → Prikaz na web prodaji).
//
// Backoffice se diže sa `sync({ alter: true })`, ali na to se ne može osloniti:
// sync stane na prvoj tablici koju ne može uskladiti (npr. prazan uuid u
// business_premises) i do channel_settings ne stigne, a backoffice sa starijim
// kodom na istoj bazi (VM i lokalni dev dijele bazu) stupce koje ne poznaje
// pri svom pokretanju obriše. Zato se stupci dodaju i ovdje. Idempotentno.
//
// Pokretanje:  node migrate_channel_settings_anchor_label.js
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
        await sequelize.query(`ALTER TABLE channel_settings ADD COLUMN IF NOT EXISTS anchor_price_label VARCHAR(255);`);
        await sequelize.query(`ALTER TABLE channel_settings ADD COLUMN IF NOT EXISTS anchor_price_label_en VARCHAR(255);`);
        const stupci = await sequelize.query(
            `SELECT column_name FROM information_schema.columns
              WHERE table_name = 'channel_settings' AND column_name LIKE 'anchor_price_label%'`,
            { type: QueryTypes.SELECT }
        );
        console.log(`channel_settings: ${stupci.map((s) => s.column_name).join(", ")}`);
    } finally {
        await sequelize.close();
    }
})().catch((e) => {
    console.error("migracija pukla:", e.message);
    process.exit(1);
});
