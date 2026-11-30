import { useEffect, useState } from "react";
import {
    Alert,
    Box,
    Button,
    CircularProgress,
    Divider,
    Drawer,
    IconButton,
    Stack,
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableRow,
    Typography,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import CancelIcon from "@mui/icons-material/Cancel";
import ConfirmationNumberIcon from "@mui/icons-material/ConfirmationNumber";
import { dohvatiKarteNarudzbe, jednaKartaPdfUrl, ticketsPdfUrl } from "../../financeSlice";

// Detalji karte (klik na redak u Pregledu karata) i ispod karte kupljene
// zajedno s njom — isti order_uuid: povratna karta, ostali putnici, dodatne
// karte. Vezane karte se dohvaćaju posebno jer ne moraju biti u rezultatu
// pretrage (drugi dan, druga linija). Klik na vezanu kartu prebaci detalje
// na nju.
export default function TicketDetailsDrawer({ ticket, onClose, onSelect, renderStatus, kanal, fmtEUR, fmtIzdano, smijeStorno, onStorno }) {
    const [vezane, setVezane] = useState([]);
    const [ucitavanje, setUcitavanje] = useState(false);
    const [greska, setGreska] = useState("");

    const orderUuid = ticket?.order_uuid || null;

    useEffect(() => {
        let prekinuto = false;
        setVezane([]);
        setGreska("");
        if (!orderUuid) return undefined;
        setUcitavanje(true);
        dohvatiKarteNarudzbe(orderUuid)
            .then((list) => {
                if (prekinuto) return;
                // Redom polaska, pa šifrom — odlazna karta prije povratne.
                const poredane = [...list].sort((a, b) =>
                    String(a.departure_planed || "").localeCompare(String(b.departure_planed || ""))
                    || String(a.ticket_code || "").localeCompare(String(b.ticket_code || "")));
                setVezane(poredane);
            })
            .catch((e) => { if (!prekinuto) setGreska(e?.message || "Dohvat vezanih karata nije uspio."); })
            .finally(() => { if (!prekinuto) setUcitavanje(false); });
        return () => { prekinuto = true; };
    }, [orderUuid]);

    const t = ticket || {};
    const polja = [
        ["Šifra", t.ticket_code],
        ["Status", renderStatus(t)],
        ["Izdano", fmtIzdano(t.issued_at)],
        ["Polazak", t.departure_planed],
        ["Linija", t.line_code],
        ["Relacija", [t.departure_harbor_name, t.arrival_harbor_name].filter(Boolean).join(" → ")],
        ["Vrsta karte", t.ticket_type_name],
        ["Cijena", fmtEUR(t.single_price)],
        ["Kanal", kanal(t)],
        ["Naplatni uređaj", t.billing_device_mark],
        ["Plaćanje", t.payment_method_name],
        ["Račun", t.invoice_no],
        ["Putnik", t.passanger_name],
        ["Email", t.passanger_email],
        ["Order UUID", t.order_uuid],
        ["Ticket UUID", t.ticket_uuid],
    ];

    const ukupno = vezane.reduce((s, v) => s + Number(v.single_price || 0), 0);
    // Zajednički storno: samo karte koje se još smiju stornirati — validirane
    // su iskorištene, stornirane već razriješene.
    const zaStorno = vezane.filter(smijeStorno);
    const preskocene = vezane.length - zaStorno.length;

    return (
        <Drawer anchor="right" open={!!ticket} onClose={onClose} PaperProps={{ sx: { width: { xs: "100vw", md: 760 } } }}>
            {ticket && (
                <Box sx={{ p: 3 }}>
                    <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}>
                        <Typography variant="h5" fontWeight={700}>Karta {t.ticket_code || ""}</Typography>
                        <IconButton onClick={onClose}><CloseIcon /></IconButton>
                    </Stack>

                    <Box sx={{ display: "grid", gridTemplateColumns: "160px 1fr", rowGap: 0.75, columnGap: 2 }}>
                        {polja.map(([naziv, vrijednost]) => (
                            <Box key={naziv} sx={{ display: "contents" }}>
                                <Typography variant="body2" color="text.secondary">{naziv}</Typography>
                                <Box sx={{ typography: "body2", wordBreak: "break-all" }}>
                                    {vrijednost === null || vrijednost === undefined || vrijednost === "" ? "—" : vrijednost}
                                </Box>
                            </Box>
                        ))}
                    </Box>

                    <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
                        <Button
                            variant="outlined"
                            startIcon={<ConfirmationNumberIcon />}
                            disabled={!t.order_uuid || !t.ticket_uuid}
                            onClick={() => window.open(jednaKartaPdfUrl(t.order_uuid, t.ticket_uuid), "_blank")}
                        >
                            Prikaži kartu
                        </Button>
                        <Button
                            variant="outlined"
                            disabled={!t.order_uuid || vezane.length < 2}
                            onClick={() => window.open(ticketsPdfUrl(t.order_uuid), "_blank")}
                        >
                            Prikaži sve karte kupnje
                        </Button>
                    </Stack>

                    <Divider sx={{ my: 3 }} />

                    <Typography variant="h6" fontWeight={700} sx={{ mb: 1 }}>
                        Karte kupljene zajedno{vezane.length ? ` (${vezane.length})` : ""}
                    </Typography>
                    {!orderUuid && <Alert severity="info">Karta nema oznaku narudžbe, pa se vezane karte ne mogu pronaći.</Alert>}
                    {greska && <Alert severity="error">{greska}</Alert>}
                    {ucitavanje && <Stack alignItems="center" sx={{ py: 3 }}><CircularProgress size={28} /></Stack>}
                    {!ucitavanje && orderUuid && !greska && vezane.length <= 1 && (
                        <Typography variant="body2" color="text.secondary">Ova karta je kupljena sama.</Typography>
                    )}
                    {!ucitavanje && vezane.length > 1 && (
                        <Table size="small">
                            <TableHead>
                                <TableRow>
                                    <TableCell>Šifra</TableCell>
                                    <TableCell>Polazak</TableCell>
                                    <TableCell>Relacija</TableCell>
                                    <TableCell>Vrsta</TableCell>
                                    <TableCell>Putnik</TableCell>
                                    <TableCell align="right">Cijena</TableCell>
                                    <TableCell align="center">Status</TableCell>
                                </TableRow>
                            </TableHead>
                            <TableBody>
                                {vezane.map((v) => {
                                    const ova = v.ticket_uuid === t.ticket_uuid;
                                    return (
                                        <TableRow
                                            key={v.ticket_uuid || v.id}
                                            hover
                                            selected={ova}
                                            onClick={() => !ova && onSelect(v)}
                                            sx={{ cursor: ova ? "default" : "pointer" }}
                                        >
                                            <TableCell sx={{ fontWeight: ova ? 700 : 400 }}>{v.ticket_code}</TableCell>
                                            <TableCell>{v.departure_planed}</TableCell>
                                            <TableCell>{v.departure_harbor_name} → {v.arrival_harbor_name}</TableCell>
                                            <TableCell>{v.ticket_type_name}</TableCell>
                                            <TableCell>{v.passanger_name || "—"}</TableCell>
                                            <TableCell align="right">{fmtEUR(v.single_price)}</TableCell>
                                            <TableCell align="center" sx={{ minWidth: 110 }}>{renderStatus(v)}</TableCell>
                                        </TableRow>
                                    );
                                })}
                                <TableRow>
                                    <TableCell colSpan={5} sx={{ fontWeight: 700 }}>Ukupno</TableCell>
                                    <TableCell align="right" sx={{ fontWeight: 700 }}>{fmtEUR(ukupno)}</TableCell>
                                    <TableCell />
                                </TableRow>
                            </TableBody>
                        </Table>
                    )}
                    {!ucitavanje && vezane.length > 1 && (
                        <Stack direction="row" alignItems="center" spacing={2} sx={{ mt: 2 }}>
                            <Button
                                variant="contained"
                                color="error"
                                startIcon={<CancelIcon />}
                                disabled={!zaStorno.length}
                                onClick={() => onStorno(zaStorno)}
                            >
                                Storniraj sve karte kupnje ({zaStorno.length})
                            </Button>
                            {preskocene > 0 && (
                                <Typography variant="body2" color="text.secondary">
                                    {zaStorno.length
                                        ? `${preskocene} ${preskocene === 1 ? "karta se preskače" : "karte se preskaču"} (validirane ili već stornirane).`
                                        : "Nijedna karta se više ne može stornirati (validirane ili već stornirane)."}
                                </Typography>
                            )}
                        </Stack>
                    )}
                </Box>
            )}
        </Drawer>
    );
}
