import { useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import axios from "axios";
import {
    Alert, Box, Button, Drawer, FormControlLabel, IconButton, MenuItem, Stack, Switch, TextField, Typography,
} from "@mui/material";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import { DataGrid } from "@mui/x-data-grid";
import { resolveBackendUrl } from "../../helpers/backendUrl";
import { setAuthData } from "../auth/authSlice";
import { boatSliceData, getBoatThunk } from "../boat/boatSlice";
import { backofficeSliceData, getBackofficeThunk } from "../backoffice/backofficeSlice";
import GridHint from "../../helpers/GridHint";
import { useRowClickActions } from "../../helpers/gridRowActions";
import PageTitle from "../../helpers/PageTitle";
import VisinaTablice from "../../helpers/VisinaTablice";

// Planiranje plovidbe: tko plovi kojim brodom u kojem razdoblju.
//
// Kapetan i članovi posade su korisnici portala s modulom Kapetan. U Kapetan
// modulu svaki od njih vidi samo plovidbe broda na koji je ovdje planiran,
// unutar razdoblja plana. Brod na samom polasku i dalje postavlja dispečer —
// plovidba se posadi prikazuje kad je na polasku upravo brod iz plana.

const api = axios.create({
    baseURL: resolveBackendUrl("/app"),
    timeout: 60000,
    withCredentials: true,
    headers: { "Content-Type": "application/json" },
});

// Gateway odmata jedan sloj odgovora, pa podaci dolaze top-level ili pod .data.
const podaci = (resp) => resp?.data?.data ?? resp?.data ?? {};
const poruka = (err) => err?.response?.data?.data?.message || err?.response?.data?.message || err?.message || "Greška";

const hr = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
    return m ? `${m[3]}.${m[2]}.${m[1]}.` : "";
};
const danas = () => new Date().toISOString().slice(0, 10);
const imeKorisnika = (u) => [u?.name, u?.surname].filter(Boolean).join(" ") || u?.username || "";

const prazno = () => ({ boat_uuid: "", date_from: danas(), date_to: danas(), note: "", kapetan: "", posada: [] });

export default function VoyagePlansPage() {
    const dispatch = useDispatch();
    const boatData = useSelector(boatSliceData);
    const backofficeData = useSelector(backofficeSliceData);

    const [planovi, setPlanovi] = useState([]);
    const [otvoren, setOtvoren] = useState(false);
    const [uredjuje, setUredjuje] = useState(null); // plan ili null za novi
    const [forma, setForma] = useState(prazno());
    const [greska, setGreska] = useState("");

    const brodovi = boatData.boatData.boats || [];
    // Kapetan i posada mogu biti bilo koji djelatnici (aktivni korisnici portala
    // koji nisu partnerski). Pristup plovidbama određuje modul Kapetan: tko ga
    // nema, plovidbe ne vidi ni kad je u planu.
    const djelatnici = useMemo(
        () => (backofficeData.backofficeData.users || [])
            .filter((u) => u.is_active !== false && !u.partner_uuid)
            .sort((a, b) => imeKorisnika(a).localeCompare(imeKorisnika(b))),
        [backofficeData.backofficeData.users],
    );
    const korisnikPoUuid = (uuid) => djelatnici.find((u) => u.uuid === uuid);
    const imaKapetanModul = (uuid) => (korisnikPoUuid(uuid)?.permissions || []).some((p) => p.module_acr === "KAPETAN");

    const ucitaj = async () => {
        await dispatch(setAuthData({ path: "loading", value: true }));
        await dispatch(setAuthData({ path: "loadingMessage", value: "Preuzimanje planova plovidbe" }));
        try {
            await Promise.all([
                dispatch(getBoatThunk({ path: "boats" })),
                dispatch(getBackofficeThunk({ path: "users" })),
            ]);
            const r = await api.get("/portal/planning/voyage_plans", { params: { include_inactive: "true" } });
            setPlanovi(podaci(r).plans || []);
        } catch (e) {
            setGreska(poruka(e));
        }
        await dispatch(setAuthData({ path: "loading", value: false }));
    };

    useEffect(() => {
        ucitaj();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const otvoriNovi = () => {
        setUredjuje(null);
        setForma(prazno());
        setGreska("");
        setOtvoren(true);
    };

    const otvoriUredi = (plan) => {
        setUredjuje(plan);
        setForma({
            boat_uuid: plan.boat_uuid,
            date_from: plan.date_from,
            date_to: plan.date_to,
            note: plan.note || "",
            kapetan: plan.kapetan?.user_uuid || "",
            posada: (plan.posada || []).map((c) => ({ user_uuid: c.user_uuid, funkcija: c.funkcija || "" })),
        });
        setGreska("");
        setOtvoren(true);
    };

    const zatvori = () => {
        setOtvoren(false);
        setUredjuje(null);
        setGreska("");
    };

    const spremi = async () => {
        setGreska("");
        const brod = brodovi.find((b) => b.uuid === forma.boat_uuid);
        const kap = korisnikPoUuid(forma.kapetan);
        const tijelo = {
            uuid: uredjuje?.uuid,
            boat_uuid: forma.boat_uuid,
            boat_name: brod?.name || "",
            date_from: forma.date_from,
            date_to: forma.date_to,
            note: forma.note,
            is_active: uredjuje ? uredjuje.is_active !== false : true,
            kapetan: forma.kapetan ? { user_uuid: forma.kapetan, user_name: imeKorisnika(kap) } : null,
            posada: forma.posada
                .filter((c) => c.user_uuid)
                .map((c) => ({ user_uuid: c.user_uuid, user_name: imeKorisnika(korisnikPoUuid(c.user_uuid)), funkcija: c.funkcija })),
        };
        await dispatch(setAuthData({ path: "loading", value: true }));
        await dispatch(setAuthData({ path: "loadingMessage", value: "Spremanje plana plovidbe" }));
        try {
            await api.post("/portal/planning/voyage_plans", tijelo);
            zatvori();
            await ucitaj();
        } catch (e) {
            setGreska(poruka(e));
        }
        await dispatch(setAuthData({ path: "loading", value: false }));
    };

    const promijeniAktivnost = async (plan) => {
        try {
            await api.post(`/portal/planning/voyage_plan_active/${plan.uuid}`, { is_active: plan.is_active === false });
            await ucitaj();
        } catch (e) {
            setGreska(poruka(e));
        }
    };

    const rowActions = useRowClickActions({ onEdit: otvoriUredi, onToggle: promijeniAktivnost });

    const columns = [
        { field: "razdoblje", headerName: "Razdoblje", width: 210, valueGetter: (_v, r) => `${hr(r.date_from)} – ${hr(r.date_to)}` },
        { field: "boat_name", headerName: "Brod", width: 180 },
        { field: "kapetan", headerName: "Kapetan", width: 200, valueGetter: (_v, r) => r.kapetan?.user_name || "" },
        {
            field: "posada", headerName: "Posada", flex: 1, minWidth: 260,
            valueGetter: (_v, r) => (r.posada || []).map((c) => (c.funkcija ? `${c.user_name} (${c.funkcija})` : c.user_name)).join(", "),
        },
        { field: "note", headerName: "Napomena", flex: 1, minWidth: 160 },
        { field: "is_active", headerName: "Aktivan", width: 100, valueGetter: (_v, r) => (r.is_active ? "DA" : "NE") },
    ];

    const postaviClana = (i, polje, vrijednost) => setForma((f) => ({
        ...f,
        posada: f.posada.map((c, k) => (k === i ? { ...c, [polje]: vrijednost } : c)),
    }));

    return (
        <>
            <Box sx={{ mt: 2, ml: 2, width: "98%", overflowX: "auto" }}>
                <PageTitle>Planiranje plovidbe</PageTitle>
                <GridHint text="Klik na redak — uredi plan. Dupli klik — aktiviraj/deaktiviraj. Posada u Kapetan modulu vidi samo plovidbe broda iz svog plana, u razdoblju plana." />
                {greska && !otvoren ? <Alert severity="error" sx={{ mb: 1 }} onClose={() => setGreska("")}>{greska}</Alert> : null}
                <VisinaTablice sx={{ minWidth: 900 }}>
                    <DataGrid
                        rows={planovi}
                        columns={columns}
                        getRowId={(r) => r.uuid}
                        getRowClassName={(p) => (p.row.is_active ? "" : "row-inactive")}
                        sx={{ "& .row-inactive": { opacity: 0.5 } }}
                        localeText={{ noRowsLabel: "Nema planova plovidbe" }}
                        {...rowActions}
                    />
                </VisinaTablice>
            </Box>
            <Stack sx={{ width: "96%", ml: 1 }} alignItems="flex-start">
                <Button onClick={otvoriNovi}>Dodaj plan plovidbe</Button>
            </Stack>

            <Drawer anchor="right" open={otvoren} onClose={zatvori} PaperProps={{ sx: { width: { xs: "100vw", sm: 560 }, maxWidth: "100vw" } }}>
                <Box sx={{ mx: 4, mb: 4 }}>
                    <Stack direction="row" justifyContent="space-between" sx={{ mb: 3, mt: 3 }}>
                        <Typography variant="h5" fontWeight="bold">{uredjuje ? "Uređivanje plana plovidbe" : "Novi plan plovidbe"}</Typography>
                        <Button onClick={zatvori}>Zatvori</Button>
                    </Stack>
                    {greska ? <Alert severity="error" sx={{ mb: 2 }}>{greska}</Alert> : null}

                    <TextField select fullWidth label="Brod" value={forma.boat_uuid} sx={{ mb: 2 }}
                        onChange={(e) => setForma({ ...forma, boat_uuid: e.target.value })}>
                        {brodovi.map((b) => <MenuItem key={b.uuid} value={b.uuid}>{b.name}</MenuItem>)}
                    </TextField>
                    <Stack direction="row" spacing={2} sx={{ mb: 2 }}>
                        <TextField type="date" fullWidth label="Od" InputLabelProps={{ shrink: true }} value={forma.date_from}
                            onChange={(e) => setForma({ ...forma, date_from: e.target.value })} />
                        <TextField type="date" fullWidth label="Do" InputLabelProps={{ shrink: true }} value={forma.date_to}
                            onChange={(e) => setForma({ ...forma, date_to: e.target.value })} />
                    </Stack>
                    <TextField select fullWidth label="Kapetan" value={forma.kapetan} sx={{ mb: 2 }}
                        helperText={forma.kapetan && !imaKapetanModul(forma.kapetan)
                            ? "Ovaj djelatnik nema modul Kapetan — plovidbe neće vidjeti dok mu se modul ne dodijeli (Backoffice → Korisnici)."
                            : ""}
                        onChange={(e) => setForma({ ...forma, kapetan: e.target.value })}>
                        {djelatnici.map((u) => <MenuItem key={u.uuid} value={u.uuid}>{imeKorisnika(u)}</MenuItem>)}
                    </TextField>

                    <Typography fontWeight={700} sx={{ mt: 1, mb: 1 }}>Posada</Typography>
                    {forma.posada.map((c, i) => (
                        <Stack key={i} direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
                            <TextField select size="small" label="Član posade" value={c.user_uuid} sx={{ flex: 1 }}
                                onChange={(e) => postaviClana(i, "user_uuid", e.target.value)}>
                                {djelatnici
                                    .filter((u) => u.uuid !== forma.kapetan && (u.uuid === c.user_uuid || !forma.posada.some((x) => x.user_uuid === u.uuid)))
                                    .map((u) => <MenuItem key={u.uuid} value={u.uuid}>{imeKorisnika(u)}</MenuItem>)}
                            </TextField>
                            <TextField size="small" label="Funkcija" placeholder="npr. strojar" value={c.funkcija} sx={{ width: 170 }}
                                onChange={(e) => postaviClana(i, "funkcija", e.target.value)} />
                            <IconButton onClick={() => setForma((f) => ({ ...f, posada: f.posada.filter((_, k) => k !== i) }))} title="Ukloni">
                                <DeleteOutlineIcon />
                            </IconButton>
                        </Stack>
                    ))}
                    <Button size="small" onClick={() => setForma((f) => ({ ...f, posada: [...f.posada, { user_uuid: "", funkcija: "" }] }))}>
                        Dodaj člana posade
                    </Button>

                    <TextField fullWidth multiline minRows={2} label="Napomena" value={forma.note} sx={{ mt: 2 }}
                        onChange={(e) => setForma({ ...forma, note: e.target.value })} />

                    {uredjuje ? (
                        <FormControlLabel sx={{ mt: 1 }} control={<Switch checked={uredjuje.is_active !== false} disabled />}
                            label="Aktivan (mijenja se duplim klikom na redak)" />
                    ) : null}

                    <Button fullWidth variant="contained" sx={{ mt: 3 }} onClick={spremi}
                        disabled={!forma.boat_uuid || !forma.kapetan || !forma.date_from || !forma.date_to}>
                        {uredjuje ? "Spremi izmjene" : "Dodaj plan"}
                    </Button>
                </Box>
            </Drawer>
        </>
    );
}
