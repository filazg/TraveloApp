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
import { dohvatiKarteNarudzbe, dohvatiRacun, invoicePdfUrl, jednaKartaPdfUrl, ticketsPdfUrl } from "../../financeSlice";

const prazno = (v) => v === null || v === undefined || v === "";

// Polja u dva stupca: naziv lijevo, vrijednost desno.
function Polja({ redovi }) {
    return (
        <Box sx={{ display: "grid", gridTemplateColumns: "160px 1fr", rowGap: 0.75, columnGap: 2 }}>
            {redovi.map(([naziv, vrijednost]) => (
                <Box key={naziv} sx={{ display: "contents" }}>
                    <Typography variant="body2" color="text.secondary">{naziv}</Typography>
                    <Box sx={{ typography: "body2", wordBreak: "break-all" }}>{prazno(vrijednost) ? "—" : vrijednost}</Box>
                </Box>
            ))}
        </Box>
    );
}

// Stanje fiskalizacije: F1 (JIR) ili F2 (YesCor), inače nije potrebna.
const fiskalizacija = (r) => {
    if (r.invoice_JIR) return `JIR ${r.invoice_JIR}`;
    if (r.yescor_fiscalization_status || r.yescor_status) {
        return `F2 · ${r.yescor_fiscalization_status || r.yescor_status}${r.yescor_error_message ? ` — ${r.yescor_error_message}` : ""}`;
    }
    return r.fiskal_required ? "čeka fiskalizaciju" : "nije potrebna";
};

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
    // Web karte račun nemaju na sebi — pretraga ga nađe po narudžbi.
    const invoiceUuid = ticket?.linked_invoice_uuid || ticket?.invoice_uuid || null;

    // Račun karte: iz njega se vidi tko je, gdje i čime naplatio te je li
    // fiskaliziran ili već storniran.
    const [racun, setRacun] = useState(null);
    const [racunUcitavanje, setRacunUcitavanje] = useState(false);
    const [racunGreska, setRacunGreska] = useState("");
    useEffect(() => {
        let prekinuto = false;
        setRacun(null);
        setRacunGreska("");
        if (!invoiceUuid) return undefined;
        setRacunUcitavanje(true);
        dohvatiRacun(invoiceUuid)
            .then((r) => { if (!prekinuto) setRacun(r); })
            .catch((e) => { if (!prekinuto) setRacunGreska(e?.message || "Dohvat računa nije uspio."); })
            .finally(() => { if (!prekinuto) setRacunUcitavanje(false); });
        return () => { prekinuto = true; };
    }, [invoiceUuid]);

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
        ["Prodao", t.sold_by_username],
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

                    <Polja redovi={polja} />

                    <Stack direction="row" spacing={1} sx={{ mt: 2 }} flexWrap="wrap" useFlexGap>
                        <Button
                            variant="contained"
                            color="error"
                            startIcon={<CancelIcon />}
                            disabled={!smijeStorno(t)}
                            onClick={() => onStorno([t])}
                        >
                            Storniraj kartu
                        </Button>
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

                    <Typography variant="h6" fontWeight={700} sx={{ mb: 1 }}>Račun</Typography>
                    {!invoiceUuid && (
                        <Alert severity="info">
                            {t.partner_uuid
                                ? "Partnerska karta — račun se izdaje zbirno partneru."
                                : `Karta nema vezu na račun${t.invoice_no ? ` (broj računa ${t.invoice_no})` : ""}.`}
                        </Alert>
                    )}
                    {racunGreska && <Alert severity="error">{racunGreska}</Alert>}
                    {racunUcitavanje && <Stack alignItems="center" sx={{ py: 2 }}><CircularProgress size={24} /></Stack>}
                    {racun && (
                        <>
                            <Polja redovi={[
                                ["Broj računa", racun.invoice_code || racun.invoice_no],
                                ["Datum", fmtIzdano(racun.invoice_date)],
                                ["Status", racun.invoice_canceled
                                    ? "storniran"
                                    : (String(racun.invoice_status || "").toLowerCase() === "issued" ? "izdan" : racun.invoice_status)],
                                ["Prodajno mjesto", [racun.invoice_business_premise_name, racun.invoice_business_premise_fiscal_mark].filter(Boolean).join(" · ")],
                                ["Naplatni uređaj", racun.invoice_billing_device_fiscal_mark],
                                ["Operater", racun.invoice_operator_name || racun.operater_name],
                                ["Sredstvo plaćanja", racun.invoice_payment_method_name],
                                ["Plaćeno", racun.invoice_paid
                                    ? `da${racun.invoice_paid_date && !racun.invoice_paid_at_issue ? ` · ${fmtIzdano(racun.invoice_paid_date)}` : ""}`
                                    : "ne (čeka uplatu)"],
                                ["Iznos", fmtEUR(racun.invoice_amount)],
                                ["Osnovica / PDV", `${fmtEUR(racun.invoice_vat_base)} / ${fmtEUR(racun.invoice_vat)}`],
                                ["Lučka pristojba", fmtEUR(racun.invoice_harbor_tax)],
                                ["Fiskalizacija", fiskalizacija(racun)],
                                ["Kupac", [racun.buyer_company_name || racun.buyer_name, racun.buyer_oib && `OIB ${racun.buyer_oib}`].filter(Boolean).join(" · ")],
                            ]} />
                            <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
                                <Button variant="outlined" onClick={() => window.open(invoicePdfUrl(racun.invoice_uuid), "_blank")}>
                                    Prikaži račun
                                </Button>
                            </Stack>
                        </>
                    )}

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
