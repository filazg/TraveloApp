const { DataTypes } = require("sequelize");

// AKD certifikati (SEOP, MOSI) KRIPTIRANI — kad radi više app VM-ova, certifikat
// učitan kroz portal na jednom VM-u mora stići i na ostale. Kriptira i
// dekriptira akd servis ključem iz env AKD_CERT_KEY (samo na VM-ovima); ovdje je
// samo kriptirani zapis, pa baza ni dump bez tog ključa ne otkrivaju privatni
// ključ. Bez AKD_CERT_KEY (test, jedan VM) tablica ostaje prazna.
module.exports = (sequelize) => {
    const AkdCertFilesModel = sequelize.define(
        "akd_cert_files",
        {
            id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
            // Ime datoteke u akd/cert (bez putanje).
            name: { type: DataTypes.STRING, allowNull: false, unique: true },
            // "v1:<iv>:<tag>:<podaci>" (base64, AES-256-GCM).
            sadrzaj: { type: DataTypes.TEXT, allowNull: false },
            // sha256 izvorne datoteke — po njemu akd zna treba li je preuzeti.
            sha256: { type: DataTypes.STRING, allowNull: false },
        },
        { freezeTableName: true, tableName: "akd_cert_files", timestamps: true },
    );
    return { AkdCertFilesModel };
};
