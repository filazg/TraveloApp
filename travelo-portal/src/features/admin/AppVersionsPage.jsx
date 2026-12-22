import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import axios from "axios";
import {
    Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControl,
    FormControlLabel, InputLabel, LinearProgress, MenuItem, Select, Stack, Switch, Tab, Tabs,
    TextField, Typography,
} from "@mui/material";
import { DataGrid } from "@mui/x-data-grid";
import AddIcon from "@mui/icons-material/Add";
import RefreshIcon from "@mui/icons-material/Refresh";
import CloudUploadIcon from "@mui/icons-material/CloudUpload";
import { authSliceData, setAuthData } from "../auth/authSlice";
import VisinaTablice from "../../helpers/VisinaTablice";
import { KLIJENTI, RAZINE, razina } from "./razineVerzija";

// Sistem → Verzije aplikacija: koja je verzija desk/mobile aplikacije aktualna
// i koliko je nadogradnja hitna. Terminali pravilo dobiju uz heartbeat i po
// njemu prikazuju traku / blokiraju prodaju. Mobilni APK se učitava ovdje
// (vlastiti feed /mobile-updates/); desk instalaciju i dalje vuče electron-
// updater s feeda iz "Desktop verzije".
const ADMIN_USER = "nfilipec";
const CHUNK = 5 * 1024 * 1024;

const formatDate = (v) => {
    if (!v) return "";
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("hr-HR");
};
const formatSize = (bytes) => {
    const n = Number(bytes) || 0;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} kB`;
    return `${(n / 1024 / 1024).toFixed(1)} MB`;
};
// Date → vrijednost za <input type="datetime-local"> (lokalno vrijeme).
const zaUnos = (v) => {
    if (!v) return "";
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return "";
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
function toBase64(bytes) {
    let bin = "";
    const sub = 0x8000;
    for (let i = 0; i < bytes.length; i += sub) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + sub));
    return btoa(bin);
}
// Gateway zna odmotati odgovor — prihvati i r.data i r.data.data.
const iz = (r, kljuc) => r?.data?.[kljuc] ?? r?.data?.data?.[kljuc];
const greska = (e) => e?.response?.data?.message || e?.response?.data?.data?.message || e?.message || "Greška.";

const PRAZNO = { id: null, version: "", level: "obavijest", message: "", rok: "", file_name: "", is_active: true };

export default function AppVersionsPage() {
    const dispatch = useDispatch();
    const authData = useSelector(authSliceData);
    const username = authData?.loggedUserData?.username;
    useEffect(() => { dispatch(setAuthData({ path: "loading", value: false })); }, [dispatch]);

    const [client, setClient] = useState("mobile");
    const [versions, setVersions] = useState([]);
    const [apks, setApks] = useState([]);
    const [deskFeed, setDeskFeed] = useState(null); // { version, active }
    const [loading, setLoading] = useState(false);
    const [poruka, setPoruka] = useState(null);
    const [uredi, setUredi] = useState(null); // zapis u dijalogu
    const [sprema, setSprema] = useState(false);
    const [upload, setUpload] = useState(null); // { name, percent }
    const fileRef = useRef(null);
    const klikRef = useRef(null);

    const api = useMemo(() => axios.create({ baseURL: authData.backendURL, withCredentials: true, timeout: 60000 }), [authData.backendURL]);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const [v, a, d] = await Promise.all([
                api.post("/portal/admin/app_versions", {}),
                api.post("/portal/admin/mobile_apk/list", {}).catch(() => null),
                api.get("/portal/desk_updater/list").catch(() => null),
            ]);
            setVersions(iz(v, "versions") || []);
            setApks(iz(a, "files") || []);
            setDeskFeed(d ? { version: iz(d, "version"), active: !!iz(d, "active") } : null);
        } catch (e) {
            setPoruka({ tip: "error", tekst: greska(e) });
        }
        setLoading(false);
    }, [api]);

    useEffect(() => { if (username === ADMIN_USER) load(); }, [username, load]);

    const prikazane = useMemo(() => versions.filter((v) => v.client === client), [versions, client]);

    const spremi = async (zapis) => {
        setSprema(true);
        setPoruka(null);
        try {
            await api.post("/portal/admin/app_versions/save", {
                ...zapis,
                client: zapis.client || client,
                rok: zapis.level === "vazno" && zapis.rok ? new Date(zapis.rok).toISOString() : null,
            });
            setUredi(null);
            setPoruka({ tip: "success", tekst: `Verzija ${zapis.version} spremljena. Terminali je dobiju pri sljedećem javljanju.` });
            await load();
        } catch (e) {
            setPoruka({ tip: "error", tekst: greska(e) });
        }
        setSprema(false);
    };

    const obrisi = async (zapis) => {
        if (!window.confirm(`Obrisati verziju ${zapis.version}? Terminali je više neće vidjeti kao novu.`)) return;
        try {
            await api.post("/portal/admin/app_versions/delete", { id: zapis.id });
            setUredi(null);
            await load();
        } catch (e) {
            setPoruka({ tip: "error", tekst: greska(e) });
        }
    };

    // Dupli klik = uključi/isključi objavu (CRUD obrazac portala).
    const prebaciAktivnost = (zapis) => spremi({ ...zapis, rok: zapis.rok ? zaUnos(zapis.rok) : "", is_active: !zapis.is_active });

    const ucitajApk = async (file) => {
        if (!file) return;
        if (!/\.apk$/i.test(file.name)) { setPoruka({ tip: "error", tekst: "Odaberi .apk datoteku." }); return; }
        setUpload({ name: file.name, percent: 0 });
        try {
            const total = Math.max(1, Math.ceil(file.size / CHUNK));
            // Spaces (produkcija): id uploada iz prvog komada ide uz sve ostale.
            let uploadId = null;
            let uploadParts = null;
            for (let index = 0; index < total; index++) {
                const bytes = new Uint8Array(await file.slice(index * CHUNK, Math.min(file.size, (index + 1) * CHUNK)).arrayBuffer());
                const r = await api.post("/portal/admin/mobile_apk/upload", { filename: file.name, index, total, dataB64: toBase64(bytes), upload_id: uploadId, upload_parts: uploadParts });
                uploadId = iz(r, "upload_id") ?? uploadId;
                uploadParts = iz(r, "upload_parts") ?? uploadParts;
                setUpload({ name: file.name, percent: Math.round(((index + 1) / total) * 100) });
            }
            await load();
            // Verzija iz naziva (npr. TraveloApp-1.0.20-release.apk) kao prijedlog.
            const m = file.name.match(/(\d+\.\d+\.\d+)/);
            setUredi((u) => (u ? { ...u, file_name: file.name, version: u.version || (m ? m[1] : "") } : u));
        } catch (e) {
            setPoruka({ tip: "error", tekst: `Učitavanje APK-a nije uspjelo: ${greska(e)}` });
        }
        setUpload(null);
    };

    const columns = useMemo(() => [
        { field: "version", headerName: "Verzija", flex: 0.7, minWidth: 90 },
        {
            field: "level", headerName: "Razina", flex: 0.9, minWidth: 120,
            renderCell: (p) => {
                const r = razina(p.row.level);
                return <Chip size="small" color={r?.color || "default"} label={r?.label || p.row.level} />;
            },
        },
        { field: "rok", headerName: "Rok", flex: 1, minWidth: 140, valueFormatter: (v) => formatDate(v) || "—" },
        { field: "message", headerName: "Poruka operateru", flex: 2.5, minWidth: 220, valueGetter: (v) => v || "—" },
        ...(client === "mobile"
            ? [{ field: "file_name", headerName: "APK", flex: 1.4, minWidth: 160, valueGetter: (v, r) => (v ? `${v} (${formatSize(r.file_size)})` : "—") }]
            : []),
        {
            field: "is_active", headerName: "Objavljena", flex: 0.7, minWidth: 100,
            renderCell: (p) => <Chip size="small" variant="outlined" color={p.row.is_active ? "success" : "default"} label={p.row.is_active ? "Da" : "Ne"} />,
        },
        { field: "created_by", headerName: "Upisao", flex: 0.8, minWidth: 100, valueGetter: (v) => v || "—" },
        { field: "updatedAt", headerName: "Izmijenjeno", flex: 1, minWidth: 150, valueFormatter: (v) => formatDate(v) },
    ], [client]);

    if (username !== ADMIN_USER) return <Box sx={{ p: 2 }}><Alert severity="error">Pristup je ograničen.</Alert></Box>;

    const r = uredi ? razina(uredi.level) : null;

    return (
        <Box sx={{ p: 2, width: "100%" }}>
            <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
                <Box>
                    <Typography variant="h5" fontWeight={800}>Verzije aplikacija</Typography>
                    <Typography variant="body2" color="text.secondary">
                        Aktualna verzija i hitnost nadogradnje — terminali je dobiju pri javljanju poslužitelju
                    </Typography>
                </Box>
                <Button startIcon={<RefreshIcon />} onClick={load} disabled={loading}>Osvježi</Button>
            </Stack>

            <Tabs value={client} onChange={(_e, v) => setClient(v)} sx={{ mb: 2 }}>
                {KLIJENTI.map((k) => <Tab key={k.value} value={k.value} label={k.label} />)}
            </Tabs>

            {poruka && <Alert severity={poruka.tip} sx={{ mb: 2 }} onClose={() => setPoruka(null)}>{poruka.tekst}</Alert>}

            {client === "desk" && deskFeed && (
                <Alert severity="info" sx={{ mb: 2 }}>
                    Instalaciju deska vuče automatsko ažuriranje s feeda „Desktop verzije”. Na feedu je
                    {deskFeed.version ? <> verzija <b>{deskFeed.version}</b> ({deskFeed.active ? "aktivna" : "neaktivna"})</> : " prazno"}.
                    Verzija upisana ovdje treba biti objavljena i aktivna na feedu, inače je blagajne ne mogu preuzeti.
                </Alert>
            )}
            {client === "mobile" && (
                <Alert severity="info" sx={{ mb: 2 }}>
                    Uređaji u kiosk načinu (TraveloApp vlasnik uređaja) preuzimaju i instaliraju APK sami. Uređaji
                    instalirani iz Sunmi storea dobiju samo obavijest — nadograđuju se kroz Sunmi store.
                </Alert>
            )}

            <Box sx={{ width: "100%", overflowX: "auto" }}>
                <VisinaTablice sx={{ minWidth: 900 }}>
                    <DataGrid
                        rows={prikazane}
                        columns={columns}
                        getRowId={(row) => row.id}
                        loading={loading}
                        disableRowSelectionOnClick
                        onRowClick={(p) => {
                            // Klik otvara uređivanje tek kad je jasno da nije dupli klik.
                            clearTimeout(klikRef.current);
                            klikRef.current = setTimeout(() => setUredi({ ...p.row, rok: zaUnos(p.row.rok), message: p.row.message || "", file_name: p.row.file_name || "" }), 250);
                        }}
                        onRowDoubleClick={(p) => { clearTimeout(klikRef.current); prebaciAktivnost(p.row); }}
                        getRowClassName={(p) => (p.row.is_active ? "" : "neaktivan")}
                        sx={{ "& .neaktivan": { color: "text.disabled" }, "& .MuiDataGrid-row": { cursor: "pointer" } }}
                        localeText={{ noRowsLabel: "Nema upisanih verzija." }}
                        hideFooter
                    />
                </VisinaTablice>
            </Box>
            <Stack direction="row" spacing={1} sx={{ mt: 1 }} alignItems="center">
                <Button variant="contained" startIcon={<AddIcon />} onClick={() => setUredi({ ...PRAZNO, client })}>Dodaj</Button>
                <Typography variant="caption" color="text.secondary">Klik = uredi · dupli klik = objavi / povuci</Typography>
            </Stack>

            <Dialog open={!!uredi} onClose={() => !sprema && !upload && setUredi(null)} maxWidth="sm" fullWidth>
                <DialogTitle>{uredi?.id ? `Verzija ${uredi.version}` : "Nova verzija"} — {KLIJENTI.find((k) => k.value === (uredi?.client || client))?.label}</DialogTitle>
                {uredi && (
                    <DialogContent>
                        <Stack spacing={2} sx={{ mt: 1 }}>
                            {(uredi.client || client) === "mobile" && (
                                <Box>
                                    <Stack direction="row" spacing={1} alignItems="center">
                                        <FormControl size="small" sx={{ flex: 1 }}>
                                            <InputLabel id="apk">APK na feedu</InputLabel>
                                            <Select labelId="apk" label="APK na feedu" value={uredi.file_name || ""}
                                                onChange={(e) => {
                                                    const m = e.target.value.match(/(\d+\.\d+\.\d+)/);
                                                    setUredi({ ...uredi, file_name: e.target.value, version: uredi.version || (m ? m[1] : "") });
                                                }}>
                                                {apks.map((a) => <MenuItem key={a.name} value={a.name}>{a.name} · {formatSize(a.size)} · {formatDate(a.updated_at)}</MenuItem>)}
                                            </Select>
                                        </FormControl>
                                        <Button startIcon={<CloudUploadIcon />} onClick={() => fileRef.current?.click()} disabled={!!upload}>Učitaj APK</Button>
                                        <input ref={fileRef} type="file" accept=".apk" hidden
                                            onChange={(e) => { ucitajApk(e.target.files?.[0]); e.target.value = ""; }} />
                                    </Stack>
                                    {upload && (
                                        <Box sx={{ mt: 1 }}>
                                            <Typography variant="caption">{upload.name} — {upload.percent}%</Typography>
                                            <LinearProgress variant="determinate" value={upload.percent} />
                                        </Box>
                                    )}
                                </Box>
                            )}
                            <TextField size="small" label="Verzija" placeholder="npr. 1.0.20" value={uredi.version}
                                onChange={(e) => setUredi({ ...uredi, version: e.target.value.trim() })}
                                helperText="Mora biti ista kao verzija u aplikaciji (package.json / versionName)." />
                            <FormControl size="small">
                                <InputLabel id="razina">Razina</InputLabel>
                                <Select labelId="razina" label="Razina" value={uredi.level} onChange={(e) => setUredi({ ...uredi, level: e.target.value })}>
                                    {RAZINE.map((x) => <MenuItem key={x.value} value={x.value}>{x.label}</MenuItem>)}
                                </Select>
                            </FormControl>
                            {r && <Alert severity={r.color === "primary" ? "info" : r.color} sx={{ py: 0 }}>{r.opis}</Alert>}
                            {uredi.level === "vazno" && (
                                <TextField size="small" type="datetime-local" label="Rok (nakon njega kritično)" InputLabelProps={{ shrink: true }}
                                    value={uredi.rok || ""} onChange={(e) => setUredi({ ...uredi, rok: e.target.value })}
                                    helperText="Prazno = ostaje važno bez blokade." />
                            )}
                            <TextField size="small" label="Poruka operateru" multiline minRows={2} value={uredi.message}
                                onChange={(e) => setUredi({ ...uredi, message: e.target.value })}
                                helperText="Kratko: što donosi ili zašto treba nadograditi. Prikazuje se na traci terminala." />
                            <FormControlLabel control={<Switch checked={!!uredi.is_active} onChange={(e) => setUredi({ ...uredi, is_active: e.target.checked })} />}
                                label="Objavljena (terminali je vide)" />
                        </Stack>
                    </DialogContent>
                )}
                <DialogActions>
                    {uredi?.id && <Button color="error" onClick={() => obrisi(uredi)} disabled={sprema} sx={{ mr: "auto" }}>Obriši</Button>}
                    <Button onClick={() => setUredi(null)} disabled={sprema || !!upload}>Odustani</Button>
                    <Button variant="contained" onClick={() => spremi(uredi)}
                        disabled={sprema || !!upload || !uredi?.version || ((uredi?.client || client) === "mobile" && !uredi?.file_name)}>
                        Spremi
                    </Button>
                </DialogActions>
            </Dialog>
        </Box>
    );
}
