const { koristiSoap } = require('./seopProtokol');
const rest = require('./seopDojave');
const restPPP = require('./provjeriPPP');
const soap = require('./soap/seopDojave');
const soapPPP = require('./soap/provjeriPPP');

// Jedno ulazno mjesto za pozive prema SEOP-u. Odluka REST/SOAP donosi se pri
// svakom pozivu, pa promjena postavke proradi bez restarta.
const izbor = (r, s) => async (...args) => ((await koristiSoap()) ? s : r)(...args);

module.exports = {
    dojaviProdajuOPK: izbor(rest.dojaviProdajuOPK, soap.dojaviProdajuOPK),
    dojaviProdajuPPK: izbor(rest.dojaviProdajuPPK, soap.dojaviProdajuPPK),
    dojaviCvikanje: izbor(rest.dojaviCvikanje, soap.dojaviCvikanje),
    ponistiCvikanje: izbor(rest.ponistiCvikanje, soap.ponistiCvikanje),
    dojaviIsplovljenje: izbor(rest.dojaviIsplovljenje, soap.dojaviIsplovljenje),
    provjeriPPP: izbor(restPPP.provjeriPPP, soapPPP.provjeriPPP),
};
