const { DataTypes } = require("sequelize");

// Objavljene verzije terminalskih aplikacija (desk / mobile) i koliko je
// nadogradnja hitna. Upisuje se u modulu Sistem → Verzije aplikacija.
//
// Terminal pri svakom javljanju (heartbeat /login/terminalReport) dobije
// "pravilo" izračunato iz SVIH aktivnih zapisa novijih od svoje verzije:
//   - najnovija verzija (što mu se nudi),
//   - najviša razina među njima (ako je preskočio kritičnu, ostaje kritično
//     iako je najnovija tek obavijest).
//
// Razine (od najblaže):
//   obavijest   — traka s obaviješću, operater je može zatvoriti
//   preporuceno — traka ostaje vidljiva dok se ne nadogradi
//   vazno       — traka + upozorenje pri svakoj prijavi; ako je zadan `rok`,
//                 nakon roka se ponaša kao kritično
//   kriticno    — nova prodaja zabranjena dok se ne nadogradi (zatvaranje
//                 smjene i slanje računa i dalje rade)
module.exports = (sequelize) => {
    const AppVersionsModel = sequelize.define(
        "app_versions",
        {
            id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
            // 'desk' | 'mobile'
            client: { type: DataTypes.STRING, allowNull: false },
            version: { type: DataTypes.STRING, allowNull: false },
            level: { type: DataTypes.STRING, allowNull: false, defaultValue: "obavijest" },
            // Poruka operateru (što donosi / zašto treba nadograditi).
            message: { type: DataTypes.TEXT, allowNull: true },
            // Samo za razinu 'vazno': od tog trenutka vrijedi kao 'kriticno'.
            rok: { type: DataTypes.DATE, allowNull: true },
            // Mobile: APK na vlastitom feedu (/mobile-updates/<file_name>).
            // Desk: nije potrebno — instalaciju vuče electron-updater s feeda.
            file_name: { type: DataTypes.STRING, allowNull: true },
            file_sha256: { type: DataTypes.STRING, allowNull: true },
            file_size: { type: DataTypes.BIGINT, allowNull: true },
            // Adresa s koje uređaj preuzima APK: puna (Spaces) ili putanja na
            // domeni gatewaya (/mobile-updates/…, disk na testu).
            file_url: { type: DataTypes.STRING(1000), allowNull: true },
            is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
            created_by: { type: DataTypes.STRING, allowNull: true },
        },
        { freezeTableName: true, tableName: "app_versions", timestamps: true },
    );
    return { AppVersionsModel };
};
