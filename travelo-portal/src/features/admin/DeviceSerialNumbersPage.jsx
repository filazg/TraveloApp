import { useCallback, useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import axios from "axios";
import {
    Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
    FormControlLabel, MenuItem, Stack, Switch, TextField, Typography,
} from "@mui/material";
import { DataGrid } from "@mui/x-data-grid";
import AddIcon from "@mui/icons-material/Add";
import RefreshIcon from "@mui/icons-material/Refresh";
import { authSliceData, setAuthData } from "../auth/authSlice";
import VisinaTablice from "../../helpers/VisinaTablice";
import { useRowClickActions } from "../../helpers/gridRowActions";

// Sistem → Serijski brojevi: zaliha SN-ova uređaja. Upisani i slobodni nude se u
// Backoffice → Naplatni uređaji, gdje se SN dodjeljuje pokretnoj blagajni.
const ADMIN_USER = "nfilipec";

const iz = (r, kljuc) => r?.data?.[kljuc] ?? r?.data?.data?.[kljuc];
const greska = (e) => e?.response?.data?.message || e?.response?.data?.data?.message || e?.message || "Greška.";

// Popis zalijepljen iz Excela ili skeniran jedan za drugim: svaki razmak, novi
// red, zarez ili točka-zarez odvaja brojeve, a ponovljeni se broje jednom.
const rastavi = (tekst) => {
    const svi = String(tekst || "").toUpperCase().split(/[\s,;]+/).filter(Boolean);
    const brojevi = [...new Set(svi)];
    return { brojevi, ponovljenih: svi.length - brojevi.length };
};

export default function DeviceSerialNumbersPage() {
    const dispatch = useDispatch();
    const authData = useSelector(authSliceData);
    const username = authData?.loggedUserData?.username;
    useEffect(() => { dispatch(setAuthData({ path: "loading", value: false })); }, [dispatch]);

    const [brojevi, setBrojevi] = useState([]);
    const [modeli, setModeli] = useState([]);
    const [loading, setLoading] = useState(false);
    const [poruka, setPoruka] = useState(null);
    const [uredi, setUredi] = useState(null);
    const [greskaForme, setGreskaForme] = useState("");
    const [sprema, setSprema] = useState(false);

    const api = useMemo(() => axios.create({ baseURL: authData.backendURL, withCredentials: true, timeout: 30000 }), [authData.backendURL]);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const r = await api.post("/portal/admin/device_serial_numbers", {});
            setBrojevi(iz(r, "device_serial_numbers") || []);
            setModeli(iz(r, "device_models") || []);
        } catch (e) {
            setPoruka({ tip: "error", tekst: greska(e) });
        }
        setLoading(false);
    }, [api]);

    useEffect(() => { if (username === ADMIN_USER) load(); }, [username, load]);

    const otvori = (zapis) => { setGreskaForme(""); setPoruka(null); setUredi({ ...zapis, description: zapis.description || "" }); };

    const tijelo = (z) => ({ uuid: z.uuid, model: z.model, serial_number: z.serial_number, description: z.description, is_active: z.is_active });
    const posalji = async (putanja, podaci, uspjeh, naGresku) => {
        setSprema(true);
        setGreskaForme("");
        try {
            await api.post(putanja, podaci);
            setUredi(null);
            setPoruka({ tip: "success", tekst: uspjeh });
            await load();
        } catch (e) {
            naGresku(greska(e));
        }
        setSprema(false);
    };

    const novi = rastavi(uredi?.serial_numbers);
    const spremi = () => (uredi.uuid
        ? posalji("/portal/admin/device_serial_numbers/save", tijelo(uredi), "Serijski broj je spremljen.", setGreskaForme)
        : posalji("/portal/admin/device_serial_numbers/save", { ...tijelo(uredi), serial_numbers: novi.brojevi },
            novi.brojevi.length === 1 ? "Serijski broj je spremljen." : `Spremljeno serijskih brojeva: ${novi.brojevi.length}.`, setGreskaForme));

    const obrisi = () => {
        if (!window.confirm(`Obrisati serijski broj ${uredi.serial_number}?`)) return;
        posalji("/portal/admin/device_serial_numbers/delete", { uuid: uredi.uuid }, `Serijski broj ${uredi.serial_number} je obrisan.`, setGreskaForme);
    };

    // Dupli klik = uključi/isključi (CRUD obrazac portala).
    const prebaci = (z) => posalji("/portal/admin/device_serial_numbers/save", tijelo({ ...z, is_active: !z.is_active }),
        `Serijski broj ${z.serial_number} je ${z.is_active ? "ugašen" : "uključen"}.`, (tekst) => setPoruka({ tip: "error", tekst }));

    const rowActions = useRowClickActions({ onEdit: otvori, onToggle: prebaci });

    if (username !== ADMIN_USER) {
        return <Box sx={{ p: 2 }}><Alert severity="error">Pristup je ograničen.</Alert></Box>;
    }

    const nazivModela = (code) => modeli.find((m) => m.code === code)?.name || code;
    const dodijeljen = !!uredi?.billing_device_uuid;

    const kolone = [
        { field: "serial_number", headerName: "Serijski broj", flex: 1, minWidth: 180 },
        { field: "model", headerName: "Model", width: 160, valueGetter: (v) => nazivModela(v) },
        {
            field: "billing_device_name", headerName: "Naplatni uređaj", flex: 1.2, minWidth: 200,
            renderCell: (p) => (p.row.billing_device_uuid
                ? (p.value || p.row.billing_device_uuid)
                : <Chip size="small" variant="outlined" color={p.row.is_active ? "success" : "default"} label={p.row.is_active ? "Slobodan" : "Ugašen"} />),
        },
        { field: "description", headerName: "Opis", flex: 1.4, minWidth: 200 },
        { field: "is_active", headerName: "Aktivan", type: "boolean", width: 100 },
    ];

    return (
        <Box sx={{ p: 2 }}>
            <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
                <Typography variant="h6" sx={{ flex: 1 }}>Serijski brojevi uređaja</Typography>
                <Button startIcon={<RefreshIcon />} onClick={load} disabled={loading}>Osvježi</Button>
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                Upisani slobodni brojevi nude se u Backoffice → Naplatni uređaji, kod pokretne blagajne istog modela.
            </Typography>
            {poruka && <Alert severity={poruka.tip} onClose={() => setPoruka(null)} sx={{ mb: 1 }}>{poruka.tekst}</Alert>}

            <VisinaTablice>
                <DataGrid
                    rows={brojevi}
                    columns={kolone}
                    getRowId={(r) => r.uuid}
                    loading={loading}
                    density="compact"
                    disableRowSelectionOnClick
                    {...rowActions}
                />
            </VisinaTablice>
            <Stack direction="row" spacing={1} sx={{ mt: 1 }} alignItems="center">
                <Button variant="contained" startIcon={<AddIcon />}
                    onClick={() => otvori({ uuid: null, model: modeli[0]?.code || "", serial_numbers: "", description: "", is_active: true })}>
                    Dodaj serijske brojeve
                </Button>
                <Typography variant="caption" color="text.secondary">Klik = uredi · dupli klik = uključi / ugasi</Typography>
            </Stack>

            <Dialog open={!!uredi} onClose={() => !sprema && setUredi(null)} maxWidth="sm" fullWidth>
                <DialogTitle>{uredi?.uuid ? "Uredi serijski broj" : "Novi serijski brojevi"}</DialogTitle>
                {uredi && (
                    <DialogContent>
                        <Stack spacing={2} sx={{ mt: 1 }}>
                            {greskaForme && <Alert severity="error">{greskaForme}</Alert>}
                            {dodijeljen && (
                                <Alert severity="info">
                                    Dodijeljen je uređaju „{uredi.billing_device_name || uredi.billing_device_uuid}", pa se može mijenjati samo opis.
                                    Da se oslobodi, na tom naplatnom uređaju odaberite drugi serijski broj.
                                </Alert>
                            )}
                            <TextField size="small" select label="Model uređaja" name="model" value={uredi.model} disabled={dodijeljen}
                                onChange={(e) => setUredi({ ...uredi, model: e.target.value })}>
                                {modeli.map((m) => <MenuItem key={m.code} value={m.code}>{m.name}</MenuItem>)}
                            </TextField>
                            {uredi.uuid ? (
                                <TextField size="small" label="Serijski broj (SN)" name="serial_number" value={uredi.serial_number} disabled={dodijeljen} autoFocus
                                    onChange={(e) => setUredi({ ...uredi, serial_number: e.target.value.replace(/\s+/g, "").toUpperCase() })}
                                    helperText="Točno kako piše na uređaju (Postavke → O uređaju)." />
                            ) : (
                                <TextField label="Serijski brojevi (SN)" name="serial_numbers" value={uredi.serial_numbers} autoFocus multiline minRows={6} maxRows={14}
                                    onChange={(e) => setUredi({ ...uredi, serial_numbers: e.target.value })}
                                    helperText={novi.brojevi.length
                                        ? `Prepoznato: ${novi.brojevi.length}${novi.ponovljenih ? ` (ponovljenih: ${novi.ponovljenih}, upisat će se jednom)` : ""}`
                                        : "Jedan ili više njih — svaki u svoj red ili odvojeni zarezom. Mogu se zalijepiti iz Excela ili skenirati."} />
                            )}
                            <TextField size="small" label={uredi.uuid ? "Opis (neobavezno)" : "Opis za sve (neobavezno)"} name="description" value={uredi.description}
                                onChange={(e) => setUredi({ ...uredi, description: e.target.value })} />
                            <FormControlLabel label="Aktivan (nudi se kod naplatnog uređaja)" disabled={dodijeljen}
                                control={<Switch checked={!!uredi.is_active} onChange={(e) => setUredi({ ...uredi, is_active: e.target.checked })} />} />
                        </Stack>
                    </DialogContent>
                )}
                <DialogActions>
                    {uredi?.uuid && !dodijeljen && <Button color="error" onClick={obrisi} disabled={sprema} sx={{ mr: "auto" }}>Obriši</Button>}
                    <Button onClick={() => setUredi(null)} disabled={sprema}>Odustani</Button>
                    <Button variant="contained" onClick={spremi} disabled={sprema || !uredi?.model || !(uredi?.uuid ? uredi.serial_number : novi.brojevi.length)}>
                        {!uredi?.uuid && novi.brojevi.length > 1 ? `Spremi (${novi.brojevi.length})` : "Spremi"}
                    </Button>
                </DialogActions>
            </Dialog>
        </Box>
    );
}
