import { useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import axios from "axios";
import { Alert, Box, Button, MenuItem, Paper, Stack, TextField, Typography } from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import { DataGrid } from "@mui/x-data-grid";
import { resolveBackendUrl } from "../../../../helpers/backendUrl";
import { setAuthData } from "../../../auth/authSlice";
import { boatSliceData, getBoatThunk } from "../../../boat/boatSlice";
import PageTitle from "../../../../helpers/PageTitle";
import VisinaTablice from "../../../../helpers/VisinaTablice";

// Izvještaj plovidbi — iste brojke kao kartice i Excel Kapetan modula, ali za
// razdoblje i brod: redak po plovidbi × luci × kategoriji × vrsti karte.
// Stupac koji u luci nema smisla (npr. Očekivano u zadnjoj luci) je prazan,
// kao i u Kapetan modulu.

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

// Brojčani stupac: prazan kad u toj luci nema smisla (kao u Kapetan modulu).
const broj = (field, headerName, { samoAkoNijeZadnja = false, samoAkoNijePrva = false, width = 110 } = {}) => ({
    field,
    headerName,
    type: "number",
    width,
    valueGetter: (_v, r) => {
        if (samoAkoNijeZadnja && r.zadnja_luka) return null;
        if (samoAkoNijePrva && r.prva_luka) return null;
        return r[field];
    },
});

export default function SailingReportPage() {
    const dispatch = useDispatch();
    const boatData = useSelector(boatSliceData);
    const brodovi = boatData.boatData.boats || [];

    const [od, setOd] = useState(danas());
    const [doD, setDoD] = useState(danas());
    const [brod, setBrod] = useState("");
    const [redci, setRedci] = useState([]);
    const [sazetak, setSazetak] = useState(null);
    const [greska, setGreska] = useState("");

    useEffect(() => {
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
            const d = podaci(r);
            setRedci(d.rows || []);
            setSazetak({ plovidbi: d.sailings || 0, dana: d.days || 0 });
        } catch (e) {
            setGreska(poruka(e));
            setRedci([]);
            setSazetak(null);
        }
        await dispatch(setAuthData({ path: "loading", value: false }));
    };

    const columns = useMemo(() => [
        { field: "datum", headerName: "Datum", width: 110, valueFormatter: (v) => hr(v) },
        { field: "polazak", headerName: "Polazak", width: 90 },
        { field: "linija", headerName: "Linija", width: 240 },
        { field: "brod", headerName: "Brod", width: 150 },
        { field: "luka", headerName: "Luka", width: 130 },
        { field: "kategorija", headerName: "Kategorija", width: 160 },
        { field: "vrsta", headerName: "Vrsta karte", width: 200 },
        broj("ocekivano", "Očekivano", { samoAkoNijeZadnja: true }),
        broj("validirano", "Validirano", { samoAkoNijeZadnja: true }),
        broj("s_drugih", "S drugih polazaka", { samoAkoNijeZadnja: true, width: 140 }),
        broj("drugdje", "Validirano na drugom polasku", { samoAkoNijeZadnja: true, width: 200 }),
        broj("iskrcava", "Iskrcava se", { samoAkoNijePrva: true }),
        broj("na_brodu", "Na brodu", { samoAkoNijeZadnja: true }),
        broj("kapacitet", "Kapacitet", { samoAkoNijeZadnja: true }),
    ], []);

    // Zbrojevi po luci ukrcaja (bez zadnje luke) i iskrcaja — za brzi pregled.
    const zbroj = useMemo(() => {
        const z = { ocekivano: 0, validirano: 0, iskrcava: 0 };
        for (const r of redci) {
            if (!r.zadnja_luka) { z.ocekivano += r.ocekivano; z.validirano += r.validirano; }
            if (!r.prva_luka) z.iskrcava += r.iskrcava;
        }
        return z;
    }, [redci]);

    return (
        <Box sx={{ mt: 2, ml: 2, width: "98%", overflowX: "auto" }}>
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
                    <Typography variant="caption" color="text.secondary">Najviše 31 dan.</Typography>
                </Stack>
            </Paper>

            {greska ? <Alert severity="error" sx={{ mb: 2 }}>{greska}</Alert> : null}

            {sazetak ? (
                <Stack direction="row" spacing={3} sx={{ mb: 1 }}>
                    <Typography variant="body2">Plovidbi: <b>{sazetak.plovidbi}</b></Typography>
                    <Typography variant="body2">Očekivano (ukrcaj): <b>{zbroj.ocekivano}</b></Typography>
                    <Typography variant="body2">Validirano: <b>{zbroj.validirano}</b></Typography>
                    <Typography variant="body2">Iskrcaj: <b>{zbroj.iskrcava}</b></Typography>
                </Stack>
            ) : null}

            <VisinaTablice sx={{ minWidth: 1200 }}>
                <DataGrid
                    rows={redci}
                    columns={columns}
                    getRowId={(r) => r.id}
                    density="compact"
                    disableRowSelectionOnClick
                    localeText={{ noRowsLabel: sazetak ? "Nema plovidbi s kartama u odabranom razdoblju" : "Odaberite razdoblje i kliknite Prikaži" }}
                />
            </VisinaTablice>
        </Box>
    );
}
