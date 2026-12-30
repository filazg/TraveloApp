import React, { useEffect, useRef } from 'react';
import { AppState, BackHandler, StatusBar, StyleSheet, View } from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import { colors } from '../theme/colors';
import { authData, autoPairThunk, logoutOperator, restoreTokenThunk, setSessionExpired } from '../store/slices/authSlice';
import { naIstekSesije } from '../api/sessionEvents';
import SessionExpiredModal from '../components/SessionExpiredModal';
import UpdateBanner from '../components/UpdateBanner';
import OkolinaOznaka from '../components/OkolinaOznaka';
import { syncBasicDataThunk, syncTransportDataThunk, syncData, hydrateFromDbThunk } from '../store/slices/syncSlice';
import { startSyncStream, stopSyncStream } from '../api/syncStream';
import { pokreniLanSync, zaustaviLanSync } from '../services/lanSync';
import { autoCloseStaleShiftThunk, loadCurrentOpenThunk, loadRecentShiftsThunk, shiftsData, syncPendingShiftsThunk } from '../store/slices/shiftsSlice';
import { syncPendingSalesThunk } from '../store/slices/salesSlice';
import { posaljiKopije } from '../services/ticketCopies';
import { useDohvatDokNema } from '../services/dohvatDokNema';
import { printShiftReport } from '../device/printSale';
import { posaljiPokusajeStorna } from '../services/stornoRok';
import { pruneValidationLog } from '../db/repo';
import { refreshOpenVoyageTicketsThunk, syncPendingValidationsThunk, primijeniTuduValidaciju, cacheOsvjezen } from '../store/slices/validationSlice';
import { openDb } from '../db/db';
import { voyageData, clearVoyage, clearLine } from '../store/slices/voyageSlice';
import { navData, resetSection } from '../store/slices/navSlice';
import PairingScreen from '../screens/PairingScreen';
import OperatorLoginScreen from '../screens/OperatorLoginScreen';
import MainMenuScreen from '../screens/MainMenuScreen';
import LineSelectScreen from '../screens/LineSelectScreen';
import VoyageSelectScreen from '../screens/VoyageSelectScreen';
import ShiftsScreen from '../screens/ShiftsScreen';
import DocumentsScreen from '../screens/DocumentsScreen';
import SaleScreen from '../screens/SaleScreen';
import LoadingOverlay from '../components/LoadingOverlay';
import { posaljiIOsvjeziUPozadini } from '../services/nakonZatvaranjaSmjene';
import { poruka } from '../components/AppDialog';

// Koliko često terminal sam pokušava gurnuti zaostale prodaje.
const SYNC_RETRY_MS = 2 * 60 * 1000;

export default function AppNavigator() {
    const dispatch = useDispatch();
    const auth = useSelector(authData);
    const sync = useSelector(syncData);
    const voyage = useSelector(voyageData);
    const nav = useSelector(navData);
    const shifts = useSelector(shiftsData);

    // Cold-boot: open SQLite, hydrate redux, then attempt token restore.
    useEffect(() => {
        (async () => {
            await openDb();
            await dispatch(hydrateFromDbThunk());
            dispatch(restoreTokenThunk());
        })();
    }, [dispatch]);

    // Kredencijali uređaja istekli (interceptor nije uspio obnoviti token) —
    // otvara se prozor za novi OTP za isti TID; rad lokalno ide dalje.
    useEffect(() => naIstekSesije(() => dispatch(setSessionExpired(true))), [dispatch]);

    // Nakon novog OTP-a odmah se povuče sve i pošalje ono što je čekalo.
    const nakonPonovnePrijave = () => {
        dispatch(syncBasicDataThunk());
        dispatch(syncTransportDataThunk());
        dispatch(syncPendingSalesThunk());
        dispatch(syncPendingShiftsThunk());
    };

    // Zero-touch: uređaj bez tokena prvo pokuša uparivanje po serijskom broju.
    // Tek ako to ne prođe, prikazuje se ekran za ručno uparivanje.
    useEffect(() => {
        if (auth.booting || auth.token || auth.autoPairChecked || auth.autoPairing) return;
        dispatch(autoPairThunk());
    }, [auth.booting, auth.token, auth.autoPairChecked, auth.autoPairing, dispatch]);

    // App često ostane u memoriji, pa se boot ne ponovi kad je operater samo
    // minimizira. Zato neuparen uređaj ponovi provjeru pri povratku u prvi plan
    // — tako se upari čim se u portalu ispravi serijski broj ili uključi
    // zastavica, bez ubijanja aplikacije.
    useEffect(() => {
        const sub = AppState.addEventListener('change', (state) => {
            if (state !== 'active') return;
            // Dok traje pokretanje token još nije pročitan iz baze, pa je
            // auth.token prazan i kod uparenog uređaja. Prijelaz u "active"
            // stiže baš tada — bez ovog uvjeta svako pokretanje slalo je
            // uparivanje po serijskom broju i prepisivalo ručno upareni TID.
            if (auth.booting || auth.token || auth.autoPairing || auth.autoPairSuppressed) return;
            dispatch(autoPairThunk());
        });
        return () => sub.remove();
    }, [auth.booting, auth.token, auth.autoPairing, auth.autoPairSuppressed, dispatch]);

    // Podaci o operaterima (šifre, lozinke, dozvole) mijenjaju se u portalu, a
    // terminal ih samo povlači. Zato pri svakom pokretanju povučemo basic_data i
    // kad ga već imamo — inače nova šifra ne dođe na uređaj dok netko ručno ne
    // pritisne "Osvježi podatke". Ako povlačenje ne uspije, ostaje zadnja
    // spremljena kopija pa se i offline može prijaviti.
    const bootRefreshRef = useRef(false);
    useEffect(() => {
        if (!sync.hydrated || !auth.token || bootRefreshRef.current) return;
        bootRefreshRef.current = true;
        dispatch(syncBasicDataThunk());
    }, [sync.hydrated, auth.token, dispatch]);

    // Network-backed refresh of master data when a token is available but
    // either we have nothing or the last sync looks stale.
    useDohvatDokNema({
        treba: !!(sync.hydrated && auth.token && !sync.basicData),
        uTijeku: sync.loading,
        kljuc: auth.token,
        dohvati: () => dispatch(syncBasicDataThunk()),
    });
    useDohvatDokNema({
        treba: !!(sync.hydrated && auth.token && !sync.salesRoutes.length),
        uTijeku: sync.transportLoading,
        kljuc: auth.token,
        dohvati: () => dispatch(syncTransportDataThunk()),
    });

    // Poslužitelj javlja kad se nešto promijeni — storno karte, otkaz ili pomak
    // polaska — pa uređaj povuče podatke odmah, umjesto da ih čeka do sljedećeg
    // ručnog osvježavanja. Do tada se stornirana karta mogla validirati, a
    // otkazan polazak prodavati.
    // Validacije napravljene bez mreže guraju se čim je ima: pri pokretanju,
    // periodično i pri povratku u prvi plan. Djelatnik na vratima ne čeka ništa —
    // karta je već propuštena, ovo samo dostiže poslužitelja.
    useEffect(() => {
        if (!auth.token) return undefined;
        const gurni = () => dispatch(syncPendingValidationsThunk());
        gurni();
        const sat = setInterval(gurni, 60000);
        const pretplata = AppState.addEventListener('change', (stanje) => {
            if (stanje === 'active') gurni();
        });
        return () => {
            clearInterval(sat);
            pretplata?.remove?.();
        };
    }, [auth.token, dispatch]);

    // Karte se mijenjaju često — svaka prodaja, storno i validacija na bilo kojem
    // uređaju javi promjenu. Povlačenje se zato skuplja: u špici bi inače svaka
    // prodaja s druge blagajne značila novi dohvat cijelog polaska.
    const kartePovlacenje = useRef(null);
    useEffect(() => {
        if (!auth.token) return undefined;
        startSyncStream((promjene) => {
            if (promjene.includes('transport')) dispatch(syncTransportDataThunk());
            // Karte se ne drže u zalihi nego se povlače po polasku; osvježi se
            // ono što je trenutno otvoreno, pa prodaja, storno ili validacija s
            // drugog uređaja odmah vrijede i ovdje.
            if (promjene.includes('tickets')) {
                if (kartePovlacenje.current) clearTimeout(kartePovlacenje.current);
                kartePovlacenje.current = setTimeout(() => {
                    kartePovlacenje.current = null;
                    dispatch(refreshOpenVoyageTicketsThunk());
                }, 5000);
            }
        }, (validacija) => {
            // Druga karta istog polaska validirana na drugom skeneru — odmah u
            // memoriju, da je ovaj uređaj ne pusti drugi put.
            if (primijeniTuduValidaciju(validacija)) dispatch(cacheOsvjezen());
        });
        return () => {
            if (kartePovlacenje.current) clearTimeout(kartePovlacenje.current);
            kartePovlacenje.current = null;
            stopSyncStream();
        };
    }, [auth.token, dispatch]);

    // Skeneri na istom routeru javljaju si validacije i bez interneta (UDP
    // broadcast, potpisano ključem tvrtke). Bez ključa ili bez Wi-Fi-ja se samo
    // ne pokrene — sve ostalo radi kao i bez toga.
    const lanKljuc = sync.basicData?.lan_sync_key;
    const uredajId = sync.basicData?.billing_device_uuid;
    useEffect(() => {
        if (!auth.token || !lanKljuc) return undefined;
        pokreniLanSync({
            kljuc: lanKljuc,
            uredajId,
            naValidaciju: (v) => {
                if (primijeniTuduValidaciju(v)) dispatch(cacheOsvjezen());
            },
        });
        return () => zaustaviLanSync();
    }, [auth.token, lanKljuc, uredajId, dispatch]);

    // Load operator's open shift + recent shifts after operator login. Also push pending
    // (offline-saved) snapshots to backend best-effort whenever auth+basic_data are ready.
    useEffect(() => {
        if (!sync.hydrated || !auth.operator || !sync.basicData) return;
        dispatch(loadCurrentOpenThunk());
        dispatch(loadRecentShiftsThunk());
        dispatch(syncPendingShiftsThunk());
    }, [sync.hydrated, auth.operator, sync.basicData, dispatch]);

    const zatvaranjeRef = useRef(false);

    // Smjena se ne prenosi u sljedeći dan — ono što u 01:00 još stoji otvoreno
    // zatvara se samo. Provjerava se pri pokretanju i povratku u prvi plan, jer
    // je uređaj preko noći najčešće ugašen ili uspavan, pa granica prođe dok
    // aplikacija ne radi. Uz to periodično, za slučaj da ostane upaljen.
    useEffect(() => {
        if (!sync.hydrated || !auth.operator || !sync.basicData) return;
        // Nakon automatskog zatvaranja vrijedi isto kao kod ručnog: ispiše se
        // zaključak smjene, zaostalo ode u sustav, podaci se osvježe i operater
        // se odjavljuje. Ovdje stiže operater prijavljen preko granice; smjenu
        // zatečenu otvorenu pri prijavi zatvara već ekran prijave.
        const provjeri = async () => {
            if (zatvaranjeRef.current) return;
            zatvaranjeRef.current = true;
            try {
                const res = await dispatch(autoCloseStaleShiftThunk());
                const p = res?.payload;
                if (!p?.closed) return;
                try {
                    await printShiftReport({ shift: p.shift, basicData: sync.basicData });
                } catch (e) {
                    poruka('Ispis', 'Smjena je automatski zatvorena, ali ispis zaključka nije uspio. Može se ponoviti u Smjenama.');
                }
                posaljiIOsvjeziUPozadini(dispatch);
                dispatch(logoutOperator());
            } finally {
                zatvaranjeRef.current = false;
            }
        };
        provjeri();
        const timer = setInterval(provjeri, 5 * 60 * 1000);
        const sub = AppState.addEventListener('change', (state) => {
            if (state === 'active') provjeri();
        });
        return () => { clearInterval(timer); sub.remove(); };
        // Otvorena smjena stiže asinkrono, pa se provjera ponavlja čim je učitana —
        // inače bi jutarnje pokretanje čekalo prvi tik od pet minuta.
    }, [sync.hydrated, auth.operator, sync.basicData, shifts.currentOpen?.shift_uuid, dispatch]);

    // Zaostale prodaje (synced=0) guraju se same, u pozadini. Terminal radi
    // offline-first — račun se uvijek izda i spremi lokalno, a slanje je
    // najbolji trud — pa bez ovoga zaostatak visi dok ga netko ne primijeti na
    // gumbu Sync u Dokumentima. Pokušava se i pri povratku aplikacije u prvi
    // plan, jer je mreža tada najčešće opet dostupna.
    useEffect(() => {
        if (!sync.hydrated || !auth.token || !sync.basicData) return;
        // Povijest ocitanja se ne cuva zauvijek: uredaj radi mjesecima, a
        // djelatniku treba ono blizu. Starije od dva tjedna otpada.
        pruneValidationLog().catch(() => {});

        // Uz prodaje idu i ispisane kopije karata: uredaj ih oznaci i evidentira
        // sam, pa posluzitelj za njih saznaje tek ovdje.
        const push = () => {
            dispatch(syncPendingSalesThunk());
            posaljiKopije();
            posaljiPokusajeStorna().catch(() => {});
        };
        push();
        const timer = setInterval(push, SYNC_RETRY_MS);
        const sub = AppState.addEventListener('change', (state) => {
            if (state === 'active') push();
        });
        return () => { clearInterval(timer); sub.remove(); };
    }, [sync.hydrated, auth.token, sync.basicData, dispatch]);

    // Android strelica natrag: korak natrag unutar aplikacije (kao gumb ‹), a
    // na glavnom izborniku i prijavi ne radi ništa — aplikacija se ne gasi.
    // Prozori iznad ekrana (račun, rezultat skeniranja) registriraju svoj
    // handler kasnije pa dobivaju strelicu prije ovoga. Registrira se jednom,
    // a stanje čita iz refa: ponovna registracija stavila bi ga ispred njih.
    const natragStanje = useRef({});
    natragStanje.current = { auth, nav, voyage };
    useEffect(() => {
        const sub = BackHandler.addEventListener('hardwareBackPress', () => {
            const { auth: a, nav: n, voyage: v } = natragStanje.current;
            if (!a.token || !a.operator || !n.section) return true;
            if (n.section === 'voyage' && v.selected) dispatch(clearVoyage());
            else if (n.section === 'voyage' && v.selectedLine) dispatch(clearLine());
            else dispatch(resetSection());
            return true;
        });
        return () => sub.remove();
    }, [dispatch]);

    // Dok traje provjera zero-touch uparivanja držimo spinner, da ekran za ručno
    // uparivanje ne bljesne na trenutak prije nego uređaj sam dobije token.
    if (auth.booting || (!auth.token && !auth.autoPairChecked)) {
        return (
            <View style={styles.center}>
                <StatusBar barStyle="light-content" />
                <LoadingOverlay title="POKRETANJE" label={auth.autoPairing ? 'Uparivanje uređaja' : 'Učitavanje podataka'} />
            </View>
        );
    }

    const wrap = (child) => (
        <>
            <StatusBar barStyle="light-content" />
            {/* Test / ručni poslužitelj — produkcija bez oznake. */}
            <OkolinaOznaka />
            {/* Nova verzija (Sistem → Verzije aplikacija) — samo upareni uređaj. */}
            {!!auth.token && <UpdateBanner />}
            {child}
            {!!auth.token && <SessionExpiredModal onRestored={nakonPonovnePrijave} />}
        </>
    );

    if (!auth.token) return wrap(<PairingScreen />);
    if (!auth.operator) return wrap(<OperatorLoginScreen />);

    // Main menu before any section is chosen.
    if (!nav.section) return wrap(<MainMenuScreen />);

    if (nav.section === 'shifts') return wrap(<ShiftsScreen />);
    if (nav.section === 'documents') return wrap(<DocumentsScreen />);

    // 'voyage' section: line → voyage → sale (with background validation)
    if (!voyage.selectedLine) return wrap(<LineSelectScreen />);
    if (!voyage.selected) return wrap(<VoyageSelectScreen />);
    return wrap(<SaleScreen />);
}

const styles = StyleSheet.create({
    center: { flex: 1, backgroundColor: colors.bg, justifyContent: 'center', alignItems: 'center' },
});
