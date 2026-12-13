import { useState } from "react";
import { Alert, Box, Button, Chip, Divider, MenuItem, Paper, Stack, TextField, Typography } from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import CancelIcon from "@mui/icons-material/Cancel";
import SwapHorizIcon from "@mui/icons-material/SwapHoriz";
import { useDispatch, useSelector } from "react-redux";
import { allAppData, setStateData } from "../../store/appSlice";
import { useStornoPercentagePicker } from "./StornoPercentagePicker";
import { jeKartica } from "./RefundMethodPicker";
import { useZamjenaKarte, uKandidata } from "./ZamjenaKarte";
import { useOdabirKupnje } from "./KupnjaOdabir";

// Storno karte prodane na drugom prodajnom mjestu. Putnik dolazi s kartom koju
// ova blagajna nikad nije izdala, pa se karta traži na poslužitelju po oznaci.
// Smije li se stornirati odlučuje poslužitelj — dopuštene su samo poslovnice i
// pokretne blagajne — a blagajnik vidi odakle je karta prije nego potvrdi.
export default function ExternalTicketStorno() {
    const dispatch = useDispatch();
    const appData = useSelector(allAppData);
    const stornoPicker = useStornoPercentagePicker();

    const [kod, setKod] = useState("");
    const [nalaz, setNalaz] = useState(null);
    const [greska, setGreska] = useState("");
    const [zauzeto, setZauzeto] = useState(false);
    const [sredstvoUuid, setSredstvoUuid] = useState("");

    // Ovdje se ne radi povrat kroz POS terminal, pa kartica nije ponuđena — novac
    // se vraća gotovinom ili drugim nekartičnim sredstvom. Kartični povrat ide
    // iz popisa karata/računa na blagajni gdje je karta plaćena.
    const sredstva = (appData.basicData?.payment_methods || []).filter((p) => !jeKartica(p));

    const ocisti = () => {
        setNalaz(null);
        setGreska("");
    };

    const trazi = async () => {
        const oznaka = kod.trim();
        if (!oznaka || zauzeto) return;
        setZauzeto(true);
        ocisti();
        try {
            const res = await window.api.app.lookupExternalTicketIPC(oznaka);
            const podaci = res?.data || {};
            if (!podaci.ok) {
                setGreska(podaci.reason || "Karta nije pronađena.");
                return;
            }
            // Karta s ove blagajne se ne šalje natrag u popis — nudi se odmah,
            // samo se stornira drugim putem.
            setNalaz(podaci);
            // Povrat se nudi u sredstvu kojim je karta i plaćena, ako ga ova
            // blagajna ima u šifarniku. Blagajnik ga svejedno može promijeniti.
            const platioUuid = podaci.local
                ? podaci.ticket?.ticket_payment_method_uuid
                : podaci.ticket?.payment_method_uuid;
            const izvorno = sredstva.find((p) => (p.uuid || p.payment_method_uuid) === platioUuid);
            setSredstvoUuid(izvorno ? (izvorno.uuid || izvorno.payment_method_uuid) : "");
        } catch (error) {
            setGreska(error?.message || "Traženje nije uspjelo.");
        } finally {
            setZauzeto(false);
        }
    };

    const zamjena = useZamjenaKarte();
    const odabirKupnje = useOdabirKupnje();

    const zamijeni = async () => {
        if (!nalaz?.allowed || zauzeto) return;
        let kandidati;
        if (nalaz.local) {
            // Karta ove blagajne — karte kupnje iz lokalne baze.
            const kupnja = (await window.api.app.kupnjaZaZamjenuIPC({ ticket_uuid: nalaz.ticket?.ticket_uuid }))?.data;
            if (!kupnja?.ok) { setGreska(kupnja?.reason || "Karte kupnje nisu dohvaćene."); return; }
            kandidati = kupnja.karte.map((k) => uKandidata(k.ticket, k.display, { lokalna: true }));
        } else {
            // Karta s druge blagajne ili mobilne — ostale karte kupnje vratio je
            // poslužitelj uz traženje, svaka sa svojom ocjenom.
            kandidati = [
                uKandidata(nalaz.ticket, nalaz.display, { lokalna: false, server_allowed: true }),
                ...(nalaz.kupnja || []).map((k) => uKandidata(k.ticket, k.display, {
                    lokalna: false, server_allowed: k.server_allowed, reason: k.reason,
                })),
            ];
        }
        const uspjelo = await zamjena.pokreni({ kandidati, polaznaUuid: nalaz.ticket?.ticket_uuid });
        if (uspjelo) {
            setKod("");
            ocisti();
        }
    };

    const storniraj = async () => {
        if (!nalaz?.allowed || zauzeto) return;
        const sredstvo = sredstva.find((p) => (p.uuid || p.payment_method_uuid) === sredstvoUuid);
        if (!sredstvo) {
            setGreska("Odaberi sredstvo povrata.");
            return;
        }
        if (!stornoPicker.percentages.length) {
            setGreska("Nema definiranih postotaka storniranja — dodaj ih u portalu pa sinkroniziraj.");
            return;
        }
        const prikaz = nalaz.display || {};

        // Karte iz iste kupnje — djelatnik bira koje stornira, jedan storno
        // račun za sve. Vlastite iz lokalne baze, tuđe iz odgovora poslužitelja.
        let kandidati;
        if (nalaz.local) {
            const kupnja = (await window.api.app.kupnjaZaZamjenuIPC({ ticket_uuid: nalaz.ticket?.ticket_uuid }))?.data;
            kandidati = kupnja?.ok
                ? kupnja.karte.map((k) => uKandidata(k.ticket, k.display, { lokalna: true }))
                : [uKandidata(nalaz.ticket, nalaz.display, { lokalna: true })];
        } else {
            kandidati = [
                uKandidata(nalaz.ticket, nalaz.display, { lokalna: false, server_allowed: true }),
                ...(nalaz.kupnja || []).map((k) => uKandidata(k.ticket, k.display, {
                    lokalna: false, server_allowed: k.server_allowed, reason: k.reason,
                })),
            ];
        }
        let odabrane = kandidati.filter((k) => k.ticket_uuid === nalaz.ticket?.ticket_uuid);
        if (kandidati.length > 1) {
            const rez = await odabirKupnje.pitaj(kandidati, nalaz.ticket?.ticket_uuid, {
                naslov: "Storno — karte iz iste kupnje",
                napomena: "Označite karte koje se storniraju. Izdaje se jedan storno račun za sve.",
            });
            if (!rez) return;
            odabrane = rez;
        }
        if (!odabrane.length) return;
        const provjera = (await window.api.app.provjeriZamjenuIPC({ karte: odabrane, user: appData.logedUser }))?.data;
        const odbijene = (provjera?.ishodi || []).filter((i) => !i.allowed);
        if (odbijene.length) {
            setGreska("Storno nije moguć — " + odbijene.map((i) => {
                const k = odabrane.find((x) => x.ticket_uuid === i.ticket_uuid);
                return `${k?.ticket_code || ""}: ${i.reason || "nije dopušteno"}`;
            }).join(" · "));
            return;
        }

        const ukupno = odabrane.reduce((z, k) => z + (Number(k.cijena) || 0), 0);
        const oznake = odabrane.map((k) => k.ticket_code).filter(Boolean).join(", ");
        const odgovor = await stornoPicker.ask({
            label: `${odabrane.length === 1 ? "Karta" : "Karte"} ${oznake} (${nalaz.business_premise?.name || ""})`,
            amount: ukupno,
        });
        if (!odgovor?.status) return;

        const placanje = {
            uuid: sredstvo.uuid || sredstvo.payment_method_uuid,
            name: sredstvo.name || sredstvo.payment_method_name,
            payment_type_acr: sredstvo.payment_type_acr,
        };

        setZauzeto(true);
        await dispatch(setStateData({ path: "status", value: "loading" }));
        await dispatch(setStateData({
            path: "loadingText",
            value: nalaz.local ? "Storno karte..." : "Storno karte s drugog prodajnog mjesta...",
        }));
        try {
            // Vlastita karta ide istim putem kao storno iz popisa — ondje storno
            // ispravlja izvorni račun. Tuđa dobiva zaseban storno račun.
            // Tuđa karta: storno ide preko pronađene (ili prve odabrane, ako je
            // pronađena odznačena), ostale idu kao `dodatne` iste kupnje.
            const glavna = odabrane.find((k) => k.ticket_uuid === nalaz.ticket?.ticket_uuid) || odabrane[0];
            const res = nalaz.local
                ? await window.api.app.cancelTicketIPC({
                    ticket: nalaz.ticket,
                    tickets: odabrane.map((k) => k.raw || nalaz.ticket),
                    user: appData.logedUser,
                    payment: placanje,
                    paymentData: {},
                    stornoPct: odgovor.value,
                })
                : await window.api.app.cancelExternalTicketIPC({
                    ticket_code: glavna.ticket_code,
                    dodatne: odabrane.filter((k) => k.ticket_uuid !== glavna.ticket_uuid).map((k) => k.ticket_uuid),
                    user: appData.logedUser,
                    payment: placanje,
                    paymentData: {},
                    stornoPct: odgovor.value,
                });
            const podaci = res?.data || {};
            if (res?.ok === false || podaci.ok === false) {
                const poruka = res?.error?.message || podaci.error?.message || "Storno nije izvršen.";
                setGreska(poruka);
                await dispatch(setStateData({ path: "alertData", value: { message: poruka, severity: "error" } }));
                return;
            }
            await dispatch(setStateData({
                path: "alertData",
                value: {
                    message: nalaz.local
                        ? `${odabrane.length === 1 ? "Karta" : "Karte"} ${oznake} ${odabrane.length === 1 ? "je stornirana" : "su stornirane"}.`
                        : `Storno izvršen — vraćeno ${Number(podaci.refund_amount || 0).toFixed(2)} EUR za ${odabrane.length === 1 ? "kartu" : "karte"} ${podaci.ticket_code} (${podaci.source?.name || ""}).`,
                    severity: "success",
                },
            }));
            if (podaci.printed === false) {
                await dispatch(setStateData({ path: "alertData", value: {
                    message: "Pisač nije spojen — storno je napravljen, ali storno račun nije ispisan. Ispišite kopiju iz popisa računa.",
                    severity: "warning",
                } }));
            }
            // Popis karata ispod mora vidjeti novo stanje vlastite karte.
            if (nalaz.local) {
                const ticketsData = await window.api.app.getTicketsIPC();
                await dispatch(setStateData({ path: "workingData/tickets", value: ticketsData.data.tickets }));
            }
            setKod("");
            ocisti();
        } finally {
            setZauzeto(false);
            await dispatch(setStateData({ path: "status", value: "ready" }));
        }
    };

    const karta = nalaz?.display;

    return (
        <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
            <Stack direction="row" spacing={1.5} alignItems="center">
                <Typography sx={{ fontWeight: 700, whiteSpace: "nowrap" }}>
                    Storno karte po oznaci
                </Typography>
                <TextField
                    size="small"
                    label="Oznaka karte"
                    value={kod}
                    // Bez pretvaranja u velika slova: blagajne izdaju oznake
                    // malim slovima, mobilna velikima, a traži se točno kako
                    // piše na karti.
                    onChange={(e) => setKod(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") trazi(); }}
                    sx={{ width: 220 }}
                />
                <Button variant="contained" startIcon={<SearchIcon />} onClick={trazi} disabled={zauzeto || !kod.trim()}>
                    TRAŽI
                </Button>
            </Stack>

            {greska ? <Alert severity="warning" sx={{ mt: 1.5 }}>{greska}</Alert> : null}

            {karta ? (
                <Box sx={{ mt: 1.5 }}>
                    <Divider sx={{ mb: 1.5 }} />
                    <Stack direction="row" spacing={3} alignItems="center" flexWrap="wrap" useFlexGap>
                        <Typography sx={{ fontWeight: 800 }}>{karta.code}</Typography>
                        <Typography>{karta.type}</Typography>
                        <Typography>{karta.line}</Typography>
                        <Typography>
                            {karta.from} → {karta.to} · {karta.departure}
                        </Typography>
                        <Typography sx={{ fontWeight: 700 }}>{Number(karta.price || 0).toFixed(2)} EUR</Typography>
                        <Chip
                            size="small"
                            label={`${nalaz.business_premise?.name || "—"} · ${nalaz.business_premise?.type_name || ""}`}
                            color={nalaz.allowed ? "info" : "default"}
                        />
                        {karta.status ? <Chip size="small" label={String(karta.status).toUpperCase()} /> : null}
                    </Stack>

                    {/* Brod je otišao, ali rok još teče — blagajnik to mora
                        vidjeti prije nego uzme novac iz ladice. */}
                    {nalaz.warning ? (
                        <Alert severity="warning" sx={{ mt: 1.5, fontWeight: 700 }}>{nalaz.warning}</Alert>
                    ) : null}

                    {nalaz.allowed ? (
                        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mt: 1.5 }}>
                            <TextField
                                select
                                size="small"
                                label="Sredstvo povrata"
                                value={sredstvoUuid}
                                onChange={(e) => setSredstvoUuid(e.target.value)}
                                sx={{ width: 260 }}
                            >
                                {sredstva.map((p) => {
                                    const uuid = p.uuid || p.payment_method_uuid;
                                    return <MenuItem key={uuid} value={uuid}>{p.name || p.payment_method_name}</MenuItem>;
                                })}
                            </TextField>
                            <Button
                                variant="contained"
                                color="error"
                                startIcon={<CancelIcon />}
                                onClick={storniraj}
                                disabled={zauzeto || !sredstvoUuid}
                            >
                                STORNIRAJ
                            </Button>
                            {/* Zamjena (drugi polazak) — iste provjere kao storno su
                                već prošle pri traženju: prodajno mjesto (blagajna
                                ili mobilna), rok i ukrcaj. */}
                            <Button
                                variant="contained"
                                color="warning"
                                startIcon={<SwapHorizIcon />}
                                onClick={zamijeni}
                                disabled={zauzeto}
                            >
                                ZAMJENA
                            </Button>
                            {/* Kod tuđe karte novac izlazi iz ove blagajne iako
                                prihod nikad nije bio u njoj — zato se takav storno
                                posebno iskazuje na zaključku smjene. */}
                            <Typography variant="body2" color="text.secondary">
                                {nalaz.local
                                    ? "Storno vlastite prodaje — ispravlja izvorni račun."
                                    : "Ide na zaključak kao storno s drugog prodajnog mjesta."}
                            </Typography>
                        </Stack>
                    ) : (
                        <Alert severity="error" sx={{ mt: 1.5 }}>{nalaz.reason || "Karta se ne može stornirati na blagajni."}</Alert>
                    )}
                </Box>
            ) : null}

            {stornoPicker.dialog}
            {zamjena.dialog}
            {odabirKupnje.dialog}
        </Paper>
    );
}
