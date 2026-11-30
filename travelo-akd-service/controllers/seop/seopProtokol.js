const { getIntegrationsConfigData } = require('../configSyncController');

// Koji se SEOP servis koristi: novi REST (upute ver2) ili stari SOAP
// (PlovKarte.svc). Bira se u integrations_configs, akd.seop.protokol
// ("rest" | "soap"); bez postavke ide REST.
const protokol = () => (getIntegrationsConfigData()?.akd?.seop?.protokol === 'soap' ? 'soap' : 'rest');
const koristiSoap = () => protokol() === 'soap';

module.exports = { protokol, koristiSoap };
