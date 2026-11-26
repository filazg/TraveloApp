import { useEffect, useRef, useState } from "react";
import {
    Box,
    Button,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    Stack,
    TextField,
    Typography,
} from "@mui/material";

// Novčanice koje se nude kao brzi odabir. Prikazuju se samo one koje pokrivaju
// iznos računa — manja novčanica ionako ne može biti "primljeno".
const NOVCANICE = [5, 10, 20, 50, 100, 200];

// Iznos kako ga blagajnik upiše: zarez ili točka, bez razmaka.
const procitaj = (t) => {
    const n = Number(String(t || "").replace(/\s/g, "").replace(",", "."));
    return Number.isFinite(n) ? n : NaN;
};
const zaokruzi = (n) => Math.round(n * 100) / 100;
const eur = (n) => `${zaokruzi(n).toFixed(2).replace(".", ",")} EUR`;

// Izračun ostatka pri gotovinskoj naplati. Otvara se prije izdavanja računa
// kad je u osobnim postavkama uključeno "Izračunaj ostatak"; potvrda izdaje i
// ispisuje račun, odustajanje vraća na prodaju bez ičega izdanog.
export default function CashChangeDialog({ open, total, onConfirm, onCancel }) {
    const [unos, setUnos] = useState("");
    const inputRef = useRef(null);

    useEffect(() => {
        if (open) setUnos("");
    }, [open]);

    const primljeno = procitaj(unos);
    const dovoljno = Number.isFinite(primljeno) && zaokruzi(primljeno) >= zaokruzi(total);
    const ostatak = dovoljno ? zaokruzi(primljeno - total) : null;
    const ponudjene = NOVCANICE.filter((n) => n >= total).slice(0, 4);

    const potvrdi = () => {
        if (dovoljno) onConfirm({ received: zaokruzi(primljeno), change: ostatak });
    };

    return (
        <Dialog
            open={open}
            onClose={onCancel}
            fullWidth
            maxWidth="xs"
            TransitionProps={{ onEntered: () => inputRef.current?.focus() }}
        >
            <DialogTitle sx={{ fontWeight: 800 }}>Izračunaj ostatak</DialogTitle>
            <DialogContent dividers>
                <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 2 }}>
                    <Typography color="text.secondary">Za platiti</Typography>
                    <Typography sx={{ fontWeight: 800, fontSize: "1.6rem" }}>{eur(total)}</Typography>
                </Stack>

                <TextField
                    inputRef={inputRef}
                    label="Kupac daje (EUR)"
                    value={unos}
                    onChange={(e) => setUnos(e.target.value.replace(/[^\d.,]/g, ""))}
                    onKeyDown={(e) => {
                        if (e.key === "Enter") { e.preventDefault(); potvrdi(); }
                    }}
                    fullWidth
                    inputProps={{ inputMode: "decimal", style: { fontSize: "1.6rem", fontWeight: 700 } }}
                    error={!!unos && !dovoljno}
                    helperText={unos && !dovoljno ? "Iznos je manji od računa." : " "}
                />

                <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
                    <Button variant="outlined" onClick={() => setUnos(String(zaokruzi(total)).replace(".", ","))}>
                        Točno
                    </Button>
                    {ponudjene.map((n) => (
                        <Button key={n} variant="outlined" onClick={() => setUnos(String(n))}>
                            {n} €
                        </Button>
                    ))}
                </Stack>

                <Box
                    sx={{
                        p: 2,
                        borderRadius: 1,
                        bgcolor: dovoljno ? "success.light" : "action.hover",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "baseline",
                    }}
                >
                    <Typography sx={{ fontWeight: 700 }}>Za vratiti</Typography>
                    <Typography sx={{ fontWeight: 800, fontSize: "2rem" }}>
                        {ostatak === null ? "—" : eur(ostatak)}
                    </Typography>
                </Box>
            </DialogContent>
            <DialogActions>
                <Button onClick={onCancel} variant="outlined">Odustani</Button>
                <Button onClick={potvrdi} variant="contained" color="success" disabled={!dovoljno}>
                    Potvrdi i izdaj račun
                </Button>
            </DialogActions>
        </Dialog>
    );
}
