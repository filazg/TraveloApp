import { ocijeniPosOdgovor } from "../../services/posOdgovor";
import { kljucKarte, nadjiPovrat, obrisiPovrat, opisPovrata, porukaNespremljenogStorna, zapamtiPovrat } from "../../services/izvrseniPovrati";
import { Box, Fab } from "@mui/material";

import PrintIcon from '@mui/icons-material/Print';
import CancelIcon from '@mui/icons-material/Cancel';
import SwapHorizIcon from '@mui/icons-material/SwapHoriz';
import { useDispatch, useSelector } from "react-redux";
import { allAppData, setStateData } from "../../store/appSlice";
import { useStornoPercentagePicker } from "./StornoPercentagePicker";
import { useRefundMethodPicker, jeKartica, otvorenaSmjena, PORUKA_BEZ_SMJENE } from "./RefundMethodPicker";
import { useZamjenaKarte, uKandidata } from "./ZamjenaKarte";
import { useOdabirKupnje } from "./KupnjaOdabir";

export default function TicketsActions ({ params, rowId}) {
    const dispatch = useDispatch()
    const appData = useSelector(allAppData);

    // Postotak povrata — zajednička komponenta, ista i za storno računa.
    const stornoPicker = useStornoPercentagePicker()
    const refundPicker = useRefundMethodPicker()
    const zamjena = useZamjenaKarte()
    const odabirKupnje = useOdabirKupnje()

    // Zamjena (promjena polaska) — karta s ove blagajne. Povrat razlike na
    // karticu moguć je samo ako je stari račun plaćen karticom i još nije
    // bio kartičnog povrata (djelomičan storno).
    const handleZamjena = async () => {
        const invoiceData = await window.api.app.getInvoiceIPC(params.row.order_number)
        const racun = invoiceData?.data?.invoice || {}
        if (racun.invoice_status === 'canceled-orginal' || racun.invoice_status === 'canceled') {
            await dispatch(setStateData({path:'alertData', value:{message:'Kartu nije moguće zamijeniti — račun je storniran.', severity:'error'}}))
            return
        }
        const karticno = racun.invoice_payment_method_fiscal_mark === 'K' && racun.payment_data && racun.invoice_status !== 'canceled-partial'
        // Sve aktivne karte iste kupnje — djelatnik bira koje se mijenjaju.
        const kupnja = (await window.api.app.kupnjaZaZamjenuIPC({ ticket_uuid: params.row.ticket_uuid }))?.data
        if (!kupnja?.ok) {
            await dispatch(setStateData({path:'alertData', value:{message: kupnja?.reason || 'Karte kupnje nisu dohvaćene.', severity:'error'}}))
            return
        }
        await zamjena.pokreni({
            kandidati: kupnja.karte.map((k) => uKandidata(k.ticket, k.display, { lokalna: true })),
            polaznaUuid: params.row.ticket_uuid,
            karticnoPlacanje: karticno ? racun.payment_data : null,
        })
    }

    // Stornirana karta se ni ne ispisuje ni ne stornira ponovno. Gumbi se gase
    // umjesto da se klik dočeka porukom — blagajnik odmah vidi da ne ide.
    const jeStornirana = params.row?.ticket_status === 'CANCELED'
        || !!params.row?.ticket_is_canceled
        || !!params.row?.ticket_deactivate


    const handlePrintTicket = async()=>{
        await dispatch(setStateData({path:'status', value:'loading'}))
        await dispatch(setStateData({path:'loadingText', value:'Ispis kopije karte...'}))
        const res = await window.api.app.printTicketCopyIPC(params.row.ticket_code)
        await dispatch(setStateData({path:'status', value:'ready'}))
        if (res?.data?.reason === 'printer' || res?.data?.reason === 'error') {
            await dispatch(setStateData({path:'alertData', value:{ message:'Pisač nije spojen — kopija karte nije ispisana.', severity:'error' }}))
        }
    }

    const handleCancelTicket = async()=>{
        const poruka = (message) => dispatch(setStateData({path:'alertData', value:{ message, severity:'error' }}))
        if (!otvorenaSmjena(appData)) { await poruka(PORUKA_BEZ_SMJENE); return }
        // Povrat na karticu je već izvršen, a storno nije spremljen — dovršava
        // se storno istih karata bez nove kartične transakcije i bez provjera roka.
        const zapamceni = nadjiPovrat(kljucKarte(params.row.ticket_uuid))
        if (zapamceni) {
            if (params.row.ticket_status === 'CANCELED') {
                obrisiPovrat(zapamceni.kljucevi || [kljucKarte(params.row.ticket_uuid)])
                await dispatch(setStateData({path:'alertData', value:{ message:'Storno ove karte je već spremljen.', severity:'info' }}))
                return
            }
            await dovrsiStornoNakonPovrata(zapamceni)
            return
        }
        if (params.row.ticket_status === 'CANCELED') { await poruka('Karta je već stornirana'); return }
        const invoiceData = await window.api.app.getInvoiceIPC(params.row.order_number)
        const racun = invoiceData?.data?.invoice || {}
        if (racun.invoice_status === 'canceled-orginal' || racun.invoice_status === 'canceled') {
            await poruka('Kartu nije moguće stornirati')
            return
        }

        // Karte iz iste kupnje — djelatnik bira koje stornira; jedan storno
        // račun za sve odabrane. Kupnja s jednom kartom preskače prozor.
        const kupnja = (await window.api.app.kupnjaZaZamjenuIPC({ ticket_uuid: params.row.ticket_uuid }))?.data
        const kandidati = kupnja?.ok
            ? kupnja.karte.map((k) => uKandidata(k.ticket, k.display, { lokalna: true }))
            : [uKandidata(params.row, null, { lokalna: true })]
        let odabrane = kandidati.filter((k) => k.ticket_uuid === params.row.ticket_uuid)
        if (kandidati.length > 1) {
            const rez = await odabirKupnje.pitaj(kandidati, params.row.ticket_uuid, {
                naslov: 'Storno — karte iz iste kupnje',
                napomena: 'Označite karte koje se storniraju. Izdaje se jedan storno račun za sve.',
            })
            if (!rez) return
            odabrane = rez
        }
        if (!odabrane.length) return

        // Rok i ukrcaj za svaku odabranu kartu — prije postotka i prije
        // kartičnog povrata, koji se ne da poništiti.
        const provjera = (await window.api.app.provjeriZamjenuIPC({ karte: odabrane, user: appData.logedUser }))?.data
        const odbijene = (provjera?.ishodi || []).filter((i) => !i.allowed)
        if (odbijene.length) {
            await poruka('Storno nije moguć — ' + odbijene.map((i) => {
                const k = odabrane.find((x) => x.ticket_uuid === i.ticket_uuid)
                return `${k?.ticket_code || ''}: ${i.reason || 'nije dopušteno'}`
            }).join(' · '))
            return
        }

        // Postotak se bira prije svega ostalog — ako blagajnik odustane, ništa se
        // ne dira. Bez definiranog šifarnika storno nije moguć.
        if (!stornoPicker.percentages.length) {
            await poruka('Nema definiranih postotaka storniranja. Dodajte ih u portalu (Administracija → Postotci storniranja) i pokrenite sinkronizaciju.')
            return
        }
        const ukupno = odabrane.reduce((z, k) => z + (Number(k.cijena) || 0), 0)
        const oznake = odabrane.map((k) => k.ticket_code).filter(Boolean).join(', ')
        const pctAnswer = await stornoPicker.ask({
            label: `${odabrane.length === 1 ? 'Karta' : 'Karte'} ${oznake}`,
            amount: ukupno,
        })
        if (!pctAnswer?.status) return
        const stornoPct = pctAnswer.value

        // Sredstvo povrata. Na karticu samo ako je račun plaćen karticom — povrat
        // ide kroz POS na istu transakciju. Nakon djelomičnog storna kartični
        // povrat na tu transakciju više nije moguć, pa tada ostaju nekartična.
        const iznosPovrata = +(ukupno * stornoPct / 100).toFixed(2)
        const karticniRacun = racun.invoice_payment_method_fiscal_mark === 'K' && !!racun.payment_data
        const djelomicnoStorniran = racun.invoice_status === 'canceled-partial'
        const placenoKarticom = karticniRacun && !djelomicnoStorniran
        const methodAnswer = await refundPicker.ask({
            label: `${odabrane.length === 1 ? 'Karta' : 'Karte'} ${oznake}`,
            amount: iznosPovrata,
            karticaDopustena: placenoKarticom,
            razlogBezKartice: karticniRacun
                ? 'Na ovom računu već je napravljen kartični povrat, pa drugi povrat na karticu nije moguć.'
                : 'Račun nije plaćen karticom, pa povrat na karticu nije moguć.',
            izvorniUuid: racun.invoice_payment_method_uuid,
        })
        if (!methodAnswer?.status) return
        const odabranoSredstvo = methodAnswer.method

        await dispatch(setStateData({path:'status', value:'loading'}))
        await dispatch(setStateData({path:'loadingText', value:'Priprema podataka...'}))
        let payment = {};
        let isOk = true;
        let message = '';
        let severity = 'success'
        let paymentResponse = {};
        let paymentMethod = odabranoSredstvo
        let izvrseniPovrat = null
        let trajna = false
        const stornoTickets = odabrane.map((k) => k.raw || params.row)
        const kljucevi = stornoTickets.map((t) => kljucKarte(t.ticket_uuid))

        if (placenoKarticom && jeKartica(odabranoSredstvo)) {
            await dispatch(setStateData({path:'loadingText', value:'Kartični povrat...'}))
            payment = await window.api.app.cardPaymentIPC({
                comPort: appData.basicData.settings.pos_port,
                transactionType: "05",
                printerFlag: appData.basicData.settings.pos_print_on_app ? "0" : "1", // isto kao kod prodaje; prije je odlazio true/false
                cashierId: "01",
                authCode: racun.payment_data.authCode,
                tid: racun.payment_data.tid,
                cardDataSource : racun.payment_data.cardDataSource,
                // Na karticu se vraća iznos povrata (s postotkom), ne puna cijena karte.
                amount1: iznosPovrata.toFixed(2),
                amount2: "",
            });
            const ocjena = ocijeniPosOdgovor(payment, { povrat: true });
            if (ocjena.ok) {
                message = "Karta je uspješno stornirana";
                paymentResponse = ocjena.data;
                // Novac je vraćen — zapis ostaje dok storno ne bude spremljen.
                izvrseniPovrat = { stornoPct, iznos: iznosPovrata, sredstvo: odabranoSredstvo, paymentData: ocjena.data, tickets: stornoTickets, kljucevi };
                zapamtiPovrat(kljucevi, izvrseniPovrat);
            } else {
                message = ocjena.message;
                severity = 'error'
                isOk = false;
            }
        }
        if(isOk){
            const dataToSend = {
                ticket: params.row,
                tickets: stornoTickets,
                user: appData.logedUser,
                payment: paymentMethod,
                paymentData: paymentResponse,
                stornoPct,
            };
            console.log(dataToSend)
            let res;
            try {
                res = await window.api.app.cancelTicketIPC(dataToSend);
            } catch (e) {
                res = { ok: false, error: { message: e?.message || String(e) } };
            }
            if (res && res.ok === false) {
                message = res.error?.message || 'Storno karte nije uspio';
                severity = 'error';
                console.error('[storno karte] neuspjeh:', res.error);
                if (izvrseniPovrat) {
                    message = porukaNespremljenogStorna(izvrseniPovrat, res.error?.message, 'storno karte');
                    trajna = true;
                }
            } else {
                if (izvrseniPovrat) obrisiPovrat(kljucevi);
                if (!message) message = 'Karta je uspješno stornirana';
                if (res?.data?.printed === false) {
                    message = 'Pisač nije spojen — karta je stornirana, ali storno račun nije ispisan. Ispišite kopiju iz popisa računa.';
                    severity = 'warning';
                }
            }
        }
        await dispatch(setStateData({path:'loadingText', value:'Ažuriranje podataka...'}))
        const ticketsData = await window.api.app.getTicketsIPC()
        console.log(ticketsData)
        await dispatch(setStateData({path:'workingData/tickets', value: ticketsData.data.tickets }))
        await dispatch(setStateData({path:'alertData', value:{message:message,severity:severity, persist: trajna}})) 
        await dispatch(setStateData({path:'status', value:'ready'}))
    }

    // Ponovljeni storno nakon izvršenog kartičnog povrata: iste karte, postotak,
    // sredstvo i podaci transakcije kao pri povratu, bez poziva terminalu.
    const dovrsiStornoNakonPovrata = async (zapis) => {
        const kljucevi = zapis.kljucevi || [kljucKarte(params.row.ticket_uuid)]
        await dispatch(setStateData({path:'status', value:'loading'}))
        await dispatch(setStateData({path:'loadingText', value:`Dovršavanje storna — povrat na karticu već je izvršen (${opisPovrata(zapis)})...`}))
        let message, severity = 'success', persist = false
        let res
        try {
            res = await window.api.app.cancelTicketIPC({
                ticket: params.row,
                tickets: zapis.tickets?.length ? zapis.tickets : [params.row],
                user: appData.logedUser,
                payment: zapis.sredstvo,
                paymentData: zapis.paymentData,
                stornoPct: zapis.stornoPct,
            })
        } catch (e) {
            res = { ok: false, error: { message: e?.message || String(e) } }
        }
        if (res && res.ok === false) {
            console.error('[storno karte nakon povrata] neuspjeh:', res.error)
            message = porukaNespremljenogStorna(zapis, res.error?.message, 'storno karte')
            severity = 'error'
            persist = true
        } else {
            obrisiPovrat(kljucevi)
            message = `Storno je dovršen (povrat na karticu bio je izvršen ranije: ${opisPovrata(zapis)}).`
            if (res?.data?.printed === false) {
                message += ' Pisač nije spojen — ispišite kopiju storno računa iz popisa računa.'
                severity = 'warning'
            }
        }
        const ticketsData = await window.api.app.getTicketsIPC()
        await dispatch(setStateData({path:'workingData/tickets', value: ticketsData.data.tickets }))
        await dispatch(setStateData({path:'alertData', value:{ message, severity, persist }}))
        await dispatch(setStateData({path:'status', value:'ready'}))
    }

    return(
        <>
        {stornoPicker.dialog}
        {zamjena.dialog}
        {odabirKupnje.dialog}

        {refundPicker.dialog}
        <Box
            sx={{
                m: 1,
                position: 'relative',
            }}
            >
                {/* Stornirana karta se ne ispisuje — ne vrijedi za ukrcaj, a
                    otisnuta izgleda kao valjana. */}
                <Fab
                color="primary"
                sx={{
                    width: 40,
                    height: 40,
                }}
                disabled={jeStornirana}
                onClick={handlePrintTicket}
                title={jeStornirana ? "Stornirana karta se ne ispisuje" : "Ispiši kopiju karte"}
                >
                <PrintIcon />
                </Fab>
                <Fab
                color="error"
                sx={{
                    width: 40,
                    height: 40,
                    ml:1
                }}
                disabled={jeStornirana}
                onClick={handleCancelTicket}
                title={jeStornirana ? "Karta je već stornirana" : "Storniraj kartu"}
                >
                <CancelIcon />
                </Fab>
                <Fab
                color="warning"
                sx={{
                    width: 40,
                    height: 40,
                    ml:1
                }}
                disabled={jeStornirana}
                onClick={handleZamjena}
                title={jeStornirana ? "Karta je stornirana" : "Zamjena karte (drugi polazak)"}
                >
                <SwapHorizIcon />
                </Fab>
            </Box>
        </>
    )
}