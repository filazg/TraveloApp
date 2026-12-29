import { use, useEffect, useRef, useState } from "react";
import { Box, Button, Chip, Grid, MenuItem, Paper, Stack, TextField, Typography } from "@mui/material";
import RefreshIcon from "@mui/icons-material/Refresh";
import ReplayIcon from "@mui/icons-material/Replay";
import Autocomplete from "@mui/material/Autocomplete";
import { LocalizationProvider } from "@mui/x-date-pickers/LocalizationProvider";
import { DatePicker } from "@mui/x-date-pickers/DatePicker";
import { AdapterDayjs } from "@mui/x-date-pickers/AdapterDayjs";
import dayjs from "dayjs";
// Hrvatski locale nosi weekStart: 1, pa kalendar krece od ponedjeljka, i domace
// nazive dana i mjeseci. Bez njega dayjs pada na engleski, gdje tjedan pocinje
// nedjeljom — blagajnik tada broji stupce da nadje pravi dan.
import "dayjs/locale/hr";

import { v4 as uuid } from "uuid";

import { useDispatch, useSelector } from "react-redux";
import { allAppData, resetStateData, setStateData } from "../../store/appSlice";
import ShortcutHint from "../common/ShortcutHint";
import { NIZAK_ZASLON } from "../common/nizakZaslon";

// Pomaknut polazak: plovidbeni red ostaje u `departure`, stvarno vrijeme je u
// `actual_departure`. Blagajna prodaje po stvarnom vremenu, pa se ono i
// prikazuje, a planirano stoji uz oznaku da se zna zašto se razlikuje.
const samoVrijeme = (v) => {
    const m = /(\d{1,2}):(\d{2})/.exec(String(v || ""));
    return m ? String(m[1]).padStart(2, "0") + ":" + m[2] : "";
};

const jePomaknut = (r) => !!(r?.departure && r?.actual_departure && r.departure !== r.actual_departure);

const vrijemePolaska = (r) => (jePomaknut(r) ? samoVrijeme(r.actual_departure) : (r?.departure_time || ""));

// Polazak se u ruti zapisuje kao "DD.MM.YYYY. HH:mm". new Date() taj oblik ne
// zna pročitati i vrati Invalid Date, pa se rastavlja rukom. Vraća null kad
// oblik nije prepoznat — tada se ne zaključuje da je polazak prošao.
const trenutakPolaska = (v) => {
    const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})\.?\s+(\d{1,2}):(\d{2})/.exec(String(v || "").trim());
    if (!m) return null;
    const [, d, mo, y, hh, mm] = m;
    return new Date(+y, +mo - 1, +d, +hh, +mm);
};

// Kod linije ispred naziva. Blagajnik i putnik liniju zovu po broju, a nazivi
// susjednih linija razlikuju se tek u zadnjoj luci — s kodom se odabir potvrdi
// na prvi pogled. Isti zapis ostaje i u polju nakon odabira.
const oznakaLinije = (linija) => (linija?.code
    ? `${linija.code} · ${linija.name || ""}`.trim()
    : (linija?.name || ""));

const uMinute = (time) => {
    const [h, m] = String(time || "").split(":");
    return (Number(h) || 0) * 60 + (Number(m) || 0);
};

// Prvi polazak koji još nije prošao. Za današnji datum se gleda sat, za budući
// je to prvi po redu — polasci su već sortirani po vremenu. Ako su svi za danas
// prošli, vraća zadnji: blagajnik tada ionako prodaje za sutra ili stornira, a
// prazno polje bi ga natjeralo na dodatni klik.
//
// Datum se uspoređuje u istom obliku u kojem ga applyTravelDate zapisuje —
// "DD/MM/YYYY" (toLocaleDateString "en-GB"). S ISO oblikom usporedba nikad ne bi
// bila istinita, pa bi se i za danas uvijek nudio prvi jutarnji polazak.
const prviSljedeciPolazak = (polasci, datum) => {
    if (!polasci?.length) return null;
    const danas = new Date();
    if (String(datum || "") !== danas.toLocaleDateString("en-GB")) return polasci[0];
    const sada = danas.getHours() * 60 + danas.getMinutes();
    // Prvi polazak čije je vrijeme >= sad. Ako su svi današnji već prošli →
    // null (ništa se ne odabire), a ne zadnji (prošli) polazak.
    return polasci.find((r) => uMinute(vrijemePolaska(r)) >= sada) || null;
};

export default function FilterBar() {
    const dispatch = useDispatch();
    const appData = useSelector(allAppData);
    const transportData = appData.transportData;

    // Izbornik linija slaže se po poretku ovog terminala: order_index dolazi iz
    // channel-terminals po lines_order uređaja (redoslijed dostupnih linija u
    // formi). Linije bez upisa idu na kraj.
    const sortiraneLinije = [...(transportData?.lines || [])]
        .sort((a, b) => (a.order_index ?? Number.MAX_SAFE_INTEGER) - (b.order_index ?? Number.MAX_SAFE_INTEGER));
    const [day, setDay] = useState();
    // Kalendar se dosad otvarao samo klikom na ikonu; klik na samo polje nije
    // radio nista, pa se cinilo da polje ne reagira. Otvorenost se zato vodi
    // ovdje i pali se s cijelog polja.
    const [kalendarOtvoren, setKalendarOtvoren] = useState(false);
    // Podignuta kad se postavi polazna luka — bilo automatski (odabir linije
    // preko home_harbor) bilo ručno (handleSetTravelFrom). Polasci se računaju
    // tek u učinku ispod, pa se prvi sljedeći polazak tog dana bira ondje; ako
    // ga nema, ne odabire se ništa.
    const postaviPrviPolazak = useRef(false);

    //Odabir linije

  const handleOpenSubsidizedModal = () => {
    dispatch(setStateData({ path: "modalsStates/showSubsidisedTickets", value: true }));
  };


    // Sve ispod datuma je izračunato za taj konkretni datum: luka polaska nudi
    // polaske tog dana, relacije i cijene vise o odabranom polasku. Kad se datum
    // promijeni, to se mora počistiti — inače na ekranu ostane jučerašnji polazak
    // uz novi datum i blagajnik proda kartu za krivi dan.
    // Linija i njezine luke (lineHarbors) ne ovise o datumu pa ostaju.
    const DATE_DEPENDENT_PATHS = [
        'searchData/selectedFromHarbor',
        'searchData/availableDepartures',
        'searchData/selectedDeparture',
        'searchData/harborsForSelectedDeparture',
        'searchData/bookingData',
        'searchData/selectedTrip',
        'searchData/selectedTripPrices',
        'searchData/ticketsCounter',
    ];

    const applyTravelDate = async (date) => {
        const value = date.toLocaleDateString("en-GB");
        // Ponovni odabir istog datuma (npr. klik na DANAS kad je već danas) ne
        // smije obrisati ono što je blagajnik u međuvremenu odabrao.
        const promijenjen = value !== appData.searchData?.travelDate;
        if (promijenjen) {
            await dispatch(resetStateData({ paths: DATE_DEPENDENT_PATHS }));
        }
        // Datum se postavlja PRIJE luke — inače bi učinak (koji reagira na promjenu
        // luke) izračunao polaske za stari datum i odabrao krivi/nepostojeći
        // polazak, pa bi polje ostalo prazno.
        await dispatch(setStateData({ path:'searchData/travelDate', value }));
        setDay(date);
        // Kad je linija već odabrana, promjena datuma treba (kao i odabir linije)
        // ponovno postaviti polaznu luku (domaća luka operatera, ako je linija
        // opslužuje) i prvi sljedeći polazak za NOVI datum. Bez ovoga se luka —
        // koja je u DATE_DEPENDENT_PATHS — samo isprazni.
        if (promijenjen && appData.searchData?.selectedLine) {
            const domacaLuka = appData.operatorSettings?.home_harbor_code;
            const luka = domacaLuka
                ? (appData.searchData?.lineHarbors || []).find((h) => h?.code === domacaLuka)
                : null;
            if (luka) {
                postaviPrviPolazak.current = true;
                await dispatch(setStateData({ path: 'searchData/selectedFromHarbor', value: luka }));
            }
        }
    };

    const handleSetDate = async(date) => {
        await applyTravelDate(date);
    };

    const handleSetToday = async() => {
        await applyTravelDate(new Date());
    };

    useEffect(() => {
        handleSetToday();
    }, []);

    // Ekran natrag na početak: pretraga (linija, luke, polasci, relacije,
    // cijene, brojači karata) i prodaja (košarica, R1 kupac, način plaćanja).
    // Datum se vraća na danas. Isto što se dogodi i nakon izdanog računa, samo
    // na zahtjev — kad blagajnik želi krenuti ispočetka.
    const handleResetForm = async () => {
        await dispatch(resetStateData({ paths: ['searchData', 'saleData'] }));
        await handleSetToday();
    };

    // Ponovi zadnju kupnju: košarica se puni istim stavkama kao račun koji je
    // upravo izdan. Sljedeći putnik na istom polasku najčešće traži isto, pa je
    // ovo cijeli odabir u jednom kliku.
    //
    // Oznake karata se izdaju iznova. Bez toga bi nove karte nosile uuid-e i
    // kodove već izdanih — dva računa s istim kartama, i validacija koja ne zna
    // koja je koja.
    const zadnjaKosarica = appData.lastSaleBasket;
    const handleRepeatLastSale = async () => {
        if (!zadnjaKosarica?.length) return;

        // Polazak koji je u međuvremenu isplovio se izbacuje — inače bi se
        // prodala karta za vožnju koje više nema. Vrijeme se uzima iz aktualne
        // rute ako je još u plovidbenom redu, da pomaknut polazak uđe po novom
        // vremenu; ako rute više nema, po onome što je zapisano u košarici.
        const sada = new Date();
        const zadrzane = [];
        const izbacene = [];
        for (const karta of zadnjaKosarica) {
            const ruta = transportData?.routes?.find((r) => r.uuid === karta.sales_route_uuid);
            const kada = trenutakPolaska(ruta?.actual_departure || ruta?.departure || karta.departure);
            // Nepoznato vrijeme nije razlog za izbacivanje — bolje ponuditi
            // kartu koju blagajnik može maknuti nego tiho progutati stavku.
            if (kada && kada < sada) izbacene.push(karta);
            else zadrzane.push(karta);
        }

        const noveKarte = zadrzane.map((karta) => ({
            ...karta,
            ticket_group_uuid: uuid(),
            tickets: (karta.tickets || []).map(() => ({ uuid: uuid(), code: uuid() })),
        }));
        await dispatch(setStateData({ path: 'saleData/addedTickets', value: noveKarte }));

        if (izbacene.length) {
            // Jedan polazak zna nositi vise stavaka (razni tipovi karata), pa se
            // u poruci navodi svaki polazak jednom.
            const opisi = [...new Set(izbacene.map((k) =>
                `${k.departure_harbor_name || ""} → ${k.arrival_harbor_name || ""}, ${k.departure || ""}`.trim()
            ))];
            await dispatch(setStateData({ path: 'alertData', value: {
                message: zadrzane.length
                    ? `Polazak je prošao pa je izbačen iz košarice: ${opisi.join("; ")}`
                    : `Košarica je ostala prazna — svi polasci iz prethodne kupnje su prošli: ${opisi.join("; ")}`,
                severity: 'warning',
            }}));
        }
    };

    // Prečaci s tipkovnice — vidi KeyboardShortcuts. Ovdje su radnje koje žive
    // u traci pretrage.
    const shortcutSignal = appData.shortcutSignal;
    useEffect(() => {
        const akcija = shortcutSignal?.action;
        if (!akcija) return;
        if (akcija === 'reset') { handleResetForm(); return; }
        if (akcija === 'repeat') {
            // Isti uvjet kao na gumbu: bez izdanog računa nema što ponoviti.
            if (zadnjaKosarica?.length) handleRepeatLastSale();
            return;
        }
        if (akcija === 'subsidised') {
            // Isti uvjet kao na gumbu (canScan): otocna cijena na odabranoj
            // relaciji ILI linija prihvaca MOSI. Inace modal nema cjenovni
            // stavak i otvarati ga nema smisla.
            if (canScan) handleOpenSubsidizedModal();
            return;
        }
    }, [shortcutSignal]);

    const handleSetLine = async (line) => {
        console.log("ODABRANA LINIJA:", line);
        await dispatch(resetStateData({path:'searchData'}));
        // Brisanje linije (x u polju) samo očisti pretragu — bez ovoga bi
        // `line.code` niže puknuo na null.
        if (!line) {
            await handleSetToday();
            return;
        }
        await dispatch(setStateData({path:'searchData/selectedLine', value: line}));
        await handleSetToday();
        //booking
        const harborsData = appData.transportData.routes.filter(
            (route) => route.line_code === line.code
        );
        let uniqueLineHarbors = [
            ...new Set(harborsData.map((x) => x.departure_harbor_id)),
        ];
        let harborsForLine = [];
        for (const harbor of uniqueLineHarbors) {
            const newHarbor = appData.transportData.harbors.find((har) => har.code === harbor);
            harborsForLine = [...harborsForLine, newHarbor];
        }
        await dispatch(setStateData({path:'searchData/lineHarbors', value: harborsForLine}));

        // Polazna luka iz osobnih postavki operatera. Postavlja se samo ako
        // linija u nju uopće pristaje — inače bi popis polazaka ostao prazan, a
        // blagajnik ne bi znao zašto. Zastavica kaže sljedećem prolazu da uz
        // luku treba odabrati i prvi sljedeći polazak.
        const domacaLuka = appData.operatorSettings?.home_harbor_code;
        const luka = domacaLuka
            ? harborsForLine.find((h) => h?.code === domacaLuka)
            : null;
        if (luka) {
            postaviPrviPolazak.current = true;
            await dispatch(setStateData({path:'searchData/selectedFromHarbor', value: luka}));
        }
    }

    // Sve ispod luke polaska ovisi o njoj: polasci, relacije, cjenik i brojači
    // karata. Dosad se čistio samo popis relacija, pa je u stupcu Karte ostajao
    // cjenik prethodne luke — blagajnik je mogao dodati kartu koja s odabranom
    // lukom nema veze. Košarica se ne dira: u njoj mogu stajati karte drugih
    // relacija koje blagajnik namjerno slaže na isti račun.
    const HARBOR_DEPENDENT_PATHS = [
        'searchData/availableDepartures',
        'searchData/selectedDeparture',
        'searchData/harborsForSelectedDeparture',
        'searchData/bookingData',
        'searchData/selectedTrip',
        'searchData/selectedTripPrices',
        'searchData/ticketsCounter',
    ];

     const handleSetTravelFrom = async(e) => {
        const data = e.target.value;
        // I ručni odabir luke sad traži auto-odabir prvog sljedećeg polaska tog
        // dana (učinak ispod ga računa). Ako tog dana nema više polazaka, ništa
        // se ne odabere (prviSljedeciPolazak vrati null).
        postaviPrviPolazak.current = true;
        await dispatch(resetStateData({ paths: HARBOR_DEPENDENT_PATHS }));
        await dispatch(setStateData({path:'searchData/selectedFromHarbor', value: data}));
    };

    const handleSetDepartures = async() => {
        const routesForSelection = appData.transportData.routes.filter(
            (route) =>
                route.departure_harbor_id === appData.searchData.selectedFromHarbor.code &&
                route.line_code === appData.searchData.selectedLine.code &&
                route.departure_date === appData.searchData.travelDate
            )
        const seen = new Set();
        const uniqueDepartures = [];
        for (const r of routesForSelection) {
            if (seen.has(r.sequence)) continue;
            seen.add(r.sequence);
            uniqueDepartures.push(r);
        }
        // Redoslijed je dolazio onakav kakav je stigao iz plovidbenog reda, pa su
        // popodnevni polasci znali stajati iznad jutarnjih. Sortira se po satu
        // polaska ("HH:mm" pretvoren u minute, da radi i ako sat nije dvoznamenkast).
        uniqueDepartures.sort((a, b) => uMinute(vrijemePolaska(a)) - uMinute(vrijemePolaska(b)));
        await dispatch(setStateData({path:'searchData/availableDepartures', value: uniqueDepartures}));
        return uniqueDepartures;
    }

    const showDepartures = [
        appData.searchData?.selectedLine,
        appData.searchData?.selectedFromHarbor,
    ].every(Boolean);

    const updateBooking = async (data) => {
      const dataToSearch = {
        timetable_uuid: data.timetable_uuid,
        sequence: data.sequence,
      };
      const bookingData = await window.api.app.getOnlineBookingDataIPC(dataToSearch);
      console.log("BOOKING DATA IZ FILTER BARA:", bookingData.data);
      await dispatch(setStateData({path:'searchData/bookingData', value: bookingData.data}));
    };

    const handleSelectDeparture = async(e) => {
        const data = e.target.value;
        await dispatch(setStateData({path:'searchData/selectedDeparture', value: data}));
        await updateBooking(data)
        const harborsForDeparture = appData.transportData.routes.filter(
            (route) =>
                route.line_code === data.line_code &&
                route.departure_harbor_id === data.departure_harbor_id &&
                route.departure_date === data.departure_date &&
                route.sequence === data.sequence &&
                route.arrival_harbor_order > data.departure_harbor_order
        );
        if(harborsForDeparture){
            await dispatch(setStateData({path:'searchData/harborsForSelectedDeparture', value: harborsForDeparture}));
        }
    }

    useEffect(() => {
        if(appData.searchData?.selectedFromHarbor && appData.searchData?.selectedLine && appData.searchData?.travelDate){
            (async () => {
                const polasci = await handleSetDepartures();
                if (!postaviPrviPolazak.current) return;
                postaviPrviPolazak.current = false;
                const prvi = prviSljedeciPolazak(polasci, appData.searchData.travelDate);
                if (prvi) await handleSelectDeparture({ target: { value: prvi } });
            })();
        }
        // Odvojene ovisnosti, ne `a || b || c` — taj izraz je jedna vrijednost, pa
        // dok je luka odabrana promjena datuma nije osvježavala popis polazaka.
        //
        // Plovidbeni red je u ovisnostima jer ga poslužitelj zna osvježiti sam (otkaz
        // ili pomak polaska): bez toga bi na ekranu ostao popis polazaka od
        // maloprije, pa bi blagajnik i dalje vidio polazak kojeg više nema —
        // podaci su novi, ali ekran star.
    }, [appData.searchData.selectedFromHarbor, appData.searchData.selectedLine, appData.searchData.travelDate, appData.transportData]);


    // Gumb POVLAŠTENE KARTICE smije biti aktivan kad je odabrana konkretna relacija
    // (selectedTrip) i vrijedi barem jedno:
    //   - linija ima otočni prihvat (seop_mode !== "ne") I relacija ima otočnu
    //     cijenu (is_island === true) — inače modal nema cjenovni stavak za otočnu;
    //   - linija prihvaća MOSI (mosi_accepted) — MOSI-only linije nemaju otočnu
    //     cijenu, pa se za njih popust računa s redovne cijene relacije.
    const linija = appData.searchData?.selectedLine;
    const linijaPrihvacaMosi = linija?.mosi_accepted === true;
    // Otocni prihvat: sve osim eksplicitnog "ne". Ako polje nije postavljeno
    // (starija linija), ne blokiramo — postojanje otocne cijene i dalje odlucuje.
    const linijaPrihvacaOtok = !!linija && linija.seop_mode !== "ne";
    const hasIslandPrice = !!appData.searchData?.selectedTripPrices
      ?.some((price) => price?.is_island === true);
    const canScan = !!appData.searchData?.selectedTrip
      && ((linijaPrihvacaOtok && hasIslandPrice) || linijaPrihvacaMosi);

  return (
    <Box
      sx={{
        // Bez vlastitog paddinga — razmak oko trake daje ekran koji je ugošćuje
        // (SalesScrean). Prije su se zbrajali pa je traka bila uvučenija od
        // stupaca ispod.
        width: "100%",
        maxWidth: 1600, // kiosk friendly, možeš maknuti za full responsive
        mx: "auto",
      }}
    >
      {/* Bez kartice — traka je sama po sebi bijela ploha punom širinom, kao
          donja traka s gumbima. Kartica je ostavljala razmak do zaglavlja. */}
      <Box>
        <Grid
        item
        sx={{
          borderRadius: 2,
          fontSize: "0.875rem",
          fontWeight: "700",
        }}
      >
        <Grid
          sx={{
            display: "grid",
            gridTemplateColumns: "repeat(8, 1fr)",
            gap: 1,
            gridTemplateRows: "auto",
            gridTemplateAreas: `"two two four four reset repeat seven eight"
                        "two2 two2 four1 four1 reset repeat seven eight"`,
            [NIZAK_ZASLON]: {
              "& .MuiInputBase-root": { height: 48 },
              // Natpis praznog polja stoji po sredini nižeg polja.
              "& .MuiInputLabel-root:not(.MuiInputLabel-shrink)": { transform: "translate(14px, 12px) scale(1)" },
            },
          }}
        >
            {/* Kontrolirano poljem iz searchData — dok je bilo nekontrolirano,
                osvježavanje forme bi obrisalo state ali bi naziv linije ostao
                ispisan u polju. */}
            <Autocomplete
              disablePortal
              id="line"
              fullWidth
              options={sortiraneLinije}
              getOptionLabel={oznakaLinije}
              value={appData.searchData?.selectedLine || null}
              isOptionEqualToValue={(option, value) => option.code === value?.code}
              renderInput={(params) => (
                <TextField {...params} label="Odaberi liniju" />
              )}
              onChange={(event, newValue) => {
                handleSetLine(newValue);
              }}
              sx={{ gridArea: "two" }}
            />

         {/* Redak datuma mora biti tocno sirok kao polje linije iznad njega.
             S postotcima (75/25) u blok-kutiji razmak izmedju elemenata ulazi u
             racun pa redak ispadne uzi; flex dijeli sirinu bez ostatka. */}
         <Box sx={{ gridArea: "two2", display: "flex", gap: 1 }}>
            <LocalizationProvider dateAdapter={AdapterDayjs} adapterLocale="hr">
              <DatePicker
                label="Datum putovanja"
                format="DD.MM.YYYY"
                disablePast
                value={dayjs(day)}
                open={kalendarOtvoren}
                onOpen={() => setKalendarOtvoren(true)}
                onClose={() => setKalendarOtvoren(false)}
                slotProps={{
                  textField: {
                    onClick: () => setKalendarOtvoren(true),
                    // Datum se bira iz kalendara, ne tipka — bez ovoga bi se uz
                    // kalendar dizala i tipkovnica na dodirnom zaslonu.
                    inputProps: { readOnly: true },
                    // Sirina ide na samo polje, ne na DatePicker: sx s
                    // DatePickera ne stigne do korijena polja, pa je polje
                    // ostajalo zadane sirine i redak je bio uzi od linije iznad.
                    sx: { flex: 1, minWidth: 0, "& .MuiInputBase-root": { cursor: "pointer" } },
                  },
                }}
                onChange={(event, newValue) => {
                    handleSetDate(event.$d);
                }}
              />
            </LocalizationProvider>
            <Button
              variant="contained"
              sx={{
                flexShrink: 0,
                minWidth: 104,
                height: "auto",
              }}
              onClick={handleSetToday}
            >
              DANAS
            </Button>
          </Box>
            <TextField
                //disabled={!showDepartures}
                type="text"
                variant="outlined"
                fullWidth
                label="Odaberi Luku"
                placeholder="Odaberi Luku"
                required
                select
                value={appData.searchData?.selectedFromHarbor || ""}
                onChange={handleSetTravelFrom}
                name="name"
                sx={{ gridArea: "four" }}
            >
                {/* Bez praznog izbora — luka je obavezna, a "None" je samo
                    nudio način da se pretraga vrati u polovično stanje. Za
                    čišćenje postoji OSVJEŽI FORMU. */}
                {appData.searchData?.lineHarbors?.map((harbor) => (
                <MenuItem key={harbor.id} value={harbor}>
                    {harbor.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField
                disabled={!showDepartures}
                type="text"
                variant="outlined"
                fullWidth
                label="Odaberi polazak i smjer"
                placeholder="Odaberi polazak i smjer"
                required
                select
                value={appData.searchData?.selectedDeparture || ""}
                onChange={handleSelectDeparture}
                name="selected_departure"
                sx={{ gridArea: "four1" }}
            >
                {appData.searchData?.availableDepartures?.map((departure) => (
                <MenuItem key={departure.id} value={departure}>
                    {vrijemePolaska(departure) + " -> smjer " + departure.direction}
                    {jePomaknut(departure) && (
                        <Chip
                            label={"pomaknut, po redu " + samoVrijeme(departure.departure)}
                            color="warning"
                            size="small"
                            sx={{ ml: 1, fontWeight: 700, height: 20, fontSize: 11 }}
                        />
                    )}
                </MenuItem>
            ))}
          </TextField>
          {/* Žuto jer briše i košaricu i kupca — dovoljno različito od plavih
              gumba prodaje da se ne pritisne u prolazu. */}
          <Button
            variant="contained"
            color="warning"
            startIcon={<RefreshIcon />}
            sx={{
              gridArea: "reset",
              height: "100%",
              fontSize: "1.1rem",
              lineHeight: 1.2,
            }}
            onClick={handleResetForm}
          >
            OSVJEŽI FORMU<ShortcutHint action="reset" />
          </Button>
          {/* Neaktivan dok nema izdanog računa u ovoj sjednici — inače bi
              obećavao radnju koju ne može izvesti. */}
          <Button
            variant="contained"
            color="primary"
            disabled={!zadnjaKosarica?.length}
            startIcon={<ReplayIcon />}
            sx={{
              gridArea: "repeat",
              height: "100%",
              fontSize: "1.1rem",
              lineHeight: 1.2,
            }}
            onClick={handleRepeatLastSale}
          >
            PONOVI KUPNJU<ShortcutHint action="repeat" />
          </Button>
           <Button
            disabled={!canScan}
            variant="contained"
            // Naglaseno (narancasto, podebljano) kad je gumb aktivan — bez
            // obzira je li rijec o otocnoj ili MOSI-only liniji.
            color={canScan ? "warning" : "primary"}
            sx={{
              // Isti font kao gumbi u stupcu Plaćanje i donjoj traci.
              gridArea: "eight",
              fontSize: "1.1rem",
              fontWeight: canScan ? 800 : 500,
            }}
            onClick={handleOpenSubsidizedModal}
          >
            POVLAŠTENE KARTICE<ShortcutHint action="subsidised" />
          </Button>
        </Grid>
        </Grid>
      </Box>
    </Box>
  );
}

/**
 * POS-friendly styling za inpute:
 * - veća visina
 * - veći font
 * - veći radius
 */
const posFieldSx = {
  "& .MuiInputBase-root": {
    minHeight: 56,
    borderRadius: 2,
  },
  "& .MuiInputLabel-root": {
    fontSize: 14,
  },
};