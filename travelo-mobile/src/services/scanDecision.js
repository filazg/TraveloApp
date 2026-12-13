// Odluka o očitanoj karti na ukrcaju — čista funkcija, bez zvukova, prijava
// poslužitelju i stanja ekrana. Ekran (SaleScreen) je zove i prema ishodu
// radi ostalo; simulacija scenarija (scripts/simulacijaValidacije.js) zove
// istu funkciju, pa test provjerava pravu logiku, a ne njezinu kopiju.

// Extract HH:MM from string like "DD/MM/YYYY HH:MM" or "DD.MM.YYYY.HH:MM" or already "HH:MM".
export const timeOnly = (s) => {
    if (!s) return '';
    const m = /(\d{1,2}):(\d{2})/.exec(String(s));
    return m ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
};

// Datum na DD/MM/YYYY. Plovidbeni red drži "28/08/2026", karta "28.08.2026. 10:00",
// a backend zna vratiti i ISO — bez svođenja na isti oblik usporedba datuma
// karte i polaska nikad ne prolazi.
export const datumSamo = (v) => {
    const s = String(v || '').trim();
    if (!s) return '';
    const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
    const dmy = /^(\d{1,2})[.\/](\d{1,2})[.\/](\d{4})/.exec(s);
    if (dmy) return `${dmy[1].padStart(2, '0')}/${dmy[2].padStart(2, '0')}/${dmy[3]}`;
    return s.slice(0, 10);
};

const datumKljuc = (d) => (d ? d.split('/').reverse().join('') : '');

/**
 * @param {object} p
 * @param {object|null} p.local          očitana karta (lokalno ili s poslužitelja), null = nije nađena
 * @param {Array}  p.voyageRoutes        rute (noge) polaska na kojem djelatnik stoji
 * @param {object} p.voyage              odabrani polazak ({ departure_date, ... })
 * @param {Array}  p.salesRoutes         sve rute na uređaju (za rutu karte s drugog polaska)
 * @param {object} p.fromHarbor          odabrana ulazna luka ({ id, name })
 * @param {string} p.fromTime            vrijeme polaska iz ulazne luke (HH:MM)
 * @param {Function} p.nadjiPovezane     (order_uuid, ticket_uuid) => nevalidirane karte iste narudžbe
 * @returns {{ kind: 'not_found'|'canceled'|'wrong_voyage'|'already'|'auto'|'confirm', confirm?: object }}
 */
export const odluciOcitanje = ({
    local, voyageRoutes = [], voyage = null, salesRoutes = [], fromHarbor = null, fromTime = '',
    nadjiPovezane = () => [],
}) => {
    if (!local) return { kind: 'not_found' };

    const voyageRouteUuids = voyageRoutes.map((r) => String(r.uuid));
    // voyageRouteUuids je filtriran po (timetable_uuid, sequence, date), pa
    // pogodak na route_uuid potvrđuje i polazak i datum.
    const voyageMismatch = Boolean(
        voyageRouteUuids.length
        && local.route_uuid
        && !voyageRouteUuids.includes(String(local.route_uuid))
    );
    // Karta bez route_uuid: usporedi datum polaska.
    const dateMismatch = Boolean(
        !local.route_uuid
        && local.departure_planed
        && voyage?.departure_date
        && datumSamo(local.departure_planed) !== datumSamo(voyage.departure_date)
    );

    // Iznimka: isti dan i ista relacija, drugi polazak (i druge linije) —
    // djelatnik sam odobrava ukrcaj.
    const ticketRoute = voyageMismatch
        ? salesRoutes.find((r) => String(r.uuid) === String(local.route_uuid))
        : null;
    // Ruta karte ne mora postojati na uređaju — podaci padaju na samu kartu.
    const ticketDate = datumSamo(ticketRoute?.departure_date || local.departure_planed);
    const ticketDepId = ticketRoute?.departure_harbor_id ?? local.departure_harbor_id;
    const ticketArrId = ticketRoute?.arrival_harbor_id ?? local.arrival_harbor_id;
    const ticketLineCode = String(ticketRoute?.line_code || local.line_code || '');
    const istaRelacija = (r) => String(r.departure_harbor_id) === String(ticketDepId)
        && String(r.arrival_harbor_id) === String(ticketArrId);

    const otherVoyageSameRelation = Boolean(
        (voyageMismatch || dateMismatch)
        && voyageRoutes.some((r) => datumSamo(r.departure_date) === ticketDate && istaRelacija(r))
    );
    // Karta za kasniji datum iste relacije — putnik putuje ranije nego što je
    // kupio. Ne odbija se, ali traži potvrdu djelatnika. Prošli datumi se odbijaju.
    const datumOvogPolaska = datumSamo(voyageRoutes[0]?.departure_date || voyage?.departure_date);
    const futureSameRelation = Boolean(
        (voyageMismatch || dateMismatch)
        && !otherVoyageSameRelation
        && ticketDate
        && datumOvogPolaska
        && datumKljuc(ticketDate) > datumKljuc(datumOvogPolaska)
        && voyageRoutes.some(istaRelacija)
    );
    const otherLine = Boolean(
        (otherVoyageSameRelation || futureSameRelation)
        && ticketLineCode
        && voyageRoutes.length
        && String(voyageRoutes[0].line_code) !== ticketLineCode
    );

    // Storno ima prednost pred provjerom polaska — važnije je da je karta vraćena.
    if (local.is_canceled) return { kind: 'canceled' };
    if ((voyageMismatch || dateMismatch) && !otherVoyageSameRelation && !futureSameRelation) {
        return { kind: 'wrong_voyage' };
    }
    if (local.status === 'validated' || local.validate_data) return { kind: 'already' };

    const harborMismatch = Boolean(
        fromHarbor
        && local.departure_harbor_id
        && String(local.departure_harbor_id) !== String(fromHarbor.id)
    );
    const related = nadjiPovezane(local.order_uuid, local.ticket_uuid) || [];

    // Obična valjana karta validira se odmah; potvrda samo kad djelatnik ima
    // što odlučiti (kriva luka, drugi polazak/datum, povezane karte).
    if (!harborMismatch && !otherVoyageSameRelation && !futureSameRelation && related.length === 0) {
        return { kind: 'auto' };
    }
    return {
        kind: 'confirm',
        confirm: {
            harborMismatch,
            expectedHarborName: local.departure_harbor_name,
            selectedHarborName: fromHarbor?.name || '',
            otherVoyage: otherVoyageSameRelation || futureSameRelation,
            futureDate: futureSameRelation,
            ticketDateText: futureSameRelation ? ticketDate.replace(/\//g, '.') + '.' : '',
            currentDateText: futureSameRelation ? datumOvogPolaska.replace(/\//g, '.') + '.' : '',
            otherLine,
            ticketLineName: String(ticketRoute?.line_name || local.line_name || local.line_code || ''),
            currentLineName: String(voyageRoutes[0]?.line_name || voyage?.line_name || ''),
            ticketVoyageTime: timeOnly(ticketRoute?.departure_time) || timeOnly(local.departure_planed),
            currentVoyageTime: fromTime || '',
            related,
        },
    };
};
