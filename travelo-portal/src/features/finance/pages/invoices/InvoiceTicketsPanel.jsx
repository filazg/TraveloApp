import { useCallback, useEffect, useMemo, useState } from "react";
import {
    Accordion,
    AccordionDetails,
    AccordionSummary,
    Alert,
    Button,
    Checkbox,
    CircularProgress,
    Stack,
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableRow,
    Typography,
} from "@mui/material";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import CancelIcon from "@mui/icons-material/Cancel";
import { dohvatiKarteRacuna } from "../../financeSlice";
import { smijeStorno, statusOznaka } from "../tickets/ticketStatus";
import CancelTicketsModal from "../tickets/CancelTicketsModal";
import StornoResultDialog from "../tickets/StornoResultDialog";

const fmtEUR = (n) => `${Number(n || 0).toFixed(2)} €`;

// Karte na računu (pregled računa): sve karte s računa, s mogućnošću storna
// svih ili samo odabranih. Storno ide kroz isti prozor kao u Pregledu karata
// (uređaj, sredstvo, postotak, povrat). Odabrati se mogu samo karte koje se
// još smiju stornirati.
export default function InvoiceTicketsPanel({ invoiceUuid, onStornirano }) {
    const [karte, setKarte] = useState([]);
    const [ucitavanje, setUcitavanje] = useState(false);
    const [greska, setGreska] = useState("");
    const [odabrane, setOdabrane] = useState([]);
    const [zaStorno, setZaStorno] = useState(null);
    const [rezultat, setRezultat] = useState(null);

    const ucitaj = useCallback(async () => {
        if (!invoiceUuid) return;
        setUcitavanje(true);
        setGreska("");
        try {
            const list = await dohvatiKarteRacuna(invoiceUuid);
            setKarte([...list].sort((a, b) =>
                String(a.departure_planed || "").localeCompare(String(b.departure_planed || ""))
                || String(a.ticket_code || "").localeCompare(String(b.ticket_code || ""))));
        } catch (e) {
            setGreska(e?.response?.data?.data?.message || e?.message || "Dohvat karata nije uspio.");
            setKarte([]);
        } finally {
            setUcitavanje(false);
        }
    }, [invoiceUuid]);

    useEffect(() => {
        setOdabrane([]);
        ucitaj();
    }, [ucitaj]);

    const stornoMoguce = useMemo(() => karte.filter(smijeStorno), [karte]);
    const odabraneKarte = karte.filter((k) => odabrane.includes(k.ticket_uuid));
    const sveOdabrane = stornoMoguce.length > 0 && odabrane.length === stornoMoguce.length;

    const prebaci = (uuid) => setOdabrane((prev) => (prev.includes(uuid) ? prev.filter((x) => x !== uuid) : [...prev, uuid]));
    const prebaciSve = () => setOdabrane(sveOdabrane ? [] : stornoMoguce.map((k) => k.ticket_uuid));

    const ukupno = karte.reduce((s, k) => s + Number(k.single_price || 0), 0);

    return (
        <>
            <Accordion defaultExpanded disableGutters elevation={0} sx={{ borderBottom: "1px solid", borderColor: "divider" }}>
                <AccordionSummary expandIcon={<ExpandMoreIcon />} sx={{ px: 3 }}>
                    <Typography fontWeight={700}>
                        Karte na računu{karte.length ? ` (${karte.length})` : ""}
                    </Typography>
                </AccordionSummary>
                <AccordionDetails sx={{ px: 3, pt: 0 }}>
                    {greska && <Alert severity="error">{greska}</Alert>}
                    {ucitavanje && <Stack alignItems="center" sx={{ py: 2 }}><CircularProgress size={24} /></Stack>}
                    {!ucitavanje && !greska && !karte.length && (
                        <Typography variant="body2" color="text.secondary">Na ovom računu nema karata.</Typography>
                    )}
                    {!ucitavanje && karte.length > 0 && (
                        <>
                            <Table size="small">
                                <TableHead>
                                    <TableRow>
                                        <TableCell padding="checkbox">
                                            <Checkbox
                                                size="small"
                                                checked={sveOdabrane}
                                                indeterminate={odabrane.length > 0 && !sveOdabrane}
                                                disabled={!stornoMoguce.length}
                                                onChange={prebaciSve}
                                            />
                                        </TableCell>
                                        <TableCell>Šifra</TableCell>
                                        <TableCell>Polazak</TableCell>
                                        <TableCell>Relacija</TableCell>
                                        <TableCell>Vrsta</TableCell>
                                        <TableCell align="right">Cijena</TableCell>
                                        <TableCell align="center">Status</TableCell>
                                    </TableRow>
                                </TableHead>
                                <TableBody>
                                    {karte.map((k) => {
                                        const moze = smijeStorno(k);
                                        return (
                                            <TableRow
                                                key={k.ticket_uuid || k.id}
                                                hover={moze}
                                                onClick={() => moze && prebaci(k.ticket_uuid)}
                                                sx={{ cursor: moze ? "pointer" : "default" }}
                                            >
                                                <TableCell padding="checkbox">
                                                    <Checkbox size="small" checked={odabrane.includes(k.ticket_uuid)} disabled={!moze} />
                                                </TableCell>
                                                <TableCell>{k.ticket_code}</TableCell>
                                                <TableCell>{k.departure_planed}</TableCell>
                                                <TableCell>{k.departure_harbor_name} → {k.arrival_harbor_name}</TableCell>
                                                <TableCell>{k.ticket_type_name}</TableCell>
                                                <TableCell align="right">{fmtEUR(k.single_price)}</TableCell>
                                                <TableCell align="center" sx={{ minWidth: 110 }}>{statusOznaka(k)}</TableCell>
                                            </TableRow>
                                        );
                                    })}
                                    <TableRow>
                                        <TableCell />
                                        <TableCell colSpan={4} sx={{ fontWeight: 700 }}>Ukupno</TableCell>
                                        <TableCell align="right" sx={{ fontWeight: 700 }}>{fmtEUR(ukupno)}</TableCell>
                                        <TableCell />
                                    </TableRow>
                                </TableBody>
                            </Table>
                            <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mt: 1.5 }} flexWrap="wrap" useFlexGap>
                                <Button
                                    variant="contained"
                                    color="error"
                                    startIcon={<CancelIcon />}
                                    disabled={!odabraneKarte.length}
                                    onClick={() => setZaStorno(odabraneKarte)}
                                >
                                    Storniraj odabrane ({odabraneKarte.length})
                                </Button>
                                <Button
                                    variant="outlined"
                                    color="error"
                                    disabled={!stornoMoguce.length}
                                    onClick={() => setZaStorno(stornoMoguce)}
                                >
                                    Storniraj sve ({stornoMoguce.length})
                                </Button>
                                {stornoMoguce.length < karte.length && (
                                    <Typography variant="body2" color="text.secondary">
                                        {stornoMoguce.length
                                            ? `${karte.length - stornoMoguce.length} od ${karte.length} karata se ne može stornirati (validirane ili već stornirane).`
                                            : "Nijedna karta se više ne može stornirati (validirane ili već stornirane)."}
                                    </Typography>
                                )}
                            </Stack>
                        </>
                    )}
                </AccordionDetails>
            </Accordion>

            <CancelTicketsModal
                open={!!zaStorno}
                tickets={zaStorno || []}
                onClose={() => setZaStorno(null)}
                onCanceled={(payload) => {
                    const stornirane = zaStorno || [];
                    setRezultat({
                        invoice: payload,
                        passenger_email: stornirane[0]?.passanger_email || "",
                        tickets_count: payload?.canceled_ticket_uuids?.length || stornirane.length,
                    });
                    setOdabrane([]);
                    ucitaj();
                    if (onStornirano) onStornirano(payload);
                }}
            />
            <StornoResultDialog result={rezultat} onClose={() => setRezultat(null)} />
        </>
    );
}
