import { Box, Button, Paper, Typography } from "@mui/material";
import SwapHorizIcon from "@mui/icons-material/SwapHoriz";
import { useDispatch, useSelector } from "react-redux";
import { allAppData, resetStateData, setStateData } from "../../store/appSlice";
import { useStornoPercentagePicker } from "./StornoPercentagePicker";
import { otvorenaSmjena, PORUKA_BEZ_SMJENE } from "./RefundMethodPicker";

// Zamjena karte: putnik mijenja polazak. Stara karta se ne stornira nego se
// priznaje postotak njene cijene (isti šifarnik kao storno), a nova se kupuje
// na prodajnom ekranu kao i inače — odabir polaska, kapacitet, cijene i
// naplata ostaju isti. Račun nosi nove karte punom cijenom i stavku
// "Priznato s prethodne karte" s minusom; razlika se naplaćuje ili vraća.
//
// Mijenjati se smiju samo karte prodane na blagajni (poslovnica) ili mobilnoj
// (pokretna blagajna), pod istim uvjetima kao storno: u roku i nevalidirane
// na ukrcaju. Za kartu s ove blagajne to provjerava checkStornoRokIPC, za
// kartu s druge — traženje po šifri (external_ticket).
//
// Stanje zamjene stoji u `zamjena`, izvan `saleData`, da ga čišćenje košarice
// ne izgubi; briše se tek nakon izdanog računa ili odustajanja.

const fmt = (n) => `${(Number(n) || 0).toFixed(2)} EUR`;

export function useZamjenaKarte() {
    const dispatch = useDispatch();
    const appData = useSelector(allAppData);
    const stornoPicker = useStornoPercentagePicker();

    /**
     * @param {object} k
     * @param {object} k.karta   { ticket_uuid, ticket_code, cijena, tip, relacija, polazak }
     * @param {boolean} k.lokalna  karta prodana na ovoj blagajni
     * @param {boolean} k.provjereno  uvjeti (rok, ukrcaj, prodajno mjesto) već provjereni
     * @param {object} [k.karticnoPlacanje]  payment_data stare karte ako je plaćena karticom na ovoj blagajni
     */
    const pokreni = async ({ karta, lokalna, provjereno = false, karticnoPlacanje = null }) => {
        const poruka = (message, severity = "error") =>
            dispatch(setStateData({ path: "alertData", value: { message, severity } }));
        if (!otvorenaSmjena(appData)) { await poruka(PORUKA_BEZ_SMJENE); return false; }
        if (appData.zamjena) { await poruka("Zamjena je već u tijeku — dovršite je ili odustanite."); return false; }
        if (!provjereno) {
            const rok = (await window.api.app.checkStornoRokIPC({ ticket_uuid: karta.ticket_uuid, user: appData.logedUser }))?.data;
            if (rok && rok.allowed === false) { await poruka(rok.reason); return false; }
        }
        if (!stornoPicker.percentages.length) {
            await poruka("Nema definiranih postotaka storniranja. Dodajte ih u portalu (Administracija → Postotci storniranja) i pokrenite sinkronizaciju.");
            return false;
        }
        const odgovor = await stornoPicker.ask({ label: `Zamjena karte ${karta.ticket_code || ""}`, amount: Number(karta.cijena) || 0 });
        if (!odgovor?.status) return false;
        const postotak = odgovor.value;
        const priznato = +((Number(karta.cijena) || 0) * postotak / 100).toFixed(2);

        // Košarica se prazni — nova kupnja kreće ispočetka, uz zadržano sredstvo plaćanja.
        const sredstvo = appData.saleData?.selectedPaymentMethod;
        await dispatch(resetStateData({ path: "saleData" }));
        if (sredstvo?.uuid) await dispatch(setStateData({ path: "saleData/selectedPaymentMethod", value: sredstvo }));
        await dispatch(setStateData({
            path: "zamjena",
            value: {
                stare: [{ ticket_uuid: karta.ticket_uuid, ticket_code: karta.ticket_code, lokalna: !!lokalna }],
                opis: { tip: karta.tip || "", relacija: karta.relacija || "", polazak: karta.polazak || "" },
                postotak,
                priznato,
                karticnoPlacanje: karticnoPlacanje || null,
            },
        }));
        await dispatch(setStateData({ path: "modalsStates/showTicketsModal", value: false }));
        await poruka(`Zamjena karte ${karta.ticket_code}: odaberite novi polazak i dodajte kartu. Priznato ${fmt(priznato)} (${postotak} %).`, "info");
        return true;
    };

    return { pokreni, dialog: stornoPicker.dialog };
}

// Traka na prodajnom ekranu dok zamjena traje.
export function ZamjenaTraka() {
    const dispatch = useDispatch();
    const appData = useSelector(allAppData);
    const z = appData.zamjena;
    if (!z) return null;
    const stara = z.stare?.[0] || {};
    return (
        <Paper
            variant="outlined"
            sx={{ p: 1, mb: 1, display: "flex", alignItems: "center", gap: 1.5, borderColor: "warning.main", bgcolor: "warning.light" }}
        >
            <SwapHorizIcon color="warning" />
            <Box sx={{ flex: 1 }}>
                <Typography fontWeight={800} fontSize={14}>
                    ZAMJENA KARTE {stara.ticket_code} · priznato {fmt(z.priznato)} ({z.postotak} %)
                </Typography>
                <Typography fontSize={12} color="text.secondary">
                    {[z.opis?.tip, z.opis?.relacija, z.opis?.polazak].filter(Boolean).join(" · ")}
                    {" — odaberite novi polazak i dodajte "}{(z.stare?.length || 1) === 1 ? "kartu" : `${z.stare.length} karte`}
                </Typography>
            </Box>
            <Button size="small" variant="outlined" color="inherit" onClick={() => dispatch(setStateData({ path: "zamjena", value: null }))}>
                Odustani od zamjene
            </Button>
        </Paper>
    );
}
