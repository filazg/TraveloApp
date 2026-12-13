// Simulacija validacije na ukrcaju — svi scenariji kroz PRAVU funkciju odluke
// (src/services/scanDecision.js), ne kroz kopiju logike.
//
// Pokretanje:  node scripts/simulacijaValidacije.mjs
//
// Polazak: linija 9602, 14.12.2026. 15:00, Split → Milna → Hvar; djelatnik
// stoji u Splitu. Ništa se ne šalje poslužitelju i ništa se ne mijenja na
// uređaju — samo se provjerava odluka za svako očitanje.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ovdje = path.dirname(fileURLToPath(import.meta.url));
const izvor = path.join(ovdje, '..', 'src', 'services', 'scanDecision.js');
// Modul je ES (export), a projekt nije "type: module" — kopija s .mjs nastavkom.
const tmp = path.join(os.tmpdir(), `scanDecision-${process.pid}.mjs`);
fs.copyFileSync(izvor, tmp);
const { odluciOcitanje } = await import(pathToFileURL(tmp).href);
fs.unlinkSync(tmp);

// ---- Polazak na kojem djelatnik stoji ----
const SPLIT = 1, MILNA = 2, HVAR = 3, VIS = 9;
const ruta = (uuid, dep, arr, datum, linija = '9602', vrijeme = '15:00') => ({
    uuid, departure_harbor_id: dep, arrival_harbor_id: arr, departure_date: datum,
    line_code: linija, line_name: `Linija ${linija}`, departure_time: `${datum} ${vrijeme}`,
});
const voyageRoutes = [
    ruta('R-SM', SPLIT, MILNA, '14/12/2026'),
    ruta('R-SH', SPLIT, HVAR, '14/12/2026'),
    ruta('R-MH', MILNA, HVAR, '14/12/2026'),
];
const voyage = { departure_date: '14/12/2026', line_name: 'Linija 9602' };
// Rute koje uređaj zna osim svog polaska (isti dan, drugi polasci).
const salesRoutes = [
    ...voyageRoutes,
    ruta('R-SM-0700', SPLIT, MILNA, '14/12/2026', '9602', '07:00'),
    ruta('R-SM-9605', SPLIT, MILNA, '14/12/2026', '9605', '10:30'),
];
const fromHarbor = { id: SPLIT, name: 'Split' };

const karta = (o) => ({
    ticket_uuid: o.uuid || `T-${Math.random().toString(16).slice(2, 8)}`,
    ticket_code: o.code || 'ABC123',
    ticket_type_name: 'Redovna',
    order_uuid: o.order || 'O-1',
    route_uuid: 'route' in o ? o.route : 'R-SM',
    departure_harbor_id: o.dep ?? SPLIT,
    arrival_harbor_id: o.arr ?? MILNA,
    departure_harbor_name: o.depName || 'Split',
    departure_planed: o.planed || '14.12.2026. 15:00',
    line_code: o.line || '9602',
    status: o.status || 'active',
    validate_data: o.validated || null,
    is_canceled: !!o.canceled,
});
const povezane = (n) => () => Array.from({ length: n }, (_, i) => karta({ uuid: `P-${i}` }));

// ---- Scenariji: [opis, karta, očekivani ishod, dodatni uvjeti na potvrdu] ----
const S = [
    ['Karta ne postoji', null, 'not_found'],
    ['Obična valjana karta, ovaj polazak i luka', karta({}), 'auto'],
    ['Valjana karta, relacija Split→Hvar istog polaska', karta({ route: 'R-SH', arr: HVAR }), 'auto'],
    ['Već validirana karta', karta({ status: 'validated', validated: '2026-12-14T14:50:00Z' }), 'already'],
    ['Stornirana karta', karta({ canceled: true }), 'canceled'],
    ['Stornirana karta za drugi datum (storno ima prednost)', karta({ canceled: true, route: 'R-X', planed: '20.12.2026. 15:00' }), 'canceled'],
    ['Narudžba s još 2 nevalidirane karte', karta({}), 'confirm', { related: 2 }, povezane(2)],
    ['Kriva luka ukrcaja (karta iz Milne, djelatnik u Splitu)', karta({ route: 'R-MH', dep: MILNA, arr: HVAR, depName: 'Milna' }), 'confirm', { harborMismatch: true }],
    ['Isti dan, ista relacija, raniji polazak 07:00', karta({ route: 'R-SM-0700', planed: '14.12.2026. 07:00' }), 'confirm', { otherVoyage: true, futureDate: false, otherLine: false }],
    ['Isti dan, ista relacija, druga linija 9605', karta({ route: 'R-SM-9605', line: '9605', planed: '14.12.2026. 10:30' }), 'confirm', { otherVoyage: true, otherLine: true, futureDate: false }],
    ['Kasniji datum (20.12.), ista relacija', karta({ route: 'R-SM-2012', planed: '20.12.2026. 15:00' }), 'confirm', { futureDate: true, otherVoyage: true, otherLine: false, ticketDateText: '20.12.2026.' }],
    ['Kasniji datum, ista relacija, druga linija 9605', karta({ route: 'R-SM-2012-9605', line: '9605', planed: '20.12.2026. 10:30' }), 'confirm', { futureDate: true, otherLine: true }],
    ['Kasniji datum, ista relacija + 1 povezana karta', karta({ route: 'R-SM-2012', planed: '20.12.2026. 15:00' }), 'confirm', { futureDate: true, related: 1 }, povezane(1)],
    ['Kasniji datum, ali već validirana', karta({ route: 'R-SM-2012', planed: '20.12.2026. 15:00', status: 'validated', validated: '2026-12-13T10:00:00Z' }), 'already'],
    ['Kasniji datum, relacija Split→Hvar (postoji na ovom polasku)', karta({ route: 'R-SH-2012', arr: HVAR, planed: '20.12.2026. 15:00' }), 'confirm', { futureDate: true }],
    ['Kasniji datum, druga relacija (Split→Vis)', karta({ route: 'R-SV-2012', arr: VIS, planed: '20.12.2026. 15:00' }), 'wrong_voyage'],
    ['Kasniji datum, druga godina (05.01.2027.)', karta({ route: 'R-SM-0501', planed: '05.01.2027. 15:00' }), 'confirm', { futureDate: true, ticketDateText: '05.01.2027.' }],
    ['Prošli datum (10.12.), ista relacija', karta({ route: 'R-SM-1012', planed: '10.12.2026. 15:00' }), 'wrong_voyage'],
    ['Isti dan, druga relacija koje nema na polasku (Split→Vis)', karta({ route: 'R-SV', arr: VIS }), 'wrong_voyage'],
    ['Karta bez route_uuid, isti datum', karta({ route: null }), 'auto'],
    ['Karta bez route_uuid, kasniji datum, ista relacija', karta({ route: null, planed: '20.12.2026. 15:00' }), 'confirm', { futureDate: true }],
    ['Karta bez route_uuid, prošli datum', karta({ route: null, planed: '10.12.2026. 15:00' }), 'wrong_voyage'],
    ['Datum karte u ISO obliku (2026-12-20), ista relacija', karta({ route: 'R-SM-2012', planed: '2026-12-20T15:00:00' }), 'confirm', { futureDate: true }],
];

let prolaz = 0;
const greske = [];
for (const [opis, local, ocekivano, uvjeti = {}, nadjiPovezane = () => []] of S) {
    const r = odluciOcitanje({ local, voyageRoutes, voyage, salesRoutes, fromHarbor, fromTime: '15:00', nadjiPovezane });
    const problemi = [];
    if (r.kind !== ocekivano) problemi.push(`ishod ${r.kind}, očekivano ${ocekivano}`);
    for (const [k, v] of Object.entries(uvjeti)) {
        const stvarno = k === 'related' ? (r.confirm?.related || []).length : r.confirm?.[k];
        if (stvarno !== v) problemi.push(`${k}=${JSON.stringify(stvarno)}, očekivano ${JSON.stringify(v)}`);
    }
    const oznaka = problemi.length ? 'GREŠKA' : 'ok    ';
    const detalj = r.kind === 'confirm'
        ? ' [' + [
            ...['harborMismatch', 'otherVoyage', 'futureDate', 'otherLine'].filter((k) => r.confirm[k]),
            ...(r.confirm.related.length ? [`povezane ${r.confirm.related.length}`] : []),
        ].join(', ') + ']'
        : '';
    console.log(`${oznaka} ${opis.padEnd(62)} → ${r.kind}${detalj}`);
    if (problemi.length) greske.push(`${opis}: ${problemi.join('; ')}`);
    else prolaz++;
}
console.log(`\n${prolaz}/${S.length} scenarija prolazi.`);
if (greske.length) {
    console.log('\nNe prolazi:\n- ' + greske.join('\n- '));
    process.exit(1);
}
