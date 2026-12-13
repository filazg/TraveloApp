
import { Box, Button, Chip, Grid, Modal, Paper, Stack, TextField, Typography } from "@mui/material";
import { useDispatch, useSelector } from "react-redux";
import { allAppData, resetStateData, setStateData } from "../../store/appSlice";
import ShiftsView from "./ShiftView";
import { useEffect, useState } from "react";
import InvoicesListModal from "./InvoicesListModal";
import TicketsListModal from "./TicketsListModal";
import ShortcutHint from "../common/ShortcutHint";
import CashChangeDialog from "./CashChangeDialog";

export default function BottomBar() {
  const dispatch = useDispatch();
  const appData = useSelector(allAppData);
  const buyer = appData.saleData?.selectedBuyer;
  // Izračun ostatka pri gotovini: dijalog se otvara umjesto izravnog izdavanja.
  const [ostatakOtvoren, setOstatakOtvoren] = useState(false);
  // "Ulica 1, 10000 Zagreb, Hrvatska" — bez praznih dijelova, jer kupac iz
  // adresara često nema poštanski broj ili državu.
  const addressLine = [
    buyer?.buyer_address,
    [buyer?.buyer_postal_code, buyer?.buyer_town].filter(Boolean).join(" "),
    buyer?.buyer_country,
  ].map((x) => (x || "").trim()).filter(Boolean).join(", ");

  const handleClearBuyer = () => {
    dispatch(setStateData({ path: "saleData/selectedBuyer", value: null }));
  };

  const handleLogout = async () => {
    dispatch(setStateData({path:'modalsStates/shohConfirmLogout', value: true}))
  };

  const handleShiftModalOpen = () =>{
    dispatch(setStateData({path:'modalsStates/showShiftView', value:true}))
  }

  const getShiftData = async () => {
    // Smjena pripada operateru — desk može imati više usera paralelno, pa
    // svaki vidi samo SVOJ obračun rada/promet.
    const username = appData.logedUser?.user_username;
    if (!username) return;
    const getshiftsData = await window.api.app.getShiftsDataIpc(username);
    await dispatch(setStateData({ path: "shiftsData/shifts", value: getshiftsData.data.shifts || [] }));
   };

  useEffect(()=>{
    getShiftData()
  },[appData.logedUser?.user_username])

  useEffect(() => {
    if(appData.shiftsData.shifts?.length){
      const checkOpenShift = appData.shiftsData.shifts?.find(
        (shift) =>
          shift.operater_username === appData.logedUser?.user_username &&
        shift.shift_open === true
      );
      if(checkOpenShift){
        dispatch(setStateData({path:'canOpenNewShift', value: false}))
      }else{
        dispatch(setStateData({path:'canOpenNewShift', value: true}))
      }
    }else{
        dispatch(setStateData({path:'canOpenNewShift', value: true}))
    }
  }, [appData.shiftsData.shifts]);

   const getInvoicesData = async () => {
     const getInvoiceData = await window.api.app.getInvoicesIPC()
     console.log('GET INVOICES ', getInvoiceData)
     await dispatch(setStateData({path:'workingData/invoices', value: getInvoiceData.data.invoices }))
    }
    
    
    const handleInvoiceModalOpen = async() => {
      //await dispatch(setStateData({path:'status', value:'loading'}))
      // Povuci najnoviji F2 (YesCor) status iz backenda za R1 račune u obradi,
      // pa tek onda učitaj listu — kolona F2 status u listi prikazuje to.
      try { await window.api.app.refreshPendingF2StatusesIPC() } catch (e) {}
      await getInvoicesData()
      dispatch(setStateData({path:'modalsStates/showInvoiceView', value: true}))
      //await dispatch(setStateData({path:'status', value:'ready'}))
    };
    
    const getTicketsData = async () => {
      const ticketsData = await window.api.app.getTicketsIPC()
      console.log(ticketsData)
      await dispatch(setStateData({path:'workingData/tickets', value: ticketsData.data.tickets }))
     }

  const handleTicketsModalOpen = async() => {
    await getTicketsData()
    dispatch(setStateData({path:'modalsStates/showTicketsModal', value: true}))
  };

  function subtotal(tickets) {
    if(!tickets || !tickets.length){
      return 0;
    }
    return tickets
      .map(({ total_price }) => total_price)
      .reduce((sum, i) => sum + i, 0);
  }

  const invoiceSubtotal = subtotal(appData.saleData.addedTickets);
  // Zamjena karte: od nove kupnje se oduzima priznati iznos sa stare karte.
  // Pozitivno = naplata razlike, negativno = povrat razlike putniku.
  const zamjena = appData.zamjena;
  const priznato = Number(zamjena?.priznato) || 0;
  const zaNaplatu = +(invoiceSubtotal - priznato).toFixed(2);

  // Prodaja je spremna kad ima što naplatiti i čime. Otvorena smjena je zaseban
  // uvjet: bez nje se račun ne može izdati, ali gumb ostaje aktivan i vodi na
  // otvaranje smjene.
  const saleReady = !!appData.saleData?.addedTickets?.length
    && !!appData.saleData?.selectedPaymentMethod?.uuid;
  const canIssueInvoice = saleReady && !appData.canOpenNewShift;

  // Prečaci s tipkovnice. Handleri žive ovdje, uz svoje stanje, pa tipka samo
  // upiše signal (KeyboardShortcuts) koji se ovdje izvede. Ovisnost je cijeli
  // signal, ne samo radnja — dva ista pritiska nose različit ts pa se okine i
  // drugi put.
  const shortcutSignal = appData.shortcutSignal;
  useEffect(() => {
    const akcija = shortcutSignal?.action;
    if (!akcija) return;
    if (akcija === "invoices") { handleInvoiceModalOpen(); return; }
    if (akcija === "tickets") { handleTicketsModalOpen(); return; }
    if (akcija === "shifts") { handleShiftModalOpen(); return; }
    if (akcija === "r1") {
      dispatch(setStateData({ path: "modalsStates/showAddressBookModal", value: true }));
      return;
    }
    // Dok je otvoren izračun ostatka, prečaci ne smiju izdati račun mimo njega.
    if (ostatakOtvoren) return;
    if (akcija === "issue") {
      // Tipka radi točno ono što i gumb: zeleno izdaje račun, plavo vodi na
      // smjene. Kad prodaja nije spremna, ne radi ništa.
      if (canIssueInvoice) handleConfirm();
      else if (saleReady) handleShiftModalOpen();
      return;
    }
    if (akcija.startsWith("payment:")) {
      const uuid = akcija.slice("payment:".length);
      const pm = (appData.basicData?.payment_methods || []).find((p) => p.uuid === uuid);
      if (pm) dispatch(setStateData({ path: "saleData/selectedPaymentMethod", value: pm }));
      return;
    }
  }, [shortcutSignal]);

  const updateBooking = async () => {
    const data = appData.searchData.selectedDeparture
    const dataToSearch = {
      timetable_uuid: data.timetable_uuid,
      sequence: data.sequence,
    };
    const bookingData = await window.api.app.getOnlineBookingDataIPC(dataToSearch);
    await dispatch(setStateData({path:'searchData/bookingData', value: bookingData.data}));
 };

  // Kad je u osobnim postavkama uključeno "Izračunaj ostatak", gotovinski račun
  // ide preko dijaloga u kojem se upiše iznos koji kupac daje; račun se izdaje
  // tek potvrdom. Gotovina se prepoznaje po vrsti plaćanja (G), ne po nazivu.
  const handleConfirm = () => {
    const pm = appData.saleData?.selectedPaymentMethod || {};
    // Kod povrata razlike (zamjena) nema ostatka za izračunati.
    if (appData.operatorSettings?.calculate_change && pm.payment_type_acr === "G" && zaNaplatu > 0) {
      setOstatakOtvoren(true);
      return;
    }
    izdajRacun();
  };

  const potvrdiOstatak = () => {
    setOstatakOtvoren(false);
    izdajRacun();
  };

   const izdajRacun = async () => {
    await dispatch(setStateData({path:'status', value:'loading'}))
    await dispatch(setStateData({path:'loadingText', value:'Priprema podataka...'}))
     const buyerData = appData.saleData?.selectedBuyer
    let payment = {};
    let isOk = true;
    let message = '';
    let paymentResponse = {};
    const pay= true

    // Koji uređaj naplaćuje određuje `card_provider` sa sredstva plaćanja
    // (postavlja se u portalu). Blagajna vodi samo OTP_POS; MONRI je web naplata,
    // SEVENPAY još nije implementiran, a kartica bez providera znači vanjski
    // terminal — račun se tada izda bez pokretanja transakcije.
    //
    // Sredstvo plaćanja je redak iz payment_methods, pa se polje zove
    // `is_card_payment`. Prije se provjeravalo `payment_method_is_card_payment`,
    // koje na tom objektu ne postoji — uvjet je uvijek bio netočan, POS se nikad
    // nije pozvao i kartična prodaja je tiho prolazila kao obična.
    const selectedPayment = appData.saleData.selectedPaymentMethod || {}
    const cardProvider = selectedPayment.is_card_payment ? (selectedPayment.card_provider || '') : ''

    if (cardProvider && cardProvider !== 'OTP_POS') {
      await dispatch(setStateData({path:'alertData', value:{
        message: `Sredstvo plaćanja "${selectedPayment.name}" naplaćuje ${cardProvider}, što blagajna ne podržava.`,
        severity: 'error'
      }}))
      await dispatch(setStateData({path:'status', value:'ready'}))
      return
    }

    // Zamjena: svaka stara karta dobiva svoju novu. Provjerava se prije naplate,
    // da se ne naplati (ili vrati) razlika za račun koji se ne može izdati.
    if (zamjena) {
      const noveKarte = (appData.saleData.addedTickets || [])
        .filter((t) => !t.dodatna)
        .reduce((z, t) => z + (Number(t.quantity) || 0), 0);
      const treba = zamjena.stare?.length || 1;
      if (noveKarte !== treba) {
        await dispatch(setStateData({path:'alertData', value:{
          message: `Za zamjenu dodajte ${treba} ${treba === 1 ? 'kartu' : 'karte'} na novom polasku (u košarici ${noveKarte}).`,
          severity: 'error',
        }}))
        await dispatch(setStateData({path:'status', value:'ready'}))
        return
      }
      // Povrat razlike na karticu ide samo ako je stara karta plaćena karticom
      // na ovoj blagajni — inače nema transakcije na koju bi se vratio.
      if (zaNaplatu < 0 && cardProvider && !zamjena.karticnoPlacanje) {
        await dispatch(setStateData({path:'alertData', value:{
          message: 'Povrat razlike na karticu nije moguć — stara karta nije plaćena karticom na ovoj blagajni. Odaberite gotovinu ili drugo sredstvo.',
          severity: 'error',
        }}))
        await dispatch(setStateData({path:'status', value:'ready'}))
        return
      }
    }

    // Bez razlike (zamjena na istu cijenu uz 100 %) na terminalu nema što naplatiti.
    if(cardProvider === 'OTP_POS' && zaNaplatu !== 0){
      const povrat = zaNaplatu < 0
      await dispatch(setStateData({path:'loadingText', value: povrat ? 'Kartični povrat razlike...' : 'Kartično plačanje...'}))
      payment = await window.api.app.cardPaymentIPC({
        comPort: appData.basicData.settings.pos_port,
        // 01 = prodaja; 05 = povrat (refund) — razlika kod zamjene vraća se putniku.
        transactionType: povrat ? "05" : "01",
        // Isto kao kod storna: ispisuje li slip POS ili aplikacija određuje postavka.
        printerFlag: appData.basicData.settings.pos_print_on_app ? "0" : "1",
        cashierId: "01",      // polje 7 (2)
        transactionNumber: "",// polje 8 (0 or 6) - prazno
        ...(povrat ? {
          authCode: zamjena?.karticnoPlacanje?.authCode,
          tid: zamjena?.karticnoPlacanje?.tid,
          cardDataSource: zamjena?.karticnoPlacanje?.cardDataSource,
        } : {}),
        amount1: Math.abs(zaNaplatu).toFixed(2),      // polje 10 (Transaction Amount 1)
        amount2: "",          // polje 12 OVO
      
    });

    console.log('SoftPOS odgovor:', payment);
      const data = payment.data || {};
      const flag = data.transactionFlag || '';
      const approvedFlags = ["01", "02", "99"];
    
    

      if (!payment.ok) {
          message = payment.error || 'Došlo je do greške pri kartičnom plaćanju.';
          isOk = false;
          //await dispatch(setLoading({path: 'isLoading', value: false}));
        }else if (data.displayMessage === "LIMIT PREKORACEN") {
          console.log('SoftPOS plaćanje nije uspješno - prekoračen limit');

          //await dispatch(
          //  setSalesStatesData({ path: 'paymentModal', values: true })
          //);

          isOk = false;
          
        }else if (data.displayMessage === "") {
          console.log('SoftPOS plaćanje nije uspješno');

          //await dispatch(
          //  setSalesStatesData({ path: 'paymentModal', values: true })
          //);

          isOk = false;
          //await dispatch(setLoading({path: 'isLoading', value: false}));
          
        }else if (!approvedFlags.includes(flag)) {
          message = `Kartično plaćanje nije odobreno. Kod: ${flag} - ${data.displayMessage || 'Nepoznat razlog'}`;
          isOk = false;
          //await dispatch(setLoading({path: 'isLoading', value: false}));
        }else if(approvedFlags.includes(flag)){
          console.log('SoftPOS plaćanje uspješno', data);
          paymentResponse = data;
        }

    }

    if(!isOk){
      console.log('PAYMENT NOT OK')
      await dispatch(setStateData({path:'alertData', value:{message:'Neuspješna naplata',severity:'error'}})) 
  
    }else{
      await dispatch(setStateData({path:'loadingText', value:'Izdavanje računa...'}))
      
      const dataToSend = {
        user: appData.logedUser,
        buyer: buyerData,
        tickets: appData.saleData.addedTickets,
        items:appData.saleData.addedTicketsGroups,
        payment: appData.saleData?.selectedPaymentMethod,
        paymentData: paymentResponse,
        ...(zamjena ? { zamjena } : {}),
      };
      const invoiceResult = await window.api.app.createInvoiceIPC(dataToSend);
      // Račun nije izdan (npr. bez otvorene smjene) — košarica ostaje, a
      // blagajnik vidi zašto. Ako je kartica već prošla, mora to znati.
      if (invoiceResult?.ok === false) {
        const razlog = invoiceResult.error?.message || 'Račun nije izdan.'
        await dispatch(setStateData({path:'alertData', value:{
          message: paymentResponse?.transactionFlag
            ? `${razlog} Kartična transakcija JE provedena — provjerite terminal.`
            : razlog,
          severity:'error',
        }}))
        await dispatch(setStateData({path:'status', value:'ready'}))
        return
      }
      if (zamjena) {
        await dispatch(setStateData({path:'zamjena', value: null}))
        const ticketsData = await window.api.app.getTicketsIPC()
        if (ticketsData?.data?.tickets) await dispatch(setStateData({path:'workingData/tickets', value: ticketsData.data.tickets}))
      }
      // Košarica se pamti prije brisanja — sljedeći putnik često traži isto, pa
      // je gumb PONOVI KUPNJU vraća bez ponovnog klikanja. Pamti se samo popis
      // karata; grupe se ionako preračunavaju iz njega.
      if (appData.saleData?.addedTickets?.length) {
        await dispatch(setStateData({ path:'lastSaleBasket', value: appData.saleData.addedTickets }))
      }
      // Sredstvo plaćanja preživljava izdavanje računa — blagajna po cijeli dan
      // naplaćuje istim sredstvom, pa bi ga blagajnik nakon svake karte birao
      // ispočetka. Košarica i R1 kupac se brišu, oni pripadaju tom računu.
      await dispatch(resetStateData({path:'saleData'}))
      if (selectedPayment?.uuid) {
        await dispatch(setStateData({path:'saleData/selectedPaymentMethod', value: selectedPayment}))
      }
      await updateBooking()
      //const getInvoiceData = await window.api.e_getInvoices()
      //console.log(getInvoiceData)
      //dispatch(setDocumentsData({path:'invoices', value: getInvoiceData }))
      //dispatch(resetSelectedTicketsData())
      //const getTicketsData = await window.api.e_getTickets()
      //console.log(getTicketsData)
      //dispatch(setDocumentsData({path:'tickets', value: getTicketsData }))
      //dispatch(resetSettingsData({ path: 'selectedBuyer' }))    
      // Račun je izdan i kad printer zakaže; karta koja nije izašla mora se vidjeti
      // odmah, jer je putnik bez nje na ukrcaju.
      const printStatus = invoiceResult?.data?.print
      if (printStatus && (printStatus.tickets === false || printStatus.invoice === false)) {
        const sto = printStatus.invoice === false && printStatus.tickets === false
          ? 'ni račun ni karte nisu ispisani'
          : printStatus.tickets === false ? 'karte nisu ispisane' : 'račun nije ispisan'
        await dispatch(setStateData({path:'alertData', value:{
          message:`Pisač nije spojen — račun je izdan, ali ${sto}. Kad spojite pisač, ispišite kopiju iz dokumenata.`,
          severity:'warning',
        }}))
      } else if (buyerData?.f2_required) {
        // Bez ove poruke izgleda kao da je ispis računa zakazao — F2 se namjerno
        // ne printa, kupcu ide kao e-račun.
        await dispatch(setStateData({path:'alertData', value:{
          message:'F2 račun je izdan — kupcu ide kao e-račun, ispisane su samo karte.',
          severity:'success',
        }}))
      } else {
        await dispatch(setStateData({path:'alertData', value:{message:'Račun je uredno izdan',severity:'success'}}))
      }
    }   
    await dispatch(setStateData({path:'status', value:'ready'}))
  };

  return (
    <>
      <ShiftsView
        aria-labelledby="parent-modal-title"
        aria-describedby="parent-modal-description"
      />
      <InvoicesListModal
        aria-labelledby="parent-modal-title"
        aria-describedby="parent-modal-description"
      />
      <TicketsListModal
        aria-labelledby="parent-modal-title"
        aria-describedby="parent-modal-description"
      />
      <CashChangeDialog
        open={ostatakOtvoren}
        total={zaNaplatu}
        onConfirm={potvrdiOstatak}
        onCancel={() => setOstatakOtvoren(false)}
      />
      <Grid
        sx={{
          width: 1600,
        }}
      >
        <Grid
          item
          sx={{
            p: 1,
            fontSize: "0,875rem",
            fontWeight: "700",
          }}
        >
          <Grid
            sx={{
              display: "grid",
              gridTemplateColumns: "repeat(8, 1fr)",
              gap: 1,
              gridTemplateRows: "auto",
              gridTemplateAreas: `"one two tree four four four seven seven"
                        "one two tree2 four four four seven seven"`,
            }}
          >
            {/* Isti font na svim gumbima donje trake, kao u stupcu Plaćanje.
                Riječ "PREGLED" je maknuta — gumb ionako otvara pregled, a bez
                nje natpisi stanu u jedan red i lakše se čitaju. */}
            <Button
              variant="contained"
              color="error"
              sx={{
                gridArea: "one",
                fontSize: "1.1rem",
              }}
              onClick={handleLogout}
            >
              ODJAVA
            </Button>
            {/* Bez otvorene smjene blagajna ne moze izdati racun, pa gumb koji
                vodi do otvaranja to i pokazuje. Blaga crvena, ne puna kao na
                ODJAVI pored — to je upozorenje, ne opasnost. */}
            <Button
              variant="contained"
              sx={{
                gridArea: "two",
                fontSize: "1.1rem",
                ...(appData.canOpenNewShift
                  ? {
                      // Na ovako svijetloj podlozi bijeli natpis se gubi, pa
                      // tekst ide u tamnu crvenu.
                      bgcolor: "#F5A3A3",
                      color: "#7F1D1D",
                      "&:hover": { bgcolor: "#EE8B8B" },
                    }
                  : null),
              }}
              onClick={handleShiftModalOpen}
            >
              SMJENE<ShortcutHint action="shifts" />
            </Button>
            <Button
              variant="contained"
              sx={{
                gridArea: "tree",
                fontSize: "1.1rem",
              }}
              onClick={handleInvoiceModalOpen}
            >
              RAČUNI<ShortcutHint action="invoices" />
            </Button>
            <Button
              variant="contained"
              sx={{
                gridArea: "tree2",
                fontSize: "1.1rem",
              }}
              onClick={handleTicketsModalOpen}
            >
              KARTE<ShortcutHint action="tickets" />
            </Button>
            {/* Prazan prostor između gumba i IZDAJ — dovoljno širok da stane
                cijeli naziv kupca, što na gumbu u stupcu Plaćanje nije stalo.
                Bez odabranog kupca ostaje prazan: većina prodaje je B2C i
                natpis "nema kupca" bi visio na ekranu cijelu smjenu. */}
            <Box sx={{ gridArea: "four", minWidth: 0 }}>
              {buyer?.buyer_vat_id ? (
                <Paper
                  variant="accent"
                  sx={{
                    // Puna visina polja mreže, kao i gumb IZDAJ do njega.
                    height: "100%",
                    px: 2,
                    py: 1,
                    minWidth: 0,
                    display: "flex",
                    alignItems: "center",
                    gap: 2,
                  }}
                >
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography
                      noWrap
                      sx={{ fontWeight: 800, lineHeight: 1.3 }}
                      title={buyer.buyer_company_name || buyer.buyer_name}
                    >
                      {buyer.buyer_company_name || buyer.buyer_name}
                    </Typography>
                    {/* Adresa u jednom retku; dijelovi koje kupac nema se
                        preskaču da ne ostanu prazni zarezi. */}
                    {addressLine ? (
                      <Typography variant="body2" color="text.secondary" noWrap title={addressLine}>
                        {addressLine}
                      </Typography>
                    ) : null}
                    <Typography variant="body2" color="text.secondary" noWrap>
                      OIB: {buyer.buyer_vat_id}
                    </Typography>
                  </Box>
                  <Stack spacing={1} alignItems="stretch" sx={{ flexShrink: 0 }}>
                    <Chip
                      label={buyer.f2_required ? "F2 — e-račun" : "R1"}
                      color={buyer.f2_required ? "warning" : "success"}
                      sx={{ fontWeight: 700 }}
                    />
                    <Button
                      size="small"
                      variant="outlined"
                      color="error"
                      onClick={handleClearBuyer}
                    >
                      UKLONI
                    </Button>
                  </Stack>
                </Paper>
              ) : null}
            </Box>
            {/* Zeleno = račun se može izdati. Plavo = prodaja je spremna, ali
                nema otvorene smjene — klik tada vodi na smjene umjesto da gumb
                bude mrtav i blagajnik traži zašto. Sivo = košarica ili sredstvo
                plaćanja još nedostaju. */}
            <Button
              variant="contained"
              color={canIssueInvoice ? "success" : "primary"}
              disabled={!saleReady}
              sx={{
                // Završna radnja prodaje — najveći natpis na ekranu, uz iznos
                // koji blagajnik očitava naglas.
                gridArea: "seven",
                fontSize: "1.6rem",
              }}
              onClick={canIssueInvoice ? handleConfirm : handleShiftModalOpen}
            >
              {zamjena
                ? (zaNaplatu < 0 ? `ZAMJENA · POVRAT ${Math.abs(zaNaplatu).toFixed(2)} EUR` : `ZAMJENA · ${zaNaplatu.toFixed(2)} EUR`)
                : `IZDAJ / ${invoiceSubtotal.toFixed(2)} EUR`}<ShortcutHint action="issue" />
            </Button>
           
          </Grid>
        </Grid>
      </Grid>
    </>
  );
}
