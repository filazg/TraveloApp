// Test provjere povlastice (SEOP) na okruzenju, bez SSH-a.
//
// Ide kroz javnu rutu web prodaje: /web_sale/check_island_card ->
// web-sales -> akd /povlastica/provjeri -> SEOP (protokol iz portala,
// Sistem -> SEOP servis). Dokazuje cijeli lanac s VM-a, ukljucivo tunel.
//
// Pokretanje:  node deploy/test_seop_provjera.js [baseUrl]
//   default baseUrl: https://webbookingtest.krilo.hr/web_sale
//
// Pravilo: "mock": true u odgovoru znaci da provjera nije isla na AKD
// (akd.seop.environment u integrations_configs.<APP_ENV>.json).

const BASE = (process.argv[2] || 'https://webbookingtest.krilo.hr/web_sale').replace(/\/$/, '');

// Linija 645 Hvar: HR479 -> HR364 (referentna ruta iz ranijih testova)
const RUTA_HVAR = { line_no: '645', departure_harbor_code: 'HR479', arrival_harbor_code: 'HR364' };

const SLUCAJEVI = [
    { naziv: 'Referentna kartica 2915207 (Hvar, 07B)', body: { card_no: '2915207', route: RUTA_HVAR },
      ocekuj: { status: 200, ima_pravo: true, otok: 'Hvar' } },
    { naziv: 'Demo kartica 3647335 (Hvar, 03Kb)', body: { card_no: '3647335', route: RUTA_HVAR },
      ocekuj: { status: 200 } },
    { naziv: 'Demo kartica 3232079 (Korcula - drugi otok)', body: { card_no: '3232079', route: RUTA_HVAR },
      ocekuj: { status: 200 } },
    { naziv: 'Javna sluzba 6004250 (svi otoci, 21B)', body: { card_no: '6004250', route: RUTA_HVAR },
      ocekuj: { status: 200 } },
    { naziv: 'Po OIB-u (3647335 / 06311663974)', body: { oib: '06311663974', route: RUTA_HVAR },
      ocekuj: { status: 200 } },
    { naziv: 'Nepostojeca kartica 1111111', body: { card_no: '1111111', route: RUTA_HVAR },
      ocekuj: { status: 200, ima_pravo: false } },
    { naziv: 'Bez identifikatora -> 400', body: { route: RUTA_HVAR },
      ocekuj: { status: 400 } },
    { naziv: 'Bez rute -> 400', body: { card_no: '2915207' },
      ocekuj: { status: 400 } },
];

const zovi = async (body) => {
    const t0 = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 40000);
    try {
        const r = await fetch(`${BASE}/check_island_card`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: ctrl.signal,
        });
        const json = await r.json().catch(() => ({}));
        return { status: r.status, data: json?.data || json, ms: Date.now() - t0 };
    } catch (e) {
        return { status: 0, data: { message: e.message }, ms: Date.now() - t0 };
    } finally {
        clearTimeout(timer);
    }
};

(async () => {
    console.log(`SEOP provjera -> ${BASE}\n`);
    let pali = 0;
    let mock = false;
    for (const s of SLUCAJEVI) {
        const r = await zovi(s.body);
        const d = r.data || {};
        const greske = [];
        for (const [k, v] of Object.entries(s.ocekuj)) {
            const dobiveno = k === 'status' ? r.status : d[k];
            if (dobiveno !== v) greske.push(`${k}=${JSON.stringify(dobiveno)} (ocekivano ${JSON.stringify(v)})`);
        }
        if (d.mock === true) mock = true;
        const ok = greske.length === 0;
        if (!ok) pali++;
        const sazetak = r.status === 200
            ? `ima_pravo=${d.ima_pravo} popust=${d.popust_postotak ?? '-'}% pravo=${d.pravo_na_pp ?? '-'} otok=${d.otok ?? '-'} mock=${d.mock}`
            : `${d.message || ''}`;
        console.log(`${ok ? 'OK  ' : 'PAO '} ${s.naziv}  [${r.status}, ${r.ms} ms]`);
        console.log(`     ${sazetak}`);
        if (d.poruka) console.log(`     poruka: ${d.poruka}`);
        if (!ok) console.log(`     ! ${greske.join('; ')}`);
    }
    console.log(`\n${SLUCAJEVI.length - pali}/${SLUCAJEVI.length} prolazi${mock ? '  — UPOZORENJE: neki odgovori su mock (nije islo na AKD)' : ''}`);
    process.exit(pali ? 1 : 0);
})();
