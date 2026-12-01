const { getIntegrationsConfigData } = require('../configSyncController');
const { dohvatiPostavke } = require('./seopSettings');

// Koji se SEOP servis koristi: novi REST (upute ver2) ili stari SOAP
// (PlovKarte.svc). Odlučuje stupac seop_settings.protokol, koji admin mijenja
// u portalu (Sistem -> SEOP servis); dok je prazan vrijedi akd.seop.protokol iz
// integrations_configs, a bez ičega REST.
const izConfiga = () => (getIntegrationsConfigData()?.akd?.seop?.protokol === 'soap' ? 'soap' : 'rest');

async function stanjeProtokola() {
    const postavke = await dohvatiPostavke();
    const izBaze = postavke?.protokol === 'soap' || postavke?.protokol === 'rest' ? postavke.protokol : null;
    return {
        protokol: izBaze || izConfiga(),
        izvor: izBaze ? 'portal' : 'config',
        config: izConfiga(),
    };
}

const protokol = async () => (await stanjeProtokola()).protokol;
const koristiSoap = async () => (await protokol()) === 'soap';

module.exports = { protokol, koristiSoap, stanjeProtokola };
