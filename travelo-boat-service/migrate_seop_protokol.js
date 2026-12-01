// seop_settings.protokol — izbor SEOP servisa (rest | soap, prazno = config).
// Boat servis se diže sa sync({ alter: false }), pa stupac ne nastaje sam.
// Pokrenuti PRIJE restarta boat servisa s novim modelom, inače čitanje
// postavki padne na nepostojećem stupcu. Idempotentno.
const { syncDatabaseConfigData, getDatabaseConfigData } = require("./controllers/configSyncController");
const { initSequelize, getSequelize } = require("./config/database");

(async () => {
    await syncDatabaseConfigData();
    await initSequelize(await getDatabaseConfigData());
    await getSequelize().query(`ALTER TABLE seop_settings ADD COLUMN IF NOT EXISTS protokol varchar(255) NULL`);
    console.log("✓ seop_settings.protokol");
    process.exit(0);
})().catch((e) => {
    console.error("FAIL:", e);
    process.exit(1);
});
