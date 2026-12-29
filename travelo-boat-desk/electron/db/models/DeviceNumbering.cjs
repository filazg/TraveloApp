const Sequelize = require('sequelize');
const { sequelize } = require("../index.cjs")

// Dokle je stigla numeracija pojedinog naplatnog uređaja na ovom računalu.
//
// Zapisuje se pri uklanjanju uparivanja, kad se lokalni računi maknu. Sljedeći
// broj računa inače se čita iz lokalnih računa, pa bi ponovno uparivanje istog
// uređaja krenulo od 1 i ponovilo već izdane fiskalne brojeve.
//
// Tablica se NE briše pri uklanjanju uparivanja (vidi unpairingService).
const deviceNumberingModel = sequelize.define('device_numbering', {
    id:{
        type: Sequelize.INTEGER,
        primaryKey: true,
        autoIncrement: true
    },
    billing_device_uuid:{
        type: Sequelize.STRING,
        allowNull: false
    },
    year:{
        type: Sequelize.INTEGER,
        allowNull: false
    },
    next_invoice_no:{
        type: Sequelize.INTEGER,
        allowNull: false
    },
    next_invoice_fiskal_no:{
        type: Sequelize.INTEGER,
        allowNull: false
    },
},{
    freezeTableName: true
})

module.exports = { deviceNumberingModel }
