import { useCallback, useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import axios from "axios";
import {
    Alert, Box, Button, Card, CardContent, Chip, FormControlLabel, Radio, RadioGroup, Stack, Typography,
} from "@mui/material";
import RefreshIcon from "@mui/icons-material/Refresh";
import { authSliceData, setAuthData } from "../auth/authSlice";
import ModulZaglavlje from "../modules/ModulZaglavlje";

// Izbor SEOP servisa prema AKD-u: novi REST (upute za brodare ver2) ili stari
// SOAP (PlovKarte.svc). Samo za admina; backend provjerava korisnika i sam.
const ADMIN_USER = "nfilipec";

const NAZIV = {
    rest: "Novi SEOP (REST)",
    soap: "Stari SEOP (SOAP)",
};

const OPCIJE = [
    { value: "rest", label: NAZIV.rest, opis: "demo-seop.akd.hr/plovkarte — JSON, prijava samo certifikatom (upute ver2)" },
    { value: "soap", label: NAZIV.soap, opis: "seop.akd.hr:9444/PlovKarte.svc — XML, certifikat + lozinka" },
    { value: "", label: "Prema konfiguraciji poslužitelja", opis: "akd.seop.protokol iz integrations_configs (bez postavke REST)" },
];

export default function SeopProtokolPage() {
    const dispatch = useDispatch();
    const authData = useSelector(authSliceData);
    const username = authData?.loggedUserData?.username;

    useEffect(() => { dispatch(setAuthData({ path: "loading", value: false })); }, [dispatch]);

    const [stanje, setStanje] = useState(null);
    const [izbor, setIzbor] = useState("");
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [poruka, setPoruka] = useState("");

    const api = useMemo(() => axios.create({
        baseURL: authData.backendURL,
        withCredentials: true,
        timeout: 20000,
    }), [authData.backendURL]);

    // Gateway zna odmotati odgovor, pa se prihvaća i r.data i r.data.data.
    const procitaj = (r) => {
        const d = r?.data;
        return d && "u_uporabi" in d ? d : d?.data || null;
    };

    const load = useCallback(async () => {
        setLoading(true);
        setError("");
        try {
            const s = procitaj(await api.post("/portal/admin/seop_protokol", {}));
            setStanje(s);
            setIzbor(s?.spremljeno || "");
        } catch (e) {
            setError(e?.response?.data?.message || e?.response?.data?.data?.message || e.message || "Dohvat nije uspio.");
        }
        setLoading(false);
    }, [api]);

    useEffect(() => { if (username === ADMIN_USER) load(); }, [username, load]);

    const spremi = async () => {
        setLoading(true);
        setError("");
        setPoruka("");
        try {
            const s = procitaj(await api.post("/portal/admin/seop_protokol/set", { protokol: izbor || null }));
            setStanje(s);
            setIzbor(s?.spremljeno || "");
            setPoruka(`Spremljeno. U uporabi: ${NAZIV[s?.u_uporabi] || "nepoznato (akd servis ne odgovara)"}.`);
        } catch (e) {
            setError(e?.response?.data?.message || e?.response?.data?.data?.message || e.message || "Spremanje nije uspjelo.");
        }
        setLoading(false);
    };

    if (username !== ADMIN_USER) {
        return (
            <Box sx={{ p: 2 }}>
                <Alert severity="error">Pristup je ograničen.</Alert>
            </Box>
        );
    }

    const promijenjeno = (stanje?.spremljeno || "") !== izbor;

    return (
        <Box sx={{ width: "100%", maxWidth: 900 }}>
            <ModulZaglavlje naslov="SEOP servis" podnaslov="Koji AKD SEOP servis koriste provjere prava i dojave" boja="#232526" />
            <Box sx={{ mb: 2 }} />

            {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
            {poruka && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setPoruka("")}>{poruka}</Alert>}

            <Card variant="outlined" sx={{ mb: 2 }}>
                <CardContent>
                    <Stack direction="row" alignItems="center" spacing={1.5} flexWrap="wrap" useFlexGap>
                        <Typography fontWeight={700}>U uporabi:</Typography>
                        {stanje?.u_uporabi
                            ? <Chip color={stanje.u_uporabi === "rest" ? "primary" : "warning"} label={NAZIV[stanje.u_uporabi]} />
                            : <Chip color="default" label={stanje ? "akd servis ne odgovara" : "—"} />}
                        {stanje?.izvor && (
                            <Typography variant="body2" color="text.secondary">
                                {stanje.izvor === "portal" ? "izabrano ovdje" : `prema konfiguraciji poslužitelja (${NAZIV[stanje.config] || stanje.config})`}
                            </Typography>
                        )}
                        <Box sx={{ flex: 1 }} />
                        <Button size="small" startIcon={<RefreshIcon />} onClick={load} disabled={loading}>Osvježi</Button>
                    </Stack>
                </CardContent>
            </Card>

            <Card variant="outlined">
                <CardContent>
                    <RadioGroup value={izbor} onChange={(e) => setIzbor(e.target.value)}>
                        {OPCIJE.map((o) => (
                            <FormControlLabel
                                key={o.value || "config"}
                                value={o.value}
                                control={<Radio />}
                                sx={{ alignItems: "flex-start", mb: 1, "& .MuiRadio-root": { pt: 0.5 } }}
                                label={(
                                    <Box>
                                        <Typography fontWeight={600}>{o.label}</Typography>
                                        <Typography variant="caption" color="text.secondary">{o.opis}</Typography>
                                    </Box>
                                )}
                            />
                        ))}
                    </RadioGroup>
                    <Alert severity="info" sx={{ my: 2 }}>
                        Vrijedi odmah za sve provjere prava, dojave, test veze i provjeru potpisa — bez restarta.
                        Dojave koje su već u redu za slanje idu servisom koji vrijedi u trenutku slanja.
                    </Alert>
                    <Button variant="contained" onClick={spremi} disabled={loading || !promijenjeno}>Spremi</Button>
                </CardContent>
            </Card>
        </Box>
    );
}
