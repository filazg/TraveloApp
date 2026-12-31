import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import {
    Alert,
    Box,
    Button,
    Chip,
    IconButton,
    MenuItem,
    Paper,
    Stack,
    Tab,
    Tabs,
    Tooltip,
    TextField,
    ToggleButton,
    ToggleButtonGroup,
} from "@mui/material";
import { DataGrid } from "@mui/x-data-grid";
// Stilizirani SheetJS — obicni `xlsx` zapisuje vrijednosti, ali stilove tiho
// odbaci, pa i zapis mora ici kroz ovu varijantu.
import XLSX from "xlsx-js-style";
import { buildKarteWorkbook, karteFileName } from "./karteExcel";
import { buildPartnerWorkbook, partnerFileName } from "./partnerExcel";
import SearchIcon from "@mui/icons-material/Search";
import CancelIcon from "@mui/icons-material/Cancel";
import SwapHorizIcon from "@mui/icons-material/SwapHoriz";
import FileDownloadIcon from "@mui/icons-material/FileDownload";
import HandshakeIcon from "@mui/icons-material/Handshake";
import ConfirmationNumberIcon from "@mui/icons-material/ConfirmationNumber";
import {
    fetchTicketsThunk,
    fetchLinesThunk,
    fetchHarborsThunk,
    fetchBusinessPremisesListThunk,
    fetchBillingDevicesFullThunk,
    fetchSalesRoutesThunk,
    fetchPartnersListThunk,
    financeSliceData,
    setTicketsFilter,
    jednaKartaPdfUrl,
} from "../../financeSlice";
import { danasLokalno } from "../../../../helpers/danasLokalno";
import { setAuthData } from "../../../auth/authSlice";
import { useLoading } from "../../../loading/useLoading";
import CancelTicketsModal from "./CancelTicketsModal";
import TransferTicketsModal from "./TransferTicketsModal";
import TransferResultDialog from "./TransferResultDialog";
import StornoResultDialog from "./StornoResultDialog";
import TicketDetailsDrawer from "./TicketDetailsDrawer";
import { normStatus, statusOznaka, smijeStorno, STATUS_DISPLAY } from "./ticketStatus";
import PageTitle from "../../../../helpers/PageTitle";

// Kanali prodaje odgovaraju tipovima poslovnog prostora. Karta sama ne nosi
// kanal — cita se s racuna s kojeg je prodana.
const KANALI = [
    { key: "POSL", label: "Blagajna" },
    { key: "MOBIL", label: "Mobilna" },
    { key: "URED", label: "Ured" },
    { key: "WEB_OFFICE", label: "Web" },
    // Partnerske karte nemaju račun u trenutku prodaje (naplaćuju se zbirno
    // partneru), pa se ne traže preko poslovnog prostora nego po partneru.
    { key: "PARTNER", label: "Partner" },
];

const fmtEUR = (n) => `${Number(n || 0).toFixed(2)} €`;

// Vrijeme izdavanja stiže kao ISO iz baze; prikazuje se lokalno, s minutama i
// bez sekundi — po tome se karta traži u dnevniku i na smjeni.
const fmtIzdano = (v) => {
    if (!v) return "";
    const d = new Date(v);
    return Number.isNaN(d.getTime())
        ? ""
        : d.toLocaleString("hr-HR", { dateStyle: "short", timeStyle: "short" });
};

const parseDeparture = (s) => {
    if (!s) return null;
    const dmy = /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/.exec(String(s));
    if (dmy) {
        const [, d, m, y, hh = "00", mm = "00"] = dmy;
        return new Date(`${y}-${m}-${d}T${String(hh).padStart(2, "0")}:${mm}:00`);
    }
    const iso = /^(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{1,2}):(\d{2}))?/.exec(String(s));
    if (iso) {
        const [, y, m, d, hh = "00", mm = "00"] = iso;
        return new Date(`${y}-${m}-${d}T${String(hh).padStart(2, "0")}:${mm}:00`);
    }
    return null;
};

const TAB_FILTERS = [
    // Na "Sve" se namjerno ne nudi ništa: u istom popisu stoje karte svih
    // statusa, pa bi radnja nad odabirom bila nagađanje.
    { key: "ALL", label: "Sve", match: () => true, akcije: {} },
    { key: "issued", label: "Kreirane", match: (t) => normStatus(t) === "issued", akcije: { storno: true, prebacivanje: true } },
    {
        key: "valid",
        akcije: { storno: true, prebacivanje: true },
        label: "Valjane",
        match: (t) => {
            if (normStatus(t) !== "issued") return false;
            const d = parseDeparture(t.departure_planed);
            return d && d >= new Date();
        },
    },
    {
        key: "expired",
        akcije: { storno: true, prebacivanje: true },
        label: "Istekle",
        match: (t) => {
            if (normStatus(t) !== "issued") return false;
            const d = parseDeparture(t.departure_planed);
            return d && d < new Date();
        },
    },
    // Validirana karta je iskorištena, stornirana je već razriješena.
    { key: "validated", label: "Validirane", match: (t) => normStatus(t) === "validated", akcije: {} },
    // Otkazano putovanje: putniku se nudi povrat ili drugi polazak.
    { key: "trip_canceled", label: "Otkazane", match: (t) => normStatus(t) === "trip_canceled", akcije: { storno: true, prebacivanje: true } },
    { key: "canceled", label: "Stornirane", match: (t) => normStatus(t) === "canceled", akcije: {} },
];

export default function TicketsOverviewPage() {
    const dispatch = useDispatch();
    const {
        tickets,
        ticketsTotal = 0,
        ticketsLoading,
        ticketsError,
        ticketsFilters,
        linesList,
        harborsList,
        businessPremisesList,
        billingDevicesFull,
        salesRoutes,
        partnersList,
    } = useSelector(financeSliceData);
    const { tijekom } = useLoading();
    const [tab, setTab] = useState(0);
    const [selectedIds, setSelectedIds] = useState([]);
    const [cancelOpen, setCancelOpen] = useState(false);
    const [transferOpen, setTransferOpen] = useState(false);
    const [transferResult, setTransferResult] = useState(null);
    const [stornoResult, setStornoResult] = useState(null);
    // Karta otvorena u detaljima (klik na redak tablice).
    const [detalji, setDetalji] = useState(null);
    // Zajednički storno iz detalja: karte cijele kupnje umjesto odabranih
    // redaka. null = storno odabranih redaka, kao i dosad.
    const [stornoKupnje, setStornoKupnje] = useState(null);

    // Partnerska karta nema račun, pa se umjesto prostora prikazuje partner
    // koji ju je prodao.
    const kanalKarte = (row) => (row?.partner_uuid
        ? (partnersList.find((p) => p.uuid === row.partner_uuid)?.partner_name || "Partner")
        : (row?.business_premise_name || ""));

    useEffect(() => {
        dispatch(setAuthData({ path: "loading", value: false }));
        if (!linesList.length) dispatch(fetchLinesThunk());
        if (!businessPremisesList.length) dispatch(fetchBusinessPremisesListThunk());
        if (!billingDevicesFull.length) dispatch(fetchBillingDevicesFullThunk());
        if (!salesRoutes.length) dispatch(fetchSalesRoutesThunk());
        if (!partnersList.length) dispatch(fetchPartnersListThunk());
        if (!harborsList.length) dispatch(fetchHarborsThunk());
    }, [dispatch, linesList.length, harborsList.length, businessPremisesList.length,
        billingDevicesFull.length, salesRoutes.length, partnersList.length]);

    // Tablica uzima točno onoliko visine koliko je ostalo do dna prozora.
    // Fiksni `vh` ovdje ne radi: tražilica mijenja visinu čim se polja prelome
    // u novi red (uži prozor, dodatna polja za kanal), pa tablica ili strši
    // ispod ekrana ili ostavlja prazninu.
    const tablicaRef = useRef(null);
    const traziliceRef = useRef(null);
    const [visinaTablice, setVisinaTablice] = useState(420);
    useLayoutEffect(() => {
        const izracunaj = () => {
            const el = tablicaRef.current;
            if (!el) return;
            const vrh = el.getBoundingClientRect().top;
            // 24 px je dah do ruba prozora, 52 px red gumba za izvoz ispod
            // tablice, 260 px donja granica da tablica ostane upotrebljiva i
            // na niskom ekranu.
            setVisinaTablice(Math.max(260, Math.round(window.innerHeight - vrh - 24 - 52)));
        };
        izracunaj();
        window.addEventListener("resize", izracunaj);
        // Prati se tražilica, ne sam okvir tablice — okvir bi se mijenjao od
        // vlastitog izračuna i vrtio u krug.
        const ro = new ResizeObserver(izracunaj);
        if (traziliceRef.current) ro.observe(traziliceRef.current);
        return () => { window.removeEventListener("resize", izracunaj); ro.disconnect(); };
        // Kartica se vodi u ovisnostima jer se s njom pojavljuju i skrivaju
        // gumbi radnji iznad tablice, pa se vrh tablice pomakne.
    }, [tab]);

    // Pretraga po jednom danu polaska ili po razdoblju (od – do). U razdoblju
    // nema izbora polaska — polazak je vezan uz jedan dan.
    const razdoblje = ticketsFilters.date_mode === "period";
    // Poslužitelj prima najviše 92 dana (svaki dan je skup uvjeta nad tekstom
    // polaska), pa se to provjerava i ovdje, prije slanja.
    const danaURazdoblju = razdoblje && ticketsFilters.date && ticketsFilters.date_to
        ? Math.round((Date.parse(ticketsFilters.date_to) - Date.parse(ticketsFilters.date)) / 86400000) + 1
        : 0;
    const periodNeispravan = razdoblje
        && (!ticketsFilters.date || !ticketsFilters.date_to || ticketsFilters.date_to < ticketsFilters.date || danaURazdoblju > 92);
    const fmtDan = (iso) => (iso || "").split("-").reverse().join(".");
    const opisDatuma = razdoblje
        ? `Razdoblje: ${fmtDan(ticketsFilters.date)} – ${fmtDan(ticketsFilters.date_to)}`
        : `Datum: ${fmtDan(ticketsFilters.date)}`;
    // Razdoblje vraća više karata pa ide s većom granicom dohvata.
    const datumParams = () => (razdoblje
        ? { date_from: ticketsFilters.date, date_to: ticketsFilters.date_to, limit: 5000 }
        : { date: ticketsFilters.date });

    // Datum se ne čisti — bez njega pretraga ne radi, pa se vraća na danas.
    const ocistiFiltre = () => {
        dispatch(setTicketsFilter({ path: "date", value: danasLokalno() }));
        dispatch(setTicketsFilter({ path: "date_mode", value: "dan" }));
        dispatch(setTicketsFilter({ path: "date_to", value: "" }));
        for (const p of ["line_code", "departure_harbor_id", "arrival_harbor_id", "ticket_code",
            "departure_key", "channel", "billing_device_uuid", "payment_method_uuid", "partner_uuid"]) {
            dispatch(setTicketsFilter({ path: p, value: "" }));
        }
    };

    // Izvozi se ono sto je na ekranu — dakle odabrana kartica i filtri koji
    // su primijenjeni. Stupci prate tablicu, uz hrvatska zaglavlja, da se
    // datoteka moze proslijediti dalje bez dorade.
    const izveziUExcel = () => tijekom("Priprema Excel datoteke", async () => {
        // Slaganje knjige je sinkrono i drži dretvu, pa se prekrivač mora
        // stići iscrtati prije nego krene — inače se pojavi tek na kraju.
        await new Promise((r) => setTimeout(r, 50));
        const kartica = TAB_FILTERS[tab];
        // Izvoz prati ono što je na ekranu, dakle i redoslijed — najnovije prvo.
        const redci = [...ticketsByStatus]
            .sort((a, b) => String(b.issued_at || "").localeCompare(String(a.issued_at || "")))
            .map((t) => ({
            sifra: t.ticket_code || "",
            linija: t.line_code || "",
            polazak: t.departure_planed || "",
            od: t.departure_harbor_name || "",
            do: t.arrival_harbor_name || "",
            vrsta: t.ticket_type_name || "",
            kanal: t.partner_uuid
                ? (partnersList.find((p) => p.uuid === t.partner_uuid)?.partner_name || "Partner")
                : (t.business_premise_name || ""),
            nu: t.billing_device_mark || "",
            placanje: t.payment_method_name || "",
            racun: t.invoice_no || "",
            izdano: fmtIzdano(t.issued_at),
            putnik: t.passanger_name || "",
            email: t.passanger_email || "",
            status: STATUS_DISPLAY[normStatus(t)] || { label: t.status || "" },
            cijena: Number(t.single_price || 0),
        }));
        // Filtri se upisuju u zaglavlje datoteke — bez toga se iz izvoza ne vidi
        // po čemu je popis sužen.
        const luka = (id) => harborsList.find((h) => String(h.harbor_id) === String(id))?.name || id;
        const polazak = polasci.find((p) => p.key === ticketsFilters.departure_key);
        const filtri = [
            ticketsFilters.ticket_code
                ? `Šifra karte: ${ticketsFilters.ticket_code}`
                : opisDatuma,
            ticketsFilters.line_code && `Linija: ${ticketsFilters.line_code}`,
            polazak && `Polazak: ${polazak.vrijeme}`,
            ticketsFilters.departure_harbor_id && `Od: ${luka(ticketsFilters.departure_harbor_id)}`,
            ticketsFilters.arrival_harbor_id && `Do: ${luka(ticketsFilters.arrival_harbor_id)}`,
            ticketsFilters.channel && `Kanal: ${KANALI.find((k) => k.key === ticketsFilters.channel)?.label || ticketsFilters.channel}`,
            ticketsFilters.partner_uuid && `Partner: ${partnersList.find((p) => p.uuid === ticketsFilters.partner_uuid)?.partner_name || ""}`,
            ticketsFilters.billing_device_uuid && `NU: ${uredajiZaKanal.find((bd) => bd.uuid === ticketsFilters.billing_device_uuid)?.name || ""}`,
            ticketsFilters.payment_method_uuid && `Plaćanje: ${sredstva.find((pm) => pm.uuid === ticketsFilters.payment_method_uuid)?.name || ""}`,
        ];
        const knjiga = buildKarteWorkbook(redci, { kartica: kartica.label, filtri });
        XLSX.writeFile(knjiga, karteFileName({
            sifra: ticketsFilters.ticket_code,
            datum: razdoblje ? `${ticketsFilters.date}_${ticketsFilters.date_to}` : ticketsFilters.date,
            karticaKey: kartica.key,
        }));
    });
    const handleSearch = async () => {
        if (!ticketsFilters.ticket_code && (periodNeispravan || previseRuta)) return;
        const params = {};
        if (ticketsFilters.ticket_code) {
            params.ticket_code = ticketsFilters.ticket_code;
        } else {
            Object.assign(params, datumParams());
            if (ticketsFilters.line_code) params.line_code = ticketsFilters.line_code;
            if (ticketsFilters.departure_harbor_id) params.departure_harbor_id = ticketsFilters.departure_harbor_id;
            if (ticketsFilters.arrival_harbor_id) params.arrival_harbor_id = ticketsFilters.arrival_harbor_id;
            if (prostoriKanala.length) params.business_premise_uuids = prostoriKanala.join(",");
            if (ticketsFilters.channel === "PARTNER") {
                if (ticketsFilters.partner_uuid) params.partner_uuid = ticketsFilters.partner_uuid;
                else params.partner_only = "1";
            }
            if (ticketsFilters.billing_device_uuid) params.billing_device_uuid = ticketsFilters.billing_device_uuid;
            if (ticketsFilters.payment_method_uuid) params.payment_method_uuid = ticketsFilters.payment_method_uuid;
            const polazak = polasci.find((p) => p.key === ticketsFilters.departure_key);
            if (polazak) params.route_uuids = polazak.rute.join(",");
        }
        dispatch(setAuthData({ path: "loadingMessage", value: "Dohvat karata…" }));
        dispatch(setAuthData({ path: "loading", value: true }));
        await dispatch(fetchTicketsThunk(params));
        dispatch(setAuthData({ path: "loading", value: false }));
    };

    // Poslovni prostori odabranog kanala — pretraga ih trazi po uuid-u.
    const prostoriKanala = useMemo(() => {
        if (!ticketsFilters.channel || ticketsFilters.channel === "PARTNER") return [];
        return businessPremisesList
            .filter((bp) => String(bp.type || "").toUpperCase() === ticketsFilters.channel)
            .map((bp) => bp.uuid);
    }, [businessPremisesList, ticketsFilters.channel]);

    // Uredaji: unutar odabranog kanala, inace svi aktivni.
    const uredajiZaKanal = useMemo(() => {
        const skup = new Set(prostoriKanala);
        return billingDevicesFull.filter((bd) => bd.is_active
            && (!skup.size || skup.has(bd.business_premise_uuid)));
    }, [billingDevicesFull, prostoriKanala]);

    // Sredstva placanja se skupljaju s ponudenih uredaja — sifarnik ionako
    // vrijedi po uredaju, pa nema smisla nuditi ono cime se ne moze platiti.
    const sredstva = useMemo(() => {
        const m = new Map();
        for (const bd of uredajiZaKanal) {
            for (const pm of (bd.payment || bd.payment_methods || [])) {
                if (pm?.uuid && pm.is_active !== false) m.set(pm.uuid, pm.name);
            }
        }
        return [...m.entries()].map(([uuid, name]) => ({ uuid, name }));
    }, [uredajiZaKanal]);

    // Polasci odabranog dana ili razdoblja (i linije, ako je odabrana). Jedan
    // polazak je vise ruta — trazi se po svima, jer karta nosi svoju relaciju.
    // U razdoblju je polazak isti polazak plovidbenog reda (red + redni broj)
    // u svim danima razdoblja, pa skuplja rute svih tih dana.
    const polasci = useMemo(() => {
        const od = ticketsFilters.date;
        const doDana = razdoblje ? ticketsFilters.date_to : od;
        if (!od || !doDana || doDana < od) return [];
        // departure_date je DD/MM/YYYY — za usporedbu se okrene u YYYY-MM-DD.
        const uIso = (s) => {
            const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(s || ""));
            return m ? `${m[3]}-${m[2]}-${m[1]}` : "";
        };
        const m = new Map();
        for (const r of salesRoutes) {
            const dan = uIso(r.departure_date);
            if (!dan || dan < od || dan > doDana) continue;
            if (ticketsFilters.line_code && r.line_code !== ticketsFilters.line_code) continue;
            const key = `${r.timetable_uuid}-${r.sequence}`;
            if (!m.has(key)) m.set(key, { key, line_code: r.line_code, vrijeme: r.departure_time, rute: [] });
            const g = m.get(key);
            g.rute.push(r.uuid);
            if ((r.departure_time || "") < (g.vrijeme || "")) g.vrijeme = r.departure_time;
        }
        return [...m.values()].sort((a, b) => String(a.vrijeme).localeCompare(String(b.vrijeme)));
    }, [salesRoutes, ticketsFilters.date, ticketsFilters.date_to, ticketsFilters.line_code, razdoblje]);

    // Odabrani polazak kojeg u novom danu/razdoblju nema se briše — inače bi
    // stajao u polju, a pretraga bi ga tiho preskočila.
    useEffect(() => {
        if (ticketsFilters.departure_key && !polasci.some((p) => p.key === ticketsFilters.departure_key)) {
            dispatch(setTicketsFilter({ path: "departure_key", value: "" }));
        }
    }, [polasci, ticketsFilters.departure_key, dispatch]);

    // Rute polaska idu u adresu upita; za dugo razdoblje ih zna biti toliko da
    // adresa prijeđe granicu poslužitelja (~16 KB), pa se to javi unaprijed.
    const MAX_RUTA = 250;
    const odabraniPolazakRute = polasci.find((p) => p.key === ticketsFilters.departure_key)?.rute.length || 0;
    const previseRuta = odabraniPolazakRute > MAX_RUTA;

    // ——— izvještaj o otkazanim kartama za partnere —————————————————————————
    // Partnerske karte se ne naplaćuju po prodaji nego zbirnim računom, pa otkaz
    // polaska za partnera nije samo obavijest nego stavka koja se s tog računa
    // skida. Izvještaj zato ide odvojeno od običnog izvoza.
    const otkazanePartnerske = useMemo(
        () => tickets.filter((t) => normStatus(t) === "trip_canceled" && t.partner_uuid),
        [tickets]
    );
    const odabraniPolazak = useMemo(
        () => polasci.find((p) => p.key === ticketsFilters.departure_key),
        [polasci, ticketsFilters.departure_key]
    );
    // Izvještaj vrijedi za jedan konkretan polazak — bez linije i polaska u
    // zaglavlju partner ne zna na što se popis odnosi, pa se bez njih ne radi.
    const partnerRazlog = !ticketsFilters.date || ticketsFilters.ticket_code
        ? "Odaberi datum (pretraga po šifri karte ne daje polazak)"
        : razdoblje
        ? "Izvještaj je za jedan polazak — odaberi pretragu po danu"
        : !ticketsFilters.line_code
        ? "Odaberi liniju"
        : !odabraniPolazak
        ? "Odaberi konkretan polazak"
        : !otkazanePartnerske.length
        ? "Nema otkazanih partnerskih karata na ovom polasku"
        : "";

    const izveziZaPartnere = () => tijekom("Priprema izvještaja za partnere", async () => {
        await new Promise((r) => setTimeout(r, 50));
        const prva = otkazanePartnerske[0];
        const polazakOpis = {
            linija: ticketsFilters.line_code,
            datum: (ticketsFilters.date || "").split("-").reverse().join("."),
            vrijeme: odabraniPolazak?.vrijeme || "",
            relacija: prva ? `${prva.departure_harbor_name || ""} → ${prva.arrival_harbor_name || ""}` : "",
        };

        // Ako je partner odabran u tražilici, radi se samo njegov izvještaj;
        // inače svaki partner dobiva svoj, jer se izvještaj i predaje pojedinom
        // partneru.
        const uuidi = ticketsFilters.partner_uuid
            ? [ticketsFilters.partner_uuid]
            : [...new Set(otkazanePartnerske.map((t) => t.partner_uuid))];

        for (const uuid of uuidi) {
            const partner = partnersList.find((p) => p.uuid === uuid) || { partner_name: "Partner" };
            const njegove = otkazanePartnerske.filter((t) => t.partner_uuid === uuid);
            if (!njegove.length) continue;
            const knjiga = buildPartnerWorkbook(partner, njegove, polazakOpis);
            XLSX.writeFile(knjiga, partnerFileName(partner, polazakOpis));
            // Preglednik zna progutati datoteke koje stignu u istom trenutku.
            await new Promise((r) => setTimeout(r, 300));
        }
    });

    const ticketsByStatus = useMemo(
        () => tickets.filter(TAB_FILTERS[tab].match),
        [tickets, tab]
    );

    // Reset selection when underlying rows change (e.g. tab switch / re-fetch)
    useEffect(() => {
        setSelectedIds([]);
    }, [tickets, tab]);

    const dopustene = TAB_FILTERS[tab].akcije || {};

    const selectedTickets = useMemo(
        () => ticketsByStatus.filter((t) => {
            if (!selectedIds.includes(t.id)) return false;
            // Karta otkazanog putovanja nosi `is_canceled`, ali nije razriješena:
            // putnik nije dobio novac ni drugi polazak. Nad njom se još radi i
            // storno i prebacivanje, pa ne smije ispasti iz odabira.
            if (normStatus(t) === "trip_canceled") return true;
            return t.is_canceled !== true;
        }),
        [ticketsByStatus, selectedIds]
    );

    const refreshSearch = async () => {
        const params = {};
        if (ticketsFilters.ticket_code) {
            params.ticket_code = ticketsFilters.ticket_code;
        } else {
            Object.assign(params, datumParams());
            if (ticketsFilters.line_code) params.line_code = ticketsFilters.line_code;
            if (ticketsFilters.departure_harbor_id) params.departure_harbor_id = ticketsFilters.departure_harbor_id;
            if (ticketsFilters.arrival_harbor_id) params.arrival_harbor_id = ticketsFilters.arrival_harbor_id;
            if (prostoriKanala.length) params.business_premise_uuids = prostoriKanala.join(",");
            if (ticketsFilters.channel === "PARTNER") {
                if (ticketsFilters.partner_uuid) params.partner_uuid = ticketsFilters.partner_uuid;
                else params.partner_only = "1";
            }
            if (ticketsFilters.billing_device_uuid) params.billing_device_uuid = ticketsFilters.billing_device_uuid;
            if (ticketsFilters.payment_method_uuid) params.payment_method_uuid = ticketsFilters.payment_method_uuid;
            const polazak = polasci.find((p) => p.key === ticketsFilters.departure_key);
            if (polazak) params.route_uuids = polazak.rute.join(",");
        }
        await dispatch(fetchTicketsThunk(params));
    };

    const columns = useMemo(
        () => [
            // Vrijeme izdavanja je prvo i po njemu se popis slaže — najnovije
            // gore. Vrijednost ostaje Date, ne tekst, jer bi se "26.08.2026."
            // inače sortirao po abecedi.
            {
                field: "issued_at",
                headerName: "Izdano",
                width: 150,
                type: "dateTime",
                valueGetter: (v) => (v ? new Date(v) : null),
                valueFormatter: (v) => fmtIzdano(v),
            },
            { field: "ticket_code", headerName: "Šifra", width: 110 },
            { field: "departure_planed", headerName: "Polazak", width: 140 },
            { field: "line_code", headerName: "Linija", width: 90 },
            { field: "departure_harbor_name", headerName: "Od", flex: 1, minWidth: 130 },
            { field: "arrival_harbor_name", headerName: "Do", flex: 1, minWidth: 130 },
            { field: "ticket_type_name", headerName: "Vrsta", flex: 1, minWidth: 140 },
            {
                field: "single_price",
                headerName: "Cijena",
                width: 100,
                align: "right",
                headerAlign: "right",
                valueFormatter: (v) => fmtEUR(v),
            },
            // Kanal, uređaj i plaćanje dolaze s računa karte. Starije karte
            // nemaju vezu na račun pa ostaju prazne — vidi migraciju.
            {
                field: "business_premise_name",
                headerName: "Kanal",
                width: 140,
                // Partnerska karta nema račun, pa se umjesto prostora
                // prikazuje partner koji ju je prodao.
                valueGetter: (v, row) => kanalKarte(row),
            },
            { field: "billing_device_mark", headerName: "NU", width: 70 },
            { field: "payment_method_name", headerName: "Plaćanje", width: 120 },
            { field: "invoice_no", headerName: "Račun", width: 100 },
            { field: "passanger_name", headerName: "Putnik", flex: 1, minWidth: 150 },
            { field: "passanger_email", headerName: "Email", flex: 1, minWidth: 180 },
            {
                field: "status",
                headerName: "Status",
                width: 130,
                // Boja i naziv idu po normaliziranom statusu, da POS-ov "ISSUED" i
                // backendov "issued" izgledaju isto.
                renderCell: (p) => statusOznaka(p.row),
            },
            // Prikaz same karte — onako kako je putnik dobio. Otvara se u novoj
            // kartici i ne broji se kao kopija: ovo je uvid, ne ponovni ispis.
            {
                field: "prikaz",
                headerName: "Karta",
                width: 80,
                sortable: false,
                filterable: false,
                align: "center",
                headerAlign: "center",
                renderCell: (p) => (
                    <Tooltip title="Prikaži kartu">
                        <span>
                            <IconButton
                                size="small"
                                disabled={!p.row.order_uuid || !p.row.ticket_uuid}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    window.open(jednaKartaPdfUrl(p.row.order_uuid, p.row.ticket_uuid), "_blank");
                                }}
                            >
                                <ConfirmationNumberIcon fontSize="small" color="primary" />
                            </IconButton>
                        </span>
                    </Tooltip>
                ),
            },
            { field: "order_uuid", headerName: "Order UUID", flex: 1, minWidth: 280 },
        ],
        // Naziv partnera u stupcu Kanal stiže s popisom partnera.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [partnersList]
    );

    return (
        <Box sx={{ mt: 2, ml: 2, width: "98%", overflowX: "auto" }}>
            <PageTitle sx={{ mb: 1 }}>Pregled karata</PageTitle>
            {/* Tražilica u dva reda, sedam jednakih stupaca: prvi red je kada i
                kamo se putuje, drugi kanal, tko je i čime prodao, šifra karte
                i radnje. Na užem ekranu stupci se sami prelamaju. */}
            <Paper ref={traziliceRef} variant="outlined" sx={{ p: 1.25, my: 1, borderRadius: 2 }}>
                <Box
                    sx={{
                        display: "grid",
                        gridTemplateColumns: { xs: "repeat(2, minmax(0, 1fr))", md: "repeat(3, minmax(0, 1fr))", lg: "repeat(7, minmax(0, 1fr))" },
                        gap: 1,
                        alignItems: "center",
                    }}
                >
                    {/* Prvi red: dan → Dan/Razdoblje, Datum (2 stupca), Linija, Polazak, Od, Do;
                        razdoblje → Dan/Razdoblje, Od datuma, Do datuma, Linija, Polazak, Od, Do.
                        Kanal je prvi u drugom redu. */}
                    {/* Isti prekidač kao na Pregledu validiranih karata. */}
                    <ToggleButtonGroup
                        size="small"
                        exclusive
                        fullWidth
                        value={ticketsFilters.date_mode || "dan"}
                        onChange={(_, nacin) => {
                            if (!nacin) return;
                            dispatch(setTicketsFilter({ path: "date_mode", value: nacin }));
                            if (nacin === "period") {
                                // Razdoblje počinje kao taj isti dan, pa se samo
                                // pomakne kraj. Odabrani polazak ostaje.
                                if (!ticketsFilters.date_to || ticketsFilters.date_to < ticketsFilters.date) {
                                    dispatch(setTicketsFilter({ path: "date_to", value: ticketsFilters.date }));
                                }
                            }
                        }}
                        sx={{ height: 40 }}
                    >
                        <ToggleButton value="dan">Dan</ToggleButton>
                        <ToggleButton value="period">Razdoblje</ToggleButton>
                    </ToggleButtonGroup>
                    <TextField
                        size="small"
                        type="date"
                        label={razdoblje ? "Polazak od" : "Datum polaska"}
                        InputLabelProps={{ shrink: true }}
                        value={ticketsFilters.date}
                        onChange={(e) => dispatch(setTicketsFilter({ path: "date", value: e.target.value }))}
                        // U danu datum zauzme i mjesto polja "Polazak do", pa
                        // ostala polja stoje na istom mjestu u oba načina.
                        sx={{ gridColumn: { md: razdoblje ? "auto" : "span 2", lg: razdoblje ? "auto" : "span 2" } }}
                    />
                    {razdoblje && (
                        <Tooltip title={
                            danaURazdoblju > 92 ? `Razdoblje ima ${danaURazdoblju} dana — najviše 92`
                                : periodNeispravan ? "Kraj razdoblja je prije početka"
                                : "Najviše 92 dana"
                        }>
                            <TextField
                                size="small"
                                type="date"
                                label="Polazak do"
                                InputLabelProps={{ shrink: true }}
                                value={ticketsFilters.date_to || ""}
                                error={periodNeispravan}
                                onChange={(e) => dispatch(setTicketsFilter({ path: "date_to", value: e.target.value }))}
                            />
                        </Tooltip>
                    )}
                    <TextField
                        size="small"
                        select
                        label="Linija"
                        value={ticketsFilters.line_code}
                        onChange={(e) => dispatch(setTicketsFilter({ path: "line_code", value: e.target.value }))}
                    >
                        <MenuItem value="">— sve —</MenuItem>
                        {linesList.map((l) => (
                            <MenuItem key={l.uuid || l.code} value={l.code}>{l.code} · {l.name}</MenuItem>
                        ))}
                    </TextField>
                    <Tooltip title={previseRuta
                        ? "Ovaj polazak u odabranom razdoblju ima previše vožnji za jednu pretragu — skrati razdoblje"
                        : (razdoblje ? "Isti polazak plovidbenog reda u svim danima razdoblja" : "")}>
                    <TextField
                        size="small"
                        select
                        label="Polazak"
                        value={ticketsFilters.departure_key || ""}
                        onChange={(e) => dispatch(setTicketsFilter({ path: "departure_key", value: e.target.value }))}
                        error={previseRuta}
                    >
                        <MenuItem value="">{polasci.length ? "— svi —" : (razdoblje ? "— nema polazaka u razdoblju —" : "— nema polazaka za taj dan —")}</MenuItem>
                        {polasci.map((p) => (
                            <MenuItem key={p.key} value={p.key}>{p.vrijeme} · {p.line_code}</MenuItem>
                        ))}
                    </TextField>
                    </Tooltip>
                    <TextField
                        size="small"
                        select
                        label="Od luke"
                        value={ticketsFilters.departure_harbor_id}
                        onChange={(e) => dispatch(setTicketsFilter({ path: "departure_harbor_id", value: e.target.value }))}
                    >
                        <MenuItem value="">— sve —</MenuItem>
                        {harborsList.map((h) => (
                            <MenuItem key={h.uuid || h.code} value={h.code}>{h.name}</MenuItem>
                        ))}
                    </TextField>
                    <TextField
                        size="small"
                        select
                        label="Do luke"
                        value={ticketsFilters.arrival_harbor_id}
                        onChange={(e) => dispatch(setTicketsFilter({ path: "arrival_harbor_id", value: e.target.value }))}
                    >
                        <MenuItem value="">— sve —</MenuItem>
                        {harborsList.map((h) => (
                            <MenuItem key={h.uuid || h.code} value={h.code}>{h.name}</MenuItem>
                        ))}
                    </TextField>
                    <TextField
                        size="small"
                        select
                        label="Kanal prodaje"
                        value={ticketsFilters.channel || ""}
                        onChange={(e) => {
                            dispatch(setTicketsFilter({ path: "channel", value: e.target.value }));
                            // Uređaj, sredstvo i partner ovise o kanalu — zadržani izbor bi
                            // nakon promjene tražio nešto čega u njemu nema.
                            dispatch(setTicketsFilter({ path: "billing_device_uuid", value: "" }));
                            dispatch(setTicketsFilter({ path: "payment_method_uuid", value: "" }));
                            dispatch(setTicketsFilter({ path: "partner_uuid", value: "" }));
                        }}
                    >
                        <MenuItem value="">— svi —</MenuItem>
                        {KANALI.map((k) => (
                            <MenuItem key={k.key} value={k.key}>{k.label}</MenuItem>
                        ))}
                    </TextField>

                    {/* Drugi red. Partner zauzme mjesto uređaja i sredstva. */}
                    {ticketsFilters.channel === "PARTNER" ? (
                        <TextField
                            size="small"
                            select
                            label="Partner"
                            value={ticketsFilters.partner_uuid || ""}
                            onChange={(e) => dispatch(setTicketsFilter({ path: "partner_uuid", value: e.target.value }))}
                            sx={{ gridColumn: "span 2" }}
                        >
                            <MenuItem value="">— svi partneri —</MenuItem>
                            {partnersList.filter((p) => p.is_active !== false).map((p) => (
                                <MenuItem key={p.uuid} value={p.uuid}>{p.partner_name}</MenuItem>
                            ))}
                        </TextField>
                    ) : (
                        <>
                            <TextField
                                size="small"
                                select
                                label="Naplatni uređaj"
                                value={ticketsFilters.billing_device_uuid || ""}
                                onChange={(e) => dispatch(setTicketsFilter({ path: "billing_device_uuid", value: e.target.value }))}
                            >
                                <MenuItem value="">— svi —</MenuItem>
                                {uredajiZaKanal.map((bd) => (
                                    <MenuItem key={bd.uuid} value={bd.uuid}>
                                        {bd.name}{bd.fiscal_mark ? ` · ${bd.fiscal_mark}` : ""}
                                    </MenuItem>
                                ))}
                            </TextField>
                            <TextField
                                size="small"
                                select
                                label="Sredstvo plaćanja"
                                value={ticketsFilters.payment_method_uuid || ""}
                                onChange={(e) => dispatch(setTicketsFilter({ path: "payment_method_uuid", value: e.target.value }))}
                            >
                                <MenuItem value="">— sva —</MenuItem>
                                {sredstva.map((pm) => (
                                    <MenuItem key={pm.uuid} value={pm.uuid}>{pm.name}</MenuItem>
                                ))}
                            </TextField>
                        </>
                    )}
                    {/* Šifra karte nadjačava sve ostalo — kad je upisana, polje
                        ostaje istaknuto narančasto. */}
                    <Tooltip title="Šifra karte nadjačava ostale filtre — traži se samo po njoj">
                        <TextField
                            size="small"
                            label="Šifra karte"
                            value={ticketsFilters.ticket_code}
                            onChange={(e) => dispatch(setTicketsFilter({ path: "ticket_code", value: e.target.value.toUpperCase() }))}
                            color={ticketsFilters.ticket_code ? "warning" : "primary"}
                            focused={ticketsFilters.ticket_code ? true : undefined}
                        />
                    </Tooltip>
                    <Stack
                        direction="row"
                        spacing={1}
                        alignItems="center"
                        justifyContent="flex-end"
                        sx={{ gridColumn: { xs: "span 2", md: "span 3", lg: "span 3" } }}
                    >
                        <Chip label={`${tickets.length} karata`} />
                        <Button onClick={ocistiFiltre} disabled={ticketsLoading}>Očisti</Button>
                        <Button
                            variant="contained"
                            startIcon={<SearchIcon />}
                            onClick={handleSearch}
                            disabled={ticketsLoading || (!ticketsFilters.ticket_code && (periodNeispravan || previseRuta))}
                        >
                            Pretraži
                        </Button>
                    </Stack>
                </Box>
            </Paper>
            {ticketsError && <Alert severity="error" sx={{ mb: 2 }}>{ticketsError}</Alert>}
            {ticketsTotal > tickets.length && (
                <Alert severity="warning" sx={{ mb: 1 }}>
                    Pronađeno je {ticketsTotal} karata, prikazano prvih {tickets.length} — suzite razdoblje ili dodajte filtar.
                </Alert>
            )}

            <Box sx={{ borderBottom: 1, borderColor: "divider", mb: 1 }}>
                <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto">
                    {TAB_FILTERS.map((f) => {
                        const count = tickets.filter(f.match).length;
                        return <Tab key={f.key} label={`${f.label} (${count})`} />;
                    })}
                </Tabs>
            </Box>

            {/* Radnje ovise o kartici na kojoj se stoji — vidi TAB_FILTERS.
                Gumb koji na toj kartici nije dopušten se ne prikazuje: posivljen
                gumb izgleda kao da nešto nedostaje u odabiru, a zapravo ta
                radnja nad tim kartama uopće ne postoji. */}
            {(dopustene.storno || dopustene.prebacivanje) && (
            <Stack direction="row" spacing={2} sx={{ mb: 1 }} alignItems="center" flexWrap="wrap" useFlexGap>
                    {dopustene.storno && (
                        <Button
                            variant="contained"
                            color="error"
                            startIcon={<CancelIcon />}
                            disabled={selectedTickets.length === 0}
                            onClick={() => setCancelOpen(true)}
                        >
                            Storniraj ({selectedTickets.length})
                        </Button>
                    )}
                    {dopustene.prebacivanje && (
                        <Button
                            variant="contained"
                            color="warning"
                            startIcon={<SwapHorizIcon />}
                            disabled={!selectedTickets.length || selectedTickets.some((t) => t.partner_uuid)}
                            onClick={() => setTransferOpen(true)}
                        >
                            Prebaci na drugi polazak ({selectedTickets.length})
                        </Button>
                    )}
            </Stack>
            )}

            <Box ref={tablicaRef} sx={{ height: visinaTablice, minWidth: 1400 }}>
                {/* Odabir je slobodan na svim karticama, uključivo stornirane i
                    otkazane. Što se s odabranim kartama smije napraviti određuje
                    kartica (TAB_FILTERS[...].akcije) i gumbi koji se po tome
                    prikazuju — nema potrebe zaključavati i same kućice. */}
                <DataGrid
                    rows={ticketsByStatus}
                    getRowId={(r) => r.id}
                    columns={columns}
                    loading={ticketsLoading}
                    initialState={{
                        pagination: { paginationModel: { pageSize: 50, page: 0 } },
                        sorting: { sortModel: [{ field: "issued_at", sort: "desc" }] },
                    }}
                    pageSizeOptions={[25, 50, 100, 250]}
                    disableRowSelectionOnClick
                    checkboxSelection
                    // Klik na redak otvara detalje karte i karte kupljene
                    // zajedno s njom. Kućica za odabir i gumb za prikaz karte
                    // rade svoje, bez otvaranja detalja.
                    onCellClick={(p) => {
                        if (p.field === "__check__" || p.field === "prikaz") return;
                        setDetalji(p.row);
                    }}
                    sx={{ "& .MuiDataGrid-row": { cursor: "pointer" } }}
                    onRowSelectionModelChange={(model) => {
                        if (model instanceof Set) setSelectedIds([...model]);
                        else if (Array.isArray(model)) setSelectedIds(model);
                        else if (model?.ids instanceof Set) setSelectedIds([...model.ids]);
                        else setSelectedIds([]);
                    }}
                />
            </Box>

            {/* Izvoz stoji ispod tablice, kao i gumbi za unos na ostalim
                ekranima, i na svakoj kartici — i ondje gdje se nad kartama ne
                moze nista, popis se i dalje moze predati dalje. */}
            <Stack direction="row" spacing={2} sx={{ mt: 1.5 }} alignItems="center" flexWrap="wrap" useFlexGap>
                <Button
                    variant="outlined"
                    startIcon={<FileDownloadIcon />}
                    onClick={izveziUExcel}
                    disabled={!ticketsByStatus.length}
                >
                    Izvoz u Excel ({ticketsByStatus.length})
                </Button>
                {/* Izvještaj za partnere — samo otkazane karte, i to jednog
                    polaska, jer se partneru predaje po polasku. */}
                <Tooltip title={partnerRazlog}>
                    <span>
                        <Button
                            variant="outlined"
                            color="warning"
                            startIcon={<HandshakeIcon />}
                            onClick={izveziZaPartnere}
                            disabled={!!partnerRazlog}
                        >
                            Izvještaj partnerima ({otkazanePartnerske.length})
                        </Button>
                    </span>
                </Tooltip>
            </Stack>

            <CancelTicketsModal
                open={cancelOpen}
                tickets={stornoKupnje || selectedTickets}
                onClose={() => { setCancelOpen(false); setStornoKupnje(null); }}
                onCanceled={(payload) => {
                    const stornirane = stornoKupnje || selectedTickets;
                    // Storno završava izdanim računom, pa se dokument nudi isto
                    // kao nakon prodaje na POS-u. E-mail se uzima s prve karte —
                    // storno ide s jednog računa, pa je putnik isti.
                    setStornoResult({
                        invoice: payload,
                        passenger_email: stornirane[0]?.passanger_email || "",
                        tickets_count: payload?.canceled_ticket_uuids?.length || stornirane.length,
                    });
                    setSelectedIds([]);
                    // Detalji bi pokazivali stari status — zatvaraju se, a popis
                    // se osvježi.
                    setDetalji(null);
                    refreshSearch();
                }}
            />

            <TransferTicketsModal
                open={transferOpen}
                tickets={selectedTickets}
                onClose={() => setTransferOpen(false)}
                onTransferred={(r) => {
                    setSelectedIds([]);
                    refreshSearch();
                    setTransferResult(r);
                }}
            />

            <TransferResultDialog result={transferResult} onClose={() => setTransferResult(null)} />

            <StornoResultDialog result={stornoResult} onClose={() => setStornoResult(null)} />

            <TicketDetailsDrawer
                ticket={detalji}
                onClose={() => setDetalji(null)}
                onSelect={setDetalji}
                renderStatus={statusOznaka}
                kanal={kanalKarte}
                fmtEUR={fmtEUR}
                fmtIzdano={fmtIzdano}
                smijeStorno={smijeStorno}
                onStorno={(karte) => { setStornoKupnje(karte); setCancelOpen(true); }}
            />
        </Box>
    );
}
