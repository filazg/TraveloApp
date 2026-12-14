import { Fragment, useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import axios from "axios";
import XLSX from "xlsx-js-style";
import {
    Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Paper, Stack,
    Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import FileDownloadIcon from "@mui/icons-material/FileDownload";
import { DataGrid } from "@mui/x-data-grid";
import { resolveBackendUrl } from "../../../../helpers/backendUrl";
import { setAuthData } from "../../../auth/authSlice";
import { boatSliceData, getBoatThunk } from "../../../boat/boatSlice";
import PageTitle from "../../../../helpers/PageTitle";
import VisinaTablice from "../../../../helpers/VisinaTablice";
import { buildIzvjestajPlovidbiWorkbook, izvjestajPlovidbiFileName } from "./izvjestajPlovidbiExcel";

// Izvještaj plovidbi — red po polasku (i bez putnika) u odabranom razdoblju.
// Klik na polazak otvara analitiku kao u Kapetan modulu: po luci, kategoriji i
// vrsti karte. Excel izvoz obuhvaća cijelo razdoblje.

const api = axios.create({
    baseURL: resolveBackendUrl("/app"),
    timeout: 180000,
    withCredentials: true,
    headers: { "Content-Type": "application/json" },
});

const podaci = (resp) => resp?.data?.data ?? resp?.data ?? {};
const poruka = (err) => err?.response?.data?.data?.message || err?.response?.data?.message || err?.message || "Greška";
const danas = () => new Date().toISOString().slice(0, 10);
const hr = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
    return m ? `${m[3]}.${m[2]}.${m[1]}.` : "";
};

const BROJ_STUPCI = [
    { key: "ocekivano", label: "Očekivano", boja: "success.main", samoNeZadnja: true },
    { key: "validirano", label: "Validirano", boja: "primary.main", samoNeZadnja: true },
    { key: "s_drugih", label: "S drugih polazaka", boja: "warning.main", samoNeZadnja: true },
    { key: "drugdje", label: "Validirano na drugom polasku", boja: "warning.main", samoNeZadnja: true },
    { key: "iskrcava", label: "Iskrcava se", boja: "error.main", samoNePrva: true },
    { key: "na_brodu", label: "Na brodu", samoNeZadnja: true },
    { key: "kapacitet", label: "Kapacitet", samoNeZadnja: true },
];

// Analitika jednog polaska — po luci, kategoriji i vrsti karte (kao Kapetan).
function AnalitikaPolaska({ polazak }) {
    if (!polazak?.ima_karata || !(polazak.luke || []).length) {
        return <Typography color="text.secondary">Na ovom polasku nema karata ni validacija.</Typography>;
    }
    return (
        <Stack spacing={2}>
            {polazak.luke.map((l) => {
                const stupci = BROJ_STUPCI.filter((c) => !(c.samoNeZadnja && l.zadnja) && !(c.samoNePrva && l.prva));
                return (
                    <Paper key={l.harbor_id} variant="outlined" sx={{ p: 1.5, borderLeft: 4, borderLeftColor: l.prva ? "success.main" : l.zadnja ? "primary.main" : "grey.400" }}>
                        <Typography fontWeight={800} sx={{ mb: 1 }}>
                            {l.rb}. {l.naziv} {l.prva ? "· polazište" : l.zadnja ? "· odredište" : ""}
                        </Typography>
                        {!(l.kategorije || []).length ? (
                            <Typography fontSize={13} color="text.secondary">Nema karata u ovoj luci.</Typography>
                        ) : (
                            <Table size="small" sx={{ "& td, & th": { whiteSpace: "nowrap", py: 0.5 } }}>
                                <TableHead>
                                    <TableRow>
                                        <TableCell sx={{ fontWeight: 700 }}>Kategorija / vrsta karte</TableCell>
                                        {stupci.map((c) => <TableCell key={c.key} align="right" sx={{ fontWeight: 700, color: c.boja }}>{c.label}</TableCell>)}
                                    </TableRow>
                                </TableHead>
                                <TableBody>
                                    {l.kategorije.map((k) => (
                                        <Fragment key={k.kod}>
                                            <TableRow sx={{ bgcolor: "action.hover" }}>
                                                <TableCell sx={{ fontWeight: 700 }}>{k.naziv}</TableCell>
                                                {stupci.map((c) => (
                                                    <TableCell key={c.key} align="right" sx={{ fontWeight: 700 }}>
                                                        {k[c.key] ?? "—"}
                                                    </TableCell>
                                                ))}
                                            </TableRow>
                                            {(k.vrste || []).map((v) => (
                                                <TableRow key={`${k.kod}-${v.naziv}`}>
                                                    <TableCell sx={{ pl: 4, color: "text.secondary" }}>{v.naziv}</TableCell>
                                                    {stupci.map((c) => (
                                                        <TableCell key={c.key} align="right" sx={{ color: v[c.key] ? "text.primary" : "text.disabled" }}>
                                                            {c.key === "kapacitet" ? "" : (v[c.key] || 0)}
                                                        </TableCell>
                                                    ))}
                                                </TableRow>
                                            ))}
                                        </Fragment>
                                    ))}
                                </TableBody>
                            </Table>
                        )}
                    </Paper>
                );
            })}
        </Stack>
    );
}

export default function SailingReportPage() {
    const dispatch = useDispatch();
    const boatData = useSelector(boatSliceData);
    const brodovi = boatData.boatData.boats || [];

    const [od, setOd] = useState(danas());
    const [doD, setDoD] = useState(danas());
    const [brod, setBrod] = useState("");
    const [polasci, setPolasci] = useState([]);
    const [ucitano, setUcitano] = useState(null); // { od, doD, brod } zadnjeg izvještaja
    const [odabran, setOdabran] = useState(null);
    const [greska, setGreska] = useState("");

    useEffect(() => {
        // Kartica u Financijama pri kliku pali "Povezivanje na poslužitelj";
        // gasi ga stranica kad se otvori.
        dispatch(setAuthData({ path: "loading", value: false }));
        dispatch(getBoatThunk({ path: "boats" }));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const trazi = async () => {
        setGreska("");
        await dispatch(setAuthData({ path: "loading", value: true }));
        await dispatch(setAuthData({ path: "loadingMessage", value: "Izračun izvještaja plovidbi" }));
        try {
            const r = await api.get("/portal/transactions/sailing_report", {
                params: { date_from: od, date_to: doD, boat_uuid: brod || undefined },
            });
            setPolasci(podaci(r).polasci || []);
            setUcitano({ od, doD, brod });
        } catch (e) {
            setGreska(poruka(e));
            setPolasci([]);
            setUcitano(null);
        }
        await dispatch(setAuthData({ path: "loading", value: false }));
    };

    const izvoz = () => {
        if (!ucitano) return;
        const knjiga = buildIzvjestajPlovidbiWorkbook(polasci, {
            od: ucitano.od,
            doD: ucitano.doD,
            brodNaziv: brodovi.find((b) => b.uuid === ucitano.brod)?.name || "",
        });
        XLSX.writeFile(knjiga, izvjestajPlovidbiFileName(ucitano.od, ucitano.doD));
    };

    const redci = useMemo(() => polasci.map((p) => ({ ...p, id: p.uuid, ...p.ukupno })), [polasci]);
    const zbroj = useMemo(() => {
        const z = { ocekivano: 0, validirano: 0, iskrcava: 0, sKartama: 0 };
        for (const p of polasci) {
            z.ocekivano += p.ukupno?.ocekivano || 0;
            z.validirano += p.ukupno?.validirano || 0;
            z.iskrcava += p.ukupno?.iskrcava || 0;
            if (p.ima_karata) z.sKartama += 1;
        }
        return z;
    }, [polasci]);

    // Pregled po polasku: Iskrcava se je ovdje samo ukupna brojka bez smisla na
    // razini polaska — vidi se u analitici (klik) i Excelu.
    // Stupci se dijele cijelom širinom (flex).
    const columns = useMemo(() => [
        { field: "datum", headerName: "Datum", flex: 0.7, minWidth: 100, valueFormatter: (v) => hr(v) },
        { field: "polazak", headerName: "Polazak", flex: 0.5, minWidth: 80 },
        { field: "linija", headerName: "Linija", flex: 2, minWidth: 220 },
        { field: "relacija", headerName: "Relacija", flex: 1.3, minWidth: 160 },
        { field: "brod", headerName: "Brod", flex: 1, minWidth: 130 },
        ...BROJ_STUPCI.filter((c) => ["ocekivano", "validirano", "s_drugih", "drugdje"].includes(c.key))
            .map((c) => ({
                field: c.key,
                headerName: c.key === "s_drugih" ? "Validirano s drugog polaska" : c.label,
                type: "number",
                flex: ["s_drugih", "drugdje"].includes(c.key) ? 1.3 : 0.8,
                minWidth: ["s_drugih", "drugdje"].includes(c.key) ? 190 : 100,
            })),
    ], []);

    return (
        <Box sx={{ mt: 2, px: 2, width: "100%", boxSizing: "border-box", overflowX: "auto" }}>
            <PageTitle>Izvještaj plovidbi</PageTitle>

            <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
                <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap" useFlexGap>
                    <TextField type="date" label="Od" InputLabelProps={{ shrink: true }} value={od}
                        onChange={(e) => { setOd(e.target.value); if (e.target.value > doD) setDoD(e.target.value); }} sx={{ width: 170 }} />
                    <TextField type="date" label="Do" InputLabelProps={{ shrink: true }} value={doD}
                        onChange={(e) => setDoD(e.target.value)} sx={{ width: 170 }} />
                    <Button variant="outlined" onClick={() => { setOd(danas()); setDoD(danas()); }}>Danas</Button>
                    <TextField select label="Brod" value={brod} onChange={(e) => setBrod(e.target.value)} sx={{ width: 220 }}>
                        <MenuItem value="">Svi brodovi</MenuItem>
                        {brodovi.map((b) => <MenuItem key={b.uuid} value={b.uuid}>{b.name}</MenuItem>)}
                    </TextField>
                    <Button variant="contained" startIcon={<SearchIcon />} onClick={trazi} disabled={!od || !doD || doD < od}>
                        Prikaži
                    </Button>
                    <Button variant="outlined" startIcon={<FileDownloadIcon />} onClick={izvoz} disabled={!ucitano || !polasci.length}>
                        Excel
                    </Button>
                    <Typography variant="caption" color="text.secondary">Najviše 31 dan.</Typography>
                </Stack>
            </Paper>

            {greska ? <Alert severity="error" sx={{ mb: 2 }}>{greska}</Alert> : null}

            {ucitano ? (
                <Stack direction="row" spacing={3} sx={{ mb: 1 }}>
                    <Typography variant="body2">Polazaka: <b>{polasci.length}</b> (s kartama {zbroj.sKartama})</Typography>
                    <Typography variant="body2">Očekivano (ukrcaj): <b>{zbroj.ocekivano}</b></Typography>
                    <Typography variant="body2">Validirano: <b>{zbroj.validirano}</b></Typography>
                    <Typography variant="body2" color="text.secondary">Klik na polazak — analitika po luci i vrsti karte.</Typography>
                </Stack>
            ) : null}

            <VisinaTablice sx={{ width: "100%" }}>
                <DataGrid
                    rows={redci}
                    columns={columns}
                    density="compact"
                    onRowClick={(p) => setOdabran(p.row)}
                    disableRowSelectionOnClick
                    hideFooterSelectedRowCount
                    getRowClassName={(p) => (p.row.ima_karata ? "" : "bez-karata")}
                    sx={{ "& .bez-karata": { color: "text.disabled" }, "& .MuiDataGrid-row": { cursor: "pointer" } }}
                    localeText={{ noRowsLabel: ucitano ? "Nema polazaka u odabranom razdoblju" : "Odaberite razdoblje i kliknite Prikaži" }}
                />
            </VisinaTablice>

            <Dialog open={!!odabran} onClose={() => setOdabran(null)} maxWidth="lg" fullWidth>
                {odabran ? (
                    <>
                        <DialogTitle>
                            {hr(odabran.datum)} {odabran.polazak} · {odabran.linija}
                            <Typography color="text.secondary" fontSize={13}>
                                {odabran.relacija} · {odabran.brod || "brod nije upisan"}
                            </Typography>
                        </DialogTitle>
                        <DialogContent dividers>
                            <AnalitikaPolaska polazak={odabran} />
                        </DialogContent>
                        <DialogActions>
                            <Button onClick={() => setOdabran(null)}>Zatvori</Button>
                        </DialogActions>
                    </>
                ) : null}
            </Dialog>
        </Box>
    );
}
