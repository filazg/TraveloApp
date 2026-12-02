const https = require('https');
const tls = require('tls');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { getIntegrationsConfigData } = require('../configSyncController');
const { zapisiPoziv, kontekstZapisa } = require('../../helpers/akdLog');
const { loadP12 } = require('./seopCrypto');
const { dohvatiPostavke } = require('./seopSettings');

// SEOP PlovKarte REST (AKD „Upute za brodare" ver2). Prijava je samo
// klijentskim certifikatom pri spajanju (mTLS) — nema logina, lozinke ni
// Bearer tokena.
//
// Osnovni URL u konfiguraciji je cijela putanja do metoda, npr.
// https://demo-seop.akd.hr/plovkarte/api/v1/plovkarte — upute izostavljaju
// prefiks /plovkarte, a bez njega server prihvati certifikat pa šuti ili
// prekine vezu.

const MAPA_CERT = path.join(__dirname, '..', '..', 'cert');
const razrijesiPutanju = (ime) => {
    if (!ime) return null;
    return ime.includes('/') || ime.includes('\\')
        ? path.resolve(__dirname, '..', '..', ime)
        : path.join(MAPA_CERT, ime);
};

const ROK_MS = 30000;

async function osnovniUrl(postavke) {
    const cfg = getIntegrationsConfigData()?.akd?.seop || {};
    const env = postavke.environment === 'prod' ? 'prod' : 'test';
    const url = env === 'prod' ? cfg.rest_url_prod : cfg.rest_url_test;
    if (!url) throw new Error(`akd.seop.rest_url_${env} nije postavljen u integrations_configs`);
    if (/\.svc/i.test(url)) {
        throw new Error(`akd.seop.rest_url_${env} još pokazuje na stari SOAP servis (${url}) — treba REST adresa`);
    }
    return { env, url: url.replace(/\/+$/, '') };
}

// Poslovni ishod koji SEOP vrati uz 4xx stiže kao ProblemDetails
// ({ type, title, status, detail }); `detail` je ono što treba vidjeti.
const izProblema = (podaci) => {
    if (!podaci || typeof podaci !== 'object') return null;
    if (!('title' in podaci) && !('detail' in podaci)) return null;
    return {
        status: podaci.status ?? null,
        naslov: podaci.title || null,
        opis: podaci.detail || podaci.title || null,
    };
};

// Jedan poziv prema SEOP-u. Kroz ovu točku prolaze SVI pozivi (provjere,
// dojave, test veze), pa se ovdje i zapisuju.
//
// Vraća { httpStatus, podaci, problem, sirovo }. Mrežna greška se baca —
// pozivatelj (red u transactions servisu) tada pokušava ponovno.
async function pozoviSeop({ metoda, httpMetoda = 'POST', putanja, tijelo = null, upit = null, kontekst = {} }) {
    const zapoceto = Date.now();
    const postavke = await dohvatiPostavke();
    const { env, url: osnova } = await osnovniUrl(postavke);

    const p12Path = razrijesiPutanju(postavke.p12_file);
    if (!p12Path) throw new Error('Klijentski certifikat za SEOP nije postavljen');
    const { keyPem, certPem } = loadP12(p12Path, postavke.p12_password || '');

    const u = new URL(osnova + putanja);
    if (upit) {
        for (const [k, v] of Object.entries(upit)) {
            if (v !== null && v !== undefined && v !== '') u.searchParams.set(k, String(v));
        }
    }
    const json = tijelo === null ? null : JSON.stringify(tijelo);

    const opts = {
        method: httpMetoda,
        host: u.hostname,
        port: u.port || 443,
        path: u.pathname + u.search,
        key: keyPem,
        cert: certPem,
        timeout: ROK_MS,
        rejectUnauthorized: postavke.tls_reject_unauthorized === true,
        headers: {
            Accept: 'application/json',
            Connection: 'close',
            ...(json !== null ? {
                'Content-Type': 'application/json; charset=utf-8',
                'Content-Length': Buffer.byteLength(json, 'utf8'),
            } : {}),
        },
    };

    // AKD-ov CA se DODAJE ugrađenim korijenima: poslužitelj nosi javni Sectigo
    // certifikat, a AKDCA-DEMO je izdavatelj našeg klijentskog certifikata.
    const caPath = razrijesiPutanju(postavke.ca_file);
    if (caPath) {
        try {
            opts.ca = [...tls.rootCertificates, fs.readFileSync(caPath, 'utf8')];
            opts.rejectUnauthorized = true;
        } catch (e) {
            console.log('CA lanac se ne moze procitati, ostaju samo ugradeni korijeni:', e.message);
        }
    }

    const zapisi = (dodatno) => zapisiPoziv({
        sustav: 'SEOP',
        metoda,
        okolina: env,
        trajanje_ms: Date.now() - zapoceto,
        zahtjev: `${httpMetoda} ${u.pathname}${u.search}${json !== null ? '\n' + json : ''}`,
        ...kontekstZapisa(kontekst),
        ...dodatno,
    });

    return await new Promise((resolve, reject) => {
        const req = https.request(opts, (resp) => {
            const chunks = [];
            resp.on('data', (c) => chunks.push(c));
            resp.on('end', () => {
                const sirovo = Buffer.concat(chunks).toString('utf8');
                let podaci = null;
                try { podaci = sirovo ? JSON.parse(sirovo) : null; } catch (e) { podaci = null; }
                const uspjeh = resp.statusCode >= 200 && resp.statusCode < 300;
                // Neke metode (npr. 404 na provjeri) umjesto ProblemDetails vrate
                // samo JSON tekst poruke.
                const problem = uspjeh ? null : (izProblema(podaci)
                    || { status: resp.statusCode, naslov: null, opis: (typeof podaci === 'string' ? podaci : sirovo) || null });
                // 401/403 stižu bez tijela: certifikat je prošao TLS, ali nije
                // ovlašten za poslovne pozive (AKD ga nije vezao uz brodara).
                if (problem && !problem.opis && (resp.statusCode === 401 || resp.statusCode === 403)) {
                    problem.opis = `SEOP je odbio certifikat (HTTP ${resp.statusCode}) — pristup za ovaj certifikat i OIB nije omogućen`;
                }
                // Akcija (utrošak, storno, isplovljenje) i uz 200 može vratiti
                // poruku bez transakcije, ili poruku uz txID ranije transakcije
                // — oboje je odbijanje, ne uspjeh.
                const odbijeno = uspjeh && podaci && typeof podaci === 'object' && 'txID' in podaci
                    && (podaci.txID === null || podaci.txID === undefined
                        || (typeof podaci.poruka === 'string' && podaci.poruka.trim() !== ''));
                zapisi({
                    ok: uspjeh && !odbijeno,
                    http_status: resp.statusCode,
                    greska_kod: problem ? String(problem.status ?? resp.statusCode) : null,
                    greska_opis: problem ? problem.opis : (odbijeno ? podaci.poruka || null : null),
                    odgovor: sirovo,
                });
                resolve({ httpStatus: resp.statusCode, podaci, problem, sirovo });
            });
        });
        req.on('timeout', () => req.destroy(Object.assign(new Error(`SEOP nije odgovorio u ${ROK_MS / 1000} s`), { code: 'ETIMEDOUT' })));
        req.on('error', (e) => {
            zapisi({ ok: false, greska_kod: e?.code || 'VEZA', greska_opis: e?.message || String(e) });
            reject(e);
        });
        if (json !== null) req.write(json, 'utf8');
        req.end();
    });
}

module.exports = { pozoviSeop };
