import { ocijeniPosOdgovor } from "../../services/posOdgovor";
import { kljucRacuna, nadjiPovrat, obrisiPovrat, opisPovrata, porukaNespremljenogStorna, zapamtiPovrat } from "../../services/izvrseniPovrati";
import { Box, Fab } from "@mui/material";

import PrintIcon from '@mui/icons-material/Print';
import CancelIcon from '@mui/icons-material/Cancel';
import ConfirmationNumberIcon from '@mui/icons-material/ConfirmationNumber';
import RemoveRedEyeIcon from '@mui/icons-material/RemoveRedEye';
import { useDispatch, useSelector } from "react-redux";
import { allAppData, setStateData } from "../../store/appSlice";
import { useEffect } from "react";
import { useStornoPercentagePicker } from "./StornoPercentagePicker";
import { useRefundMethodPicker, jeKartica, otvorenaSmjena, PORUKA_BEZ_SMJENE } from "./RefundMethodPicker";

export default function InvoicesActions ({ params, rowId}) {
    const dispatch = useDispatch()
    const appData = useSelector(allAppData);

    // Postotak povrata — isti šifarnik i isti modal kao kod storna pojedine karte.
    const stornoPicker = useStornoPercentagePicker()
    const refundPicker = useRefundMethodPicker()

    // Storno račun se ne stornira dalje, a već storniran original ne stornira se
    // dvaput. 'canceled' je sam storno dokument, 'canceled-orginal' je original
    // koji je storno pogodio u cijelosti, 'canceled-partial' je original kojemu
    // su stornirane pojedine karte.
    const nijeZaStorno = ['canceled', 'canceled-orginal', 'canceled-partial']
        .includes(params.row?.invoice_status)

    const handlePreviewInvoice = async ()=>{
        console.log(params.row)
        const invoiceDetails = await  await window.api.app.getInvoiceDetailsIPC(params.row.invoice_uuid)
        console.log(invoiceDetails)
        await dispatch(setStateData({path:'workingData/selectedInvoice', value: params.row}))
        await dispatch(setStateData({path:'workingData/selectedInvoiceDetails', value: invoiceDetails.data}))
        await dispatch(setStateData({path:'modalsStates/showInvoicePreviewModal', value: true})) 
        console.log('APP DATA IZ INVOICESA', appData)
    }
    
    const handlePrintInvoice = async()=>{
        await dispatch(setStateData({path:'status', value:'loading'}))
        await dispatch(setStateData({path:'loadingText', value:'Ispis kopije računa...'}))
        const invoicePrint = await  await window.api.app.printInvoiceCopyIPC(params.row.invoice_uuid)
        await dispatch(setStateData({path:'status', value:'ready'}))
        // F2 se ne ispisuje ni kao kopija — bez poruke bi klik na printer izgledao
        // kao da je zakazao.
        if (invoicePrint?.data?.reason === 'printer' || invoicePrint?.data?.reason === 'error') {
            await dispatch(setStateData({path:'alertData', value:{ message:'Pisač nije spojen — kopija računa nije ispisana.', severity:'error' }}))
        } else if (invoicePrint?.data?.reason === 'f2') {
            await dispatch(setStateData({path:'alertData', value:{
                message:'F2 račun se ne ispisuje — kupcu je dostavljen kao e-račun. Karte se ispisuju zasebno.',
                severity:'info'
            }}))
        }
    }
    
    const handlePrintAllTickets = async()=>{
        await dispatch(setStateData({path:'status', value:'loading'}))
        await dispatch(setStateData({path:'loadingText', value:'Ispis kopija karata...'}))
        const ticketPrint = await  await window.api.app.printAllTicketsCopyIPC(params.row.invoice_uuid)
        await dispatch(setStateData({path:'status', value:'ready'}))
        if (ticketPrint?.data?.reason === 'printer' || ticketPrint?.data?.reason === 'error') {
            await dispatch(setStateData({path:'alertData', value:{ message:'Pisač nije spojen — kopije karata nisu ispisane.', severity:'error' }}))
        }
    }


    
    useEffect(()=>{
        console.log('APP DATA IZ INVOICESA', appData)
    },[appData])

    const handleCancelInvoice = async () => {
        if (!otvorenaSmjena(appData)) {
            await dispatch(setStateData({path:'alertData', value:{ message: PORUKA_BEZ_SMJENE, severity:'error' }}))
            return
        }
        console.log('InVOICE DATA',params.row)
        // Povrat na karticu je već izvršen, a storno račun nije spremljen —
        // dovršava se storno bez nove kartične transakcije i bez provjere roka.
        const zapamceni = nadjiPovrat(kljucRacuna(params.row.invoice_uuid))
        if (zapamceni) {
            await dovrsiStornoNakonPovrata(zapamceni)
            return
        }
        // Rok s obzirom na polazak provjerava se prije svega — prije odabira
        // postotka i prije kartičnog povrata, koji se ne da poništiti.
        const rok = (await window.api.app.checkStornoRokIPC({ invoice_uuid: params.row.invoice_uuid, user: appData.logedUser }))?.data
        if (rok && rok.allowed === false) {
            await dispatch(setStateData({path:'alertData', value:{ message: rok.reason, severity:'error' }}))
            return
        }
        // Postotak se bira prije svega ostalog — ako blagajnik odustane, ništa se
        // ne dira. Bez šifarnika storno nije moguć; slobodan upis ne postoji.
        if (!stornoPicker.percentages.length) {
            await dispatch(setStateData({path:'alertData', value:{
                message:'Nema definiranih postotaka storniranja. Dodajte ih u portalu (Administracija → Postotci storniranja) i pokrenite sinkronizaciju.',
                severity:'error'
            }}))
            return
        }
        const pctAnswer = await stornoPicker.ask({
            label: `Račun ${params.row?.invoice_code || ''}`,
            amount: Number(params.row?.invoice_amount || 0),
        })
        if (!pctAnswer?.status) return
        const stornoPct = pctAnswer.value
        const iznosPovrata = +(Number(params.row?.invoice_amount || 0) * stornoPct / 100).toFixed(2)

        // Sredstvo povrata: na karticu samo ako je račun plaćen karticom (povrat
        // ide kroz POS na istu transakciju). Inače bilo koje nekartično sredstvo.
        const placenoKarticom = params.row?.invoice_payment_method_fiscal_mark === 'K' && !!params.row?.payment_data
        const methodAnswer = await refundPicker.ask({
            label: `Račun ${params.row?.invoice_code || ''}`,
            amount: iznosPovrata,
            karticaDopustena: placenoKarticom,
            razlogBezKartice: 'Račun nije plaćen karticom, pa povrat na karticu nije moguć.',
            izvorniUuid: params.row?.invoice_payment_method_uuid,
        })
        if (!methodAnswer?.status) return
        const odabranoSredstvo = methodAnswer.method

        let payment = {};
        let isOk = true;
        let message = '';
        let severity = 'success'
        let paymentResponse = {};
        let paymentMethod = {}
        let izvrseniPovrat = null
        let trajna = false
        const pay= true
        await dispatch(setStateData({path:'status', value:'loading'}))
        await dispatch(setStateData({path:'loadingText', value:'Priprema podataka...'}))
        let canCancel = false;
        if(nijeZaStorno){
            // 'canceled-orginal' prije nije bio u ovom uvjetu, pa se već
            // storniran račun mogao stornirati drugi put i proizvesti dva
            // storno računa za istu prodaju.
            message = 'Račun ne može biti storniran';
            severity = 'error'
            isOk = false;
            //await dispatch(setStateData({path:'alertData', value:{message:'Račun nije moguće stornirati',severity:'error'}})) 
            //await dispatch(setStateData({path:'status', value:'ready'}))
            
        }else{
            let payment = {};
            if(placenoKarticom && jeKartica(odabranoSredstvo)){
                await dispatch(setStateData({path:'loadingText', value:'Kartično plaćanje...'}))
                
                payment = await window.api.app.cardPaymentIPC({
                    comPort: appData.basicData.settings.pos_port,
                    transactionType: "05",// polje 5 (2) Sale OVO 
                    printerFlag: appData.basicData.settings.pos_print_on_app ? "0" : "1", // isto kao kod prodaje; prije je odlazio true/false
                    cashierId: "01",      // polje 7 (2)
                    // seq: invoice.payment_details.seq,
                    authCode: params.row.payment_data.authCode, 
                    tid: params.row.payment_data.tid,
                    cardDataSource : params.row.payment_data.cardDataSource,
                    // transactionNumber: invoice.payment_details.transactionNumber,// polje 8 (0 or 6) - prazno
                    // Na karticu se vraća iznos povrata (s postotkom), ne cijeli račun.
                    amount1: iznosPovrata.toFixed(2),       // polje 10 (Transaction Amount 1)
                    amount2: "",          // polje 12 OVO
                
                });
                const ocjena = ocijeniPosOdgovor(payment, { povrat: true });
                if (ocjena.ok) {
                    message = "Račun je uspiješno storniran";
                    severity = 'success'
                    paymentResponse = ocjena.data;
                    // Novac je vraćen — zapis ostaje dok storno račun ne bude spremljen.
                    izvrseniPovrat = { stornoPct, iznos: iznosPovrata, sredstvo: odabranoSredstvo, paymentData: ocjena.data };
                    zapamtiPovrat([kljucRacuna(params.row.invoice_uuid)], izvrseniPovrat);
                } else {
                    message = ocjena.message;
                    severity = 'error'
                    isOk = false;
                }
            }
            if(isOk){
                paymentMethod = odabranoSredstvo
                const dataToSend = {
                    invoice: params.row,
                    user: appData.logedUser,
                    payment: paymentMethod,
                    paymentData: paymentResponse,
                    stornoPct,
                };
                let res;
                try {
                    res = await window.api.app.cancelInvoiceIPC(dataToSend);
                } catch (e) {
                    res = { ok: false, error: { message: e?.message || String(e) } };
                }
                if (res && res.ok === false) {
                    message = res.error?.message || 'Storno nije uspio';
                    severity = 'error';
                    console.error('[storno racuna] neuspjeh:', res.error);
                    if (izvrseniPovrat) {
                        message = porukaNespremljenogStorna(izvrseniPovrat, res.error?.message);
                        trajna = true;
                    }
                } else {
                    if (izvrseniPovrat) obrisiPovrat([kljucRacuna(params.row.invoice_uuid)]);
                    if (!message) message = 'Račun je uspješno storniran';
                    if (res?.data?.printed === false) {
                        message = 'Pisač nije spojen — račun je storniran, ali storno račun nije ispisan. Ispišite kopiju iz popisa računa.';
                        severity = 'warning';
                    }
                }
            }

        }
        await dispatch(setStateData({path:'loadingText', value:'Ažuriranje podataka...'}))
        const getInvoiceData = await window.api.app.getInvoicesIPC()
        console.log('GET INVOICES ', getInvoiceData)
        await dispatch(setStateData({path:'workingData/invoices', value: getInvoiceData.data.invoices }))
        await dispatch(setStateData({path:'status', value:'ready'}))
        await dispatch(setStateData({path:'alertData', value:{message:message,severity:severity, persist: trajna}})) 
    }  

    // Ponovljeni storno nakon izvršenog kartičnog povrata: isti postotak,
    // sredstvo i podaci transakcije kao pri povratu, bez poziva terminalu.
    const dovrsiStornoNakonPovrata = async (zapis) => {
        const kljuc = kljucRacuna(params.row.invoice_uuid)
        if (nijeZaStorno) {
            // Storno je u međuvremenu ipak spremljen — zapis više ne treba.
            obrisiPovrat([kljuc])
            await dispatch(setStateData({path:'alertData', value:{ message:'Storno ovog računa je već spremljen.', severity:'info' }}))
            return
        }
        await dispatch(setStateData({path:'status', value:'loading'}))
        await dispatch(setStateData({path:'loadingText', value:`Dovršavanje storna — povrat na karticu već je izvršen (${opisPovrata(zapis)})...`}))
        let message, severity = 'success', persist = false
        let res
        try {
            res = await window.api.app.cancelInvoiceIPC({
                invoice: params.row,
                user: appData.logedUser,
                payment: zapis.sredstvo,
                paymentData: zapis.paymentData,
                stornoPct: zapis.stornoPct,
            })
        } catch (e) {
            res = { ok: false, error: { message: e?.message || String(e) } }
        }
        if (res && res.ok === false) {
            console.error('[storno racuna nakon povrata] neuspjeh:', res.error)
            message = porukaNespremljenogStorna(zapis, res.error?.message)
            severity = 'error'
            persist = true
        } else {
            obrisiPovrat([kljuc])
            message = `Storno je dovršen (povrat na karticu bio je izvršen ranije: ${opisPovrata(zapis)}).`
            if (res?.data?.printed === false) {
                message += ' Pisač nije spojen — ispišite kopiju storno računa iz popisa računa.'
                severity = 'warning'
            }
        }
        const getInvoiceData = await window.api.app.getInvoicesIPC()
        await dispatch(setStateData({path:'workingData/invoices', value: getInvoiceData.data.invoices }))
        await dispatch(setStateData({path:'status', value:'ready'}))
        await dispatch(setStateData({path:'alertData', value:{ message, severity, persist }}))
    }
    

    return(
        <>
        {stornoPicker.dialog}
        {refundPicker.dialog}
        <Box
            sx={{
                m: 1,
                position: 'relative',
            }}
        >
            <Fab
            color="success"
            sx={{
                width: 40,
                height: 40,
            }}
                onClick={handlePreviewInvoice}
            >
            <RemoveRedEyeIcon />
            </Fab>
            <Fab
            color="primary"
            sx={{
                width: 40,
                height: 40,
                ml:1
            }}
            onClick={handlePrintInvoice}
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
            disabled={nijeZaStorno}
            onClick={handleCancelInvoice}
            title={nijeZaStorno ? "Račun je već storniran" : "Storniraj račun"}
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
            onClick={handlePrintAllTickets}
            >
            <ConfirmationNumberIcon />
            </Fab>
        
        </Box>
        </>
    )
}