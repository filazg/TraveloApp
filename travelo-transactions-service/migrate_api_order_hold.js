// Drzanje mjesta za API narudzbe: api_orders.seats_reserved, hold_expires_at,
// seats_released_at. Servis se dize sa sync({ alter: false }), pa ih treba
// dodati ovako. Idempotentno (IF NOT EXISTS). Pokrenuti PRIJE restarta servisa.
const { syncDatabaseConfigData, getDatabaseConfigData } = require("./controllers/configSyncController");
const { initSequelize, getSequelize } = require("./config/database");

(async () => {
    await syncDatabaseConfigData();
    await initSequelize(await getDatabaseConfigData());
    const sequelize = getSequelize();
    await sequelize.query(`ALTER TABLE api_orders ADD COLUMN IF NOT EXISTS seats_reserved BOOLEAN NOT NULL DEFAULT false`);
    await sequelize.query(`ALTER TABLE api_orders ADD COLUMN IF NOT EXISTS hold_expires_at TIMESTAMPTZ`);
    await sequelize.query(`ALTER TABLE api_orders ADD COLUMN IF NOT EXISTS seats_released_at TIMESTAMPTZ`);
    console.log("  · kolone api_orders.seats_reserved, hold_expires_at, seats_released_at");
    process.exit(0);
})().catch((e) => {
    console.error("FAIL:", e);
    process.exit(1);
});
