import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import axios from "axios";
import {
    Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
    FormControlLabel, IconButton, InputAdornment, Stack, Switch, TextField, Tooltip, Typography,
} from "@mui/material";
import { DataGrid } from "@mui/x-data-grid";
import AddIcon from "@mui/icons-material/Add";
import RefreshIcon from "@mui/icons-material/Refresh";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import { authSliceData, setAuthData } from "../auth/authSlice";
import VisinaTablice from "../../helpers/VisinaTablice";

// Sistem → Web Page API: ključevi za javnu web stranicu klijenta (npr. krilo.hr).
// Stranica ih šalje u zaglavlju x-api-key na <domena>/web_sale/web_page_*.
// U bazi je samo otisak ključa — pun ključ se prikaže JEDNOM, pri izradi.
// Promjene vrijede za najviše minutu (web-sales osvježava popis).
const ADMIN_USER = "nfilipec";

const formatDate = (v) => {
    if (!v) return "";
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("hr-HR");
};
const iz = (r, kljuc) => r?.data?.[kljuc] ?? r?.data?.data?.[kljuc];
const greska = (e) => e?.response?.data?.message || e?.response?.data?.data?.message || e?.message || "Greška.";

const PRAZNO = { id: null, naziv: "", allowed_origins: "", is_active: true };

export default function WebPageApiKeysPage() {
    const dispatch = useDispatch();
    const authData = useSelector(authSliceData);
    const username = authData?.loggedUserData?.username;
    useEffect(() => { dispatch(setAuthData({ path: "loading", value: false })); }, [dispatch]);

    const [kljucevi, setKljucevi] = useState([]);
    const [loading, setLoading] = useState(false);
    const [poruka, setPoruka] = useState(null);
    const [uredi, setUredi] = useState(null);
    const [sprema, setSprema] = useState(false);
    const [novi, setNovi] = useState(null); // { naziv, api_key } — prikaz jednom
    const [kopirano, setKopirano] = useState(false);
    const klikRef = useRef(null);

    const api = useMemo(() => axios.create({ baseURL: authData.backendURL, withCredentials: true, timeout: 30000 }), [authData.backendURL]);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const r = await api.post("/portal/admin/web_page_api_keys", {});
            setKljucevi(iz(r, "keys") || []);
        } catch (e) {
            setPoruka({ tip: "error", tekst: greska(e) });
        }
        setLoading(false);
    }, [api]);

    useEffect(() => { if (username === ADMIN_USER) load(); }, [username, load]);

    const spremi = async (zapis) => {
        setSprema(true);
        setPoruka(null);
        try {
            if (zapis.id) {
                await api.post("/portal/admin/web_page_api_keys/save", zapis);
                setPoruka({ tip: "success", tekst: `Ključ „${zapis.naziv}" spremljen. Promjena vrijedi za najviše minutu.` });
            } else {
                const r = await api.post("/portal/admin/web_page_api_keys/create", zapis);
                setNovi({ naziv: zapis.naziv, api_key: iz(r, "api_key") });
                setKopirano(false);
            }
            setUredi(null);
            await load();
        } catch (e) {
            setPoruka({ tip: "error", tekst: greska(e) });
        }
        setSprema(false);
    };

    const obrisi = async (zapis) => {
        if (!window.confirm(`Obrisati ključ „${zapis.naziv}"? Stranica koja ga koristi za najviše minutu ostaje bez podataka.`)) return;
        try {
            await api.post("/portal/admin/web_page_api_keys/delete", { id: zapis.id });
            setUredi(null);
            await load();
        } catch (e) {
            setPoruka({ tip: "error", tekst: greska(e) });
        }
    };

    // Dupli klik = uključi/isključi (CRUD obrazac portala).
    const prebaci = (zapis) => spremi({ id: zapis.id, naziv: zapis.naziv, is_active: !zapis.is_active });

    const kopiraj = async () => {
        try { await navigator.clipboard.writeText(novi.api_key); setKopirano(true); } catch { setKopirano(false); }
    };

    if (username !== ADMIN_USER) {
        return <Box sx={{ p: 2 }}><Alert severity="error">Pristup je ograničen.</Alert></Box>;
    }

    const kolone = [
        { field: "naziv", headerName: "Naziv", flex: 1.2, minWidth: 180 },
        { field: "key_prefix", headerName: "Ključ", width: 120, renderCell: (p) => <code>{p.value}…</code> },
        {
            field: "allowed_origins", headerName: "Dopuštene stranice", flex: 1.4, minWidth: 220,
            renderCell: (p) => (p.value ? p.value.split(",").join(", ") : <Typography variant="caption" color="text.secondary">— (samo s poslužitelja)</Typography>),
        },
        {
            field: "is_active", headerName: "Stanje", width: 110,
            renderCell: (p) => <Chip size="small" label={p.value ? "Aktivan" : "Ugašen"} color={p.value ? "success" : "default"} variant={p.value ? "filled" : "outlined"} />,
        },
        { field: "last_used_at", headerName: "Zadnje korištenje", width: 170, valueFormatter: (v) => formatDate(v?.value ?? v) },
        { field: "calls_total", headerName: "Poziva", width: 100, type: "number" },
        { field: "createdAt", headerName: "Izrađen", width: 170, valueFormatter: (v) => formatDate(v?.value ?? v) },
    ];

    return (
        <Box sx={{ p: 2 }}>
            <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
                <Typography variant="h6" sx={{ flex: 1 }}>Web Page API — ključevi web stranice</Typography>
                <Button startIcon={<RefreshIcon />} onClick={load} disabled={loading}>Osvježi</Button>
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                Ključ koji izrađivač web stranice šalje u zaglavlju <code>x-api-key</code> na <code>{"https://<domena>/web_sale/web_page_*"}</code>.
                Svaki korisnik dobiva svoj ključ, pa se jednome može ukinuti pristup bez utjecaja na ostale. Promjene vrijede za najviše minutu.
            </Typography>
            {poruka && <Alert severity={poruka.tip} onClose={() => setPoruka(null)} sx={{ mb: 1 }}>{poruka.tekst}</Alert>}

            <Box>
                <VisinaTablice>
                    <DataGrid
                        rows={kljucevi}
                        columns={kolone}
                        loading={loading}
                        density="compact"
                        disableRowSelectionOnClick
                        getRowClassName={(p) => (p.row.is_active ? "" : "neaktivan")}
                        sx={{ "& .neaktivan": { opacity: 0.55 } }}
                        onRowClick={(p) => {
                            clearTimeout(klikRef.current);
                            klikRef.current = setTimeout(() => setUredi({ ...p.row }), 250);
                        }}
                        onRowDoubleClick={(p) => { clearTimeout(klikRef.current); prebaci(p.row); }}
                    />
                </VisinaTablice>
            </Box>
            <Stack direction="row" spacing={1} sx={{ mt: 1 }} alignItems="center">
                <Button variant="contained" startIcon={<AddIcon />} onClick={() => setUredi({ ...PRAZNO })}>Dodaj</Button>
                <Typography variant="caption" color="text.secondary">Klik = uredi · dupli klik = uključi / ugasi</Typography>
            </Stack>

            <Dialog open={!!uredi} onClose={() => !sprema && setUredi(null)} maxWidth="sm" fullWidth>
                <DialogTitle>{uredi?.id ? `Ključ „${uredi.naziv}"` : "Novi ključ"}</DialogTitle>
                {uredi && (
                    <DialogContent>
                        <Stack spacing={2} sx={{ mt: 1 }}>
                            <TextField size="small" label="Naziv" placeholder="npr. krilo.hr — izrađivač stranice" value={uredi.naziv}
                                onChange={(e) => setUredi({ ...uredi, naziv: e.target.value })} autoFocus />
                            <TextField size="small" label="Dopuštene stranice (neobavezno)" placeholder="prazno, ili npr. https://krilo.hr" value={uredi.allowed_origins}
                                onChange={(e) => setUredi({ ...uredi, allowed_origins: e.target.value })}
                                helperText="Najčešće prazno. Upisuje se samo ako izrađivač javi da preusmjeravanje u prodaju (/web_page_redirect) zove iz preglednika — tada adresa njegove stranice, npr. https://krilo.hr. Sve ostalo zove sa svog poslužitelja samo s ključem." />
                            {uredi.id && (
                                <>
                                    <FormControlLabel control={<Switch checked={!!uredi.is_active} onChange={(e) => setUredi({ ...uredi, is_active: e.target.checked })} />}
                                        label="Aktivan (stranica ga smije koristiti)" />
                                    <Typography variant="caption" color="text.secondary">
                                        Ključ počinje s <code>{uredi.key_prefix}…</code>. Pun ključ se ne može ponovno prikazati — ako je izgubljen, napravi novi i ovaj ugasi.
                                    </Typography>
                                </>
                            )}
                        </Stack>
                    </DialogContent>
                )}
                <DialogActions>
                    {uredi?.id && <Button color="error" onClick={() => obrisi(uredi)} disabled={sprema} sx={{ mr: "auto" }}>Obriši</Button>}
                    <Button onClick={() => setUredi(null)} disabled={sprema}>Odustani</Button>
                    <Button variant="contained" onClick={() => spremi(uredi)} disabled={sprema || !uredi?.naziv?.trim()}>
                        {uredi?.id ? "Spremi" : "Izradi ključ"}
                    </Button>
                </DialogActions>
            </Dialog>

            <Dialog open={!!novi} maxWidth="sm" fullWidth>
                <DialogTitle>Ključ izrađen — „{novi?.naziv}"</DialogTitle>
                <DialogContent>
                    <Alert severity="warning" sx={{ mb: 2 }}>
                        Ključ se prikazuje <b>samo sada</b>. Spremite ga u upravitelj lozinki i izrađivaču stranice pošaljite sigurnim kanalom (ne običnim e-mailom).
                    </Alert>
                    <TextField fullWidth size="small" value={novi?.api_key || ""} InputProps={{
                        readOnly: true,
                        sx: { fontFamily: "monospace" },
                        endAdornment: (
                            <InputAdornment position="end">
                                <Tooltip title={kopirano ? "Kopirano" : "Kopiraj"}>
                                    <IconButton onClick={kopiraj} edge="end"><ContentCopyIcon fontSize="small" /></IconButton>
                                </Tooltip>
                            </InputAdornment>
                        ),
                    }} onFocus={(e) => e.target.select()} />
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
                        Uz ključ pošaljite adresu API-ja <code>{typeof window !== "undefined" ? `${window.location.origin}/web_sale` : "/web_sale"}</code> i
                        upute (Web Page API, PDF). Ključ počinje vrijediti za najviše minutu.
                    </Typography>
                </DialogContent>
                <DialogActions>
                    <Button variant="contained" onClick={() => setNovi(null)}>Spremio sam ključ</Button>
                </DialogActions>
            </Dialog>
        </Box>
    );
}
