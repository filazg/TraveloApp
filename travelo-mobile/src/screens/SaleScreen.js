import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Keyboard,
    Modal,
    SafeAreaView,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import useNatrag from '../components/useNatrag';
import { syncData, syncBuyersThunk } from '../store/slices/syncSlice';
import { voyageData, clearVoyage } from '../store/slices/voyageSlice';
import { authData } from '../store/slices/authSlice';
import { finalizeSaleThunk, salesData, clearLastInvoice, syncPendingSalesThunk, refreshPendingCountThunk } from '../store/slices/salesSlice';
import {
    fetchVoyageTicketsThunk, validateScanThunk, validationData, clearScanResult,
    getCachedTicket, updateCachedTicket, findRelatedTickets, addTicketsToCache,
    lookupTicketRemote, jeStaraKarta,
    listCachedTickets,
} from '../store/slices/validationSlice';
import api from '../api/client';
import { payByCard, TX_SALE } from '../services/cardPayment';
import { prijaviPokusaj, zabiljeziOcitanje, validirajOdmah } from '../services/validationAttempts';
import { javiValidaciju } from '../services/lanSync';
import { popustBezMreze, cijenaPovlastene, primijeniStupanj, POPUSTI_POVJERENJE, otocnaCijenaZaPravo, nemaCijeneZaPravo } from '../services/seopOffline';
import { ENDPOINTS } from '../api/config';
import { loadAllBuyers, saveBuyer, syncAddressbook, findTicketByUuidOrCode, loadValidationLogForRoutes } from '../db/repo';
import { scanOnce, onScan } from '../device/scanner';
import { startScan as akdStartScan, stopScan as akdStopScan, onCardRead as akdOnCardRead, hideKeyboard as akdHideKeyboard, akdCardAvailable } from '../device/akdCard';
import { printReceipt as printReceiptFn, printTickets as printTicketsFn, printMerchantSlip as printMerchantSlipFn } from '../device/printSale';
import { ucitajIspisZaTrgovca } from '../services/softposProvider';
import { predvidiOznakuRacuna } from '../store/localSale';
import { playSuccess as soundSuccess, playPrompt as soundPrompt, playError as soundError } from '../device/sound';

// Razlozi izdavanja otočne bez provjere (Kontrola → Greške s povlaštenim
// karticama). Ključevi moraju odgovarati onima na backendu/portalu.
// Oznaka i vrijednost jedno uz drugo; parovi se slažu u red i prelamaju po
// širini. Isti raspored kao na blagajni (SubsidisedTicketsSelect), da isti
// podatak na oba uređaja izgleda isto.
function SitnoPolje({ oznaka, vrijednost }) {
    if (!vrijednost) return null;
    return (
        <View style={islandStyles.polje}>
            <Text style={islandStyles.poljeOznaka}>{oznaka}</Text>
            <Text style={islandStyles.poljeVrijednost}>{vrijednost}</Text>
        </View>
    );
}

// Popust na povjerenje (POPUSTI_POVJERENJE, seopOffline.js) — isti izbor kao na
// blagajni. Bez potvrđenog prava odluku donosi operater i ona se bilježi kao
// njegova (`popust_izvor: 'povjerenje'`).

const RAZLOZI_GRESKE = [
    { kljuc: 'nemoguce_ocitati', naziv: 'Nemoguće očitati karticu' },
    { kljuc: 'kartica_ostecena', naziv: 'Kartica oštećena' },
    { kljuc: 'greska_oprema', naziv: 'Greška na opremi' },
    { kljuc: 'prekid_komunikacije', naziv: 'Prekid u komunikaciji' },
];
import HomeButton from '../components/HomeButton';
import ExtraTicketsModal, { kljucDodatne } from '../components/ExtraTicketsModal';
import {
    ALIGN, STYLE, bindPrinter, commitPrinterBuffer, cutPaper, enterPrinterBuffer, exitPrinterBuffer,
    getPrinterStatus, initPrinter, lineWrap, printQRCode, printRawQR, printText, setAlignment, setFontSize,
    setHeatingParams, setPrinterStyle, sunmiPrinterAvailable, waitPrinterIdle,
} from '../device/printer';
import { colors, shadows, layout } from '../theme/colors';
import CashChangeModal from '../components/CashChangeModal';
import { ucitajIzracunOstatka, jeGotovina } from '../services/izracunOstatka';
import LoadingOverlay from '../components/LoadingOverlay';
import { poruka } from '../components/AppDialog';
import { odluciOcitanje, timeOnly, datumSamo } from '../services/scanDecision';
import { getUpdatePolicy } from '../services/updatePolicy';

const fmtEUR = (n) => `${(Number(n) || 0).toFixed(2)} €`;

// Extract ordered unique harbors from a voyage's legs.
// Returns [{ id, name, order }] sorted by leg departure order.
const harborsFromVoyage = (voyage) => {
    if (!voyage?.legs?.length) return [];
    const legs = voyage.legs.slice().sort(
        (a, b) => Number(a.departure_harbor_order) - Number(b.departure_harbor_order)
    );
    const out = [];
    const seen = new Set();
    const push = (id, name, order) => {
        if (seen.has(id)) return;
        seen.add(id);
        out.push({ id, name, order });
    };
    legs.forEach((l, i) => {
        if (i === 0) push(l.departure_harbor_id, l.departure_harbor_name, Number(l.departure_harbor_order));
        push(l.arrival_harbor_id, l.arrival_harbor_name, Number(l.arrival_harbor_order));
    });
    return out;
};

export default function SaleScreen() {
    const dispatch = useDispatch();
    const sync = useSelector(syncData);
    const voyage = useSelector(voyageData);
    const auth = useSelector(authData);
    const sales = useSelector(salesData);
    const validation = useSelector(validationData);
    const v = voyage.selected;

    // Mode: 'sale' = prodaja karata; 'validate' = ulazna validacija pri ukrcaju.
    const [mode, setMode] = useState('sale');
    // Uredaj koji ne validira nema sto prebacivati — ostaje samo prodaja.
    // Zadano je da smije, jer je to dosadasnje ponasanje svih uredaja.
    const smijeValidirati = sync.basicData?.billing_device_can_validate !== false;
    // Uredaj na vratima radi obrnuto: samo ocitava, prodaje nema.
    const samoValidator = sync.basicData?.billing_device_validator_only === true && smijeValidirati;
    const nacin = samoValidator ? 'validate' : (smijeValidirati ? mode : 'sale');

    const harbors = useMemo(() => harborsFromVoyage(v), [v]);
    const [fromIdx, setFromIdx] = useState(0);
    const [toIdx, setToIdx] = useState(harbors.length > 1 ? 1 : 0);
    const [qtyByType, setQtyByType] = useState({});
    // Dodatne karte (dojenče) po roditelju: { `${tipRoditelja}|${tipDodatne}`: broj }.
    const [extraQty, setExtraQty] = useState({});
    // Za koje se vrste roditelja otvara prozor dodatnih karata (niz uuid-a).
    const [extrasZa, setExtrasZa] = useState(null);
    const [scanResult, setScanResult] = useState(null); // { code, at }
    // Zeleno "VALIDIRANO" se samo zatvara nakon 2 s — djelatnik ne mora tapkati
    // između putnika. Crvene i žute poruke (odbijeno, već validirano) i ekran
    // s gumbima ostaju dok ih djelatnik ne zatvori, da odbijena karta ne promakne.
    // Zatvara se samo isto očitanje (`at`); novo očitanje u međuvremenu ostaje.
    useEffect(() => {
        // S upozorenjem (dio karata nije prošao) ostaje dok ga djelatnik ne zatvori.
        if (scanResult?.result?.kind !== 'validated' || scanResult?.result?.upozorenje) return undefined;
        const ovo = scanResult.at;
        const t = setTimeout(() => {
            setScanResult((trenutno) => (trenutno?.at === ovo ? null : trenutno));
        }, 2000);
        return () => clearTimeout(t);
    }, [scanResult]);
    const [paymentMethodUuid, setPaymentMethodUuid] = useState(null);
    // Otočne karte u košarici — svaka kao zaseban entry s SEOP metadata.
    const [islandTickets, setIslandTickets] = useState([]);
    const [islandModalOpen, setIslandModalOpen] = useState(false);
    const islandInputRef = useRef(null);
    const [islandCardNo, setIslandCardNo] = useState('');
    // Cip se ne da uvijek procitati, a putnik ponekad iskaznicu nema kod sebe.
    // SEOP prima i OIB i broj iksice, pa se bira sto se upisuje.
    const [islandIdType, setIslandIdType] = useState('card_no');
    // Provjera koja nije uspjela zbog mreze nije isto sto i odbijena
    // provjera: putnik stoji na vratima, a karta se mora prodati. SEOP to
    // predvida (uvijekProdaj), pa se pamti zasto prava nema.
    const [islandOffline, setIslandOffline] = useState(false);
    const [islandPratnja, setIslandPratnja] = useState(false);
    const [islandChecking, setIslandChecking] = useState(false);
    const [islandResult, setIslandResult] = useState(null);
    const [islandError, setIslandError] = useState(null);
    // Podaci nositelja s očitane iskaznice (kao na desku): ime, OIB, otok, pravo.
    const [islandCardInfo, setIslandCardInfo] = useState(null);
    // Sustav za rucni upis. Cip sustav javlja sam (SEOP obitelji / MOSI), pa se
    // ovaj izbor koristi samo kad se broj upisuje.
    const [rucniSustav, setRucniSustav] = useState('SEOP');
    // Kad se pravo ne može potvrditi (kartica se ne da očitati/provjeriti), otočna
    // se izdaje na povjerenje, ali djelatnik mora upisati razlog + napomenu.
    const [greskaRazlog, setGreskaRazlog] = useState(null);
    const [greskaNapomena, setGreskaNapomena] = useState('');
    const [povjerenjePopust, setPovjerenjePopust] = useState(0);

    // Sve route_uuid-ovi koji pripadaju odabranom polasku — koristi se za fetch
    // svih karata polaska iz svih prodajnih kanala (validacija scope).
    const voyageRoutes = useMemo(() => {
        if (!v) return [];
        return (sync.salesRoutes || [])
            .filter((r) => r.timetable_uuid === v.timetable_uuid
                && r.sequence === v.sequence
                && r.departure_date === v.departure_date);
    }, [v, sync.salesRoutes]);
    const voyageRouteUuids = useMemo(() => voyageRoutes.map((r) => r.uuid), [voyageRoutes]);

    // Default payment method = first active sync'd one.
    useEffect(() => {
        if (!paymentMethodUuid && sync.paymentMethods?.length) {
            setPaymentMethodUuid(sync.paymentMethods[0].uuid);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sync.paymentMethods]);

    // Background scanner lifecycle. Routes scan po trenutnom modu — sale samo
    // pokaže kod, validate dispatcha validateScanThunk.
    const modeRef = useRef(mode);
    useEffect(() => { modeRef.current = nacin; }, [nacin]);

    useEffect(() => {
        dispatch(refreshPendingCountThunk());
        // NAPOMENA: background onScan (broadcast) listener je uklonjen. Sunmi V2s
        // u keyboard output modu emitira I broadcast I keystrokes za isti scan —
        // broadcast stigne prvi, keystrokes ~1-2s kasnije, što je u validaciji
        // rezultiralo sa "VALIDIRANO" pa "VEĆ VALIDIRANO" pop-upima. Sad koristimo
        // samo TextInput keystroke pristup (u ValidationPanel).
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Izdvojena logika obrade scan-a — koristi se iz hardware listener-a i
    // iz kamera-based scanOnce() gumba.
    // Polazak na kojem djelatnik stoji: noga koja kreće iz odabrane ulazne luke,
    // a ako se ne prepozna, prva noga polaska. Poslužitelj zna kojoj vožnji
    // karta pripada, ali ne i gdje je očitana.
    const rutaOcitanja = () => {
        const izLuke = voyageRoutes.find((r) => String(r.departure_harbor_id) === String(fromHarbor?.id));
        return (izLuke || voyageRoutes[0])?.uuid || null;
    };

    const processScan = async (code) => {
        if (!code) return;
        // Dok je otvoren modal "Otočna iskaznica", ignoriraj sve scan eventove —
        // Sunmi V2s NFC dispatch može emitirati UID čipa u hidden scan TextInput
        // što bi pucalo u "Karta nije pronađena" reject. NFC modul (TapLinx) ima
        // vlastiti put za otočne iskaznice, ne kroz scan listener.
        if (islandModalOpen) return;
        // Cijela provjera na poslužitelju (dohvat karte + validacija) stane u
        // 0,8 s — djelatnik na vratima ne čeka dulje.
        const pocetak = Date.now();
        try {
            const ticketUuid = String(code || '').split(';')[0].trim();
            let local = getCachedTicket(ticketUuid);
            // Fallback: ako u memory cache-u nema (Validacija tab ne uključuje
            // svjeze prodane karte ili je polazak prebačen), pogledaj lokalnu
            // SQLite bazu — tu su SVE mobile prodaje od ovog terminala.
            if (!local) {
                try {
                    const dbTicket = await findTicketByUuidOrCode(ticketUuid);
                    if (dbTicket) {
                        local = dbTicket;
                        addTicketsToCache([dbTicket]); // ubaci u memory za sljedeći put
                    }
                } catch (_) {}
            }
            // Karta s drugog polaska nije u lokalnom cacheu — uređaj drži samo
            // karte polaska na kojem radi. Zato se za tu jednu kartu pita
            // poslužitelj. Bez mreže ostaje "nije pronađena". Ne ide u cache
            // polaska da ne pokvari brojače validiranih karata tog polaska.
            if (!local) {
                local = await lookupTicketRemote(ticketUuid);
            }
            // Odluka je izdvojena u čistu funkciju (services/scanDecision) —
            // ista se pokreće i u simulaciji scenarija. Ovdje ostaju samo
            // sporedni učinci: zvuk, prijava poslužitelju, validacija.
            const odluka = odluciOcitanje({
                local,
                voyageRoutes,
                voyage: v,
                salesRoutes: sync.salesRoutes || [],
                fromHarbor,
                fromTime,
                nadjiPovezane: findRelatedTickets,
            });

            let result;
            if (odluka.kind === 'not_found') {
                result = { kind: 'reject', message: 'Karta nije pronađena za ovaj polazak.' };
                // I ocitanje koje nije naslo kartu je dogadaj na vratima — ostaje
                // u povijesti uredaja s onim sto je procitano.
                zabiljeziOcitanje({
                    ticketCode: ticketUuid,
                    outcome: 'not_found',
                    operator: imeOperatera(),
                    routeUuid: rutaOcitanja(),
                });
                soundError();
            } else if (odluka.kind === 'canceled') {
                result = { kind: 'reject', message: 'Karta je stornirana i ne vrijedi.', ticket: local };
                // Pokušaj ukrcaja storniranom kartom je nalaz za kontrolu.
                prijaviPokusaj({
                    ticketUuid: local.ticket_uuid,
                    ticketCode: local.ticket_code,
                    ticketType: local.ticket_type_name,
                    scanned: code,
                    terminalUuid: sync.basicData?.billing_device_uuid,
                    operator: imeOperatera(),
                    outcome: 'canceled',
                    routeUuid: rutaOcitanja(),
                });
                soundError();
            } else if (odluka.kind === 'wrong_voyage') {
                result = { kind: 'reject', message: 'Karta nije za ovaj polazak.', ticket: local };
                // Poslužitelju se ne javlja (poziv bi je validirao), ali trag
                // ostaje u povijesti uređaja.
                zabiljeziOcitanje({
                    ticketUuid: local.ticket_uuid,
                    ticketCode: local.ticket_code,
                    ticketType: local.ticket_type_name,
                    outcome: 'wrong_voyage',
                    operator: imeOperatera(),
                    routeUuid: rutaOcitanja(),
                });
                soundError();
            } else if (odluka.kind === 'already') {
                // Ako je kartu validirao drugi uređaj (stiglo otvorenom vezom),
                // djelatnik vidi gdje i kada.
                result = {
                    kind: 'already',
                    ticket: local,
                    // Vrijeme validacije prikazuje se uvijek, uređaj samo kad je to bio drugi.
                    prva: (local.validirao || local.validate_data)
                        ? { terminal_name: local.validirao || null, validated_at: local.validate_data || null }
                        : null,
                };
                // Ponovno očitanje validirane karte je sukob koji kontrola traži.
                prijaviPokusaj({
                    ticketUuid: local.ticket_uuid,
                    ticketCode: local.ticket_code,
                    ticketType: local.ticket_type_name,
                    scanned: code,
                    terminalUuid: sync.basicData?.billing_device_uuid,
                    operator: imeOperatera(),
                    outcome: 'already_validated',
                    routeUuid: rutaOcitanja(),
                });
                soundError();
            } else if (odluka.kind === 'auto') {
                // Obična valjana karta — validira se odmah, bez klika (uz
                // poslužitelj kao suca, vidi doValidate).
                // Ako je dohvat karte potrošio rok, odlučuje uređaj odmah (kao bez mreže).
                const preostalo = Math.max(0, 800 - (Date.now() - pocetak));
                const rez = await doValidate([local], code, null, preostalo);
                result = rezultatValidacije(rez, local);
            } else {
                result = { kind: 'confirm', ticket: local, ...odluka.confirm };
                soundPrompt();
            }
            setScanResult({ code, at: new Date(), result });
        } catch (err) {
            console.warn('[processScan] error:', err?.message || err);
        }
    };

    // Poslužitelj operatera zapisuje kao tekst; objekt mu ruši zapis o pokušaju.
    const imeOperatera = () => (auth.operator
        ? `${auth.operator.user_name || ''} ${auth.operator.user_surname || ''}`.trim()
        : null);

    // Validira jednu ili više karata — lokalni cache + prijava poslužitelju.
    // Validira jednu ili više karata. Poslužitelj je sudac kad je mreža tu
    // (validirajOdmah, rok 0,8 s): karta koju je drugi skener već pustio
    // vraća se kao "već validirano". Bez mreže odlučuje uređaj, kao i dosad.
    const doValidate = async (tickets, scanned, napomena, rokMs) => {
        const nowIso = new Date().toISOString();
        const terminalUuid = sync.basicData?.billing_device_uuid;
        const ishodi = await Promise.all(tickets.map((t) => validirajOdmah({
            ticketUuid: t.ticket_uuid,
            ticketCode: t.ticket_code,
            ticketType: t.ticket_type_name,
            // Otisak vrijedi samo za očitanu kartu; ostale iz iste narudžbe
            // djelatnik pušta zajedno s njom, a njihov papir nitko nije čitao.
            scanned: scanned && t.ticket_uuid === tickets[0]?.ticket_uuid ? scanned : null,
            kada: nowIso,
            terminalUuid,
            operator: imeOperatera(),
            // Karta propustena iako je za drugi polazak — djelatnik je tako
            // odlucio, ali u povijesti to mora ostati vidljivo.
            note: napomena || null,
            routeUuid: rutaOcitanja(),
        }, rokMs).catch(() => ({ status: 'offline', validateData: nowIso }))));
        const rez = { ok: [], already: [], rejected: [] };
        tickets.forEach((t, i) => {
            const o = ishodi[i] || {};
            if (o.status === 'already') {
                updateCachedTicket(t.ticket_uuid, { status: 'validated', validate_data: o.validateData || nowIso });
                rez.already.push({ t, prva: o.prva || (o.validateData ? { validated_at: o.validateData } : null) });
            } else if (o.status === 'rejected') {
                updateCachedTicket(t.ticket_uuid, { is_canceled: true });
                rez.rejected.push({ t, message: o.message });
            } else {
                updateCachedTicket(t.ticket_uuid, { status: 'validated', validate_data: o.validateData || nowIso });
                rez.ok.push(t);
                // Ostali skeneri na istom routeru doznaju odmah, i bez interneta.
                javiValidaciju({
                    ticket_uuid: t.ticket_uuid,
                    ticket_code: t.ticket_code || null,
                    route_uuid: t.route_uuid || null,
                    validate_data: o.validateData || nowIso,
                    terminal_name: sync.basicData?.billing_device_name || null,
                    operator: imeOperatera(),
                });
            }
        });
        if (rez.ok.length && !rez.already.length && !rez.rejected.length) soundSuccess();
        else soundError();
        return rez;
    };

    // Što prikazati nakon validacije: zeleno ako je ijedna karta prošla (uz
    // upozorenje ako neke nisu), žuto "već validirano" ili crveno "odbijeno".
    const rezultatValidacije = (rez, glavna) => {
        if (!rez.ok.length) {
            if (rez.already.length) {
                return { kind: 'already', ticket: { ...glavna, status: 'validated' }, prva: rez.already[0].prva || null };
            }
            return { kind: 'reject', message: rez.rejected[0]?.message || 'Karta je odbijena.', ticket: glavna };
        }
        const upozorenje = [
            rez.already.length ? `${rez.already.length} već validirano na drugom uređaju` : null,
            rez.rejected.length ? `${rez.rejected.length} odbijeno` : null,
        ].filter(Boolean).join(' · ');
        return {
            kind: 'validated',
            ticket: { ...glavna, status: 'validated', validate_data: new Date().toISOString() },
            validatedCount: rez.ok.length,
            upozorenje: upozorenje || null,
        };
    };

    // Handler za gumbe u Choice overlay-u.
    // Karta s drugog polaska (ili druge linije) prolazi samo ako djelatnik tako
    // odluci; napomena putuje u povijest da se poslije zna sto je propusteno.
    const napomenaPolaska = (r) => (r?.otherVoyage
        ? (r.futureDate
            ? `budući datum ${r.ticketDateText || ''}`.trim()
            : (r.otherLine ? 'druga linija' : 'drugi polazak'))
        : null);

    const onValidateOnlyOne = async () => {
        const trenutni = scanResult;
        const t = trenutni?.result?.ticket;
        if (!t) { setScanResult(null); return; }
        const rez = await doValidate([t], trenutni?.code, napomenaPolaska(trenutni?.result));
        setScanResult({ ...trenutni, result: rezultatValidacije(rez, t) });
    };

    const onValidateAll = async () => {
        const trenutni = scanResult;
        const r = trenutni?.result;
        if (!r?.ticket) { setScanResult(null); return; }
        const all = [r.ticket, ...(r.related || [])];
        const rez = await doValidate(all, trenutni?.code, napomenaPolaska(r));
        setScanResult({ ...trenutni, result: rezultatValidacije(rez, r.ticket) });
    };


    // Kamera-based fallback scan (poziva Sunmi QR scanner Activity).
    const handleScan = async () => {
        const code = await scanOnce();
        if (!code) return;
        processScan(code);
    };

    // Pri odabiru polaska odmah povuci sve karte (koristi se i u sale modu za
    // background validaciju preko scanner-a).
    useEffect(() => {
        if (!v || !voyageRouteUuids.length) return;
        dispatch(fetchVoyageTicketsThunk({
            date: v.departure_date,
            routeUuids: voyageRouteUuids,
        }));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [v?.timetable_uuid, v?.sequence, v?.departure_date, v?.line_code]);

    // Keep to-index at or after from-index.
    useEffect(() => {
        if (toIdx <= fromIdx) setToIdx(Math.min(fromIdx + 1, harbors.length - 1));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [fromIdx]);

    const fromHarbor = harbors[fromIdx];
    const toHarbor = harbors[toIdx];

    // Scheduled times at the selected harbors.
    const fromLeg = v?.legs?.find((l) => l.departure_harbor_id === fromHarbor?.id);
    const toLeg = v?.legs?.find((l) => l.arrival_harbor_id === toHarbor?.id);
    // Stvarno vrijeme ima prednost: kad dispečer pomakne polazak, plovidbeni red
    // ostaje u `departure`/`arrival`, a novo vrijeme je u `actual_*`. Blagajna
    // mora prodavati po onome kad brod stvarno kreće.
    const fromTime = timeOnly(fromLeg?.actual_departure || fromLeg?.departure_time || fromLeg?.departure);
    const toTime = timeOnly(toLeg?.actual_arrival || toLeg?.arrival);

    // Prices for this voyage + selected (from → to) pair.
    // Otočne cijene (is_island=true) izvlačimo zasebno — ne pojavljuju se u
    // standardnoj listi tipova; dolaze samo kroz "Kupi otočnu kartu" modal.
    const pricesForPairAll = useMemo(() => {
        if (!v || !fromHarbor || !toHarbor) return [];
        const ttUuid = v.timetable_uuid;
        const matches = sync.tripsPrices.filter(
            (p) => p.timetable_uuid === ttUuid
                && ((p.harbor_from_code === fromHarbor.id && p.harbor_to_code === toHarbor.id)
                    || (p.harbor_to_code === fromHarbor.id && p.harbor_from_code === toHarbor.id))
                && (p.is_active !== false)
        );
        const seen = new Map();
        for (const p of matches) {
            if (!seen.has(p.ticket_type_uuid)) seen.set(p.ticket_type_uuid, p);
        }
        // Vrste karata redom zadanim na plovidbenom redu (portal); bez poretka
        // idu na kraj, a dalje kao dosad, po id-u.
        const poredak = (p) => (p.ticket_type_order == null ? Number.MAX_SAFE_INTEGER : Number(p.ticket_type_order));
        return [...seen.values()].sort((a, b) => poredak(a) - poredak(b) || (a.id || 0) - (b.id || 0));
    }, [v, fromHarbor, toHarbor, sync.tripsPrices]);

    const pricesForPair = useMemo(
        () => pricesForPairAll.filter((p) => p.is_island !== true),
        [pricesForPairAll]
    );
    // Cijena povlaštene: po vrsti karte pridruženoj pravu (šifarnik popusta),
    // inače otočna. Pravo je poznato tek nakon očitanja/provjere.
    const islandPriceRow = useMemo(
        () => otocnaCijenaZaPravo(
            pricesForPairAll,
            sync.basicData?.seop_right_discounts || [],
            islandResult?.pravo_na_pp || islandCardInfo?.basicRight,
        ),
        [pricesForPairAll, sync.basicData, islandResult, islandCardInfo]
    );
    // Pravu je pridružena vrsta karte, a relacija nema njezinu cijenu.
    const porukaBezCijene = nemaCijeneZaPravo(
        pricesForPairAll,
        sync.basicData?.seop_right_discounts || [],
        islandResult?.pravo_na_pp || islandCardInfo?.basicRight,
    );

    const total = useMemo(() => {
        const reg = pricesForPair.reduce((sum, p) => sum + (qtyByType[p.ticket_type_uuid] || 0) * Number(p.price || 0), 0);
        const isl = islandTickets.reduce((sum, t) => sum + Number(t.single_price || 0), 0);
        return reg + isl;
    }, [pricesForPair, qtyByType, islandTickets]);

    const anyQty = Object.values(qtyByType).some((n) => n > 0) || islandTickets.length > 0;

    // --- Dodatne karte (dojenče) ---------------------------------------
    // Veze vrsta karte → dodatna dolaze u osnovnim podacima (portal: Dodatne
    // karte). Dodatnih smije biti najviše max_qty po karti roditelja; kad se
    // karta roditelja smanji ili ukloni, višak se ne prodaje.
    const vezeDodatnih = sync.basicData?.ticket_type_extras || [];
    const imaDodatne = (tip) => vezeDodatnih.some((v) => v.parent_ticket_type_uuid === tip);
    const kolicinaRoditelja = (tip) => (qtyByType[tip] || 0)
        // MOSI karta (i pratnja) ide na vrstu redovne karte, ali nije roditelj dodatnih.
        + islandTickets.filter((t) => t.ticket_type_uuid === tip && !t.povlastica?.pratnja && t.povlastica?.sustav !== 'MOSI').length;
    const dodatneZaProdaju = useMemo(() => vezeDodatnih
        .map((v) => {
            const max = (Number(v.max_qty) || 1) * kolicinaRoditelja(v.parent_ticket_type_uuid);
            const qty = Math.min(max, extraQty[kljucDodatne(v.parent_ticket_type_uuid, v.ticket_type_uuid)] || 0);
            return {
                roditelj: v.parent_ticket_type_uuid,
                ticket_type_uuid: v.ticket_type_uuid,
                ticket_type_name: v.ticket_type_name,
                seop_type: v.seop_type,
                max_qty: Number(v.max_qty) || 1,
                qty,
            };
        })
        .filter((d) => d.qty > 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [vezeDodatnih, extraQty, qtyByType, islandTickets]);
    const roditeljiZaModal = (extrasZa || [])
        .map((tip) => ({
            tip,
            naziv: (pricesForPairAll.find((p) => p.ticket_type_uuid === tip)
                || islandTickets.find((t) => t.ticket_type_uuid === tip))?.ticket_type_name || '',
            kolicina: kolicinaRoditelja(tip),
            dodatne: vezeDodatnih.filter((v) => v.parent_ticket_type_uuid === tip),
        }))
        .filter((r) => r.kolicina > 0 && r.dodatne.length);

    const bumpQty = (uuid, delta) =>
        setQtyByType((q) => ({ ...q, [uuid]: Math.max(0, (q[uuid] || 0) + delta) }));

    // Otočna karta — modal flow (kao web). Provjeri pravo preko gateway-a, primjeni
    // SEOP popust na otočnu osnovicu iz cjenika i dodaj kao zaseban ticket u košaricu.
    const closeIslandModal = () => {
        // RN Keyboard.dismiss() na Sunmi ne radi kad je modal full-screen Window.
        // Native hideSoftInputFromWindow + clearFocus je pouzdaniji.
        try { islandInputRef.current?.blur(); } catch (_) {}
        akdHideKeyboard().catch(() => {});
        setTimeout(() => {
            setIslandModalOpen(false);
            setIslandCardNo('');
            setIslandResult(null);
            setIslandError(null);
            setIslandChecking(false);
            setIslandOffline(false);
            setIslandPratnja(false);
            setIslandCardInfo(null);
            setRucniSustav('SEOP');
            setGreskaRazlog(null);
            setGreskaNapomena('');
            setPovjerenjePopust(0);
            if (akdCardAvailable) akdStopScan().catch(() => {});
            // Još jedan native hide nakon unmount-a (re-fokus na hidden scan).
            setTimeout(() => { akdHideKeyboard().catch(() => {}); }, 150);
        }, 60);
    };

    // Dok je modal otvoren, slušaj NFC i auto-fill broj iskaznice.
    useEffect(() => {
        console.log('[island modal] open=', islandModalOpen, 'akdAvailable=', akdCardAvailable);
        if (!islandModalOpen) {
            // Pri zatvaranju očisti scan buffer da leftover NFC keystrokes
            // ne trigger-aju validaciju ("Karta nije pronađena").
            setScanBuffer('');
            return;
        }
        // Isto i pri otvaranju — buffer možda već sadrži parcijalne keystrokes.
        setScanBuffer('');
        if (!akdCardAvailable) return;
        let unsub = () => {};
        akdStartScan(sync.basicData?.akd_card_keys)
            .then((r) => console.log('[island] akdStartScan resolved:', r))
            .catch((err) => console.warn('[island] akdStartScan err', err?.message, err?.code));
        unsub = akdOnCardRead((payload) => {
            console.log('[island] akdCardRead', JSON.stringify(payload));
            if (payload?.error) {
                setIslandError(payload.error);
                soundError();
                return;
            }
            const num = String(payload?.cardNumber || '').trim();
            if (!num) {
                setIslandError('Kartica pročitana ali nema broja iskaznice');
                soundError();
                return;
            }
            // Zapamti podatke nositelja s čipa da se prikažu u modalu (kao na desku).
            setIslandCardInfo({
                cardFamily: payload?.cardFamily || null,
                firstName: payload?.firstName || null,
                surname: payload?.surname || null,
                oib: payload?.oib || null,
                islandName: payload?.islandName || null,
                basicRight: payload?.basicRight || null,
                cardNumber: num,
            });
            // Popuni input + odmah pokreni SEOP provjeru — korisnik ne mora ništa klikati.
            setIslandCardNo(num);
            setIslandIdType('card_no');
            setIslandError(null);
            setIslandResult(null);
            // MOSI kartica ide kroz MOSI provjeru (popust nositelju + pratnja s
            // linije); SEOP obitelji idu na uobičajenu SEOP provjeru.
            verifyIslandFor(num, 'card_no', payload?.cardFamily === 'MOSI' ? 'MOSI' : 'SEOP');
        });
        return () => {
            unsub();
            akdStopScan().catch(() => {});
        };
    }, [islandModalOpen]);

    const verifyIslandFor = async (cardNoArg, oblikArg, sustavArg) => {
        const cardNo = String(cardNoArg || '').trim();
        const oblik = oblikArg || islandIdType;
        // Sustav (SEOP/MOSI) određuje koji put provjere ide: MOSI kartica dobiva
        // popust nositelju + pratnju s linije, a bez `sustav` bi se provjerila kao
        // SEOP (default) i ništa od toga se ne bi primijenilo.
        const sustav = sustavArg || 'SEOP';
        if (!cardNo || !matchingRoute) return;
        setIslandChecking(true);
        setIslandError(null);
        setIslandResult(null);
        setIslandOffline(false);
        try {
            const resp = await api.post(ENDPOINTS.checkIslandCard, {
                sustav,
                [oblik]: cardNo,
                route: {
                    line_no: matchingRoute.line_code,
                    departure_harbor_code: matchingRoute.departure_harbor_id,
                    arrival_harbor_code: matchingRoute.arrival_harbor_id,
                },
                date: matchingRoute.departure || `${matchingRoute.departure_date} ${matchingRoute.departure_time}`,
            });
            const ishod = primijeniStupanj(resp.data?.data || resp.data);
            setIslandResult(ishod);
            // Zvučni signal ishoda provjere — potvrđeno pravo daje uspješan ton,
            // odbijena iskaznica neuspješan (operater ne mora gledati u ekran).
            if (ishod?.smije_se_prodati ?? ishod?.ima_pravo) soundSuccess();
            else soundError();
        } catch (err) {
            // Bez odgovora posluzitelja prava se ne mogu utvrditi. Karta se
            // svejedno moze prodati punom cijenom, a dojava ce iz outboxa otici
            // kad mreza dode.
            // Bez odgovora nema mreže; 5xx znači da naš lanac stoji (akd/SEOP
            // ne odgovara), pa se ni u tom slučaju nema koga pitati — blagajna
            // to isto tako racuna. 4xx ostaje prava odbijenica poslužitelja.
            const status = Number(err?.response?.status || 0);
            const bezProvjere = !err?.response || status >= 500;
            setIslandOffline(bezProvjere);
            setIslandError(bezProvjere
                ? 'SEOP nije dostupan — pravo nije provjereno.'
                : (err?.response?.data?.data?.message || err?.message || 'Greška u provjeri'));
            soundError();
        } finally {
            setIslandChecking(false);
        }
    };

    const handleVerifyIsland = () => verifyIslandFor(islandCardNo, islandIdType, rucniSustav);

    // Redovna cijena relacije — sluzi dvaput: kao `redovCijenaEur` u dojavi i
    // kao cijena karte kad se prodaje bez potvrdenog prava.
    const redovniRed = useMemo(
        () => pricesForPair.find((p) => /redov/i.test(p.ticket_type_name || '')) || pricesForPair[0] || null,
        [pricesForPair]
    );

    // Linija koja prihvaća MOSI, čak i ako nema otočnu cijenu u cjeniku. Tada se
    // gumb "Povlaštene karte" svejedno nudi, a MOSI popust ide na redovnu cijenu
    // (invalidski popust vrijedi za normalnu kartu, ne za otočnu osnovicu).
    const odabranaLinija = useMemo(
        () => (sync.lines || []).find((l) => String(l.code) === String(v?.line_code || '')),
        [sync.lines, v]
    );
    const linijaPrihvacaMosi = odabranaLinija?.mosi_accepted === true;

    // Blok koji putuje uz stavku prodaje. Blagajna ga ne tumaci: `token` je
    // zapecaceni zapis provjere s posluzitelja i ovdje se samo prenosi dalje.
    // Zato nova polja u dojavi ne traze izmjenu mobilne.
    // `bezMreze` je ishod lokalne odluke (popustBezMreze) kad provjera nije
    // prosla. Tada pravo i otok dolaze s cipa, a postotak iz lokalnog sifarnika,
    // pa se to mora i zapisati: `popust_izvor` razdvaja popust koji je dao SEOP
    // od onoga koji je terminal odredio sam. Bez te razlike se u Kontroli
    // poslije ne bi znalo po cemu je karta naplacena.
    const blokPovlastice = ({ ishod, pratnja = false, uvijekProdaj = false, offline = false, redovna, cijenaRed, bezMreze = null, popustNaPovjerenje = 0 }) => {
        const lokalni = bezMreze?.primijenjen === true;
        // Na povjerenje popust ne dolazi ni od SEOP-a ni iz sifarnika nego ga
        // dodjeljuje operater, pa se i biljezi kao njegova odluka — u Kontroli
        // se mora vidjeti po cemu je karta naplacena.
        const povjerenje = uvijekProdaj && Number(popustNaPovjerenje) > 0;
        const popust = uvijekProdaj
            ? (povjerenje ? Number(popustNaPovjerenje) : 0)
            : (lokalni ? Number(bezMreze.popust_postotak) : Number(ishod?.popust_postotak || 0));

        return {
            sustav: ishod?.sustav || 'SEOP',
            token: ishod?.token || null,
            identifikator: {
                vrsta: ishod?.identifikator?.vrsta || islandIdType,
                vrijednost: ishod?.identifikator?.vrijednost || islandCardNo,
            },
            // Bez mreze provjere nema, pa pravo i otok dolaze s cipa.
            pravo: ishod?.pravo_na_pp || islandCardInfo?.basicRight || null,
            otok: ishod?.otok || islandCardInfo?.islandName || null,
            popust_postotak: popust,
            popust_izvor: popust > 0 ? (povjerenje ? 'povjerenje' : lokalni ? 'lokalni_katalog' : 'seop') : null,
            // Namjena se uzima s reda cjenika koji se stvarno prodaje: povlastena
            // karta i karta punom cijenom nisu ista vrsta u SEOP-u.
            namjena: (cijenaRed || islandPriceRow)?.seop_type || null,
            redovna_cijena: redovna,
            odobrenje: ishod?.odobrenje || null,
            uvijek_prodaj: uvijekProdaj,
            offline: offline || lokalni,
            pratnja,
            // Linija moze koristiti SEOP samo za provjeru, bez dojave prodaje.
            dojava_seop: ishod?.dojava_seop !== false,
        };
    };

    // Odluka o popustu kad posluzitelj nije odgovorio. Ulazi su samo
    // sinkronizirani podaci i sadrzaj cipa — nista se ne nagada.
    //
    // Obicna funkcija, ne useMemo: `matchingRoute` se racuna nize u komponenti,
    // pa bi memo pri prvom renderu citao varijablu koja jos ne postoji. Poziva
    // se iz JSX-a i pri kliku, kad je sve vec izracunato.
    const odlukaBezMreze = () => {
        if (!islandOffline || !islandCardInfo?.basicRight) return null;
        const kodovi = [matchingRoute?.departure_harbor_id, matchingRoute?.arrival_harbor_id]
            .map((c) => String(c || '').trim())
            .filter(Boolean);
        return popustBezMreze({
            popusti: sync.basicData?.seop_right_discounts || [],
            pravo: islandCardInfo.basicRight,
            otokKartice: islandCardInfo.islandName,
            linija: odabranaLinija || null,
            luke: (sync.harbors || []).filter((l) => kodovi.includes(String(l?.code || '').trim())),
        });
    };

    // Popust za prikaz uz karticu. SEOP-ov postotak je stupanj prava (50 % =
    // otočna cijena), pa se ispisuje samo besplatna karta — „100 %"; inače se
    // polje ne prikazuje. MOSI popust je pravi popust i ostaje u postotku.
    const popustZaPrikaz = () => {
        if (islandResult?.smije_se_prodati === true && islandResult?.primjeni_popust !== true) return null;
        if (islandResult?.primjeni_popust === true && islandResult?.popust_postotak != null) {
            if (islandResult.sustav === 'MOSI') return `${islandResult.popust_postotak} %`;
            return Number(islandResult.popust_postotak) >= 100 ? '100 %' : null;
        }
        const odluka = odlukaBezMreze();
        if (odluka?.primijenjen) return Number(odluka.popust_postotak) >= 100 ? '100 %' : null;
        const upis = (sync.basicData?.seop_right_discounts || [])
            .find((p) => String(p.code || '').trim() === String(islandCardInfo?.basicRight || '').trim());
        return Number(upis?.discount_pct) >= 100 ? '100 %' : null;
    };

    // Je li terminal sam utvrdio pravo s kartice. Tada je karta ponuđena, pa
    // izdavanje uz razlog nema smisla — razlog se traži samo kad se ne zna.
    const bezMrezeOdluceno = () => {
        if (!islandOffline) return false;
        const odluka = odlukaBezMreze();
        return odluka?.odluceno === true && odluka?.pravo_vrijedi === true;
    };

    // Izdavanje otocne s lokalnim popustom — samo kad je veza pala, a cip je
    // procitan. Razlog se ne trazi: pravo je poznato, pa karta nije izdana na
    // povjerenje nego po sifarniku. Offline oznaka ostaje, da se u Kontroli
    // vidi da provjere u SEOP-u nije bilo.
    const izdajSLokalnimPopustom = () => {
        const odluka = odlukaBezMreze();
        const red = islandPriceRow || redovniRed;
        if (!red || !odluka?.pravo_vrijedi) return;
        const redovna = Number(redovniRed?.price ?? red.price);
        // Isto pravilo kao s mrežom (cijenaPovlastene).
        const unit = cijenaPovlastene(odluka, red);
        dodajKartu({
            ticket_type_uuid: red.ticket_type_uuid,
            ticket_type_name: red.ticket_type_name || 'Povlaštena karta',
            single_price: unit,
            povlastica: blokPovlastice({
                ishod: islandResult,
                offline: true,
                bezMreze: odluka,
                redovna,
                cijenaRed: red,
            }),
        });
        closeIslandModal();
    };

    const dodajKartu = (karta) => setIslandTickets((arr) => [...arr, karta]);

    // Osnovica povlaštene karte: MOSI (invalidnost) popust ide na REDOVNU cijenu,
    // SEOP (otočna) na otočnu cijenu iz cjenika. MOSI-only linije nemaju otočnu
    // cijenu, pa je za MOSI osnovica uvijek redovna.
    //
    // Izdvojeno je da prikaz i potvrda gledaju isti red cjenika: prije je prikaz
    // računao iz otočne, a potvrda odustajala kad nje nema — pa je cijena
    // ispadala 0,00 €, a gumb Potvrdi tiho nije radio ništa.
    const osnovicaPovlastene = islandResult?.sustav === 'MOSI' ? redovniRed : islandPriceRow;

    const confirmIslandPurchase = () => {
        const smije = islandResult?.smije_se_prodati ?? islandResult?.ima_pravo;
        const baza = osnovicaPovlastene;
        if (!smije || !baza) return;
        const redovna = Number(redovniRed?.price ?? baza.price);
        const unit = cijenaPovlastene(islandResult, baza);

        dodajKartu({
            ticket_type_uuid: baza.ticket_type_uuid,
            ticket_type_name: baza.ticket_type_name || 'Povlaštena karta',
            single_price: unit,
            povlastica: blokPovlastice({ ishod: islandResult, redovna, cijenaRed: baza }),
        });

        // MOSI: vlasnik putuje s popustom, pratnja besplatno. Odluku je donio
        // posluzitelj prema postavkama linije — ovdje je samo gumb.
        if (islandPratnja && islandResult.pratnja_besplatno) {
            dodajKartu({
                ticket_type_uuid: baza.ticket_type_uuid,
                ticket_type_name: `${baza.ticket_type_name || 'Povlaštena karta'} — pratnja`,
                single_price: 0,
                povlastica: blokPovlastice({ ishod: islandResult, pratnja: true, redovna, cijenaRed: baza }),
            });
        }
        closeIslandModal();
    };

    // Prodaja punom cijenom kad prava nema ili se ne moze provjeriti.
    // Specifikacija to zove uvijekProdaj: karta se izdaje, a SEOP-u se dojavljuje
    // kao obicna — ali s iskaznicom, da se vidi da je pokusaj bio.
    const prodajPunuCijenu = () => {
        const red = redovniRed || islandPriceRow;
        if (!red) return;
        dodajKartu({
            ticket_type_uuid: red.ticket_type_uuid,
            ticket_type_name: red.ticket_type_name || 'Redovna',
            single_price: Number(red.price),
            povlastica: blokPovlastice({
                ishod: islandResult,
                uvijekProdaj: true,
                offline: islandOffline,
                redovna: Number(red.price),
                cijenaRed: red,
            }),
        });
        closeIslandModal();
    };

    // Osnovica karte na povjerenje: otočna cijena iz cjenika, a na MOSI-only
    // linijama (nemaju otočnu) redovna.
    // Kad pravu pridružena vrsta nema cijenu, ne prodaje se ni po redovnoj.
    const redPovjerenja = porukaBezCijene ? null : (islandPriceRow || redovniRed);

    // Cijena karte izdane na povjerenje: otočna cijena ili besplatno, kako je
    // operater odabrao. Bez odabira je to otočna cijena.
    const iznosPovjerenja = () => {
        const osnovica = Number(redPovjerenja?.price || 0);
        return +(osnovica * (1 - Number(povjerenjePopust || 0) / 100)).toFixed(2);
    };

    // Izdavanje otočne bez potvrđenog prava — na povjerenje, uz obavezan razlog.
    // Cijena je otočna iz cjenika umanjena za popust koji je operater odabrao,
    // SEOP dojava ide s uvijekProdaj, a `greska` blok (razlog+napomena) ide u
    // Kontrolu na portalu.
    const izdajUzRazlog = () => {
        const red = redPovjerenja;
        if (!greskaRazlog || !red) return;
        const redovna = Number(redovniRed?.price ?? red.price);
        dodajKartu({
            ticket_type_uuid: red.ticket_type_uuid,
            ticket_type_name: red.ticket_type_name || 'Povlaštena karta',
            single_price: iznosPovjerenja(),
            povlastica: {
                ...blokPovlastice({
                    ishod: islandResult,
                    uvijekProdaj: true,
                    offline: islandOffline,
                    redovna,
                    cijenaRed: red,
                    popustNaPovjerenje: povjerenjePopust,
                }),
                greska: { razlog: greskaRazlog, napomena: greskaNapomena.trim() || null },
            },
        });
        closeIslandModal();
    };

    const removeIslandTicket = (idx) => {
        setIslandTickets((arr) => arr.filter((_, i) => i !== idx));
    };

    // Find the matching sales_route uuid for selected (from→to) pair on this voyage.
    const matchingRoute = useMemo(() => {
        if (!v || !fromHarbor || !toHarbor) return null;
        return sync.salesRoutes.find(
            (r) => r.timetable_uuid === v.timetable_uuid
                && r.sequence === v.sequence
                && r.departure_date === v.departure_date
                && r.departure_harbor_id === fromHarbor.id
                && r.arrival_harbor_id === toHarbor.id
        );
    }, [v, fromHarbor, toHarbor, sync.salesRoutes]);

    // Print račun + karte preko zajedničkog modula (src/device/printSale.js).
    // Iste funkcije koristi i DocumentsScreen za reprint.
    const printReceipt = async (r, items, paymentName) => {
        return printReceiptFn({
            r,
            items,
            paymentName,
            basicData: sync.basicData,
            operator: auth.operator,
            voyage: v,
            fromHarbor,
            toHarbor,
            isReprint: false,
            slijedeKarte: (r?.tickets || []).length > 0,
        });
    };
    const printTickets = async (tickets) => {
        return printTicketsFn({
            tickets,
            basicData: sync.basicData,
            voyage: v,
            isReprint: false,
        });
    };


    const [issueModalOpen, setIssueModalOpen] = useState(false);
    // Izračun ostatka: plaćanje i kupac iz modala čekaju ovdje dok blagajnik ne
    // potvrdi iznos koji kupac daje. null = dijalog zatvoren.
    const [ostatakZa, setOstatakZa] = useState(null);

    // Otvara modal s izborom plaćanja i podacima kupca.
    const onIssue = () => {
        if (!matchingRoute) {
            poruka('Prodaja', 'Nema rute za odabrane luke.');
            return;
        }
        if (!sync.basicData?.billing_device_uuid) {
            poruka('Prodaja', 'Nedostaje podatak o naplatnom uređaju (basic_data).');
            return;
        }
        if (!(sync.paymentMethods || []).length) {
            poruka('Prodaja', 'Nema sinkroniziranih načina plaćanja.');
            return;
        }
        if (!anyQty) return;
        // Fire-and-forget sync adresara sa backenda pred otvaranje modala.
        dispatch(syncBuyersThunk());
        setIssueModalOpen(true);
    };

    const [printing, setPrinting] = useState(false);
    const [rucnoOsvjezavanje, setRucnoOsvjezavanje] = useState(false);
    const [printingLabel, setPrintingLabel] = useState('');

    // Finalizira sale s odabranim plaćanjem i (opcionalno) podacima kupca iz modala.
    const submitIssue = async ({ pm, buyer }) => {
        // Kritična nadogradnja (Sistem → Verzije aplikacija): nova prodaja stoji
        // — provjera PRIJE 7pay naplate, da se kartica ne tereti za račun koji
        // se neće izdati.
        const pravilo = await getUpdatePolicy();
        if (pravilo?.level === 'kriticno') {
            setIssueModalOpen(false);
            poruka('Prodaja zaustavljena', `Potrebna je nadogradnja na verziju ${pravilo.latest_version}. Pritisnite "Nadogradi" na traci na vrhu ekrana.`);
            return;
        }
        const terminalUuid = sync.basicData?.billing_device_uuid;
        const route = {
            route_uuid: matchingRoute.uuid,
            line_code: matchingRoute.line_code,
            line_name: matchingRoute.line_name,
            departure_harbor_id: matchingRoute.departure_harbor_id,
            departure_harbor_name: matchingRoute.departure_harbor_name,
            arrival_harbor_id: matchingRoute.arrival_harbor_id,
            arrival_harbor_name: matchingRoute.arrival_harbor_name,
            // Stvarno vrijeme pomaknutog polaska — ono se ispisuje na karti i računu.
            departure_actual: matchingRoute.actual_departure || null,
            arrival_actual: matchingRoute.actual_arrival || null,
            departure_planned: matchingRoute.departure || `${matchingRoute.departure_date} ${matchingRoute.departure_time}`,
            arrival_planned: matchingRoute.arrival
                || (matchingRoute.arrival_date && matchingRoute.arrival_time
                    ? `${matchingRoute.arrival_date} ${matchingRoute.arrival_time}`
                    : (matchingRoute.arrival_time
                        ? `${matchingRoute.departure_date} ${matchingRoute.arrival_time}`
                        : '')),
        };
        const items = pricesForPair
            .map((p) => ({
                ticket_type_uuid: p.ticket_type_uuid,
                ticket_type_name: p.ticket_type_name,
                qty: qtyByType[p.ticket_type_uuid] || 0,
                unit_price: Number(p.price),
                route,
            }))
            .filter((i) => i.qty > 0);
        // Otočne karte: svaka iskaznica je svoj item (qty=1) sa SEOP metadata.
        for (const it of islandTickets) {
            items.push({
                ticket_type_uuid: it.ticket_type_uuid,
                ticket_type_name: it.ticket_type_name,
                qty: 1,
                unit_price: Number(it.single_price),
                is_island: true,
                povlastica: it.povlastica,
                route,
            });
        }
        // Dodatne karte (dojenče) — bez naplate, uz kartu roditelja. Karte se
        // na poslužitelju i u buildLocalSale vežu uz karte roditelja.
        for (const d of dodatneZaProdaju) {
            items.push({
                ticket_type_uuid: d.ticket_type_uuid,
                ticket_type_name: `${d.ticket_type_name} – dodatna`,
                qty: d.qty,
                unit_price: 0,
                is_extra: true,
                seop_namjena: d.seop_type || null,
                extra_parent_type: d.roditelj,
                extra_max_qty: d.max_qty,
                route,
            });
        }
        if (!items.length) return;

        // Kartično plaćanje na terminalu ide preko 7pay-a; koji uređaj naplaćuje
        // određuje card_provider sa sredstva plaćanja (postavlja se u portalu).
        // Račun se izdaje tek kad transakcija prođe — obrnutim redoslijedom bi
        // ostao izdan račun bez naplate.
        const cardProvider = pm?.is_card_payment ? (pm.card_provider || '') : '';
        let cardPaymentDetails = null;
        let f2Code = null;
        if (cardProvider === 'SEVENPAY') {
            setIssueModalOpen(false);
            setPrinting(true);
            setPrintingLabel('Kartično plaćanje…');
            const amount = items.reduce((sum, i) => sum + Number(i.unit_price) * Number(i.qty), 0);
            // Referenca prema 7pay-u je oznaka računa koji će se izdati iza
            // plaćanja (predvidiOznakuRacuna samo čita brojač). F2 kod se ovdje
            // generira i predaje dalje, da račun nosi isti.
            const oznaka = await predvidiOznakuRacuna({ buyer, basicData: sync.basicData }).catch(() => null);
            f2Code = oznaka?.f2_code || null;
            const payRes = await payByCard({
                amount,
                paymentCfg: sync.basicData?.payment_7pay,
                merchantTaxID: sync.basicData?.client_legal_id,
                transactionType: TX_SALE,
                reference: oznaka?.invoice_code || '',
            });
            if (!payRes.ok) {
                setPrinting(false);
                setPrintingLabel('');
                poruka('Kartično plaćanje', payRes.message || 'Naplata nije uspjela.');
                return;
            }
            cardPaymentDetails = payRes.details || null;
        } else if (cardProvider) {
            poruka('Kartično plaćanje', `Sredstvo "${pm.name}" naplaćuje ${cardProvider}, što terminal ne podržava.`);
            return;
        }

        const op = auth.operator || {};
        const payload = {
            items,
            terminal_uuid: terminalUuid,
            payment_method_uuid: pm.uuid,
            operator: {
                uuid: op.user_uuid,
                username: op.user_username,
                name: `${op.user_name || ''} ${op.user_surname || ''}`.trim(),
                mark: op.user_mark,
                oib: op.user_legal_id || op.legal_id || null,
            },
            buyer: buyer || {},
            payment_data: cardPaymentDetails,
            f2_code: f2Code,
            _voyageKey: v ? `${v.timetable_uuid}|${v.sequence}|${v.departure_date}` : null,
        };

        setIssueModalOpen(false);
        setPrinting(true);
        setPrintingLabel('Generiranje računa…');
        try {
            const res = await dispatch(finalizeSaleThunk(payload));
            if (res.meta.requestStatus === 'fulfilled') {
                const r = res.payload;
                // Dodaj novoizdane karte u validation cache — pojavit će se
                // na Validacija tabu bez potrebe za ručnim Refresh-om.
                addTicketsToCache(r.tickets || []);
                // F2 račun se kupcu dostavlja kao e-račun (HRFISK20), pa se na
                // blagajni ne ispisuje — na papir idu samo karte.
                let ispisano = true;
                // Listić za trgovca ide PRVI: uvijek je jedan i jednako dug, pa
                // se pauza za otkidanje iza njega dade točno odmjeriti (radi je
                // nativni ispis — razriješi se tek nakon ispisa + 1 s). Iza računa
                // i karata bi ovisila o broju karata, a V2s ne javlja kad je papir stao.
                // Uključuje se u servisnom izborniku; ide samo uz kartičnu naplatu.
                if (cardPaymentDetails && await ucitajIspisZaTrgovca()) {
                    setPrintingLabel('Ispis za trgovca — otkinite listić…');
                    if (!(await printMerchantSlipFn({ r }))) { ispisano = false; }
                }
                if (!r.is_f2) {
                    setPrintingLabel('Ispis računa…');
                    if (!(await printReceipt(r, items, pm.name))) { ispisano = false; }
                }
                setPrintingLabel(`Ispis karata… (${(r.tickets || []).length})`);
                if (!(await printTickets(r.tickets || []))) { ispisano = false; }
                // Papir zna nestati ili se printer servis zaglavi. Racun je vec
                // izdan i spremljen, pa se prodaja ne prekida — ali operater
                // mora znati da papir nije izasao.
                if (!ispisano) {
                    poruka('Ispis nije uspio', 'Račun je izdan i spremljen. Provjerite papir i ispišite kopiju iz Dokumenata.');
                }
                setQtyByType({});
                setExtraQty({});
                setIslandTickets([]);
                dispatch(clearLastInvoice());
                // Guranje zaostataka se pokušava i kad ova prodaja nije prošla —
                // prije je stajao uvjet `!r._local`, pa se sync preskakao baš u
                // trenutku kad zaostatak nastane i račun bi ostao čekati da ga
                // netko ručno pošalje iz Dokumenata.
                dispatch(syncPendingSalesThunk());
            } else {
                poruka('Greška', res.payload?.message || 'Izdavanje nije uspjelo');
            }
        } finally {
            setPrinting(false);
            setPrintingLabel('');
        }
    };

    // Background scan capture — hidden autofocused TextInput na ROOT-u SaleScreen-a.
    // Sunmi V2s scanner u keyboard modu tipka QR + ENTER; TextInput proguta sve
    // keystrokes (pa i u Prodaji) i zove processScan. Overlay pokriva cijeli ekran.
    const scanInputRef = useRef(null);
    const [scanBuffer, setScanBuffer] = useState('');
    // Kad user tipka u druge input polja (search u Validacija, itd.), pauziraj
    // auto-re-focus na scan input (inače svake 400ms krade focus i scan TextInput
    // hvata normalnu tipkovnicu → loading overlay "PROVJERA KARTE").
    const userTypingRef = useRef(false);

    useEffect(() => {
        const t = setInterval(() => {
            if (scanResult?.result) return;
            if (userTypingRef.current) return;
            if (issueModalOpen) return;     // ne krade fokus dok je R1 modal otvoren
            if (ostatakZa) return;          // ni dok se upisuje iznos za izračun ostatka
            if (printing) return;           // ne krade fokus dok traje ispis
            try { scanInputRef.current?.focus(); } catch (_) {}
        }, 400);
        return () => clearInterval(t);
    }, [scanResult, issueModalOpen, ostatakZa, printing]);

    const handleScanSubmit = (e) => {
        const text = (e?.nativeEvent?.text || scanBuffer || '').trim();
        setScanBuffer('');
        if (text) processScan(text);
    };

    // Čitač ne šalje uvijek ENTER na kraju koda (Sunmi V308 ga tvornički ne
    // dodaje) — bez ovoga je ekran „Provjera karte" ostajao zauvijek. Čitač
    // upiše cijeli kod u nekoliko desetaka ms, pa stanka od 150 ms znači da je
    // kod gotov.
    // ENTER, kad stigne, obradi kod prije isteka i isprazni međuspremnik.
    useEffect(() => {
        if (!scanBuffer) return undefined;
        const t = setTimeout(() => {
            const text = scanBuffer.trim();
            setScanBuffer('');
            if (text) processScan(text);
        }, 150);
        return () => clearTimeout(t);
    }, [scanBuffer]);

    if (!v) return null;

    return (
        <SafeAreaView style={styles.wrap}>
            {/* Background scan capture (hidden TextInput) — disable-an dok je
                otočni modal otvoren da ne preuzme fokus i ne otvori IME. */}
            <TextInput
                ref={scanInputRef}
                value={scanBuffer}
                onChangeText={setScanBuffer}
                onSubmitEditing={handleScanSubmit}
                blurOnSubmit={false}
                autoFocus={!islandModalOpen}
                editable={!islandModalOpen}
                showSoftInputOnFocus={false}
                caretHidden
                style={styles.hiddenScanInput}
            />

            {/* Loading overlay dok scanner tipka sadržaj (prije ENTER-a) */}
            {scanBuffer.length > 0 && !scanResult?.result && (
                <ScanLoadingOverlay />
            )}

            {/* Full-screen scan result overlay */}
            {scanResult?.result && (
                <ScanResultOverlay
                    result={scanResult.result}
                    onDismiss={() => {
                        setScanResult(null);
                        setTimeout(() => { try { scanInputRef.current?.focus(); } catch (_) {} }, 50);
                    }}
                    onValidateOnlyOne={onValidateOnlyOne}
                    onValidateAll={onValidateAll}
                />
            )}

            {/* HEADER */}
            <View style={styles.header}>
                <TouchableOpacity style={styles.backBtn} onPress={() => {
                    console.log('[backBtn] tapped — dispatching clearVoyage');
                    dispatch(clearVoyage());
                }}>
                    <Text style={styles.backText}>‹</Text>
                </TouchableOpacity>
                {/* MODE TOGGLE — Prodaja / Validacija */}
                {samoValidator ? (
                    // Validator nema sto birati; naslov drzi prostor zaglavlja.
                    <View style={styles.modeToggle}>
                        <View style={[styles.modeBtn, styles.modeBtnActive]}>
                            <Text style={[styles.modeBtnText, styles.modeBtnTextActive]}>Validacija</Text>
                        </View>
                    </View>
                ) : smijeValidirati ? (
                    <View style={styles.modeToggle}>
                        <TouchableOpacity
                            style={[styles.modeBtn, nacin === 'sale' && styles.modeBtnActive]}
                            onPress={() => setMode('sale')}
                        >
                            <Text style={[styles.modeBtnText, nacin === 'sale' && styles.modeBtnTextActive]}>Prodaja</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={[styles.modeBtn, nacin === 'validate' && styles.modeBtnActive]}
                            onPress={() => setMode('validate')}
                        >
                            <Text style={[styles.modeBtnText, nacin === 'validate' && styles.modeBtnTextActive]}>Validacija</Text>
                        </TouchableOpacity>
                    </View>
                ) : (
                    // Bez validacije naslov preuzima prostor prebacivanja, da
                    // zaglavlje ne ostane prazno.
                    <View style={styles.modeToggle}>
                        <View style={[styles.modeBtn, styles.modeBtnActive]}>
                            <Text style={[styles.modeBtnText, styles.modeBtnTextActive]}>Prodaja</Text>
                        </View>
                    </View>
                )}
                {/* Narančasta oznaka zaostalih prodaja je maknuta — stajala je
                    uz Prodaju/Validaciju i smetala. Zaostatak se i tako gura
                    sam (pri pokretanju, periodično i pri povratku aplikacije u
                    prvi plan), a ručno guranje i broj zaostalih stoje na gumbu
                    Sync u Dokumentima. */}
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', minWidth: layout.headerButtonHeight }}>
                    <HomeButton />
                </View>
            </View>

            {nacin === 'validate' ? (
                <ValidationPanel
                    voyage={v}
                    validation={validation}
                    scanResult={scanResult}
                    onScan={handleScan}
                    onClearScan={() => setScanResult(null)}
                    onRefresh={async () => {
                        // Puni ekran samo za ručno osvježavanje; pozadinsko
                        // (promjena s drugog uređaja) ne smije prekrivati validaciju.
                        setRucnoOsvjezavanje(true);
                        try {
                            await dispatch(fetchVoyageTicketsThunk({
                                date: v.departure_date,
                                routeUuids: voyageRouteUuids,
                            }));
                        } finally {
                            setRucnoOsvjezavanje(false);
                        }
                    }}
                    onTicketTap={(ticketUuid) => processScan(ticketUuid)}
                    userTypingRef={userTypingRef}
                    fromHarbor={fromHarbor}
                    harbors={harbors}
                    fromIdx={fromIdx}
                    setFromIdx={setFromIdx}
                    voyageRouteUuids={voyageRouteUuids}
                    rutaUlazneLuke={rutaOcitanja()}
                />
            ) : (
            <ScrollView contentContainerStyle={{ paddingBottom: 160 }}>
                {/* VOYAGE INFO — slim */}
                <View style={styles.voyageBoxSlim}>
                    <Text style={styles.voyageLineSlim}>{v.line_code} · {v.line_name}</Text>
                </View>

                {/* FROM HARBOR */}
                <View style={styles.sectionGap} />
                <View style={styles.selectorRow}>
                    <TouchableOpacity
                        style={[styles.arrow, fromIdx === 0 && styles.arrowDisabled]}
                        disabled={fromIdx === 0}
                        onPress={() => setFromIdx((i) => Math.max(0, i - 1))}
                    >
                        <Text style={styles.arrowText}>◀</Text>
                    </TouchableOpacity>
                    <View style={styles.selectorValue}>
                        <Text style={styles.selectorText} numberOfLines={1}>{fromHarbor?.name || '—'}</Text>
                        {fromTime ? <Text style={styles.selectorTime}>{fromTime}</Text> : null}
                    </View>
                    <TouchableOpacity
                        style={[styles.arrow, fromIdx >= harbors.length - 2 && styles.arrowDisabled]}
                        disabled={fromIdx >= harbors.length - 2}
                        onPress={() => setFromIdx((i) => Math.min(harbors.length - 2, i + 1))}
                    >
                        <Text style={styles.arrowText}>▶</Text>
                    </TouchableOpacity>
                </View>

                {/* TO HARBOR */}
                <View style={styles.sectionGap} />
                <View style={styles.selectorRow}>
                    <TouchableOpacity
                        style={[styles.arrow, toIdx <= fromIdx + 1 && styles.arrowDisabled]}
                        disabled={toIdx <= fromIdx + 1}
                        onPress={() => setToIdx((i) => Math.max(fromIdx + 1, i - 1))}
                    >
                        <Text style={styles.arrowText}>◀</Text>
                    </TouchableOpacity>
                    <View style={styles.selectorValue}>
                        <Text style={styles.selectorText} numberOfLines={1}>{toHarbor?.name || '—'}</Text>
                        {toTime ? <Text style={styles.selectorTime}>{toTime}</Text> : null}
                    </View>
                    <TouchableOpacity
                        style={[styles.arrow, toIdx >= harbors.length - 1 && styles.arrowDisabled]}
                        disabled={toIdx >= harbors.length - 1}
                        onPress={() => setToIdx((i) => Math.min(harbors.length - 1, i + 1))}
                    >
                        <Text style={styles.arrowText}>▶</Text>
                    </TouchableOpacity>
                </View>

                {/* CATEGORIES */}
                <View style={styles.sectionGap} />
                {pricesForPair.length === 0 ? (
                    <View style={styles.emptyCat}>
                        <Text style={styles.emptyCatText}>Nema cjenika za ovu relaciju.</Text>
                    </View>
                ) : (
                    pricesForPair.map((p) => {
                        const q = qtyByType[p.ticket_type_uuid] || 0;
                        return (
                            <View key={p.uuid} style={styles.catRow}>
                                <TouchableOpacity
                                    style={{ flex: 1 }}
                                    disabled={!imaDodatne(p.ticket_type_uuid) || !q}
                                    onPress={() => setExtrasZa([p.ticket_type_uuid])}
                                >
                                    <Text style={styles.catName}>{p.ticket_type_name}</Text>
                                    {/* Dodir na naziv otvara dodatne karte (npr. dojenče) uz ovu kartu. */}
                                    {imaDodatne(p.ticket_type_uuid) && q ? <Text style={styles.catDodatno}>+ Dodatno</Text> : null}
                                    <Text style={styles.catPrice}>{fmtEUR(p.price)}</Text>
                                    {dodatneZaProdaju.filter((d) => d.roditelj === p.ticket_type_uuid).map((d) => (
                                        <Text key={d.ticket_type_uuid} style={styles.catPrice}>
                                            + {d.ticket_type_name} × {d.qty} (0,00 €)
                                        </Text>
                                    ))}
                                </TouchableOpacity>
                                <View style={styles.qtyRow}>
                                    <TouchableOpacity
                                        style={[styles.qtyBtn, q === 0 && styles.qtyBtnDisabled]}
                                        disabled={q === 0}
                                        onPress={() => bumpQty(p.ticket_type_uuid, -1)}
                                    >
                                        <Text style={styles.qtyBtnText}>–</Text>
                                    </TouchableOpacity>
                                    <Text style={styles.qtyValue}>{q}</Text>
                                    <TouchableOpacity
                                        style={styles.qtyBtn}
                                        onPress={() => bumpQty(p.ticket_type_uuid, 1)}
                                    >
                                        <Text style={styles.qtyBtnText}>+</Text>
                                    </TouchableOpacity>
                                </View>
                            </View>
                        );
                    })
                )}

                {/* POVLAŠTENE KARTE — gumb i lista dodanih povlaštenih karata (otočne SEOP + MOSI).
                    Nudi se i kad nema otočne cijene ako linija prihvaća MOSI. */}
                {(islandPriceRow || linijaPrihvacaMosi) && (
                    <View style={styles.islandSection}>
                        <Text style={styles.sectionLabel}>POVLAŠTENE KARTE</Text>
                        <TouchableOpacity
                            style={styles.islandBtn}
                            onPress={() => setIslandModalOpen(true)}
                        >
                            <Text style={styles.islandBtnText}>+ Kupi povlaštenu kartu</Text>
                        </TouchableOpacity>
                        {(() => {
                            const tipovi = [...new Set(islandTickets
                                .filter((t) => t.povlastica?.sustav !== 'MOSI' && !t.povlastica?.pratnja)
                                .map((t) => t.ticket_type_uuid))].filter(imaDodatne);
                            return tipovi.length ? (
                                <TouchableOpacity style={styles.islandBtn} onPress={() => setExtrasZa(tipovi)}>
                                    <Text style={styles.islandBtnText}>
                                        + Dodatne karte uz povlaštene
                                        {dodatneZaProdaju.filter((d) => tipovi.includes(d.roditelj)).reduce((z, d) => z + d.qty, 0)
                                            ? ` (${dodatneZaProdaju.filter((d) => tipovi.includes(d.roditelj)).reduce((z, d) => z + d.qty, 0)})`
                                            : ''}
                                    </Text>
                                </TouchableOpacity>
                            ) : null;
                        })()}
                        {islandTickets.map((t, i) => (
                            <View key={`${t.povlastica?.identifikator?.vrijednost || 'x'}-${i}`} style={styles.islandRow}>
                                <View style={{ flex: 1 }}>
                                    <Text style={styles.islandRowTitle}>
                                        {t.ticket_type_name} — {t.povlastica?.identifikator?.vrijednost || ''}
                                    </Text>
                                    <Text style={styles.islandRowSub}>
                                        {[
                                            t.povlastica?.otok,
                                            t.povlastica?.pravo,
                                            t.povlastica?.uvijek_prodaj
                                                ? (t.povlastica?.offline ? 'bez provjere' : 'bez prava — puna cijena')
                                                : (t.povlastica?.sustav === 'MOSI'
                                                    ? (t.povlastica?.popust_postotak ? `-${t.povlastica.popust_postotak}%` : null)
                                                    // SEOP: postotak je stupanj prava — piše se samo besplatna.
                                                    : (Number(t.povlastica?.popust_postotak) >= 100 ? '100 %' : null)),
                                            t.povlastica?.pratnja ? 'pratnja' : null,
                                        ].filter(Boolean).join(' · ')}
                                    </Text>
                                </View>
                                <Text style={styles.islandRowPrice}>{fmtEUR(t.single_price)}</Text>
                                <TouchableOpacity
                                    style={[styles.qtyBtn, { marginLeft: 8 }]}
                                    onPress={() => removeIslandTicket(i)}
                                >
                                    <Text style={styles.qtyBtnText}>×</Text>
                                </TouchableOpacity>
                            </View>
                        ))}
                    </View>
                )}
            </ScrollView>
            )}

            {/* BOTTOM (samo prodaja): total + Izdaj račun (otvara IssueReceiptModal) */}
            {mode === 'sale' && (
            <View style={styles.bottom}>
                <View style={styles.bottomRow}>
                    <View style={styles.totalBox}>
                        <Text style={styles.totalLabel}>UKUPNO</Text>
                        <Text style={styles.totalValue}>{fmtEUR(total)}</Text>
                    </View>
                    <TouchableOpacity
                        style={[styles.issueBtn, (!anyQty || sales.finalizing) && styles.issueBtnDisabled]}
                        disabled={!anyQty || sales.finalizing}
                        onPress={onIssue}
                    >
                        <Text style={styles.issueBtnText}>Izdaj račun</Text>
                    </TouchableOpacity>
                </View>
            </View>
            )}

            {/* Printing overlay — tijekom ispisa računa + karata */}
            {printing && (
                <View style={[overlayStyles.full, { backgroundColor: colors.primaryDark }]} pointerEvents="none">
                    <View style={overlayStyles.content}>
                        <ActivityIndicator size="large" color={colors.textOnPrimary} />
                        <Text style={[overlayStyles.bigLine, { marginTop: 24 }]}>ISPIS U TIJEKU</Text>
                        <Text style={overlayStyles.line}>{printingLabel || 'Pričekaj…'}</Text>
                    </View>
                </View>
            )}

            {/* Issue receipt modal — payment + buyer info, pokreće finalize */}
            {issueModalOpen && (
                <IssueReceiptModal
                    total={total}
                    paymentMethods={(sync.paymentMethods || []).filter((p) => p.is_active !== false)}
                    initialPaymentUuid={paymentMethodUuid}
                    finalizing={sales.finalizing}
                    userTypingRef={userTypingRef}
                    onCancel={() => setIssueModalOpen(false)}
                    onSubmit={async (pm, buyer) => {
                        setPaymentMethodUuid(pm.uuid);
                        // Gotovina uz uključen izračun ostatka (servisni izbornik):
                        // račun se izdaje tek kad blagajnik potvrdi iznos koji kupac daje.
                        if (jeGotovina(pm) && await ucitajIzracunOstatka()) {
                            setIssueModalOpen(false);
                            setOstatakZa({ pm, buyer });
                            return;
                        }
                        submitIssue({ pm, buyer });
                    }}
                />
            )}

            <CashChangeModal
                visible={!!ostatakZa}
                total={total}
                onCancel={() => setOstatakZa(null)}
                onConfirm={() => {
                    const zaIzdati = ostatakZa;
                    setOstatakZa(null);
                    if (zaIzdati) submitIssue(zaIzdati);
                }}
            />

            {/* Success modal uklonjen — nakon print-a automatski se briše lastInvoice. */}

            <Modal visible={islandModalOpen} transparent animationType="fade" onRequestClose={closeIslandModal}>
                <View style={islandStyles.backdrop}>
                    <View style={islandStyles.card}>
                        <Text style={islandStyles.title}>Povlaštena kartica</Text>

                        {/* Sadržaj se pomiče, naslov i gumbi ostaju: na malom
                            ekranu je modal znao narasti preko ruba, pa su
                            „Zatvori" i „Izdaj otočnu" ispadali izvan zaslona i
                            operater je ostajao zaglavljen u modalu. */}
                        <ScrollView
                            style={islandStyles.body}
                            contentContainerStyle={islandStyles.bodySadrzaj}
                            keyboardShouldPersistTaps="handled"
                        >
                        {!islandResult && !islandChecking && (
                            <>
                                <Text style={islandStyles.help}>
                                    {akdCardAvailable
                                        ? 'Prislonite otočnu iskaznicu na poleđinu uređaja ili upišite broj ručno.'
                                        : 'Upišite serijski broj otočne iskaznice. Sustav provjerava pravo i izračunava cijenu.'}
                                </Text>
                                {/* Sustav odlucuje kojim putem ide provjera: MOSI daje
                                    popust nositelju i pratnju s linije, a bez tog izbora
                                    bi se rucni upis uvijek provjerio kao SEOP. Cip sustav
                                    javlja sam, pa se bira samo pri upisu. */}
                                <View style={islandStyles.oblikRed}>
                                    {['SEOP', 'MOSI'].map((sustav) => (
                                        <TouchableOpacity
                                            key={sustav}
                                            style={[islandStyles.oblikBtn, rucniSustav === sustav && islandStyles.oblikBtnAktivan]}
                                            onPress={() => {
                                                setRucniSustav(sustav);
                                                setIslandError(null);
                                            }}
                                            disabled={islandChecking}
                                        >
                                            <Text style={[islandStyles.oblikText, rucniSustav === sustav && islandStyles.oblikTextAktivan]}>
                                                {sustav}
                                            </Text>
                                        </TouchableOpacity>
                                    ))}
                                </View>
                                <View style={islandStyles.oblikRed}>
                                    {[
                                        { kljuc: 'card_no', naziv: 'ISKAZNICA' },
                                        { kljuc: 'oib', naziv: 'OIB' },
                                        { kljuc: 'iks', naziv: 'IKSICA' },
                                    ].map((o) => (
                                        <TouchableOpacity
                                            key={o.kljuc}
                                            style={[islandStyles.oblikBtn, islandIdType === o.kljuc && islandStyles.oblikBtnAktivan]}
                                            onPress={() => {
                                                setIslandIdType(o.kljuc);
                                                setIslandCardNo('');
                                                setIslandError(null);
                                            }}
                                            disabled={islandChecking}
                                        >
                                            <Text style={[islandStyles.oblikText, islandIdType === o.kljuc && islandStyles.oblikTextAktivan]}>
                                                {o.naziv}
                                            </Text>
                                        </TouchableOpacity>
                                    ))}
                                </View>
                                <TextInput
                                    ref={islandInputRef}
                                    style={islandStyles.input}
                                    placeholder={islandIdType === 'oib' ? 'OIB putnika' : islandIdType === 'iks' ? 'Broj iksice' : 'Broj iskaznice'}
                                    keyboardType="number-pad"
                                    value={islandCardNo}
                                    onChangeText={(t) => setIslandCardNo(t.replace(/[^0-9]/g, ''))}
                                    editable={!islandChecking}
                                />
                                {islandError && <Text style={islandStyles.error}>{islandError}</Text>}
                            </>
                        )}


                        {/* Podaci s cipa: gore tko je, ispod po cemu se naplacuje.
                            Vrsta kartice je izbacena — modal se i otvara samo za
                            otocnu, pa je red trosio prostor bez koristi. */}
                        {islandCardInfo && (
                            <View style={islandStyles.cardInfo}>
                                {(islandCardInfo.firstName || islandCardInfo.surname) ? (
                                    <Text style={islandStyles.cardInfoName}>
                                        {[islandCardInfo.firstName, islandCardInfo.surname].filter(Boolean).join(' ')}
                                    </Text>
                                ) : null}
                                <View style={islandStyles.poljaRed}>
                                    <SitnoPolje oznaka="OIB" vrijednost={islandCardInfo.oib} />
                                    <SitnoPolje oznaka="Kartica" vrijednost={islandCardInfo.cardNumber} />
                                    <SitnoPolje oznaka="Pravo" vrijednost={islandCardInfo.basicRight} />
                                    {islandCardInfo.basicRight && popustZaPrikaz() ? <SitnoPolje oznaka="Popust" vrijednost={popustZaPrikaz()} /> : null}
                                    <SitnoPolje oznaka="Otok" vrijednost={islandCardInfo.islandName} />
                                </View>
                            </View>
                        )}



                        {islandResult && !(islandResult.smije_se_prodati ?? islandResult.ima_pravo) && (
                            <View style={islandStyles.resultErr}>
                                <Text style={islandStyles.resultErrTitle}>
                                    {islandResult.pravo_postoji
                                        ? 'Iskaznica ima pravo, ali ne na ovoj liniji.'
                                        : 'Iskaznica nema pravo na povlašteni prijevoz.'}
                                </Text>
                                {!!(islandResult.razlog || islandResult.poruka) && (
                                    <Text style={islandStyles.resultMsg}>{islandResult.razlog || islandResult.poruka}</Text>
                                )}
                                <Text style={islandStyles.resultMsg}>
                                    Karta se može izdati punom cijenom; iskaznica se svejedno dojavljuje.
                                </Text>
                            </View>
                        )}

                        {islandResult && (islandResult.smije_se_prodati ?? islandResult.ima_pravo) && (
                            <View style={islandStyles.resultOk}>
                                <Text style={islandStyles.resultOkTitle}>
                                    {islandResult.sustav === 'MOSI'
                                        ? `Pravo potvrđeno — popust ${islandResult.popust_postotak}%`
                                        : islandResult.primjeni_popust
                                            ? (Number(islandResult.popust_postotak) >= 100
                                                ? 'Pravo potvrđeno — besplatna karta'
                                                : 'Pravo potvrđeno — otočna karta')
                                            : 'Pravo potvrđeno — povlaštena karta'}
                                    {islandResult.mock ? ' (MOCK)' : ''}
                                </Text>
                                {!!islandResult.otok && (
                                    <Text style={islandStyles.resultLine}>Otok: <Text style={islandStyles.b}>{islandResult.otok}</Text></Text>
                                )}
                                {!!islandResult.pravo_na_pp && (
                                    <Text style={islandStyles.resultLine}>Pravo: <Text style={islandStyles.b}>{islandResult.pravo_na_pp}</Text></Text>
                                )}
                                {islandResult.pratnja_besplatno && (
                                    <TouchableOpacity
                                        style={[islandStyles.pratnjaRed, islandPratnja && islandStyles.pratnjaRedAktivan]}
                                        onPress={() => setIslandPratnja((v) => !v)}
                                    >
                                        <Text style={[islandStyles.pratnjaText, islandPratnja && islandStyles.pratnjaTextAktivan]}>
                                            {islandPratnja ? '☑' : '☐'}  Dodaj pratnju (besplatno)
                                        </Text>
                                    </TouchableOpacity>
                                )}
                                {osnovicaPovlastene ? (
                                    <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8 }}>
                                        <Text style={{ marginRight: 8 }}>Cijena:</Text>
                                        {cijenaPovlastene(islandResult, osnovicaPovlastene) < Number(osnovicaPovlastene.price) ? (
                                            <Text style={[islandStyles.priceOld, { textDecorationLine: 'line-through' }]}>
                                                {Number(osnovicaPovlastene.price).toFixed(2)} €
                                            </Text>
                                        ) : null}
                                        <Text style={islandStyles.priceNew}>
                                            {cijenaPovlastene(islandResult, osnovicaPovlastene).toFixed(2)} €
                                        </Text>
                                    </View>
                                ) : (
                                    <Text style={islandStyles.error}>
                                        {porukaBezCijene || 'Za ovu relaciju nema otočne cijene u cjeniku — karta se ne može izdati. Dodaj je u portalu (Plovidba → Cjenik) pa ponovi provjeru.'}
                                    </Text>
                                )}
                            </View>
                        )}

                        {/* Veza je pala, ali je čip pročitan: pravo i otok znamo s
                            kartice, postotak iz lokalnog šifarnika. Odluka ima tri
                            ishoda — pravo vrijedi, prava nema, ili se ne zna — i samo
                            u zadnjem slučaju ostaje izdavanje uz razlog. Jedini slučaj
                            u kojem terminal sam određuje cijenu povlaštene. */}
                        {!islandChecking && islandOffline && (() => {
                            const odluka = odlukaBezMreze();
                            if (!odluka) return null;
                            const red = islandPriceRow || redovniRed;
                            if (!odluka.odluceno) {
                                return (
                                    <View style={islandStyles.bezMreze}>
                                        <Text style={islandStyles.bezMrezeMsg}>{odluka.razlog}</Text>
                                    </View>
                                );
                            }
                            if (!odluka.pravo_vrijedi) {
                                return (
                                    <View style={islandStyles.bezMreze}>
                                        <Text style={islandStyles.error}>{odluka.razlog}</Text>
                                    </View>
                                );
                            }
                            if (!red) return null;
                            const unit = cijenaPovlastene(odluka, red);
                            return (
                                <View style={islandStyles.bezMreze}>
                                    <Text style={islandStyles.bezMrezeNaslov}>
                                        Bez veze sa SEOP-om — pravo {islandCardInfo?.basicRight} s kartice
                                    </Text>
                                    <Text style={islandStyles.bezMrezeMsg}>
                                        {odluka.razlog} Karta se bilježi kao prodana bez provjere i vidi se u Kontroli.
                                    </Text>
                                    <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8 }}>
                                        <Text style={{ marginRight: 8 }}>Cijena:</Text>
                                        {unit < Number(red.price) && (
                                            <Text style={[islandStyles.priceOld, { textDecorationLine: 'line-through' }]}>
                                                {Number(red.price).toFixed(2)} €
                                            </Text>
                                        )}
                                        <Text style={islandStyles.priceNew}>{unit.toFixed(2)} €</Text>
                                    </View>
                                    <TouchableOpacity style={islandStyles.btnLokalni} onPress={izdajSLokalnimPopustom}>
                                        <Text style={islandStyles.btnPrimaryText}>
                                            {unit === 0
                                                ? 'Izdaj besplatnu kartu'
                                                : `Izdaj po otočnoj cijeni — ${unit.toFixed(2)} €`}
                                        </Text>
                                    </TouchableOpacity>
                                </View>
                            );
                        })()}

                        {/* Kad je terminal sam utvrdio pravo s kartice, karta je
                            ponuđena gore i razlog nema što objasniti. */}
                        {(!islandChecking && !bezMrezeOdluceno() && ((islandResult && !(islandResult.smije_se_prodati ?? islandResult.ima_pravo)) || islandOffline || !!islandError)) && (
                            <View style={islandStyles.greska}>
                                <Text style={islandStyles.greskaNaslov}>Izdaj otočnu bez provjere — obavezan razlog:</Text>
                                <View style={islandStyles.razlogRed}>
                                    {RAZLOZI_GRESKE.map((r) => (
                                        <TouchableOpacity
                                            key={r.kljuc}
                                            style={[islandStyles.razlogBtn, greskaRazlog === r.kljuc && islandStyles.razlogBtnAktivan]}
                                            onPress={() => setGreskaRazlog(r.kljuc)}
                                        >
                                            <Text style={[islandStyles.razlogText, greskaRazlog === r.kljuc && islandStyles.razlogTextAktivan]}>
                                                {r.naziv}
                                            </Text>
                                        </TouchableOpacity>
                                    ))}
                                </View>
                                <TextInput
                                    style={islandStyles.napomenaInput}
                                    placeholder="Napomena (opcionalno)"
                                    value={greskaNapomena}
                                    onChangeText={setGreskaNapomena}
                                    multiline
                                />

                                {/* Bez potvrđenog prava ne zna se koliki popust
                                    pripada, ali putnik ga može imati — pa odluku
                                    donosi operater i ona se bilježi kao njegova. */}
                                <Text style={islandStyles.popustNaslov}>Cijena na povjerenje:</Text>
                                <View style={islandStyles.razlogRed}>
                                    {POPUSTI_POVJERENJE.map((o) => (
                                        <TouchableOpacity
                                            key={o.pct}
                                            style={[islandStyles.popustBtn, povjerenjePopust === o.pct && islandStyles.popustBtnAktivan]}
                                            onPress={() => setPovjerenjePopust(o.pct)}
                                        >
                                            <Text style={[islandStyles.razlogText, povjerenjePopust === o.pct && islandStyles.razlogTextAktivan]}>
                                                {o.naziv}
                                            </Text>
                                        </TouchableOpacity>
                                    ))}
                                </View>
                                {redPovjerenja ? (
                                    <Text style={islandStyles.popustIznos}>
                                        Naplaćuje se: {iznosPovjerenja().toFixed(2)} €
                                        {povjerenjePopust > 0 ? ` (umjesto ${Number(redPovjerenja.price).toFixed(2)} €)` : ''}
                                    </Text>
                                ) : (
                                    <Text style={islandStyles.error}>
                                        {porukaBezCijene || 'Za ovu relaciju nema otočne cijene u cjeniku — karta se ne može izdati.'}
                                    </Text>
                                )}
                            </View>
                        )}

                        </ScrollView>

                        {/* Gumbi jedan ispod drugog preko cijele širine — u redu ih
                            zna biti tri pa ne stanu i „Zatvori" ispadne s ekrana. */}
                        <View style={islandStyles.actions}>
                            {!islandResult && (
                                <TouchableOpacity
                                    style={[islandStyles.btnPrimary, (!islandCardNo || islandChecking) && { opacity: 0.5 }]}
                                    disabled={!islandCardNo || islandChecking}
                                    onPress={handleVerifyIsland}
                                >
                                    <Text style={islandStyles.btnPrimaryText}>{islandChecking ? 'Provjera…' : 'Provjeri pravo'}</Text>
                                </TouchableOpacity>
                            )}
                            {islandResult && (islandResult.smije_se_prodati ?? islandResult.ima_pravo) && osnovicaPovlastene && (
                                <TouchableOpacity style={islandStyles.btnPrimary} onPress={confirmIslandPurchase}>
                                    <Text style={islandStyles.btnPrimaryText}>Potvrdi</Text>
                                </TouchableOpacity>
                            )}
                            {/* Prava nema ili se ne moze provjeriti — otočna se izdaje na
                                povjerenje po povlaštenoj cijeni, uz obavezan razlog; SEOP
                                dojava ide s uvijekProdaj, a razlog+napomena u Kontrolu. */}
                            {(!islandChecking && ((islandResult && !(islandResult.smije_se_prodati ?? islandResult.ima_pravo)) || islandOffline || !!islandError)) && (
                                <TouchableOpacity
                                    style={[islandStyles.btnPuna, (!greskaRazlog || !redPovjerenja) && { opacity: 0.5 }]}
                                    disabled={!greskaRazlog || !redPovjerenja}
                                    onPress={izdajUzRazlog}
                                >
                                    <Text style={islandStyles.btnPrimaryText}>
                                        {povjerenjePopust === 100
                                            ? 'Izdaj besplatno'
                                            : `Izdaj otočnu — ${iznosPovjerenja().toFixed(2)} €`}
                                    </Text>
                                </TouchableOpacity>
                            )}
                            <TouchableOpacity style={islandStyles.btnGhost} onPress={closeIslandModal}>
                                <Text style={islandStyles.btnGhostText}>Zatvori</Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                    {islandChecking && <LoadingOverlay title="PROVJERA ISKAZNICE" label="Pričekaj trenutak" />}
                </View>
            </Modal>
            <ExtraTicketsModal
                visible={!!extrasZa}
                roditelji={roditeljiZaModal}
                vrijednosti={extraQty}
                onSave={(v) => { setExtraQty(v); setExtrasZa(null); }}
                onClose={() => setExtrasZa(null)}
            />
            {sales.finalizing && !printing && <LoadingOverlay title="IZDAVANJE RAČUNA" label="Pričekaj…" />}
            {rucnoOsvjezavanje && <LoadingOverlay title="OSVJEŽAVANJE" label="Karte za polazak" />}
        </SafeAreaView>
    );
}

const islandStyles = StyleSheet.create({
    // Izbor onoga sto se upisuje: broj iskaznice, OIB ili broj iksice.
    oblikRed: { flexDirection: 'row', marginBottom: 8, gap: 6 },
    oblikBtn: {
        flex: 1, paddingVertical: 10, borderRadius: 8, borderWidth: 1,
        borderColor: colors.border, alignItems: 'center', backgroundColor: colors.surface,
    },
    oblikBtnAktivan: { backgroundColor: colors.primary, borderColor: colors.primary },
    oblikText: { color: colors.textSecondary, fontSize: 12, fontWeight: '800', letterSpacing: 0.5 },
    greska: { marginTop: 4, marginBottom: 8, backgroundColor: colors.errorLight, borderColor: colors.error, borderWidth: 1, borderRadius: 8, padding: 12 },
    // Popust odreden lokalno, bez SEOP-a. Namjerno nije crveno kao „greska":
    // pravo je poznato s cipa, pa ovo nije izdavanje na povjerenje.
    bezMreze: { marginTop: 4, marginBottom: 8, backgroundColor: colors.surfaceAlt || '#EEF4FF', borderColor: colors.primary, borderWidth: 1, borderRadius: 8, padding: 12 },
    bezMrezeNaslov: { fontSize: 13, fontWeight: '800', color: colors.primary, marginBottom: 4 },
    bezMrezeMsg: { fontSize: 13, color: colors.textSecondary },
    btnLokalni: { marginTop: 10, backgroundColor: colors.primary, borderRadius: 8, paddingVertical: 14, alignItems: 'center' },
    greskaNaslov: { fontSize: 13, fontWeight: '800', color: colors.error, marginBottom: 8 },
    razlogRed: { flexDirection: 'row', gap: 6, marginBottom: 8 },
    razlogBtn: {
        flex: 1, minWidth: 0, minHeight: 46, paddingVertical: 6, paddingHorizontal: 4,
        borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
        alignItems: 'center', justifyContent: 'center',
    },
    razlogBtnAktivan: { backgroundColor: colors.error, borderColor: colors.error },
    // Popust na povjerenje je operaterova odluka, ne greska — zato narancasto,
    // istom bojom kojom je i gumb za izdavanje.
    popustNaslov: { fontWeight: '800', color: colors.textPrimary, marginTop: 10, marginBottom: 6 },
    popustBtn: {
        flex: 1, minWidth: 0, minHeight: 46, paddingVertical: 6, paddingHorizontal: 4,
        borderRadius: 8, borderWidth: 1, borderColor: colors.warning, backgroundColor: colors.surface,
        alignItems: 'center', justifyContent: 'center',
    },
    popustBtnAktivan: { backgroundColor: colors.warning, borderColor: colors.warning },
    popustIznos: { fontWeight: '800', color: colors.textPrimary, marginBottom: 4 },
    razlogText: { fontSize: 11, fontWeight: '700', color: colors.textSecondary, textAlign: 'center' },
    razlogTextAktivan: { color: colors.textOnPrimary },
    napomenaInput: { borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 10, fontSize: 14, minHeight: 44, color: colors.textPrimary, backgroundColor: colors.surface, textAlignVertical: 'top' },
    oblikTextAktivan: { color: colors.textOnPrimary },
    pratnjaRed: {
        marginTop: 10, paddingVertical: 8, paddingHorizontal: 10,
        borderRadius: 8, borderWidth: 1, borderColor: colors.border,
    },
    pratnjaRedAktivan: { borderColor: colors.primary, backgroundColor: colors.surfaceAlt || '#EEF4FF' },
    pratnjaText: { fontWeight: '700', color: colors.textSecondary },
    pratnjaTextAktivan: { color: colors.primary },
    btnPuna: {
        paddingVertical: 14, borderRadius: 10, alignItems: 'center',
        backgroundColor: colors.warning || '#B26A00',
    },
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center', padding: 12 },
    card: {
        backgroundColor: colors.surface, borderRadius: 12, padding: 14, width: '100%', maxWidth: 460,
        // Nikad preko ruba zaslona: ostatak se pomiče unutar tijela.
        maxHeight: '90%',
        borderWidth: 1, borderColor: colors.border,
        ...shadows.elevated,
    },
    body: { flexGrow: 0, flexShrink: 1 },
    bodySadrzaj: { paddingBottom: 4 },
    title: { fontSize: 16, fontWeight: 'bold', marginBottom: 8, color: colors.success },
    help: { fontSize: 13, color: colors.textSecondary, marginBottom: 8 },
    checking: { alignItems: 'center', justifyContent: 'center', paddingVertical: 20 },
    checkingText: { marginTop: 12, fontSize: 16, fontWeight: '800', letterSpacing: 1, color: colors.primary },
    checkingSub: { marginTop: 4, fontSize: 13, color: colors.textSecondary },
    cardInfo: { backgroundColor: colors.bg, borderColor: colors.border, borderWidth: 1, borderRadius: 8, padding: 10, marginBottom: 8 },
    cardInfoName: { fontSize: 15, fontWeight: '800', color: colors.textPrimary, marginBottom: 2 },
    cardInfoLine: { fontSize: 14, color: colors.textPrimary, marginTop: 2 },
    // Parovi oznaka/vrijednost u jednom redu koji se prelama — isti raspored kao
    // na blagajni, samo uži: na zaslonu terminala stanu dva do tri para po redu.
    poljaRed: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 2, marginTop: 4 },
    polje: { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
    poljeOznaka: { fontSize: 12, color: colors.textSecondary },
    poljeVrijednost: { fontSize: 13, fontWeight: '700', color: colors.textPrimary },
    input: { borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 10, fontSize: 16, marginBottom: 6, color: colors.textPrimary, backgroundColor: colors.surface },
    error: { color: colors.error, marginTop: 8 },
    resultOk: { backgroundColor: colors.successLight, borderColor: colors.success, borderWidth: 1, padding: 10, borderRadius: 8 },
    resultOkTitle: { color: colors.success, fontWeight: 'bold', marginBottom: 4 },
    resultErr: { backgroundColor: colors.errorLight, borderColor: colors.error, borderWidth: 1, padding: 10, borderRadius: 8 },
    resultErrTitle: { color: colors.error, fontWeight: 'bold' },
    resultMsg: { color: colors.textSecondary, fontStyle: 'italic', marginTop: 4 },
    resultLine: { fontSize: 14, color: colors.textPrimary },
    b: { fontWeight: 'bold' },
    priceOld: { fontSize: 16, color: colors.textMuted, marginRight: 8 },
    priceNew: { fontSize: 18, fontWeight: 'bold', color: colors.success },
    actions: { flexDirection: 'column', marginTop: 10, gap: 8 },
    btnGhost: {
        paddingVertical: 14, borderRadius: 10, alignItems: 'center',
        borderWidth: 1, borderColor: colors.border,
    },
    btnGhostText: { color: colors.textPrimary, fontSize: 16, fontWeight: '700' },
    btnPrimary: { backgroundColor: colors.success, paddingVertical: 14, borderRadius: 10, alignItems: 'center' },
    btnPrimaryText: { color: colors.textOnPrimary, fontSize: 16, fontWeight: 'bold' },
});

const COUNTRIES = [
    { code: 'HR', name: 'Hrvatska' },
    { code: 'SI', name: 'Slovenija' },
    { code: 'AT', name: 'Austrija' },
    { code: 'DE', name: 'Njemačka' },
    { code: 'IT', name: 'Italija' },
    { code: 'HU', name: 'Mađarska' },
    { code: 'CZ', name: 'Češka' },
    { code: 'SK', name: 'Slovačka' },
    { code: 'PL', name: 'Poljska' },
    { code: 'FR', name: 'Francuska' },
    { code: 'NL', name: 'Nizozemska' },
    { code: 'BE', name: 'Belgija' },
    { code: 'CH', name: 'Švicarska' },
    { code: 'GB', name: 'Velika Britanija' },
    { code: 'IE', name: 'Irska' },
    { code: 'ES', name: 'Španjolska' },
    { code: 'PT', name: 'Portugal' },
    { code: 'SE', name: 'Švedska' },
    { code: 'NO', name: 'Norveška' },
    { code: 'DK', name: 'Danska' },
    { code: 'FI', name: 'Finska' },
    { code: 'BA', name: 'Bosna i Hercegovina' },
    { code: 'RS', name: 'Srbija' },
    { code: 'ME', name: 'Crna Gora' },
    { code: 'MK', name: 'Sjeverna Makedonija' },
    { code: 'AL', name: 'Albanija' },
    { code: 'GR', name: 'Grčka' },
    { code: 'BG', name: 'Bugarska' },
    { code: 'RO', name: 'Rumunjska' },
    { code: 'US', name: 'SAD' },
    { code: 'CA', name: 'Kanada' },
    { code: 'OTHER', name: 'Ostalo' },
];

// Validacija hrvatskog OIB-a (ISO 7064, MOD 11,10). Vraća true samo za
// ispravnu 11-znamenkastu kontrolnu znamenku — koristi se da gumb za provjeru
// Sudskog registra bude aktivan tek kad OIB uopće ima smisla poslati.
const validOib = (o) => { const s = String(o || '').trim(); if (!/^\d{11}$/.test(s)) return false; let r = 10; for (let i = 0; i < 10; i++) { r = (r + +s[i]) % 10; if (r === 0) r = 10; r = (r * 2) % 11; } return ((11 - r) % 10) === +s[10]; };

function CountryPicker({ value, onChange }) {
    const [open, setOpen] = useState(false);
    const current = COUNTRIES.find((c) => c.code === value) || COUNTRIES[0];
    return (
        <View>
            <TouchableOpacity style={issueStyles.input} onPress={() => setOpen((v) => !v)}>
                <Text style={{ color: colors.textPrimary, fontSize: 14 }}>
                    {current.code} — {current.name}
                </Text>
            </TouchableOpacity>
            {open && (
                <View style={issueStyles.countryList}>
                    <ScrollView style={{ maxHeight: 220 }} nestedScrollEnabled>
                        {COUNTRIES.map((c) => (
                            <TouchableOpacity
                                key={c.code}
                                style={[
                                    issueStyles.countryItem,
                                    c.code === value && issueStyles.countryItemSel,
                                ]}
                                onPress={() => { onChange(c.code); setOpen(false); }}
                            >
                                <Text style={issueStyles.countryCode}>{c.code}</Text>
                                <Text style={issueStyles.countryName}>{c.name}</Text>
                            </TouchableOpacity>
                        ))}
                    </ScrollView>
                </View>
            )}
        </View>
    );
}

// Modal za izdavanje računa: izbor plaćanja + F2 flag + opcionalni R1 podaci kupca.
const PM_STUPACA = 3;
const ADRESAR_PRIKAZ = 50;
const KVACICE = { č: 'c', ć: 'c', š: 's', ž: 'z', đ: 'd' };
const bezKvacica = (t) => String(t).toLowerCase().replace(/[čćšžđ]/g, (c) => KVACICE[c]);

function IssueReceiptModal({ total, paymentMethods, initialPaymentUuid, finalizing, userTypingRef, onCancel, onSubmit }) {
    const [pmUuid, setPmUuid] = useState(initialPaymentUuid || paymentMethods[0]?.uuid);
    const [f2Required, setF2Required] = useState(false);
    const [r1Open, setR1Open] = useState(false);
    const [buyerName, setBuyerName] = useState('');
    const [buyerOib, setBuyerOib] = useState('');
    const [buyerAddress, setBuyerAddress] = useState('');
    const [buyerPostal, setBuyerPostal] = useState('');
    const [buyerTown, setBuyerTown] = useState('');
    const [buyerCountry, setBuyerCountry] = useState('HR');
    const [buyerEmail, setBuyerEmail] = useState('');
    const [addrOpen, setAddrOpen] = useState(false);
    const [recentBuyers, setRecentBuyers] = useState([]);
    const [addrQuery, setAddrQuery] = useState('');
    // Provjera OIB-a u Sudskom registru — loading dok traje poziv + poruka ispod
    // gumba. Offline-tolerantno: greška u pozivu daje samo poruku, ne ruši formu.
    const [sudregLoading, setSudregLoading] = useState(false);
    const [sudregMsg, setSudregMsg] = useState('');

    // Strelica natrag: zatvara adresar, inače prozor računa; dok se račun
    // izdaje ne radi ništa.
    useNatrag(() => {
        if (finalizing) return;
        if (addrOpen) zatvoriAdresar();
        else onCancel();
    });

    useEffect(() => {
        // Prvo prikaži lokalni adresar bez čekanja mreže (offline-first). Učitava
        // se cijeli adresar jer pretraga radi nad učitanim popisom.
        loadAllBuyers().then(setRecentBuyers).catch(() => setRecentBuyers([]));
        // Best-effort povuci CENTRALNI adresar pa osvježi listu kad stigne.
        // Greška (offline) se tiho proguta unutar syncAddressbook — lista ostaje
        // ono što je već lokalno učitano.
        syncAddressbook()
            .then((n) => { if (n) return loadAllBuyers().then(setRecentBuyers); })
            .catch(() => {});
    }, []);

    // Dohvat podataka pravne osobe iz Sudskog registra i auto-popuna polja kupca.
    // Isti mehanizam kao ostali pozivi ekrana: `api` instanca + ENDPOINTS. Gateway
    // zna umotati odgovor, pa tolerira i top-level i `.data` razinu.
    const handleSudregLookup = async () => {
        const oib = buyerOib.trim();
        if (!validOib(oib) || sudregLoading) return;
        setSudregLoading(true);
        setSudregMsg('');
        // Prije primjene rezultata očisti polja koja lookup popunjava, da stari
        // podaci ne ostanu ako se ništa ne nađe. OIB i poštanski broj se ne diraju.
        setBuyerName('');
        setBuyerAddress('');
        setBuyerTown('');
        setBuyerEmail('');
        setBuyerCountry('HR');
        try {
            const resp = await api.get(ENDPOINTS.sudreg, { params: { oib } });
            const r = resp?.data?.data ?? resp?.data ?? resp;
            if (r?.found) {
                setBuyerName(r.naziv || r.skraceni_naziv || '');
                setBuyerAddress(r.adresa || '');
                setBuyerTown(r.mjesto || '');
                setBuyerEmail(r.email || '');
                setBuyerCountry('HR');
                setSudregMsg('Popunjeno iz sudskog registra.');
            } else {
                setSudregMsg('Nije pronađeno u registru — unesite ručno.');
            }
        } catch (err) {
            // Bez veze / greška posluzitelja — R1 se svejedno moze izdati ručnim
            // unosom, provjera je samo pomoć pri popuni.
            setSudregMsg('Provjera nije uspjela (nema veze?) — unesite ručno.');
        } finally {
            setSudregLoading(false);
        }
    };

    // Pretraga adresara po nazivu, OIB-u i mjestu; velika/mala slova i kvačice
    // se zanemaruju. Prikazuje se najviše ADRESAR_PRIKAZ pogodaka.
    const pronadeniKupci = useMemo(() => {
        const q = bezKvacica(addrQuery.trim());
        const lista = q
            ? recentBuyers.filter((b) => bezKvacica(`${b.name || ''} ${b.oib || ''} ${b.town || ''}`).includes(q))
            : recentBuyers;
        return lista.slice(0, ADRESAR_PRIKAZ);
    }, [recentBuyers, addrQuery]);

    const applyBuyer = (b) => {
        setBuyerName(b.name || '');
        setBuyerOib(b.oib || '');
        setBuyerAddress(b.address || '');
        setBuyerPostal(b.postal_code || '');
        setBuyerTown(b.town || '');
        setBuyerEmail(b.email || '');
        setR1Open(true);
        setF2Required(true);
        setAddrOpen(false);
        setAddrQuery('');
    };

    const markTyping = () => { if (userTypingRef) userTypingRef.current = true; };
    const endTyping = () => {
        if (userTypingRef) setTimeout(() => { userTypingRef.current = false; }, 300);
    };

    // OIB/VAT ID — strani kupci mogu imati slova i različitu dužinu.
    const oibValid = !r1Open || (buyerOib.trim().length >= 3);
    const canIssue = pmUuid && (!r1Open || (buyerName.trim() && oibValid));

    const handleSubmit = () => {
        const pm = paymentMethods.find((p) => p.uuid === pmUuid);
        if (!pm) return;
        const buyer = r1Open ? {
            buyer_name: buyerName.trim(),
            buyer_company_name: buyerName.trim(),
            buyer_oib: buyerOib.trim(),
            buyer_address: buyerAddress.trim(),
            buyer_postal_code: buyerPostal.trim(),
            buyer_town: buyerTown.trim(),
            buyer_country: buyerCountry.trim(),
            buyer_email: buyerEmail.trim(),
            f2_required: Boolean(f2Required),
        } : {};
        // Spremi u adresar (fire-and-forget) ako je R1 s OIB-om.
        if (r1Open && buyer.buyer_oib) {
            saveBuyer(buyer).catch(() => {});
        }
        onSubmit(pm, buyer);
    };

    // Jednake širine: najviše PM_STUPACA u redu, razmak 3 % između stupaca.
    const stupaca = Math.max(1, Math.min(PM_STUPACA, paymentMethods.length));
    const pmSirina = (i) => ({
        width: `${(100 - (stupaca - 1) * 3) / stupaca}%`,
        marginRight: i % stupaca === stupaca - 1 ? 0 : '3%',
    });

    // Novi kupac: prazan obrazac (adresar se zatvara, R1 ostaje uključen).
    const noviKupac = () => {
        setBuyerName('');
        setBuyerOib('');
        setBuyerAddress('');
        setBuyerPostal('');
        setBuyerTown('');
        setBuyerCountry('HR');
        setBuyerEmail('');
        setSudregMsg('');
        setAddrOpen(false);
        setAddrQuery('');
    };

    // Natrag bez odabira: ako kupac još nije upisan, R1 se gasi.
    const zatvoriAdresar = () => {
        setAddrOpen(false);
        setAddrQuery('');
        if (!buyerName.trim() && !buyerOib.trim()) setR1Open(false);
    };

    if (addrOpen) {
        return (
            <View style={issueStyles.backdrop}>
                <View style={[issueStyles.modalScroll, issueStyles.adresarEkran]}>
                    <Text style={issueStyles.title}>Adresar kupaca</Text>
                    <TextInput
                        value={addrQuery}
                        onChangeText={setAddrQuery}
                        onFocus={markTyping} onBlur={endTyping}
                        autoCorrect={false}
                        style={[issueStyles.input, { marginTop: 12 }]}
                        placeholder="Traži po nazivu, OIB-u ili mjestu"
                        placeholderTextColor={colors.textMuted}
                    />
                    <Text style={issueStyles.adresarBroj}>
                        {addrQuery.trim() ? `Pronađeno: ${pronadeniKupci.length}${pronadeniKupci.length >= ADRESAR_PRIKAZ ? '+' : ''}` : `Kupaca u adresaru: ${recentBuyers.length}`}
                    </Text>
                    <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled">
                        {!pronadeniKupci.length && (
                            <Text style={issueStyles.addrItemMeta}>Nema kupca za taj upit.</Text>
                        )}
                        {pronadeniKupci.map((b) => (
                            <TouchableOpacity
                                key={b.oib}
                                style={issueStyles.addrItem}
                                onPress={() => applyBuyer(b)}
                            >
                                <Text style={issueStyles.addrItemName}>{b.name || '(bez imena)'}</Text>
                                <Text style={issueStyles.addrItemMeta}>
                                    OIB: {b.oib}{b.town ? ` · ${b.town}` : ''}
                                </Text>
                            </TouchableOpacity>
                        ))}
                    </ScrollView>
                    <View style={issueStyles.actionsRow}>
                        <TouchableOpacity style={[issueStyles.actionBtn, issueStyles.actionBtnNeutral]} onPress={zatvoriAdresar}>
                            <Text style={[issueStyles.actionBtnText, issueStyles.actionBtnTextNeutral]}>Natrag</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={[issueStyles.actionBtn, { backgroundColor: colors.primary }]} onPress={noviKupac}>
                            <Text style={issueStyles.actionBtnText}>+ Novi kupac</Text>
                        </TouchableOpacity>
                    </View>
                </View>
            </View>
        );
    }

    return (
        <View style={issueStyles.backdrop}>
            <ScrollView
                style={issueStyles.modalScroll}
                contentContainerStyle={issueStyles.modalContent}
                keyboardShouldPersistTaps="handled"
            >
                <Text style={issueStyles.title}>Izdavanje računa</Text>
                <Text style={issueStyles.total}>{(Number(total) || 0).toFixed(2)} €</Text>

                <Text style={[issueStyles.sectionLabel, issueStyles.pmLabel]}>NAČIN PLAĆANJA</Text>
                <View style={issueStyles.pmGrid}>
                    {paymentMethods.map((p, i) => {
                        const sel = p.uuid === pmUuid;
                        return (
                            <TouchableOpacity
                                key={p.uuid}
                                style={[issueStyles.pmBtn, pmSirina(i), sel && issueStyles.pmBtnActive]}
                                onPress={() => setPmUuid(p.uuid)}
                            >
                                <Text style={[issueStyles.pmBtnText, sel && issueStyles.pmBtnTextActive]}>
                                    {p.name}
                                </Text>
                            </TouchableOpacity>
                        );
                    })}
                </View>

                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <TouchableOpacity
                        style={[issueStyles.r1Toggle, { flex: 1 }]}
                        onPress={() => {
                            // R1 počinje izborom kupca iz adresara; novi kupac je gumb ondje.
                            const ukljuci = !r1Open;
                            setR1Open(ukljuci);
                            setAddrOpen(ukljuci);
                        }}
                    >
                        <View style={[issueStyles.checkbox, r1Open && issueStyles.checkboxChecked]}>
                            {r1Open ? <Text style={issueStyles.checkmark}>✓</Text> : null}
                        </View>
                        <Text style={issueStyles.r1ToggleText}>R1 račun</Text>
                    </TouchableOpacity>
                    {r1Open ? (
                        <TouchableOpacity
                            style={issueStyles.addrBtn}
                            onPress={() => setAddrOpen(true)}
                        >
                            <Text style={issueStyles.addrBtnText}>📖 Adresar</Text>
                        </TouchableOpacity>
                    ) : null}
                </View>

                {r1Open && (
                    <View style={issueStyles.r1Box}>
                        <Text style={issueStyles.fieldLabel}>Naziv / Ime kupca</Text>
                        <TextInput
                            value={buyerName}
                            onChangeText={setBuyerName}
                            onFocus={markTyping} onBlur={endTyping}
                            style={issueStyles.input}
                            placeholder="Tvrtka d.o.o."
                            placeholderTextColor={colors.textMuted}
                        />
                        <Text style={issueStyles.fieldLabel}>
                            OIB / VAT ID {buyerOib && !oibValid ? <Text style={issueStyles.err}>(min 3 znaka)</Text> : null}
                        </Text>
                        <TextInput
                            value={buyerOib}
                            onChangeText={setBuyerOib}
                            onFocus={markTyping} onBlur={endTyping}
                            autoCapitalize="characters"
                            autoCorrect={false}
                            style={issueStyles.input}
                            placeholder="12345678901 ili ATU12345678"
                            placeholderTextColor={colors.textMuted}
                            maxLength={20}
                        />
                        <TouchableOpacity
                            style={[issueStyles.sudregBtn, (!validOib(buyerOib) || sudregLoading) && issueStyles.sudregBtnDisabled]}
                            disabled={!validOib(buyerOib) || sudregLoading}
                            onPress={handleSudregLookup}
                        >
                            <Text style={issueStyles.sudregBtnText}>Provjeri OIB</Text>
                        </TouchableOpacity>
                        {sudregMsg ? <Text style={issueStyles.sudregMsg}>{sudregMsg}</Text> : null}
                        <Text style={issueStyles.fieldLabel}>Adresa</Text>
                        <TextInput
                            value={buyerAddress}
                            onChangeText={setBuyerAddress}
                            onFocus={markTyping} onBlur={endTyping}
                            style={issueStyles.input}
                            placeholder="Ulica i broj"
                            placeholderTextColor={colors.textMuted}
                        />
                        <View style={{ flexDirection: 'row' }}>
                            <View style={{ width: 100, marginRight: 8 }}>
                                <Text style={issueStyles.fieldLabel}>Poštanski</Text>
                                <TextInput
                                    value={buyerPostal}
                                    onChangeText={(t) => setBuyerPostal(t.replace(/\D/g, '').slice(0, 5))}
                                    onFocus={markTyping} onBlur={endTyping}
                                    keyboardType="number-pad"
                                    style={issueStyles.input}
                                    placeholder="10000"
                                    placeholderTextColor={colors.textMuted}
                                />
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={issueStyles.fieldLabel}>Grad</Text>
                                <TextInput
                                    value={buyerTown}
                                    onChangeText={setBuyerTown}
                                    onFocus={markTyping} onBlur={endTyping}
                                    style={issueStyles.input}
                                    placeholder="Zagreb"
                                    placeholderTextColor={colors.textMuted}
                                />
                            </View>
                        </View>
                        <Text style={issueStyles.fieldLabel}>Država</Text>
                        <CountryPicker value={buyerCountry} onChange={setBuyerCountry} />
                        <Text style={issueStyles.fieldLabel}>E-mail (opcionalno)</Text>
                        <TextInput
                            value={buyerEmail}
                            onChangeText={setBuyerEmail}
                            onFocus={markTyping} onBlur={endTyping}
                            keyboardType="email-address"
                            autoCapitalize="none"
                            style={issueStyles.input}
                            placeholder="kupac@example.com"
                            placeholderTextColor={colors.textMuted}
                        />
                        <TouchableOpacity
                            style={[issueStyles.r1Toggle, { marginTop: 12, paddingVertical: 6 }]}
                            onPress={() => setF2Required((v) => !v)}
                        >
                            <View style={[issueStyles.checkbox, f2Required && issueStyles.checkboxChecked]}>
                                {f2Required ? <Text style={issueStyles.checkmark}>✓</Text> : null}
                            </View>
                            <Text style={issueStyles.r1ToggleText}>F2 fiskalizacija</Text>
                        </TouchableOpacity>
                    </View>
                )}

                <View style={issueStyles.actionsRow}>
                    <TouchableOpacity style={[issueStyles.actionBtn, issueStyles.actionBtnNeutral]} onPress={onCancel}>
                        <Text style={[issueStyles.actionBtnText, issueStyles.actionBtnTextNeutral]}>Odustani</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                        style={[issueStyles.actionBtn, { backgroundColor: colors.success, opacity: canIssue && !finalizing ? 1 : 0.5 }]}
                        onPress={handleSubmit}
                        disabled={!canIssue || finalizing}
                    >
                        <Text style={issueStyles.actionBtnText}>Izdaj</Text>
                    </TouchableOpacity>
                </View>
            </ScrollView>
            {sudregLoading && <LoadingOverlay title="PROVJERA OIB-a" label="Sudski registar" />}
        </View>
    );
}

const issueStyles = StyleSheet.create({
    backdrop: {
        position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
        backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 800, elevation: 18,
        justifyContent: 'center',
        paddingHorizontal: 12,
    },
    modalScroll: {
        flexGrow: 0, maxHeight: '95%',
        backgroundColor: colors.surface,
        borderRadius: 14,
        borderWidth: 1, borderColor: colors.border,
        ...shadows.elevated,
    },
    modalContent: { padding: 18 },
    title: { color: colors.textPrimary, fontSize: 18, fontWeight: '800', textAlign: 'center' },
    total: { color: colors.primary, fontSize: 44, fontWeight: '900', textAlign: 'center', marginTop: 4, marginBottom: 16 },
    sectionLabel: { color: colors.textSecondary, fontSize: 11, fontWeight: '800', letterSpacing: 1, marginTop: 6 },
    pmLabel: { textAlign: 'center' },
    // Gumbi načina plaćanja jednake su širine (pmSirina), najviše PM_STUPACA u redu.
    pmGrid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 8, marginTop: 8, marginBottom: 8 },
    pmBtn: {
        alignItems: 'center',
        paddingHorizontal: 16, paddingVertical: 12,
        backgroundColor: colors.surface, borderRadius: 8,
        borderWidth: 2, borderColor: colors.border,
    },
    pmBtnActive: { borderColor: colors.primary, backgroundColor: colors.primaryAlpha },
    pmBtnText: { color: colors.textSecondary, fontSize: 14, fontWeight: '700' },
    pmBtnTextActive: { color: colors.primary },
    r1Toggle: {
        flexDirection: 'row', alignItems: 'center',
        marginTop: 18, paddingVertical: 10,
    },
    checkbox: {
        width: 24, height: 24, borderRadius: 4,
        borderWidth: 2, borderColor: colors.borderStrong,
        marginRight: 10, alignItems: 'center', justifyContent: 'center',
    },
    checkboxChecked: { backgroundColor: colors.primary, borderColor: colors.primary },
    checkmark: { color: colors.textOnPrimary, fontSize: 16, fontWeight: '800' },
    r1ToggleText: { color: colors.textPrimary, fontSize: 15, fontWeight: '700' },
    r1Box: {
        backgroundColor: colors.surfaceAlt, borderRadius: 8,
        padding: 12, marginBottom: 12,
        borderWidth: 1, borderColor: colors.border,
    },
    addrBtn: {
        backgroundColor: colors.primary, paddingHorizontal: 12, paddingVertical: 8,
        borderRadius: 6, marginLeft: 8,
    },
    addrBtnText: { color: colors.textOnPrimary, fontWeight: '800', fontSize: 13 },
    sudregBtn: {
        alignSelf: 'flex-start', marginTop: 4,
        backgroundColor: colors.primary, paddingHorizontal: 14, paddingVertical: 8,
        borderRadius: 6, minHeight: 34, alignItems: 'center', justifyContent: 'center',
    },
    sudregBtnDisabled: { backgroundColor: colors.border },
    sudregBtnText: { color: colors.textOnPrimary, fontWeight: '800', fontSize: 13 },
    sudregMsg: { color: colors.textSecondary, fontSize: 12, marginTop: 6 },
    addrBox: {
        backgroundColor: colors.surfaceAlt, borderRadius: 8,
        padding: 10, marginBottom: 12,
        borderWidth: 1, borderColor: colors.border,
    },
    addrItem: {
        backgroundColor: colors.surface, paddingHorizontal: 12, paddingVertical: 10,
        borderRadius: 6, marginVertical: 3,
        borderWidth: 1, borderColor: colors.border,
    },
    addrItemName: { color: colors.textPrimary, fontWeight: '700', fontSize: 14 },
    addrItemMeta: { color: colors.textSecondary, fontSize: 12, marginTop: 2 },
    // Adresar kao zaseban ekran preko prozora računa.
    adresarEkran: { flex: 1, flexGrow: 1, maxHeight: '95%', marginVertical: '4%', padding: 18 },
    adresarBroj: { color: colors.textSecondary, fontSize: 12, marginTop: 8, marginBottom: 6 },
    countryList: {
        backgroundColor: colors.surface, borderRadius: 6, marginTop: 4,
        borderWidth: 1, borderColor: colors.border,
    },
    countryItem: {
        flexDirection: 'row', alignItems: 'center',
        paddingHorizontal: 12, paddingVertical: 10,
        borderBottomWidth: 1, borderBottomColor: colors.border,
    },
    countryItemSel: { backgroundColor: colors.primaryAlpha },
    countryCode: { color: colors.primary, fontSize: 14, fontWeight: '800', width: 50 },
    countryName: { color: colors.textPrimary, fontSize: 14 },
    fieldLabel: { color: colors.textSecondary, fontSize: 11, fontWeight: '700', marginTop: 8, marginBottom: 4 },
    err: { color: colors.error },
    input: {
        backgroundColor: colors.surface, color: colors.textPrimary,
        borderRadius: 6, paddingHorizontal: 12, paddingVertical: 10,
        fontSize: 14,
        borderWidth: 1, borderColor: colors.border,
    },
    actionsRow: { flexDirection: 'row', marginTop: 16 },
    actionBtn: {
        flex: 1, marginHorizontal: 4, paddingVertical: 16,
        borderRadius: 8, alignItems: 'center', justifyContent: 'center',
    },
    actionBtnText: { color: colors.textOnPrimary, fontSize: 16, fontWeight: '800' },
    actionBtnNeutral: { backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.border },
    actionBtnTextNeutral: { color: colors.textPrimary },
});

// Full-screen loading overlay dok scanner tipka QR sadržaj (između prvog znaka
// i ENTER-a). Obojen tamno-plavo da user vidi da je skeniranje u tijeku.
function ScanLoadingOverlay() {
    return (
        <View style={[overlayStyles.full, { backgroundColor: colors.primaryDark }]} pointerEvents="none">
            <View style={overlayStyles.content}>
                <ActivityIndicator size="large" color={colors.textOnPrimary} />
                <Text style={[overlayStyles.bigLine, { marginTop: 24 }]}>PROVJERA KARTE</Text>
                <Text style={overlayStyles.line}>skeniranje u tijeku…</Text>
            </View>
        </View>
    );
}

// Full-screen overlay koji pokrije sav ekran u boji statusa.
// Tap bilo gdje → onDismiss (osim na confirm gdje user mora tapnuti neki gumb).
// Koliko rezultat ostaje na ekranu prije samozatvaranja; tap zatvara odmah.
// Potvrda (VALIDIRAJ) se ne zatvara sama — čeka odluku djelatnika.
const TRAJANJE_REZULTATA_MS = { validated: 2000, already: 4000, reject: 4000 };

// Vrijeme validacije za prikaz: ISO ili tekst "DD.MM.YYYY. HH:mm" (polasci i
// dio zapisa s poslužitelja dolaze kao tekst koji new Date() ne razumije).
// Današnji dan samo sat, inače i datum.
function kadaValidirano(v) {
    if (!v) return null;
    const pad = (n) => String(n).padStart(2, '0');
    const tekst = String(v).match(/(\d{1,2})\.(\d{1,2})\.(\d{4})\.?\s+(\d{1,2}):(\d{2})/);
    let d = tekst ? new Date(+tekst[3], +tekst[2] - 1, +tekst[1], +tekst[4], +tekst[5]) : new Date(v);
    if (Number.isNaN(d.getTime())) return null;
    const sat = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const danas = new Date();
    const istiDan = d.getDate() === danas.getDate() && d.getMonth() === danas.getMonth() && d.getFullYear() === danas.getFullYear();
    return istiDan ? sat : `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}. ${sat}`;
}

function ScanResultOverlay({ result, onDismiss, onValidateOnlyOne, onValidateAll }) {
    useNatrag(onDismiss);
    useEffect(() => {
        const ms = TRAJANJE_REZULTATA_MS[result.kind];
        if (!ms) return undefined;
        const t = setTimeout(onDismiss, ms);
        return () => clearTimeout(t);
    }, [result]); // eslint-disable-line react-hooks/exhaustive-deps
    // Confirm overlay — karta je valjana, user mora tapnuti za validaciju.
    // Background: žuto ako harborMismatch, plavo inače.
    // Gumbe: "VALIDIRAJ SAMO OVU" + "VALIDIRAJ SVE (N+1)" ako ima povezanih, inače samo "VALIDIRAJ".
    if (result.kind === 'confirm') {
        const t = result.ticket || {};
        const related = result.related || [];
        const hasRelated = related.length > 0;
        // Karta s drugog polaska je upozorenje jednako kao kriva luka — valjana
        // je, ali djelatnik mora svjesno odobriti ukrcaj.
        const warn = result.harborMismatch || result.otherVoyage;
        const bg = warn ? colors.warning : colors.primaryDark;
        const title = result.harborMismatch
            ? '⚠ KRIVA LUKA UKRCAJA'
            : result.futureDate
                ? '⚠ KARTA ZA DRUGI DATUM'
                : result.otherLine
                ? '⚠ KARTA S DRUGE LINIJE'
                : result.otherVoyage
                    ? '⚠ KARTA ZA DRUGI POLAZAK'
                    : '✓ KARTA VALJANA';
        return (
            // Gornji dio se pomiče, gumbi stoje na dnu. Na malom zaslonu V2s-a
            // sadržaj zna prerasti ekran — najprije kod karte s druge linije,
            // gdje uz vremena stoje i obje linije — pa su gumbi ispadali izvan
            // vidljivog dijela i djelatnik nije imao što stisnuti.
            <View style={[overlayStyles.full, overlayStyles.fullColumn, { backgroundColor: bg }]}>
                <ScrollView
                    style={overlayStyles.confirmScroll}
                    contentContainerStyle={overlayStyles.confirmScrollContent}
                >
                <View style={overlayStyles.choiceHeader}>
                    <Text style={overlayStyles.choiceTitle}>{title}</Text>
                    {/* Karta iz starog sustava: valjana je i validira se
                        jednako, ali djelatnik mora znati da iza nje kod nas
                        nema prodaje — pa se o njoj ne moze nista drugo ni
                        napraviti. */}
                    {jeStaraKarta(t) ? (
                        <Text style={overlayStyles.oldBadge}>STARA KARTA · {String(t.passanger_name || 'Activa')}</Text>
                    ) : null}
                    <Text style={overlayStyles.choiceBig}>{String(t.ticket_type_name || '')}</Text>
                    <Text style={overlayStyles.choiceCode}>{String(t.ticket_code || '')}</Text>
                </View>

                {result.harborMismatch ? (
                    <View style={overlayStyles.harborInfo}>
                        <View style={overlayStyles.harborRow}>
                            <Text style={overlayStyles.harborLabel}>Karta vrijedi za:</Text>
                            <Text style={overlayStyles.harborValue}>{String(result.expectedHarborName || '—')}</Text>
                        </View>
                        <View style={overlayStyles.harborRow}>
                            <Text style={overlayStyles.harborLabel}>Odabrana luka:</Text>
                            <Text style={overlayStyles.harborValue}>{String(result.selectedHarborName || '—')}</Text>
                        </View>
                    </View>
                ) : null}

                {result.otherVoyage ? (
                    <View style={overlayStyles.harborInfo}>
                        <View style={overlayStyles.harborRow}>
                            <Text style={overlayStyles.harborLabel}>Karta vrijedi za:</Text>
                            <Text style={overlayStyles.harborValue}>
                                {result.futureDate ? `${result.ticketDateText} ` : ''}{String(result.ticketVoyageTime || '—')}
                            </Text>
                        </View>
                        <View style={overlayStyles.harborRow}>
                            <Text style={overlayStyles.harborLabel}>Ovaj polazak:</Text>
                            <Text style={overlayStyles.harborValue}>
                                {result.futureDate ? `${result.currentDateText} ` : ''}{String(result.currentVoyageTime || '—')}
                            </Text>
                        </View>
                        {result.otherLine ? (
                            <>
                                <View style={overlayStyles.harborRow}>
                                    <Text style={overlayStyles.harborLabel}>Linija karte:</Text>
                                    <Text style={overlayStyles.harborValue}>{String(result.ticketLineName || '—')}</Text>
                                </View>
                                <View style={overlayStyles.harborRow}>
                                    <Text style={overlayStyles.harborLabel}>Ovaj polazak:</Text>
                                    <Text style={overlayStyles.harborValue}>{String(result.currentLineName || '—')}</Text>
                                </View>
                                <View style={overlayStyles.harborRow}>
                                    <Text style={overlayStyles.harborLabel}>{result.futureDate ? 'Ista relacija' : 'Ista relacija i datum'}</Text>
                                    <Text style={overlayStyles.harborValue}>DA</Text>
                                </View>
                            </>
                        ) : (
                            <View style={overlayStyles.harborRow}>
                                <Text style={overlayStyles.harborLabel}>{result.futureDate ? 'Ista linija i relacija, drugi datum' : 'Ista linija i relacija'}</Text>
                                <Text style={overlayStyles.harborValue}>DA</Text>
                            </View>
                        )}
                    </View>
                ) : null}

                {hasRelated ? (
                    <View style={overlayStyles.relatedBox}>
                        <Text style={overlayStyles.relatedHeader}>
                            Povezane nevalidirane karte iste narudžbe ({related.length}):
                        </Text>
                        {/* Popis se ne pomiče zasebno — pomiče se cijeli gornji
                            dio, pa se ne bore dva pomična područja jedno u drugom. */}
                        <View style={overlayStyles.relatedList}>
                            {related.map((rt) => (
                                <View key={rt.ticket_uuid} style={overlayStyles.relatedItem}>
                                    <Text style={overlayStyles.relatedCode}>{String(rt.ticket_code || '')}</Text>
                                    <Text style={overlayStyles.relatedType}>{String(rt.ticket_type_name || '')}</Text>
                                </View>
                            ))}
                        </View>
                    </View>
                ) : null}
                </ScrollView>

                {hasRelated ? (
                    <View style={overlayStyles.choiceRow}>
                        <TouchableOpacity style={[overlayStyles.choiceBtn, { backgroundColor: colors.primaryDark }]} onPress={onValidateOnlyOne}>
                            <Text style={overlayStyles.choiceBtnText}>VALIDIRAJ</Text>
                            <Text style={overlayStyles.choiceBtnSub}>SAMO OVU</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={[overlayStyles.choiceBtn, { backgroundColor: colors.success }]} onPress={onValidateAll}>
                            <Text style={overlayStyles.choiceBtnText}>VALIDIRAJ</Text>
                            <Text style={overlayStyles.choiceBtnSub}>SVE ({related.length + 1})</Text>
                        </TouchableOpacity>
                    </View>
                ) : (
                    <View style={overlayStyles.choiceRow}>
                        <TouchableOpacity style={[overlayStyles.choiceBtn, { backgroundColor: colors.success, flex: 1 }]} onPress={onValidateOnlyOne}>
                            <Text style={overlayStyles.choiceBtnText}>VALIDIRAJ</Text>
                        </TouchableOpacity>
                    </View>
                )}
                <TouchableOpacity style={overlayStyles.cancelBtn} onPress={onDismiss}>
                    <Text style={overlayStyles.cancelBtnText}>Odustani</Text>
                </TouchableOpacity>
            </View>
        );
    }

    let bg = colors.success;
    let title = '✓ VALIDIRANO';
    if (result.kind === 'already') { bg = colors.warning; title = '⚠ VEĆ VALIDIRANO'; }
    if (result.kind === 'reject')  { bg = colors.error; title = '✗ ODBIJENO'; }
    const t = result.ticket || {};
    return (
        <TouchableOpacity
            activeOpacity={1}
            style={[overlayStyles.full, { backgroundColor: bg }]}
            onPress={onDismiss}
        >
            <View style={overlayStyles.content}>
                <Text style={overlayStyles.title}>{title}</Text>
                {result.validatedCount > 1 ? (
                    <Text style={overlayStyles.bigLine}>{result.validatedCount} karte</Text>
                ) : null}
                {result.kind === 'reject' && result.message ? (
                    <Text style={overlayStyles.line}>{String(result.message)}</Text>
                ) : null}
                {/* Gdje i kada je karta validirana — kad ju je pustio drugi
                    skener, djelatnik to mora vidjeti odmah. */}
                {result.kind === 'already' && result.prva ? (
                    <>
                        {kadaValidirano(result.prva.validated_at) ? (
                            <Text style={overlayStyles.bigLine}>Validirano u {kadaValidirano(result.prva.validated_at)}</Text>
                        ) : null}
                        {result.prva.terminal_name || result.prva.operator ? (
                            <Text style={overlayStyles.line}>
                                {[
                                    result.prva.terminal_name ? `Uređaj: ${result.prva.terminal_name}` : null,
                                    result.prva.operator || null,
                                ].filter(Boolean).join(' · ')}
                            </Text>
                        ) : null}
                    </>
                ) : null}
                {result.kind === 'validated' && result.upozorenje ? (
                    <Text style={overlayStyles.line}>⚠ {String(result.upozorenje)}</Text>
                ) : null}
                {jeStaraKarta(t) ? (
                    <Text style={overlayStyles.oldBadge}>STARA KARTA · {String(t.passanger_name || 'Activa')}</Text>
                ) : null}
                {t.ticket_type_name ? (
                    <Text style={overlayStyles.bigLine}>{String(t.ticket_type_name)}</Text>
                ) : null}
                {t.departure_harbor_name ? (
                    <Text style={overlayStyles.line}>
                        {String(t.departure_harbor_name)} → {String(t.arrival_harbor_name || '')}
                    </Text>
                ) : null}
                {t.ticket_code ? (
                    <Text style={overlayStyles.code}>{String(t.ticket_code)}</Text>
                ) : null}
                <Text style={overlayStyles.hint}>Tapni za zatvaranje</Text>
            </View>
        </TouchableOpacity>
    );
}

const overlayStyles = StyleSheet.create({
    full: {
        position: 'absolute',
        top: 0, left: 0, right: 0, bottom: 0,
        zIndex: 1000, elevation: 20,
        alignItems: 'center', justifyContent: 'center',
    },
    content: { alignItems: 'center', paddingHorizontal: 24 },
    // Karta preuzeta iz starog sustava — istaknuto, ali bez boje upozorenja:
    // karta je valjana, samo joj je podrijetlo drugo.
    oldBadge: {
        color: colors.textOnPrimary, fontSize: 14, fontWeight: '900', letterSpacing: 1,
        backgroundColor: 'rgba(0,0,0,0.28)', borderRadius: 6,
        paddingHorizontal: 12, paddingVertical: 5, marginBottom: 10, overflow: 'hidden',
    },
    title: { color: colors.textOnPrimary, fontSize: 48, fontWeight: '900', marginBottom: 24, letterSpacing: 2, textAlign: 'center' },
    bigLine: { color: colors.textOnPrimary, fontSize: 28, fontWeight: '800', marginVertical: 8, textAlign: 'center' },
    line: { color: colors.textOnPrimary, fontSize: 22, marginVertical: 4, textAlign: 'center' },
    code: { color: colors.textOnPrimary, fontSize: 18, fontFamily: 'monospace', marginTop: 18, opacity: 0.85 },
    hint: { color: colors.textOnPrimary, fontSize: 12, marginTop: 40, opacity: 0.7 },
    // Potvrda ukrcaja: pomični gornji dio, gumbi ostaju na dnu.
    fullColumn: { alignItems: 'stretch', justifyContent: 'flex-start' },
    confirmScroll: { flex: 1 },
    confirmScrollContent: { paddingBottom: 8 },
    choiceHeader: {
        alignItems: 'center', paddingTop: 14, paddingHorizontal: 20,
    },
    choiceTitle: { color: colors.textOnPrimary, fontSize: 24, fontWeight: '900', marginBottom: 4, letterSpacing: 1, textAlign: 'center' },
    choiceBig: { color: colors.textOnPrimary, fontSize: 19, fontWeight: '800', marginVertical: 2, textAlign: 'center' },
    choiceCode: { color: colors.textOnPrimary, fontSize: 15, fontFamily: 'monospace', opacity: 0.85 },
    relatedBox: {
        marginHorizontal: 16, marginTop: 12,
        backgroundColor: 'rgba(0,0,0,0.25)', borderRadius: 10,
        paddingVertical: 10,
    },
    relatedHeader: {
        color: colors.textOnPrimary, fontSize: 14, fontWeight: '700',
        paddingHorizontal: 14, paddingBottom: 8,
    },
    relatedList: { paddingHorizontal: 10 },
    relatedItem: {
        flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
        backgroundColor: 'rgba(255,255,255,0.1)', marginVertical: 3,
        paddingHorizontal: 12, paddingVertical: 10, borderRadius: 6,
    },
    relatedCode: { color: colors.textOnPrimary, fontSize: 14, fontFamily: 'monospace', fontWeight: '700' },
    relatedType: { color: colors.textOnPrimary, fontSize: 14, fontWeight: '600', flex: 1, textAlign: 'right' },
    choiceRow: {
        flexDirection: 'row',
        marginTop: 10, marginHorizontal: 20,
    },
    choiceBtn: {
        flex: 1, marginHorizontal: 6,
        paddingVertical: 18, borderRadius: 14,
        alignItems: 'center', justifyContent: 'center',
    },
    choiceBtnText: { color: colors.textOnPrimary, fontSize: 20, fontWeight: '900', letterSpacing: 1 },
    choiceBtnSub: { color: colors.textOnPrimary, fontSize: 16, fontWeight: '700', marginTop: 2, letterSpacing: 1 },
    cancelBtn: {
        marginTop: 10, marginBottom: 12, paddingVertical: 10, paddingHorizontal: 32,
        alignSelf: 'center', backgroundColor: 'rgba(255,255,255,0.15)', borderRadius: 8,
    },
    cancelBtnText: { color: colors.textOnPrimary, fontSize: 14, fontWeight: '700' },
    harborInfo: {
        marginHorizontal: 16, marginTop: 12,
        backgroundColor: 'rgba(0,0,0,0.3)', borderRadius: 10,
        padding: 12,
    },
    harborRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginVertical: 3 },
    harborLabel: { color: colors.warningLight, fontSize: 13, fontWeight: '600', flexShrink: 0, marginRight: 10 },
    // Nazivi linija su dugi ("Split – Milna – Hvar – …") pa vrijednost mora
    // smjeti prijeći u drugi red umjesto da gura redak izvan ekrana.
    harborValue: { color: colors.textOnPrimary, fontSize: 15, fontWeight: '800', flexShrink: 1, textAlign: 'right' },
});

// Status validacije — prikazuje LocalValidationStatus iz lokalnog scan rezultata
// (NE iz Redux state-a, jer Redux dispatchevi okidaju bridgeless RN reload).
function LocalValidationStatus({ result }) {
    if (!result) return null;
    if (result.kind === 'reject') {
        return (
            <View style={[vs.statusBox, { backgroundColor: colors.error }]}>
                <Text style={vs.statusTitle}>✗ ODBIJENO</Text>
                <Text style={vs.statusText}>{String(result.message || 'Greška')}</Text>
            </View>
        );
    }
    const bg = result.kind === 'already' ? colors.warning : colors.success;
    const title = result.kind === 'already' ? '⚠ VEĆ VALIDIRANO' : '✓ VALIDIRANO';
    const t = result.ticket || {};
    return (
        <View style={[vs.statusBox, { backgroundColor: bg }]}>
            <Text style={vs.statusTitle}>{title}</Text>
            {jeStaraKarta(t) ? <Text style={vs.statusText}>STARA KARTA · {String(t.passanger_name || 'Activa')}</Text> : null}
            {t.ticket_type_name ? <Text style={vs.statusText}>{String(t.ticket_type_name)}</Text> : null}
            {t.ticket_code ? <Text style={vs.statusText}>{String(t.ticket_code)}</Text> : null}
            {t.departure_harbor_name ? (
                <Text style={vs.statusText}>
                    {String(t.departure_harbor_name)} → {String(t.arrival_harbor_name || '')}
                </Text>
            ) : null}
        </View>
    );
}

// ----------------------------------------------------------------------------
// Validacija polaska. Scan output prikazujemo inline u TextInputu — Modal
// komponenta je rušila app na Sunmi V2s 3s nakon scan-a (čak i bez ikakvih
// drugih akcija), a TextInput je stabilan.
// Ishodi očitanja onako kako ih djelatnik prepoznaje. Zapis nosi tehničku
// oznaku, ali na popisu treba stajati ono što se dogodilo na vratima.
const ISHOD = {
    validated: { tekst: 'Validirano', boja: colors.success || '#16A34A' },
    already_validated: { tekst: 'Već validirana', boja: colors.error },
    canceled: { tekst: 'Stornirana', boja: colors.error },
    // Ocitanja koja uredaj odbije sam — nema ih na posluzitelju, ali su dio
    // onoga sto se dogodilo na ukrcaju.
    not_found: { tekst: 'Nije pronađena', boja: colors.error },
    wrong_voyage: { tekst: 'Drugi polazak', boja: colors.warning },
};

function ValidationPanel({ voyage, validation, scanResult, onScan, onClearScan, onRefresh, onTicketTap, userTypingRef, fromHarbor, harbors, fromIdx, setFromIdx, voyageRouteUuids, rutaUlazneLuke }) {
    const [search, setSearch] = useState('');
    // Dvije kartice: PREGLED je popis karata polaska, POVIJEST je ono što je ovaj
    // uređaj očitao. Povijest se čita iz lokalne baze pa radi i bez mreže.
    const [kartica, setKartica] = useState('pregled');
    const [povijest, setPovijest] = useState([]);

    useEffect(() => {
        let ziv = true;
        loadValidationLogForRoutes(voyageRouteUuids)
            .then((r) => { if (ziv) {setPovijest(r || []);} })
            .catch((e) => console.log('[povijest] citanje nije uspjelo:', e?.message || e));
        return () => { ziv = false; };
        // Cita se i dok je otvoren PREGLED, jer se iz istih zapisa broje karte
        // propustene s drugih polazaka. Nakon svakog očitanja parent se ponovno
        // iscrta (scanResult), pa se s njim osvježi i popis.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [kartica, scanResult, voyageRouteUuids]);

    // Povijest se veze uz polazak na kojem je ocitano. Bez te provjere zapisi s
    // ranijeg polaska ispali bi i na svakom sljedecem — brojac i popis pokazivali
    // bi tudji posao. Zapisi bez polaska su od prije ove verzije i ne broje se
    // nigdje, umjesto da se broje svugdje.
    const zaOvajPolazak = (z) => !!z.route_uuid
        && Array.isArray(voyageRouteUuids)
        && voyageRouteUuids.includes(z.route_uuid);

    const povijestPolaska = povijest.filter(zaOvajPolazak);

    // Karte propustene s drugog polaska ili linije na ovom polasku. Ne ulaze u
    // brojac validiranih jer nisu karte ovog polaska, a bez ovoga ih nigdje ne
    // bi bilo — ni ovdje ni kod kapetana. Putnik se svejedno ukrcao u nekoj
    // luci, pa i te karte pripadaju luci ukrcaja: zapis nosi nogu polaska na
    // kojoj je ocitan, pa se broje uz luku iz koje ta noga krece.
    const sDrugihPolazaka = povijestPolaska.filter(
        (z) => z.note
            && z.outcome === 'validated'
            && (!rutaUlazneLuke || z.route_uuid === rutaUlazneLuke)
    ).length;

    // Djelatnik stoji u jednoj luci i zanimaju ga samo putnici koji se tu
    // ukrcavaju; karte za kasnije luke mu na popisu samo smetaju. Zato se popis
    // i brojila drže odabrane ulazne luke. Karta bez upisane luke ukrcaja
    // (starije karte) ostaje vidljiva svugdje — bolje da je djelatnik nađe nego
    // da mu nestane s popisa.
    const zaUlaznuLuku = (t) => !fromHarbor?.id
        || !t.departure_harbor_id
        || String(t.departure_harbor_id) === String(fromHarbor.id);

    // Re-komputiramo listu i brojila na svaki render — cache se ažurira tijekom
    // scan-a pa će parent re-render (zbog scanResult promjene) osvježiti prikaz.
    const allTickets = listCachedTickets().filter(zaUlaznuLuku);

    // Karta ovog polaska koja je ocitana na drugom: putnik je propustio brod i
    // usao na sljedeci sa starom kartom. Ovdje ga nema, pa se takva karta ne
    // smije brojati u ukrcane — samo se oznaci, da je djelatnik ne ceka.
    const validiranaDrugdje = (t) => {
        const gdje = t.validated_route_uuid;
        if (!gdje) return false;
        if (Array.isArray(voyageRouteUuids) && voyageRouteUuids.length) {
            return !voyageRouteUuids.includes(gdje);
        }
        return !!t.route_uuid && gdje !== t.route_uuid;
    };

    // Brojač govori koliko se putnika ukrcava, pa stornirane ne ulaze — one
    // ostaju u popisu samo da se vidi da su nevažeće.
    const total = allTickets.filter((t) => !t.is_canceled).length;
    const validatedCount = allTickets.filter(
        (t) => !t.is_canceled && (t.status === 'validated' || t.validate_data) && !validiranaDrugdje(t)
    ).length;
    const drugdjeCount = allTickets.filter((t) => !t.is_canceled && validiranaDrugdje(t)).length;

    const filtered = search.trim()
        ? allTickets.filter((t) => {
            const q = search.trim().toLowerCase();
            return (t.ticket_code || '').toLowerCase().includes(q)
                || (t.ticket_type_name || '').toLowerCase().includes(q);
        })
        : allTickets;

    // Sortiraj: nevalidirane prvo, pa validirane, pa stornirane na dnu — one
    // se ne ukrcavaju, a i dalje moraju biti nadohvat ako ih netko donese.
    const rang = (t) => {
        if (t.is_canceled) return 2;
        return (t.status === 'validated' || t.validate_data) ? 1 : 0;
    };
    const sorted = [...filtered].sort((a, b) => {
        const ra = rang(a);
        const rb = rang(b);
        if (ra !== rb) return ra - rb;
        return (a.ticket_code || '').localeCompare(b.ticket_code || '');
    });

    if (kartica === 'povijest') {
        return (
            <View style={{ flex: 1 }}>
                <KarticeValidacije kartica={kartica} setKartica={setKartica} />
                <PovijestValidacije zapisi={povijestPolaska} />
            </View>
        );
    }

    return (
        <View style={{ flex: 1 }}>
            <KarticeValidacije kartica={kartica} setKartica={setKartica} />

            {/* Odabir ulazne luke — usporedba protiv ticket-ove departure_harbor */}
            <View style={vs.harborSelector}>
                <Text style={vs.harborSelectorLabel}>ULAZNA LUKA</Text>
                <View style={vs.harborSelectorRow}>
                    <TouchableOpacity
                        style={[vs.harborArrow, (fromIdx || 0) === 0 && vs.harborArrowDisabled]}
                        disabled={(fromIdx || 0) === 0}
                        onPress={() => setFromIdx?.((i) => Math.max(0, i - 1))}
                    >
                        <Text style={vs.harborArrowText}>◀</Text>
                    </TouchableOpacity>
                    <Text style={vs.harborSelectorValue} numberOfLines={1}>
                        {fromHarbor?.name || '—'}
                    </Text>
                    <TouchableOpacity
                        style={[vs.harborArrow, (fromIdx || 0) >= (harbors?.length || 1) - 2 && vs.harborArrowDisabled]}
                        disabled={(fromIdx || 0) >= (harbors?.length || 1) - 2}
                        onPress={() => setFromIdx?.((i) => Math.min((harbors?.length || 1) - 2, i + 1))}
                    >
                        <Text style={vs.harborArrowText}>▶</Text>
                    </TouchableOpacity>
                </View>
            </View>

            <View style={vs.statsRow}>
                <View style={vs.statBox}>
                    {/* Bez rijeci "Karte": natpis se s trecim brojem lomio u dva
                        reda, a iznad njega ionako stoji popis karata. */}
                    <Text style={vs.statLabel} numberOfLines={1}>
                        {(sDrugihPolazaka > 0 || drugdjeCount > 0)
                            ? 'UKUPNO / VALIDIRANO / DRUGI POLAZAK'
                            : 'UKUPNO / VALIDIRANO'}
                    </Text>
                    <Text style={vs.statValue}>
                        {total}/{validatedCount}
                        {(sDrugihPolazaka > 0 || drugdjeCount > 0)
                            ? <Text style={vs.statDrugi}>{` / ${sDrugihPolazaka + drugdjeCount}`}</Text>
                            : null}
                    </Text>
                </View>
                <TouchableOpacity
                    style={vs.refreshBtn}
                    onPress={onRefresh}
                    disabled={validation.loading}
                >
                    <Text style={vs.refreshText}>↻ Osvježi</Text>
                </TouchableOpacity>
            </View>

            <View style={vs.searchBox}>
                <TextInput
                    value={search}
                    onChangeText={setSearch}
                    onFocus={() => { if (userTypingRef) userTypingRef.current = true; }}
                    onBlur={() => {
                        if (userTypingRef) {
                            setTimeout(() => { userTypingRef.current = false; }, 300);
                        }
                    }}
                    placeholder="Pretraga po oznaci karte ili tipu..."
                    placeholderTextColor={colors.textMuted}
                    style={vs.searchInput}
                    autoCapitalize="characters"
                    autoCorrect={false}
                />
                {search ? (
                    <TouchableOpacity style={vs.searchClear} onPress={() => setSearch('')}>
                        <Text style={vs.searchClearText}>✕</Text>
                    </TouchableOpacity>
                ) : null}
            </View>

            <ScrollView
                style={vs.ticketList}
                keyboardShouldPersistTaps="handled"
            >
                {sorted.length === 0 ? (
                    <Text style={vs.emptyText}>
                        {search ? 'Nema karata koje odgovaraju pretraživanju.' : 'Nema sinkroniziranih karata za ovaj polazak.'}
                    </Text>
                ) : (
                    sorted.map((t) => {
                        // Stornirana karta se prikazuje, ali se ne može validirati
                        // dodirom — nevažeća je, a djelatnik mora vidjeti zašto.
                        const isCanceled = !!t.is_canceled;
                        const isValidated = t.status === 'validated' || t.validate_data;
                        const drugdje = validiranaDrugdje(t);
                        const markerColor = isCanceled
                            ? colors.error
                            : drugdje ? colors.warning : (isValidated ? colors.error : colors.primary);
                        const Row = (isValidated || isCanceled) ? View : TouchableOpacity;
                        return (
                            <Row
                                key={t.ticket_uuid}
                                style={[vs.ticketRow, isCanceled && vs.ticketRowCanceled]}
                                onPress={(isValidated || isCanceled) ? undefined : () => onTicketTap?.(t.ticket_uuid)}
                                activeOpacity={0.7}
                            >
                                <View style={[vs.ticketMarker, { backgroundColor: markerColor }]} />
                                <View style={{ flex: 1 }}>
                                    <Text style={[vs.ticketCode, isCanceled && vs.ticketTextCanceled]}>
                                        {String(t.ticket_code || '')}
                                    </Text>
                                    <Text style={[vs.ticketType, isCanceled && vs.ticketTextCanceled]}>
                                        {String(t.ticket_type_name || '')}
                                        {jeStaraKarta(t) ? '  ·  STARA' : ''}
                                    </Text>
                                    {drugdje ? (
                                        <Text style={vs.napomenaPolaska}>⚠ validirana na drugom polasku</Text>
                                    ) : null}
                                </View>
                                <Text style={[
                                    vs.ticketStatus,
                                    isCanceled && vs.ticketStatusCanceled,
                                    !isCanceled && drugdje && vs.ticketStatusDrugdje,
                                ]}>
                                    {isCanceled
                                        ? 'STORNIRANA'
                                        : drugdje ? 'DRUGI POLAZAK' : (isValidated ? 'VALIDIRANO' : 'AKTIVNA')}
                                </Text>
                            </Row>
                        );
                    })
                )}
            </ScrollView>

            {validation.lastFetched && (
                <Text style={vs.lastSync}>
                    Zadnja sinkronizacija: {new Date(validation.lastFetched).toLocaleTimeString('hr-HR')}
                </Text>
            )}
        </View>
    );
}

// Traka s karticama. Stoji na vrhu oba prikaza, da se prebacivanje ne trazi.
function KarticeValidacije({ kartica, setKartica }) {
    return (
        <View style={vs.karticeRed}>
            {[['pregled', 'PREGLED'], ['povijest', 'POVIJEST']].map(([kljuc, natpis]) => (
                <TouchableOpacity
                    key={kljuc}
                    style={[vs.karticaBtn, kartica === kljuc && vs.karticaBtnAktivna]}
                    onPress={() => setKartica(kljuc)}
                >
                    <Text style={[vs.karticaText, kartica === kljuc && vs.karticaTextAktivan]}>{natpis}</Text>
                </TouchableOpacity>
            ))}
        </View>
    );
}

// Pregled aktivnosti pri validaciji: sto je ocitano, kada i s kakvim ishodom.
// Cita se iz lokalne baze, pa je jednako dostupno i bez mreze.
function PovijestValidacije({ zapisi }) {
    // Grupa se otvara dodirom; zatvorena zauzima jedan redak, kao i svako drugo
    // ocitanje, jer je i bila jedan potez.
    const [otvorene, setOtvorene] = useState({});
    const vrijeme = (v) => {
        const d = new Date(v);
        return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('hr-HR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    };
    const datum = (v) => {
        const d = new Date(v);
        return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('hr-HR');
    };
    const danas = new Date().toLocaleDateString('hr-HR');

    if (!zapisi.length) {
        return <Text style={vs.emptyText}>Još nema očitanih karata na ovom polasku.</Text>;
    }

    // Karte propuštene odjednom (VALIDIRAJ SVE) nose isto vrijeme, jer su i
    // obrađene u jednom potezu. U popisu se zato prikazuju u zajedničkom okviru
    // — inače izgledaju kao nekoliko odvojenih očitanja, a bilo je jedno.
    const skupine = [];
    for (const z of zapisi) {
        const zadnja = skupine[skupine.length - 1];
        if (zadnja && zadnja.kada === z.validated_at) {zadnja.redci.push(z);}
        else {skupine.push({ kada: z.validated_at, redci: [z] });}
    }

    const redak = (z) => {
        const i = ISHOD[z.outcome] || { tekst: z.outcome || '—', boja: colors.textMuted };
        const dan = datum(z.validated_at);
        return (
            <View key={z.id} style={[vs.ticketRow, z.note && vs.retkaDrugiPolazak]}>
                <View style={[vs.ticketMarker, { backgroundColor: z.note ? colors.warning : i.boja }]} />
                <View style={{ flex: 1 }}>
                    <Text style={vs.ticketCode}>{String(z.ticket_code || z.ticket_uuid || '')}</Text>
                    <Text style={vs.ticketType}>
                        {z.ticket_type ? `${z.ticket_type}  ·  ` : ''}
                        {vrijeme(z.validated_at)}
                        {dan && dan !== danas ? `  ·  ${dan}` : ''}
                        {z.operator ? `  ·  ${z.operator}` : ''}
                    </Text>
                    {z.note ? <Text style={vs.napomenaPolaska}>{`⚠ nije za ovaj polazak · ${z.note}`}</Text> : null}
                </View>
                <Text style={[vs.ticketStatus, { color: i.boja }]}>{i.tekst}</Text>
            </View>
        );
    };

    // Karta koja je stvarno očitana upisana je prva, pa ima najmanji id; ostale
    // su propuštene uz nju. Zato ona i stoji na vrhu grupe.
    const ocitana = (redci) => redci.reduce((a, b) => (a.id <= b.id ? a : b));

    const grupa = (g) => {
        const glavna = ocitana(g.redci);
        const ostale = g.redci.filter((z) => z.id !== glavna.id);
        const i = ISHOD[glavna.outcome] || { tekst: glavna.outcome || '—', boja: colors.textMuted };
        const dan = datum(glavna.validated_at);
        const otvorena = !!otvorene[g.kada];
        return (
            <View key={g.kada}>
                <TouchableOpacity
                    style={[vs.ticketRow, glavna.note && vs.retkaDrugiPolazak]}
                    activeOpacity={0.7}
                    onPress={() => setOtvorene((p) => ({ ...p, [g.kada]: !p[g.kada] }))}
                >
                    <View style={[vs.ticketMarker, { backgroundColor: glavna.note ? colors.warning : i.boja }]} />
                    <View style={{ flex: 1 }}>
                        <Text style={vs.ticketCode}>{String(glavna.ticket_code || glavna.ticket_uuid || '')}</Text>
                        <Text style={vs.ticketType}>
                            {glavna.ticket_type ? `${glavna.ticket_type}  ·  ` : ''}
                            {vrijeme(glavna.validated_at)}
                            {dan && dan !== danas ? `  ·  ${dan}` : ''}
                            {glavna.operator ? `  ·  ${glavna.operator}` : ''}
                        </Text>
                        {glavna.note ? <Text style={vs.napomenaPolaska}>{`⚠ nije za ovaj polazak · ${glavna.note}`}</Text> : null}
                        <Text style={vs.grupaOznaka}>
                            {`Grupna validacija · ${g.redci.length} karata  ${otvorena ? '▾' : '▸'}`}
                        </Text>
                    </View>
                    <Text style={[vs.ticketStatus, { color: i.boja }]}>{i.tekst}</Text>
                </TouchableOpacity>

                {otvorena && (
                    <View style={vs.grupaDetalji}>
                        {ostale.map((z) => {
                            const oi = ISHOD[z.outcome] || { tekst: z.outcome || '—', boja: colors.textMuted };
                            return (
                                <View key={z.id} style={vs.grupaRedak}>
                                    <View style={{ flex: 1 }}>
                                        <Text style={vs.grupaKod}>{String(z.ticket_code || z.ticket_uuid || '')}</Text>
                                        {z.ticket_type ? <Text style={vs.grupaVrsta}>{z.ticket_type}</Text> : null}
                                        {z.note ? <Text style={vs.napomenaPolaska}>{`⚠ nije za ovaj polazak · ${z.note}`}</Text> : null}
                                    </View>
                                    <Text style={[vs.ticketStatus, { color: oi.boja }]}>{oi.tekst}</Text>
                                </View>
                            );
                        })}
                    </View>
                )}
            </View>
        );
    };

    return (
        <ScrollView style={vs.ticketList} keyboardShouldPersistTaps="handled">
            {skupine.map((g) => (g.redci.length > 1 ? grupa(g) : redak(g.redci[0])))}
        </ScrollView>
    );
}

const vs = StyleSheet.create({
    karticeRed: {
        flexDirection: 'row', marginHorizontal: 12, marginTop: 10,
        backgroundColor: colors.surface, borderRadius: 8,
        borderWidth: 1, borderColor: colors.border, overflow: 'hidden',
    },
    karticaBtn: { flex: 1, paddingVertical: 12, alignItems: 'center' },
    karticaBtnAktivna: { backgroundColor: colors.primary },
    karticaText: { color: colors.textSecondary, fontSize: 13, fontWeight: '800', letterSpacing: 1 },
    karticaTextAktivan: { color: colors.textOnPrimary },
    // Grupna validacija: redak izgleda kao i svaki drugi, samo nosi oznaku i
    // otvara popis ostalih karata iz istog poteza.
    grupaOznaka: {
        color: colors.primary, fontSize: 11, fontWeight: '800',
        letterSpacing: 0.5, marginTop: 4,
    },
    grupaDetalji: {
        backgroundColor: colors.surfaceAlt || colors.surface,
        borderLeftWidth: 6, borderLeftColor: colors.primary,
        borderRadius: 6, marginBottom: 3, paddingVertical: 2,
    },
    grupaRedak: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        paddingVertical: 8, paddingLeft: 16, paddingRight: 12,
    },
    grupaKod: { color: colors.textSecondary, fontSize: 14, fontFamily: 'monospace' },
    grupaVrsta: { color: colors.textMuted, fontSize: 12, marginTop: 2 },
    // Karte s drugog polaska stoje uz brojac, u istoj velicini — samo drugom
    // bojom, da se vidi da nisu karte ove voznje.
    statDrugi: { color: colors.warning },
    // Karta propustena iako je za drugi polazak: zuti rub i napomena, da se u
    // popisu odmah vidi sto je proslo mimo pravila.
    retkaDrugiPolazak: { borderWidth: 1, borderColor: colors.warning },
    napomenaPolaska: { color: colors.warning, fontSize: 11, fontWeight: '700', marginTop: 3 },
    headerBox: {
        padding: 12, backgroundColor: colors.surface, marginHorizontal: 12, marginTop: 10, borderRadius: 8,
        borderWidth: 1, borderColor: colors.border,
    },
    lineCode: { color: colors.textPrimary, fontSize: 16, fontWeight: '700' },
    dateText: { color: colors.textSecondary, fontSize: 13, marginTop: 2 },
    harborSelector: {
        marginHorizontal: 12, marginTop: 10,
        backgroundColor: colors.surface, borderRadius: 8,
        padding: 10,
        borderWidth: 1, borderColor: colors.border,
    },
    harborSelectorLabel: {
        color: colors.textSecondary, fontSize: 10, fontWeight: '800',
        letterSpacing: 1, marginBottom: 6, marginLeft: 4,
    },
    harborSelectorRow: { flexDirection: 'row', alignItems: 'center' },
    harborArrow: {
        width: 44, height: 44, borderRadius: 6,
        alignItems: 'center', justifyContent: 'center',
        backgroundColor: colors.primary,
    },
    harborArrowDisabled: { opacity: 0.5 },
    harborArrowText: { color: colors.textOnPrimary, fontSize: 18, fontWeight: '700' },
    harborSelectorValue: {
        flex: 1, color: colors.textPrimary, fontSize: 18, fontWeight: '700',
        textAlign: 'center', paddingHorizontal: 8,
    },
    statsRow: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 12, marginTop: 10 },
    statBox: {
        flex: 1, backgroundColor: colors.surface, padding: 12, borderRadius: 8,
        borderWidth: 1, borderColor: colors.border,
    },
    statLabel: { color: colors.textSecondary, fontSize: 10, fontWeight: '700', letterSpacing: 0.3 },
    statValue: { color: colors.textPrimary, fontSize: 24, fontWeight: '800', marginTop: 4 },
    refreshBtn: { backgroundColor: colors.primary, paddingHorizontal: 16, paddingVertical: 14, borderRadius: 8, marginLeft: 10 },
    refreshText: { color: colors.textOnPrimary, fontWeight: '700' },
    searchBox: {
        flexDirection: 'row', alignItems: 'center',
        marginHorizontal: 12, marginTop: 10,
        backgroundColor: colors.surface, borderRadius: 8,
        paddingHorizontal: 10,
        borderWidth: 1, borderColor: colors.border,
    },
    searchInput: {
        flex: 1, color: colors.textPrimary, fontSize: 15,
        paddingVertical: 10,
    },
    searchClear: { padding: 6, marginLeft: 4 },
    searchClearText: { color: colors.textSecondary, fontSize: 16, fontWeight: '700' },
    ticketList: { flex: 1, marginHorizontal: 12, marginTop: 8 },
    ticketRow: {
        flexDirection: 'row', alignItems: 'center',
        backgroundColor: colors.surface,
        paddingVertical: 10, paddingRight: 12,
        marginVertical: 3, borderRadius: 6,
        overflow: 'hidden',
        borderWidth: 1, borderColor: colors.border,
    },
    ticketMarker: { width: 6, alignSelf: 'stretch', marginRight: 10 },
    ticketCode: { color: colors.textPrimary, fontSize: 15, fontWeight: '700', fontFamily: 'monospace' },
    ticketType: { color: colors.textSecondary, fontSize: 13, marginTop: 2 },
    ticketStatus: { color: colors.textSecondary, fontSize: 10, fontWeight: '800', letterSpacing: 1 },
    // Stornirana karta: prigušen redak i precrtan kod, da se na prvi pogled
    // razlikuje od one koja se ukrcava, plus crvena riječ STORNIRANA.
    ticketRowCanceled: { opacity: 0.65 },
    ticketTextCanceled: { textDecorationLine: 'line-through' },
    ticketStatusCanceled: { color: colors.error },
    // Karta ovog polaska koja je ocitana na drugom — ista boja kao i tuda karta
    // propustena na ovaj brod, jer je rijec o istoj pojavi, samo s druge strane.
    ticketStatusDrugdje: { color: colors.warning },
    emptyText: { color: colors.textMuted, textAlign: 'center', padding: 30, fontStyle: 'italic' },
    scanBtn: {
        marginHorizontal: 12, marginTop: 14,
        backgroundColor: colors.primary, paddingVertical: 18, borderRadius: 10,
        alignItems: 'center',
    },
    scanBtnText: { color: colors.textOnPrimary, fontSize: 18, fontWeight: '800', letterSpacing: 1 },
    scanArea: { flex: 1, alignItems: 'stretch', justifyContent: 'flex-start', padding: 20 },
    scanHint: { color: colors.textSecondary, fontSize: 14, fontWeight: '700', marginBottom: 8 },
    scanInput: {
        backgroundColor: colors.surface, color: colors.textPrimary,
        borderWidth: 1, borderColor: colors.border,
        borderRadius: 8, padding: 12, minHeight: 100,
        fontSize: 13, fontFamily: 'monospace',
    },
    clearBtn: {
        marginTop: 8, alignSelf: 'flex-end',
        backgroundColor: colors.surface, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 6,
        borderWidth: 1, borderColor: colors.border,
    },
    clearBtnText: { color: colors.textPrimary, fontWeight: '700' },
    statusBox: { marginTop: 12, padding: 12, borderRadius: 8 },
    statusTitle: { color: colors.textOnPrimary, fontSize: 18, fontWeight: '800', marginBottom: 4, textAlign: 'center' },
    statusText: { color: colors.textOnPrimary, fontSize: 14, textAlign: 'center', marginVertical: 1 },
    statusInfo: { color: colors.textSecondary, fontStyle: 'italic', marginTop: 8, textAlign: 'center' },
    hiddenInput: {
        position: 'absolute', top: -1000, left: 0,
        width: 1, height: 1, opacity: 0,
    },
    lastSync: { color: colors.textMuted, fontSize: 11, marginTop: 12, textAlign: 'center' },
    modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' },
    resultCard: { width: '85%', borderRadius: 14, padding: 24, alignItems: 'center' },
    resultTitle: { color: colors.textOnPrimary, fontSize: 28, fontWeight: '800', marginBottom: 16, letterSpacing: 1 },
    resultLine: { color: colors.textOnPrimary, fontSize: 18, fontWeight: '700', marginVertical: 4, textAlign: 'center' },
    resultMeta: { color: colors.textOnPrimary, fontSize: 13, marginTop: 4 },
    resultBtn: { marginTop: 18, backgroundColor: colors.surface, paddingHorizontal: 28, paddingVertical: 12, borderRadius: 8 },
    resultBtnText: { color: colors.primary, fontSize: 16, fontWeight: '800' },
});

const styles = StyleSheet.create({
    wrap: { flex: 1, backgroundColor: colors.bg },
    hiddenScanInput: {
        position: 'absolute', top: -1000, left: 0,
        width: 1, height: 1, opacity: 0,
    },

    header: {
        minHeight: layout.headerHeight,
        flexDirection: 'row', alignItems: 'center',
        paddingHorizontal: layout.headerPaddingH, paddingVertical: 12,
        backgroundColor: colors.primary,
    },
    backBtn: {
        backgroundColor: colors.secondary, borderRadius: 8,
        width: layout.headerButtonHeight, height: layout.headerButtonHeight,
        alignItems: 'center', justifyContent: 'center',
    },
    backText: { color: colors.textOnSecondary, fontSize: 32, fontWeight: '800', lineHeight: 34 },
    headerTitle: { flex: 1, textAlign: 'center', color: colors.textOnPrimary, fontSize: 18, fontWeight: '700' },
    modeToggle: {
        flex: 1, flexDirection: 'row', backgroundColor: colors.primaryDark,
        borderRadius: 8, marginHorizontal: 12,
        height: layout.headerButtonHeight,
    },
    modeBtn: {
        flex: 1, borderRadius: 8,
        alignItems: 'center', justifyContent: 'center',
    },
    modeBtnActive: { backgroundColor: colors.surface },
    modeBtnText: { color: colors.secondary, fontSize: 16, fontWeight: '700' },
    modeBtnTextActive: { color: colors.primary },

    voyageBoxSlim: {
        backgroundColor: colors.surface,
        marginHorizontal: 12,
        marginTop: 10,
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 8,
        borderLeftWidth: 3,
        borderLeftColor: colors.primary,
        borderWidth: 1, borderColor: colors.border,
    },
    voyageLineSlim: { color: colors.textPrimary, fontSize: 14, fontWeight: '700' },

    sectionLabel: { color: colors.textSecondary, fontSize: 11, fontWeight: '700', letterSpacing: 1, marginLeft: 16, marginTop: 14, marginBottom: 6 },
    // Razmak umjesto naslova odabira relacije i karata (polja su sama po sebi jasna).
    sectionGap: { height: 12 },

    selectorRow: {
        flexDirection: 'row', alignItems: 'center',
        marginHorizontal: 12, backgroundColor: colors.surface,
        borderRadius: 10, padding: 8,
        borderWidth: 1, borderColor: colors.border,
    },
    arrow: {
        width: 52, height: 52, borderRadius: 8,
        alignItems: 'center', justifyContent: 'center',
        backgroundColor: colors.primary,
    },
    arrowDisabled: { opacity: 0.5 },
    arrowText: { color: colors.textOnPrimary, fontSize: 22, fontWeight: '700' },
    selectorValue: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
    selectorText: { color: colors.textPrimary, fontSize: 20, fontWeight: '700' },
    selectorTime: { color: colors.primary, fontSize: 13, fontWeight: '600', marginTop: 2 },

    emptyCat: { padding: 24, alignItems: 'center' },
    emptyCatText: { color: colors.textSecondary },

    catDodatno: { color: colors.primary, fontWeight: '800', fontSize: 14, marginTop: 2 },
    catRow: {
        flexDirection: 'row', alignItems: 'center',
        marginHorizontal: 12, marginTop: 8,
        backgroundColor: colors.surface, borderRadius: 10,
        padding: 12,
        borderWidth: 1, borderColor: colors.border,
    },
    catName: { color: colors.textPrimary, fontSize: 16, fontWeight: '700' },
    catPrice: { color: colors.textSecondary, fontSize: 13, marginTop: 2 },
    qtyRow: { flexDirection: 'row', alignItems: 'center' },
    qtyBtn: {
        width: 44, height: 44, borderRadius: 8,
        alignItems: 'center', justifyContent: 'center',
        backgroundColor: colors.primary,
    },
    qtyBtnDisabled: { opacity: 0.5 },
    qtyBtnText: { color: colors.textOnPrimary, fontSize: 22, fontWeight: '800' },
    qtyValue: { color: colors.textPrimary, fontSize: 20, fontWeight: '800', width: 44, textAlign: 'center' },

    bottom: {
        position: 'absolute', left: 0, right: 0, bottom: 0,
        backgroundColor: colors.surface,
        borderTopWidth: 1, borderTopColor: colors.border,
        paddingTop: 8, paddingHorizontal: 12, paddingBottom: 12,
        ...shadows.elevated,
    },
    pmRow: { paddingVertical: 4, gap: 6 },
    pmChip: {
        paddingHorizontal: 14, paddingVertical: 8,
        borderRadius: 20,
        backgroundColor: colors.surface,
        borderWidth: 1, borderColor: colors.border,
        marginRight: 6,
    },
    pmChipActive: {
        backgroundColor: colors.primary,
        borderColor: colors.primary,
    },
    pmChipText: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
    pmChipTextActive: { color: colors.textOnPrimary },
    bottomRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 8 },
    totalBox: { flex: 1 },
    totalLabel: { color: colors.textSecondary, fontSize: 11, fontWeight: '700', letterSpacing: 1 },
    totalValue: { color: colors.textPrimary, fontSize: 24, fontWeight: '800' },
    issueBtn: {
        backgroundColor: colors.success, paddingHorizontal: 24, paddingVertical: 14,
        borderRadius: 10,
    },
    issueBtnDisabled: { opacity: 0.5 },
    issueBtnText: { color: colors.textOnPrimary, fontSize: 16, fontWeight: '800' },

    modalBackdrop: {
        flex: 1, backgroundColor: 'rgba(0,0,0,0.5)',
        alignItems: 'center', justifyContent: 'center',
    },
    modalCard: {
        backgroundColor: colors.surface, padding: 24, borderRadius: 12,
        width: '85%', alignItems: 'center',
        borderWidth: 1, borderColor: colors.border,
        ...shadows.elevated,
    },
    modalTitle: { color: colors.textPrimary, fontSize: 20, fontWeight: '800', marginBottom: 12 },
    modalCode: { color: colors.primary, fontSize: 14, marginBottom: 10, textAlign: 'center' },
    modalHint: { color: colors.textSecondary, fontSize: 12, textAlign: 'center' },
    modalBtn: { marginTop: 20, backgroundColor: colors.primary, paddingHorizontal: 24, paddingVertical: 12, borderRadius: 8 },
    modalBtnText: { color: colors.textOnPrimary, fontWeight: '700', fontSize: 14 },
    islandSection: {
        marginHorizontal: 16, marginTop: 14, padding: 12, borderRadius: 12,
        borderWidth: 2, borderStyle: 'dashed', borderColor: colors.success,
        backgroundColor: colors.successLight,
    },
    islandBtn: { backgroundColor: colors.success, paddingVertical: 12, borderRadius: 8, alignItems: 'center', marginTop: 4 },
    islandBtnText: { color: colors.textOnPrimary, fontWeight: 'bold', fontSize: 16 },
    islandRow: {
        flexDirection: 'row', alignItems: 'center',
        backgroundColor: colors.surface, padding: 10, borderRadius: 8, marginTop: 8,
        borderWidth: 1, borderColor: colors.success,
    },
    islandRowTitle: { fontWeight: '700', color: colors.success, fontSize: 14 },
    islandRowSub: { color: colors.textSecondary, fontSize: 12, marginTop: 2 },
    islandRowPrice: { fontWeight: '700', fontSize: 16, color: colors.success },
});
