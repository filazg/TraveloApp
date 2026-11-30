const axios = require('axios');
const { getCoreServiceConfigData } = require('../../configServices/configSyncController');

const searchTicketsController = async (params = {}) => {
    try {
        const coreConfigData = await getCoreServiceConfigData();
        const response = await axios.get(
            coreConfigData.services.transactions.url + '/tickets_search',
            { params }
        );
        return response.data;
    } catch (error) {
        console.log('searchTicketsController error:', error?.message || error);
        return { status: 500, data: { tickets: [], total: 0 } };
    }
};

const getTicketsPdfController = async (order_uuid, params = {}) => {
    const coreConfigData = await getCoreServiceConfigData();
    return axios.get(
        coreConfigData.services.transactions.url + '/tickets_pdf/' + order_uuid,
        {
            // Kanal odreduje predlozak, a copy/operator/uredaj se prenose jer
            // ponovni ispis iz portala treba dobiti oznaku kopije.
            params: { ...params, channel: params.channel || 'URED' },
            responseType: 'arraybuffer',
            validateStatus: () => true,
        }
    );
};

const cancelTicketsBackendController = async (data) => {
    try {
        const coreConfigData = await getCoreServiceConfigData();
        const response = await axios.post(
            coreConfigData.services.transactions.url + '/cancel_tickets',
            data,
            { validateStatus: () => true }
        );
        return { status: response.status, body: response.data };
    } catch (error) {
        console.log('cancelTicketsBackendController error:', error?.message || error);
        return { status: 500, body: { data: { message: error.message } } };
    }
};

// Prebacivanje karata na drugi polazak — zatvara staru kartu i vezuje je na
// novu. Racun razlike ide odvojeno, kroz uobicajeni put prodaje.
const transferTicketsBackendController = async (data) => {
    try {
        const coreConfigData = await getCoreServiceConfigData();
        const response = await axios.post(
            coreConfigData.services.transactions.url + '/transfer_tickets',
            data,
            { validateStatus: () => true }
        );
        return { status: response.status, body: response.data };
    } catch (error) {
        console.log('transferTicketsBackendController error:', error?.message || error);
        return { status: 500, body: { data: { message: error.message } } };
    }
};
// Validirane karte po danu/razdoblju validacije. Status i poruka (npr. 400 za
// krivi datum) prenose se portalu.
const validatedTicketsController = async (params = {}) => {
    const coreConfigData = await getCoreServiceConfigData();
    const response = await axios.get(
        coreConfigData.services.transactions.url + '/validated_tickets',
        { params, validateStatus: () => true }
    );
    return { status: response.status, body: response.data };
};

module.exports = { validatedTicketsController, searchTicketsController, cancelTicketsBackendController, transferTicketsBackendController, getTicketsPdfController };
