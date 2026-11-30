import { useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import {
    Alert,
    Box,
    Button,
    Chip,
    MenuItem,
    Paper,
    Stack,
    TextField,
    ToggleButton,
    ToggleButtonGroup,
} from "@mui/material";
import { DataGrid } from "@mui/x-data-grid";
import SearchIcon from "@mui/icons-material/Search";
import { dohvatiValidiraneKarte, fetchLinesThunk, financeSliceData } from "../../financeSlice";
import { setAuthData } from "../../../auth/authSlice";
import PageTitle from "../../../../helpers/PageTitle";
import VisinaTablice from "../../../../helpers/VisinaTablice";

const fmtEUR = (n) => `${Number(n || 0).toFixed(2)} €`;
const fmtVrijeme = (v) => {
    if (!v) return "";
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("hr-HR", { dateStyle: "short", timeStyle: "short" });
};
// Današnji datum po lokalnom vremenu (YYYY-MM-DD) — toISOString bi iza
// ponoći dao jučerašnji dan.
const danas = () => {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

// Pregled validiranih karata: samo karte koje su prošle validaciju, po danu ili
// razdoblju validacije (ne polaska), opcionalno za jednu liniju. Uz kartu se
// vidi gdje je i tko ju je očitao, i je li putnik ušao na drugi polazak.
export default function ValidatedTicketsPage() {
    const dispatch = useDispatch();
    const { linesList } = useSelector(financeSliceData);

    const [nacin, setNacin] = useState("dan"); // "dan" | "period"
    const [dan, setDan] = useState(danas());
    const [od, setOd] = useState(danas());
    const [doDana, setDoDana] = useState(danas());
    const [linija, setLinija] = useState("");

    const [karte, setKarte] = useState([]);
    const [skraceno, setSkraceno] = useState(null);
    const [greska, setGreska] = useState("");
    const [ucitavanje, setUcitavanje] = useState(false);
    const [pretrazeno, setPretrazeno] = useState(false);

    useEffect(() => {
        dispatch(setAuthData({ path: "loading", value: false }));
        if (!linesList.length) dispatch(fetchLinesThunk());
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [dispatch]);

    const periodNeispravan = nacin === "period" && (!od || !doDana || doDana < od);

    const pretrazi = async () => {
        if (periodNeispravan) return;
        const params = nacin === "dan"
            ? { date_from: dan, date_to: dan }
            : { date_from: od, date_to: doDana };
        if (linija) params.line_code = linija;
        setGreska("");
        setUcitavanje(true);
        try {
            const r = await dohvatiValidiraneKarte(params);
            setKarte(r.tickets);
            setSkraceno(r.truncated ? r.limit : null);
        } catch (e) {
            setGreska(e.message || "Dohvat nije uspio.");
            setKarte([]);
            setSkraceno(null);
        } finally {
            setUcitavanje(false);
            setPretrazeno(true);
        }
    };

    const ukupno = useMemo(() => karte.reduce((s, k) => s + Number(k.single_price || 0), 0), [karte]);
    const sDrugog = karte.filter((k) => k.validated_other_voyage === true).length;

    const columns = useMemo(() => [
        {
            field: "validate_data",
            headerName: "Validirano",
            width: 150,
            type: "dateTime",
            valueGetter: (v) => (v ? new Date(v) : null),
            valueFormatter: (v) => fmtVrijeme(v),
        },
        { field: "ticket_code", headerName: "Šifra", width: 120 },
        { field: "departure_planed", headerName: "Polazak karte", width: 150 },
        { field: "line_code", headerName: "Linija", width: 90 },
        { field: "departure_harbor_name", headerName: "Od", flex: 1, minWidth: 130 },
        { field: "arrival_harbor_name", headerName: "Do", flex: 1, minWidth: 130 },
        { field: "ticket_type_name", headerName: "Vrsta", flex: 1, minWidth: 150 },
        {
            field: "single_price",
            headerName: "Cijena",
            width: 100,
            align: "right",
            headerAlign: "right",
            valueFormatter: (v) => fmtEUR(v),
        },
        {
            field: "validated_terminal_name",
            headerName: "Uređaj validacije",
            flex: 1,
            minWidth: 160,
            valueGetter: (v, row) => [v, row.validated_terminal_tid].filter(Boolean).join(" · "),
        },
        { field: "validated_operator", headerName: "Operater", width: 130 },
        {
            field: "validated_other_voyage",
            headerName: "Drugi polazak",
            width: 120,
            align: "center",
            headerAlign: "center",
            valueFormatter: (v) => (v === true ? "da" : v === false ? "ne" : ""),
        },
        { field: "passanger_name", headerName: "Putnik", flex: 1, minWidth: 150 },
    ], []);

    return (
        <Box sx={{ mt: 2, ml: 2, width: "98%", overflowX: "auto" }}>
            <PageTitle sx={{ mb: 1 }}>Pregled validiranih karata</PageTitle>

            <Paper variant="outlined" sx={{ p: 1.25, my: 1, borderRadius: 2 }}>
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                    <ToggleButtonGroup
                        size="small"
                        exclusive
                        value={nacin}
                        onChange={(_, v) => v && setNacin(v)}
                    >
                        <ToggleButton value="dan">Dan</ToggleButton>
                        <ToggleButton value="period">Razdoblje</ToggleButton>
                    </ToggleButtonGroup>
                    {nacin === "dan" ? (
                        <TextField
                            size="small"
                            type="date"
                            label="Dan validacije"
                            InputLabelProps={{ shrink: true }}
                            value={dan}
                            onChange={(e) => setDan(e.target.value)}
                            sx={{ width: 180 }}
                        />
                    ) : (
                        <>
                            <TextField
                                size="small"
                                type="date"
                                label="Od"
                                InputLabelProps={{ shrink: true }}
                                value={od}
                                onChange={(e) => setOd(e.target.value)}
                                sx={{ width: 180 }}
                            />
                            <TextField
                                size="small"
                                type="date"
                                label="Do"
                                InputLabelProps={{ shrink: true }}
                                value={doDana}
                                onChange={(e) => setDoDana(e.target.value)}
                                error={periodNeispravan}
                                sx={{ width: 180 }}
                            />
                        </>
                    )}
                    <TextField
                        size="small"
                        select
                        label="Linija"
                        value={linija}
                        onChange={(e) => setLinija(e.target.value)}
                        sx={{ width: 260 }}
                    >
                        <MenuItem value="">— sve —</MenuItem>
                        {linesList.map((l) => (
                            <MenuItem key={l.uuid || l.code} value={l.code}>{l.code} · {l.name}</MenuItem>
                        ))}
                    </TextField>
                    <Box sx={{ flex: 1 }} />
                    {pretrazeno && (
                        <>
                            <Chip label={`${karte.length} karata`} />
                            <Chip label={`Iznos ${fmtEUR(ukupno)}`} />
                            {sDrugog > 0 && <Chip color="warning" variant="outlined" label={`S drugog polaska: ${sDrugog}`} />}
                        </>
                    )}
                    <Button
                        variant="contained"
                        startIcon={<SearchIcon />}
                        onClick={pretrazi}
                        disabled={ucitavanje || periodNeispravan}
                    >
                        Pretraži
                    </Button>
                </Stack>
            </Paper>

            {periodNeispravan && <Alert severity="warning" sx={{ mb: 1 }}>Datum „Do“ je prije datuma „Od“.</Alert>}
            {greska && <Alert severity="error" sx={{ mb: 1 }}>{greska}</Alert>}
            {skraceno && (
                <Alert severity="warning" sx={{ mb: 1 }}>
                    Prikazano je prvih {skraceno} karata — suzite razdoblje ili odaberite liniju.
                </Alert>
            )}

            <VisinaTablice sx={{ minWidth: 1400 }}>
                <DataGrid
                    rows={karte}
                    getRowId={(r) => r.id}
                    columns={columns}
                    loading={ucitavanje}
                    initialState={{
                        pagination: { paginationModel: { pageSize: 50, page: 0 } },
                        sorting: { sortModel: [{ field: "validate_data", sort: "desc" }] },
                    }}
                    pageSizeOptions={[25, 50, 100, 250]}
                    disableRowSelectionOnClick
                    localeText={{ noRowsLabel: pretrazeno ? "Nema validiranih karata za odabrano" : "Odaberite dan ili razdoblje i kliknite Pretraži" }}
                />
            </VisinaTablice>
        </Box>
    );
}
