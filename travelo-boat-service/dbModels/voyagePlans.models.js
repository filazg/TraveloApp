const { DataTypes } = require("sequelize");

// Plan plovidbe: tko plovi kojim brodom u kojem razdoblju. Kapetan i članovi
// posade su korisnici portala. Kapetan modul svakom od njih prikazuje samo
// plovidbe broda na koji je planiran, i to unutar razdoblja plana.
//
// Brod u planu je podatak za posadu — brod na samom polasku i dalje postavlja
// dispečer (departures.boat_uuid). Plovidba se posadi prikazuje kad je brod na
// polasku upravo brod iz njenog plana.
module.exports = (sequelize) => {
    const VoyagePlansModel = sequelize.define(
        "voyage_plans",
        {
            id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
            uuid: { type: DataTypes.STRING, allowNull: false, unique: true },
            boat_uuid: { type: DataTypes.STRING, allowNull: false },
            boat_name: { type: DataTypes.STRING, allowNull: true },
            // Uključivo s obje strane, oblik YYYY-MM-DD.
            date_from: { type: DataTypes.DATEONLY, allowNull: false },
            date_to: { type: DataTypes.DATEONLY, allowNull: false },
            note: { type: DataTypes.TEXT, allowNull: true },
            is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
            updated_by: { type: DataTypes.STRING, allowNull: true },
        },
        { tableName: "voyage_plans" }
    );

    // Članovi plana. Uloga KAPETAN (točno jedan po planu) ili POSADA; funkcija
    // je slobodan opis (strojar, mornar, …).
    const VoyagePlanMembersModel = sequelize.define(
        "voyage_plan_members",
        {
            id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
            plan_uuid: { type: DataTypes.STRING, allowNull: false },
            user_uuid: { type: DataTypes.STRING, allowNull: false },
            user_name: { type: DataTypes.STRING, allowNull: true },
            uloga: { type: DataTypes.STRING, allowNull: false, defaultValue: "POSADA" },
            funkcija: { type: DataTypes.STRING, allowNull: true },
        },
        {
            tableName: "voyage_plan_members",
            indexes: [{ fields: ["plan_uuid"] }, { fields: ["user_uuid"] }],
        }
    );

    return { VoyagePlansModel, VoyagePlanMembersModel };
};
