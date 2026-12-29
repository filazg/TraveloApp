import { useCallback, useEffect, useMemo, useState } from "react";
import { Autocomplete, Box, CircularProgress, IconButton, TextField, Tooltip } from "@mui/material";
import RefreshIcon from "@mui/icons-material/Refresh";
import axios from "axios";
import { resolveBackendUrl } from "./backendUrl";

// Izbor šifre iz SAOP-a (mjesto troška, nositelj troška, referent).
//
// Dosad se broj upisivao rukom, pa se u knjiženju pojavila šifra koja u
// iCenteru ne postoji (`0000027`) i temeljnica je pala tek na njihovoj strani.
// Ovdje se bira iz njihovog popisa, s imenom uz šifru — „Linija Split - Hvar -
// Split", ne „16".
//
// Popisi se ne prepisuju u našu bazu: mali su i stižu za pola sekunde, pa se
// čitaju živi (servis ih kratko drži u memoriji). Gumb pokraj polja tjera
// svježe čitanje, za slučaj da je knjigovodstvo upravo otvorilo novu šifru.
const api = axios.create({ baseURL: resolveBackendUrl("/app"), withCredentials: true });

// Zajednička memorija za sve instance ovog polja.
//
// Bez nje je svako otvaranje obrasca značilo novi odlazak u SAOP: na Linijama
// su dva polja (unos i izmjena), pa se šifarnik čitao iznova pri svakom kliku.
// Šifre se mijenjaju rijetko — knjigovodstvo otvori novu jednom u par mjeseci —
// a čekanje je bilo pri svakom otvaranju.
//
// `uTijeku` pamti zahtjev koji je već krenuo, da dva polja na istom ekranu ne
// pošalju dva ista poziva. `pretplatnici` služe da osvježavanje jednim gumbom
// vrijedi za sva polja te vrste, a ne samo za ono na kojem je kliknuto.
const TRAJANJE_MS = 10 * 60 * 1000;
const memorija = new Map();
const pretplatnici = new Map();

const javiSvima = (kind, stavke) => {
    for (const f of (pretplatnici.get(kind) || [])) f(stavke);
};

const dohvatiSifarnik = async (kind, svjeze) => {
    const zapamceno = memorija.get(kind);
    if (!svjeze && zapamceno) {
        if (zapamceno.uTijeku) return zapamceno.uTijeku;
        if (Date.now() - zapamceno.kad < TRAJANJE_MS) return zapamceno.stavke;
    }
    const zahtjev = api
        .get("/portal/backoffice/seyfor_codebook", { params: { kind, ...(svjeze ? { refresh: 1 } : {}) } })
        .then((r) => {
            const podaci = r.data?.data?.data ?? r.data?.data ?? r.data;
            const stavke = podaci?.items || [];
            memorija.set(kind, { stavke, kad: Date.now(), uTijeku: null });
            javiSvima(kind, stavke);
            return stavke;
        })
        .catch((e) => {
            // Neuspjeh se ne pamti: sljedeće otvaranje mora smjeti pokušati
            // ponovno, inače bi jedan ispad SAOP-a zaključao polje do osvježenja
            // cijele stranice.
            memorija.delete(kind);
            throw e;
        });
    memorija.set(kind, { stavke: zapamceno?.stavke || [], kad: 0, uTijeku: zahtjev });
    return zahtjev;
};

const NASLOVI = {
    cost_centers: "Mjesto troška (SAOP)",
    cost_units: "Nositelj troška (SAOP)",
    clerks: "Referent (SAOP)",
};

// Šifre su sedmeroznamenkaste s vodećim nulama; zatečene vrijednosti u našim
// šifarnicima su bez njih ("16"), pa se uspoređuje po broju, ne po tekstu.
const istaSifra = (a, b) => {
    const broj = (v) => String(v ?? "").trim().replace(/^0+/, "");
    return broj(a) !== "" && broj(a) === broj(b);
};

// `neobavezno`: polje se smije ostaviti prazno (npr. djelatnik partnera), pa
// nedostupan SAOP nije greška unosa i polje zbog njega ne crveni.
export default function SaopSifraPicker({ kind, value, onChange, label, disabled, neobavezno = false, sx }) {
    // Zapamćeni popis se prikaže odmah, bez čekanja i bez treptaja.
    const [stavke, setStavke] = useState(() => memorija.get(kind)?.stavke || []);
    const [ucitava, setUcitava] = useState(false);
    const [greska, setGreska] = useState(null);

    const dohvati = useCallback(async (svjeze = false) => {
        setUcitava(true);
        setGreska(null);
        try {
            setStavke(await dohvatiSifarnik(kind, svjeze));
        } catch (e) {
            setGreska(e?.response?.data?.data?.message || e.message || "Šifarnik nije dostupan");
            setStavke([]);
        } finally {
            setUcitava(false);
        }
    }, [kind]);

    useEffect(() => {
        // Osvježavanje pokrenuto s drugog polja iste vrste vrijedi i ovdje.
        const popis = pretplatnici.get(kind) || [];
        pretplatnici.set(kind, [...popis, setStavke]);
        const zapamceno = memorija.get(kind);
        const svjeze = zapamceno && !zapamceno.uTijeku && Date.now() - zapamceno.kad < TRAJANJE_MS;
        if (!svjeze) dohvati(false);
        return () => {
            pretplatnici.set(kind, (pretplatnici.get(kind) || []).filter((f) => f !== setStavke));
        };
    }, [kind, dohvati]);

    // Zatečena vrijednost možda nije u popisu (stara ili pogrešna šifra). Tada
    // se i dalje prikazuje, uz napomenu — da se vidi što je upisano, umjesto da
    // polje ispadne prazno i izmjena tiho obriše postojeće.
    const odabrano = useMemo(() => {
        if (!value) return null;
        const nadeno = stavke.find((s) => istaSifra(s.code, value));
        return nadeno || { code: String(value), name: "— nije u SAOP šifarniku —", is_active: false };
    }, [value, stavke]);

    return (
        <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1, ...sx }}>
            <Autocomplete
                fullWidth
                size="small"
                disabled={disabled}
                options={stavke}
                value={odabrano}
                loading={ucitava}
                isOptionEqualToValue={(o, v) => istaSifra(o?.code, v?.code)}
                getOptionLabel={(o) => (o?.code ? `${o.code} — ${o.name}` : "")}
                onChange={(_e, novo) => onChange(novo?.code || "")}
                renderInput={(params) => (
                    <TextField
                        {...params}
                        label={`${label || NASLOVI[kind] || "SAOP šifra"}${neobavezno ? " — neobavezno" : ""}`}
                        error={(!!greska && !neobavezno) || (!(greska && neobavezno) && !!value && odabrano && !odabrano.is_active)}
                        helperText={
                            greska
                                ? (neobavezno ? "SAOP šifarnik trenutno nije dostupan, polje može ostati prazno." : `SAOP: ${greska}`)
                                : value && odabrano && !odabrano.is_active
                                    ? "Ova šifra ne postoji ili nije aktivna u SAOP-u — knjiženje bi palo."
                                    : " "
                        }
                        InputProps={{
                            ...params.InputProps,
                            endAdornment: (
                                <>
                                    {ucitava ? <CircularProgress size={16} /> : null}
                                    {params.InputProps.endAdornment}
                                </>
                            ),
                        }}
                    />
                )}
            />
            <Tooltip title="Osvježi šifarnik iz SAOP-a">
                <span>
                    <IconButton size="small" onClick={() => dohvati(true)} disabled={disabled || ucitava} sx={{ mt: 0.5 }}>
                        <RefreshIcon fontSize="small" />
                    </IconButton>
                </span>
            </Tooltip>
        </Box>
    );
}
