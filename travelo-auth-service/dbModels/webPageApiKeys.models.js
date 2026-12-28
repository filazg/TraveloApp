const { DataTypes } = require("sequelize");

// Ključevi Web Page API-ja (javna web stranica klijenta, npr. krilo.hr) —
// Sistem → Web Page API. web-sales ih provjerava u zaglavlju x-api-key.
//
// Sam ključ se NE čuva: samo njegov SHA-256 (key_hash) i prvih nekoliko znakova
// (key_prefix) za prepoznavanje u popisu. Pun ključ se prikaže jednom, pri
// izradi. Tko izgubi ključ, dobije novi (stari se ukine).
//
// allowed_origins: adrese stranica (https://krilo.hr,https://www.krilo.hr) s
// kojih preglednik smije zvati API (CORS). Pozivi s poslužitelja nemaju Origin
// i ne ovise o tome.
module.exports = (sequelize) => {
    const WebPageApiKeysModel = sequelize.define(
        "web_page_api_keys",
        {
            id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
            naziv: { type: DataTypes.STRING, allowNull: false },
            key_hash: { type: DataTypes.STRING(64), allowNull: false, unique: true },
            key_prefix: { type: DataTypes.STRING(16), allowNull: false },
            allowed_origins: { type: DataTypes.TEXT, allowNull: true },
            is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
            last_used_at: { type: DataTypes.DATE, allowNull: true },
            calls_total: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
            created_by: { type: DataTypes.STRING, allowNull: true },
        },
        { freezeTableName: true, tableName: "web_page_api_keys", timestamps: true },
    );
    return { WebPageApiKeysModel };
};
