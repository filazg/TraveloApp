import { useCallback, useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import axios from "axios";
import {
    Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle,
    FormControlLabel, MenuItem, Stack, Switch, TextField, Typography,
} from "@mui/material";
import { DataGrid } from "@mui/x-data-grid";
import AddIcon from "@mui/icons-material/Add";
import RefreshIcon from "@mui/icons-material/Refresh";
import { authSliceData, setAuthData } from "../auth/authSlice";
import VisinaTablice from "../../helpers/VisinaTablice";
import { useRowClickActions } from "../../helpers/gridRowActions";

// Sistem → Tipovi plaćanja: vrste (gotovina, kartica, transakcijski račun…) od
// kojih se slažu sredstva plaćanja u Backofficeu.
const ADMIN_USER = "nfilipec";

const iz = (r, kljuc) => r?.data?.[kljuc] ?? r?.data?.data?.[kljuc];
const greska = (e) => e?.response?.data?.message || e?.response?.data?.data?.message || e?.message || "Greška.";

const PRAZNO = { uuid: null, name: "", acr: "", fiscalization: true, used_by: [] };

export default function PaymentTypesPage() {
    const dispatch = useDispatch();
    const authData = useSelector(authSliceData);
    const username = authData?.loggedUserData?.username;
    useEffect(() => { dispatch(setAuthData({ path: "loading", value: false })); }, [dispatch]);

    const [tipovi, setTipovi] = useState([]);
    const [oznake, setOznake] = useState([]);
    const [loading, setLoading] = useState(false);
    const [poruka, setPoruka] = useState(null);
    const [uredi, setUredi] = useState(null);
    const [greskaForme, setGreskaForme] = useState("");
    const [sprema, setSprema] = useState(false);

    const api = useMemo(() => axios.create({ baseURL: authData.backendURL, withCredentials: true, timeout: 30000 }), [authData.backendURL]);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const r = await api.post("/portal/admin/payment_types", {});
            setTipovi(iz(r, "payment_types") || []);
            setOznake(iz(r, "oznake") || []);
        } catch (e) {
            setPoruka({ tip: "error", tekst: greska(e) });
        }
        setLoading(false);
    }, [api]);

    useEffect(() => { if (username === ADMIN_USER) load(); }, [username, load]);

    const otvori = (zapis) => { setGreskaForme(""); setPoruka(null); setUredi({ ...zapis }); };
    const rowActions = useRowClickActions({ onEdit: otvori });

    const posalji = async (putanja, tijelo, uspjeh) => {
        setSprema(true);
        setGreskaForme("");
        try {
            await api.post(putanja, tijelo);
            setUredi(null);
            setPoruka({ tip: "success", tekst: uspjeh });
            await load();
        } catch (e) {
            setGreskaForme(greska(e));
        }
        setSprema(false);
    };

    const spremi = () => posalji("/portal/admin/payment_types/save",
        { uuid: uredi.uuid, name: uredi.name, acr: uredi.acr, fiscalization: uredi.fiscalization },
        `Tip plaćanja „${uredi.name.trim()}" je spremljen.`);

    const obrisi = () => {
        if (!window.confirm(`Obrisati tip plaćanja „${uredi.name}"?`)) return;
        posalji("/portal/admin/payment_types/delete", { uuid: uredi.uuid }, `Tip plaćanja „${uredi.name}" je obrisan.`);
    };

    if (username !== ADMIN_USER) {
        return <Box sx={{ p: 2 }}><Alert severity="error">Pristup je ograničen.</Alert></Box>;
    }

    const nazivOznake = (acr) => oznake.find((o) => o.acr === acr)?.naziv;
    // Zatečena oznaka koja nije na popisu i dalje se mora vidjeti u izborniku.
    const izbor = uredi?.acr && !nazivOznake(uredi.acr) ? [...oznake, { acr: uredi.acr, naziv: "" }] : oznake;
    const uUporabi = !!uredi?.used_by?.length;

    const kolone = [
        { field: "name", headerName: "Naziv", flex: 1.2, minWidth: 180 },
        {
            field: "acr", headerName: "Oznaka", flex: 1, minWidth: 180,
            renderCell: (p) => [p.value, nazivOznake(p.value)].filter(Boolean).join(" — "),
        },
        { field: "fiscalization", headerName: "Fiskalizacija", type: "boolean", width: 130 },
        {
            field: "used_by", headerName: "Koriste ga sredstva plaćanja", flex: 2, minWidth: 240, sortable: false,
            renderCell: (p) => (p.value?.length ? p.value.join(", ") : <Typography variant="caption" color="text.secondary">—</Typography>),
        },
    ];

    return (
        <Box sx={{ p: 2 }}>
            <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
                <Typography variant="h6" sx={{ flex: 1 }}>Tipovi plaćanja</Typography>
                <Button startIcon={<RefreshIcon />} onClick={load} disabled={loading}>Osvježi</Button>
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                Vrste plaćanja koje se nude pri dodavanju sredstva plaćanja (Backoffice → Sredstva plaćanja).
            </Typography>
            {poruka && <Alert severity={poruka.tip} onClose={() => setPoruka(null)} sx={{ mb: 1 }}>{poruka.tekst}</Alert>}

            <VisinaTablice>
                <DataGrid
                    rows={tipovi}
                    columns={kolone}
                    getRowId={(r) => r.uuid}
                    loading={loading}
                    density="compact"
                    disableRowSelectionOnClick
                    {...rowActions}
                />
            </VisinaTablice>
            <Stack direction="row" spacing={1} sx={{ mt: 1 }} alignItems="center">
                <Button variant="contained" startIcon={<AddIcon />} onClick={() => otvori(PRAZNO)}>Dodaj tip</Button>
                <Typography variant="caption" color="text.secondary">Klik na redak = uredi</Typography>
            </Stack>

            <Dialog open={!!uredi} onClose={() => !sprema && setUredi(null)} maxWidth="sm" fullWidth>
                <DialogTitle>{uredi?.uuid ? "Uredi tip plaćanja" : "Novi tip plaćanja"}</DialogTitle>
                {uredi && (
                    <DialogContent>
                        <Stack spacing={2} sx={{ mt: 1 }}>
                            {greskaForme && <Alert severity="error">{greskaForme}</Alert>}
                            <TextField size="small" label="Naziv" name="name" value={uredi.name} autoFocus
                                onChange={(e) => setUredi({ ...uredi, name: e.target.value })} />
                            <TextField size="small" select label="Oznaka" name="acr" value={uredi.acr} disabled={uUporabi}
                                onChange={(e) => setUredi({ ...uredi, acr: e.target.value })}
                                helperText={uUporabi
                                    ? `Zaključano — tip koriste: ${uredi.used_by.join(", ")}.`
                                    : "Po oznaci sustav zna kako se račun naplaćuje i fiskalizira."}>
                                {izbor.map((o) => <MenuItem key={o.acr} value={o.acr}>{[o.acr, o.naziv].filter(Boolean).join(" — ")}</MenuItem>)}
                            </TextField>
                            <FormControlLabel label="Fiskalizacija"
                                control={<Switch checked={!!uredi.fiscalization} onChange={(e) => setUredi({ ...uredi, fiscalization: e.target.checked })} />} />
                        </Stack>
                    </DialogContent>
                )}
                <DialogActions>
                    {uredi?.uuid && !uUporabi && <Button color="error" onClick={obrisi} disabled={sprema} sx={{ mr: "auto" }}>Obriši</Button>}
                    <Button onClick={() => setUredi(null)} disabled={sprema}>Odustani</Button>
                    <Button variant="contained" onClick={spremi} disabled={sprema || !uredi?.name?.trim() || !uredi?.acr}>Spremi</Button>
                </DialogActions>
            </Dialog>
        </Box>
    );
}
