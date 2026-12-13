import { Box, Button, Checkbox, Modal, Paper, Typography } from "@mui/material";
import { useCallback, useRef, useState } from "react";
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

// Kandidat za zamjenu iz karte s blagajne (lokalna) ili s poslužitelja.
// `display` je prikazKarte iz glavnog procesa (isti oblik za oba izvora).
export const uKandidata = (ticket, display, { lokalna, server_allowed = true, reason = "" } = {}) => ({
    ticket_uuid: ticket?.ticket_uuid,
    ticket_code: display?.code || ticket?.ticket_code,
    ticket_type_uuid: ticket?.ticket_type_uuid || null,
    cijena: Number(display?.price ?? ticket?.ticket_single_price ?? ticket?.single_price ?? 0) || 0,
    tip: display?.type || ticket?.ticket_type_name || "",
    relacija: [display?.from, display?.to].filter(Boolean).join(" → "),
    polazak: display?.departure || "",
    lokalna: !!lokalna,
    server_allowed,
    reason,
    sales_route_uuid: ticket?.sales_route_uuid || ticket?.route_uuid || null,
    departure_planed: ticket?.departure_planed || ticket?.ticket_departure || null,
});

const modalStyle = {
    position: "absolute", top: "50%", left: "50%", transform: "translate(-50%, -50%)",
    width: "55%", maxHeight: "90vh", overflowY: "auto", bgcolor: "background.paper",
    border: "2px solid #000", boxShadow: 24, p: 3,
};

export function useZamjenaKarte() {
    const dispatch = useDispatch();
    const appData = useSelector(allAppData);
    const stornoPicker = useStornoPercentagePicker();

    // Odabir karata iz iste kupnje (prozor s kvačicama).
    const [odabir, setOdabir] = useState(null); // { kandidati, oznacene:Set, greske:{} }
    const resolverRef = useRef(null);
    const pitajOdabir = useCallback((kandidati, polaznaUuid) => {
        setOdabir({ kandidati, oznacene: new Set([polaznaUuid]), greske: {} });
        return new Promise((resolve) => { resolverRef.current = resolve; });
    }, []);
    const zatvoriOdabir = (rez) => {
        setOdabir(null);
        resolverRef.current?.(rez);
        resolverRef.current = null;
    };

    /**
     * @param {object} k
     * @param {Array}  k.kandidati      karte iste kupnje (uKandidata), uključujući kliknutu
     * @param {string} k.polaznaUuid    kliknuta karta (unaprijed označena)
     * @param {object} [k.karticnoPlacanje]  payment_data ako je kupnja plaćena karticom na ovoj blagajni
     */
    const pokreni = async ({ kandidati, polaznaUuid, karticnoPlacanje = null }) => {
        const poruka = (message, severity = "error") =>
            dispatch(setStateData({ path: "alertData", value: { message, severity } }));
        if (!otvorenaSmjena(appData)) { await poruka(PORUKA_BEZ_SMJENE); return false; }
        if (appData.zamjena) { await poruka("Zamjena je već u tijeku — dovršite je ili odustanite."); return false; }
        const svi = (kandidati || []).filter((k) => k?.ticket_uuid);
        if (!svi.length) { await poruka("Karta nije pronađena."); return false; }

        // 1) Koje karte iz kupnje — prozor samo kad ih ima više.
        let odabrane = svi.filter((k) => k.ticket_uuid === polaznaUuid);
        if (svi.length > 1) {
            const rez = await pitajOdabir(svi, polaznaUuid);
            if (!rez) return false;
            odabrane = rez;
        }
        if (!odabrane.length) return false;

        // 2) Provjera odabranih: rok i ukrcaj, kao za storno.
        const provjera = (await window.api.app.provjeriZamjenuIPC({ karte: odabrane, user: appData.logedUser }))?.data;
        const odbijene = (provjera?.ishodi || []).filter((i) => !i.allowed);
        if (odbijene.length) {
            const opis = odbijene.map((i) => {
                const k = odabrane.find((x) => x.ticket_uuid === i.ticket_uuid);
                return `${k?.ticket_code || ""}: ${i.reason || "nije dopušteno"}`;
            }).join(" · ");
            await poruka(`Zamjena nije moguća — ${opis}`);
            return false;
        }

        // 3) Postotak povrata (isti šifarnik kao storno) na ukupnu cijenu.
        if (!stornoPicker.percentages.length) {
            await poruka("Nema definiranih postotaka storniranja. Dodajte ih u portalu (Administracija → Postotci storniranja) i pokrenite sinkronizaciju.");
            return false;
        }
        const ukupno = odabrane.reduce((z, k) => z + (Number(k.cijena) || 0), 0);
        const oznake = odabrane.map((k) => k.ticket_code).filter(Boolean).join(", ");
        const odgovor = await stornoPicker.ask({ label: `Zamjena: ${oznake}`, amount: ukupno });
        if (!odgovor?.status) return false;
        const postotak = odgovor.value;
        const priznato = +(ukupno * postotak / 100).toFixed(2);

        // Košarica se prazni — nova kupnja kreće ispočetka, uz zadržano sredstvo plaćanja.
        const sredstvo = appData.saleData?.selectedPaymentMethod;
        await dispatch(resetStateData({ path: "saleData" }));
        if (sredstvo?.uuid) await dispatch(setStateData({ path: "saleData/selectedPaymentMethod", value: sredstvo }));
        const prva = odabrane[0];
        await dispatch(setStateData({
            path: "zamjena",
            value: {
                stare: odabrane.map((k) => ({
                    ticket_uuid: k.ticket_uuid, ticket_code: k.ticket_code, ticket_type_uuid: k.ticket_type_uuid, lokalna: k.lokalna,
                })),
                opis: odabrane.length === 1
                    ? { tip: prva.tip, relacija: prva.relacija, polazak: prva.polazak }
                    : { tip: odabrane.map((k) => k.tip).join(", "), relacija: prva.relacija, polazak: prva.polazak },
                postotak,
                priznato,
                karticnoPlacanje: karticnoPlacanje || null,
            },
        }));
        await dispatch(setStateData({ path: "modalsStates/showTicketsModal", value: false }));
        await poruka(`Zamjena (${odabrane.length} ${odabrane.length === 1 ? "karta" : "karte"}): odaberite novi polazak i dodajte karte. Priznato ${fmt(priznato)} (${postotak} %).`, "info");
        return true;
    };

    const prozorOdabira = (
        <Modal open={!!odabir} onClose={() => zatvoriOdabir(null)} sx={{ zIndex: (theme) => theme.zIndex.modal + 10 }}>
            <Box sx={modalStyle}>
                <Typography variant="h6" align="center" sx={{ mb: 0.5 }}>Zamjena — karte iz iste kupnje</Typography>
                <Typography variant="body2" align="center" color="text.secondary" sx={{ mb: 2 }}>
                    Označite karte koje putnik mijenja. Dodatne karte (dojenče) se ne mijenjaju.
                </Typography>
                {(odabir?.kandidati || []).map((k) => {
                    const onemogucena = !k.server_allowed;
                    const oznacena = odabir.oznacene.has(k.ticket_uuid);
                    return (
                        <Paper
                            key={k.ticket_uuid}
                            variant="outlined"
                            onClick={() => {
                                if (onemogucena) return;
                                setOdabir((o) => {
                                    const n = new Set(o.oznacene);
                                    if (n.has(k.ticket_uuid)) n.delete(k.ticket_uuid); else n.add(k.ticket_uuid);
                                    return { ...o, oznacene: n };
                                });
                            }}
                            sx={{ p: 1, mb: 1, display: "flex", alignItems: "center", gap: 1, cursor: onemogucena ? "default" : "pointer", opacity: onemogucena ? 0.5 : 1 }}
                        >
                            <Checkbox checked={oznacena} disabled={onemogucena} />
                            <Box sx={{ flex: 1 }}>
                                <Typography fontWeight={700}>{k.ticket_code} · {k.tip}</Typography>
                                <Typography fontSize={12} color="text.secondary">
                                    {[k.relacija, k.polazak].filter(Boolean).join(" · ")}
                                    {onemogucena && k.reason ? ` — ${k.reason}` : ""}
                                </Typography>
                            </Box>
                            <Typography fontWeight={700}>{fmt(k.cijena)}</Typography>
                        </Paper>
                    );
                })}
                <Box sx={{ display: "flex", gap: 1, mt: 2 }}>
                    <Button fullWidth variant="outlined" sx={{ height: 52 }} onClick={() => zatvoriOdabir(null)}>Odustani</Button>
                    <Button
                        fullWidth
                        variant="contained"
                        sx={{ height: 52 }}
                        disabled={!odabir?.oznacene?.size}
                        onClick={() => zatvoriOdabir(odabir.kandidati.filter((k) => odabir.oznacene.has(k.ticket_uuid)))}
                    >
                        Dalje ({odabir?.oznacene?.size || 0})
                    </Button>
                </Box>
            </Box>
        </Modal>
    );

    return { pokreni, dialog: (<>{prozorOdabira}{stornoPicker.dialog}</>) };
}

// Traka na prodajnom ekranu dok zamjena traje — na vrhu košarice, zajedno s
// priznatim iznosom koji umanjuje novu kupnju.
export function ZamjenaTraka() {
    const dispatch = useDispatch();
    const appData = useSelector(allAppData);
    const z = appData.zamjena;
    if (!z) return null;
    const stare = z.stare || [];
    const oznake = stare.map((k) => k.ticket_code).filter(Boolean).join(", ");
    return (
        <Paper
            variant="outlined"
            sx={{ p: 1, mb: 1, borderColor: "warning.main", bgcolor: "warning.light" }}
        >
            <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
                <SwapHorizIcon color="warning" />
                <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography fontWeight={800} fontSize={14}>
                        ZAMJENA {stare.length === 1 ? "KARTE" : `${stare.length} KARATA`}
                    </Typography>
                    <Typography fontSize={12} color="text.secondary">
                        {[z.opis?.tip, z.opis?.relacija, z.opis?.polazak].filter(Boolean).join(" · ")}
                        {" — odaberite novi polazak i dodajte "}{stare.length === 1 ? "kartu" : `${stare.length} karte`}
                    </Typography>
                </Box>
                <Button size="small" variant="outlined" color="inherit" sx={{ whiteSpace: "nowrap", flexShrink: 0 }} onClick={() => dispatch(setStateData({ path: "zamjena", value: null }))}>
                    Odustani
                </Button>
            </Box>
            {/* Naziv se smije prelomiti, iznos s valutom nikad — stoji desno u
                jednom komadu, i kad je stupac košarice uzak. */}
            <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 1, mt: 1, pt: 1, borderTop: 1, borderColor: "warning.main" }}>
                <Typography fontWeight={700} fontSize={14} sx={{ flex: 1, minWidth: 0 }}>
                    Priznato ({z.postotak} %)
                    <Typography component="span" fontSize={12} color="text.secondary" sx={{ display: "block", wordBreak: "break-word" }}>
                        {stare.length === 1 ? "karta" : "karte"} {oznake}
                    </Typography>
                </Typography>
                <Typography fontWeight={800} fontSize={16} color="error.main" sx={{ whiteSpace: "nowrap", flexShrink: 0 }}>
                    −{" "}{(Number(z.priznato) || 0).toFixed(2)}{" "}EUR
                </Typography>
            </Box>
        </Paper>
    );
}
