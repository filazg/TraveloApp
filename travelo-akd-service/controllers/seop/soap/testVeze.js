const { dohvatiPostavke, urlZaOkolinu } = require('../seopSettings');
const { callSeop } = require('./soapClient');

// Test veze za stari SOAP servis (DohvatiDatVremIzDB).
const seopTestVezeController = async (_req, res) => {
    try {
        const postavke = await dohvatiPostavke({ svjeze: true });
        if (postavke.environment === 'mock') {
            return res.json({
                status: 200,
                data: { ok: false, message: 'Okolina je "mock" — prema SEOP-u se ništa ne šalje.' },
            });
        }
        if (!postavke.p12_file) {
            return res.json({
                status: 200,
                data: { ok: false, message: 'Klijentski certifikat nije učitan.' },
            });
        }

        const odgovor = await callSeop({
            method: 'DohvatiDatVremIzDB',
            bodyXml: '<seop:DohvatiDatVremIzDB/>',
        });
        const ok = odgovor.httpStatus === 200 && !odgovor.fault;
        res.json({
            status: 200,
            data: {
                ok,
                url: urlZaOkolinu(postavke),
                environment: postavke.environment,
                http: odgovor.httpStatus,
                message: ok
                    ? 'Veza radi — SEOP je odgovorio.'
                    : (odgovor.fault?.opis || odgovor.fault?.reason || 'SEOP nije prihvatio poziv.'),
                odgovor: odgovor.parsed || null,
            },
        });
    } catch (error) {
        console.log('seopTestVezeController error:', error?.message || error);
        res.json({ status: 200, data: { ok: false, message: error.message } });
    }
};

module.exports = { seopTestVezeController };
