const axios = require('axios')
const { getModels } = require("../../dbModels");
const { getCoreServiceConfigData } = require("../configSyncController");
const { getSequelize } = require("../../config/database");

// Kljuc zakljucavanja u bazi: kopiju djelatnika osvjezava jedan po jedan.
const LOCK_SYNC_USERS = 937001


// Osvjezavaju je event, start servisa i periodicni prolaz, i to na svakom app
// VM-u nad istom bazom. Zato sve ide u jednoj transakciji: prijava nikad ne vidi
// praznu tablicu, a neuspjeh ostavlja staru kopiju. Zakljucavanje je prije
// dohvata da stariji odgovor ne prebrise noviji (npr. tek promijenjenu lozinku).
const syncUsersDataController = async()=>{
    try {
        const { UsersModel,UsersPermissionsModel } = getModels();
        const coreConfigData = await getCoreServiceConfigData() 
        await getSequelize().transaction(async (t)=>{
            await getSequelize().query('SELECT pg_advisory_xact_lock(:kljuc)', { replacements:{ kljuc:LOCK_SYNC_USERS }, transaction:t })
            const response = await axios.get(coreConfigData.services.backoffice.url + '/users', { timeout:20000 })
            // Backoffice gresku vraca kao HTTP 200 bez popisa djelatnika.
            const users = response.data?.data?.users
            if(!Array.isArray(users) || !users.length) throw new Error('backoffice nije vratio djelatnike')
            const permissionsToAdd = users.filter((u)=>u.is_active).flatMap((u)=>u.permissions || [])
            // destroy, ne truncate: truncate bi do kraja transakcije blokirao prijave.
            await UsersModel.destroy({ where:{}, transaction:t })
            await UsersModel.bulkCreate(users, { transaction:t })
            await UsersPermissionsModel.destroy({ where:{}, transaction:t })
            await UsersPermissionsModel.bulkCreate(permissionsToAdd, { transaction:t })
        })
    } catch (error) {
        console.log('syncUsersDataController error:', error?.message || error)
    }
}

const syncTerminalsDataController = async()=>{
    try {
        const { TerminalsModel } = getModels();
        const coreConfigData = await getCoreServiceConfigData() 
        const response = await axios.get(coreConfigData.services.backoffice.url + '/billing_devices')
        await TerminalsModel.truncate()
        await TerminalsModel.bulkCreate(response.data.data.billing_devices)
        return
    } catch (error) {
        console.log(error)
    }
}

const syncPartnersWebUsersDataController = async () => {
    try {
        const { PartnersWebUsersModel } = getModels();
        const coreConfigData = await getCoreServiceConfigData();
        const response = await axios.get(coreConfigData.services.backoffice.url + '/partners_web_users');
        await PartnersWebUsersModel.truncate();
        const rows = response.data?.data?.partners_web_users || [];
        if (rows.length) await PartnersWebUsersModel.bulkCreate(rows);
    } catch (error) {
        console.log('syncPartnersWebUsersDataController error:', error?.message || error);
    }
};

const syncPartnersApiUsersDataController = async () => {
    try {
        const { PartnersApiUsersModel } = getModels();
        const coreConfigData = await getCoreServiceConfigData();
        const response = await axios.get(coreConfigData.services.backoffice.url + '/partners_api_users');
        await PartnersApiUsersModel.truncate();
        const rows = response.data?.data?.partners_api_users || [];
        if (rows.length) await PartnersApiUsersModel.bulkCreate(rows);
    } catch (error) {
        console.log('syncPartnersApiUsersDataController error:', error?.message || error);
    }
};

module.exports = {
    syncUsersDataController,
    syncTerminalsDataController,
    syncPartnersWebUsersDataController,
    syncPartnersApiUsersDataController,
}