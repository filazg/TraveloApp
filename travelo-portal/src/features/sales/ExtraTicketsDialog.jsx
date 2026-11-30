import { useEffect, useMemo, useState } from "react";
import {
    Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Stack, Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import RemoveIcon from "@mui/icons-material/Remove";
import { kolicinaRoditelja } from "./salesSlice";

// Dodatne karte uz kartu roditelja (npr. dojenče uz Redovnu) — bez naplate,
// kao ExtraTicketsModal na desku.
//
// Koje se dodatne smiju dodati i koliko po karti, određuje vrsta karte u
// portalu (Brod → Vrste karata → Dodatne karte). Dodatna je u košarici zasebna
// stavka od 0 € s oznakom `dodatna`; na računu ide uz kartu roditelja, a
// poslužitelj je dojavljuje SEOP-u njezinom namjenom.
//
// `za`: { route, tipovi } — relacija i vrste roditelja za koje se otvara.
// `onSpremi(stavke)`: [{ item, qty }] za setCartQty.
export default function ExtraTicketsDialog({ za, cart, veze, onSpremi, onClose }) {
    const routeUuid = za?.route?.route_uuid;

    const roditelji = useMemo(() => (za?.tipovi || [])
        .map((tip) => {
            const prvi = (cart || []).find((c) => c.route?.route_uuid === routeUuid && c.ticket_type_uuid === tip && !c.dodatna);
            return {
                tip,
                naziv: prvi?.ticket_type_name || "",
                kolicina: kolicinaRoditelja(cart, routeUuid, tip),
                dodatne: (veze || []).filter((v) => v.parent_ticket_type_uuid === tip),
            };
        })
        .filter((r) => r.kolicina > 0 && r.dodatne.length), [za, cart, veze, routeUuid]);

    const kljuc = (roditelj, dodatna) => `${roditelj}|${dodatna}`;
    const postojeca = (roditelj, dodatna) => (cart || []).find((c) => c.route?.route_uuid === routeUuid
        && c.dodatna?.roditelj_tip === roditelj && c.ticket_type_uuid === dodatna);

    const [kolicine, setKolicine] = useState({});
    useEffect(() => {
        if (!za) return;
        const k = {};
        for (const r of roditelji) for (const d of r.dodatne) k[kljuc(r.tip, d.ticket_type_uuid)] = Number(postojeca(r.tip, d.ticket_type_uuid)?.qty) || 0;
        setKolicine(k);
        // Početno stanje se uzima samo pri otvaranju.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [za]);

    const promijeni = (r, d, za1) => {
        const max = (Number(d.max_qty) || 1) * r.kolicina;
        const k = kljuc(r.tip, d.ticket_type_uuid);
        setKolicine((s) => ({ ...s, [k]: Math.max(0, Math.min(max, (s[k] || 0) + za1)) }));
    };

    const spremi = () => {
        const stavke = [];
        for (const r of roditelji) {
            for (const d of r.dodatne) {
                stavke.push({
                    item: {
                        ticket_type_uuid: d.ticket_type_uuid,
                        ticket_type_name: `${d.ticket_type_name} – dodatna`,
                        unit_price: 0,
                        route: za.route,
                        is_extra: true,
                        seop_namjena: d.seop_type || null,
                        dodatna: {
                            roditelj_tip: r.tip,
                            max_qty: Number(d.max_qty) || 1,
                            seop_type: d.seop_type || null,
                            naziv: d.ticket_type_name,
                        },
                    },
                    qty: kolicine[kljuc(r.tip, d.ticket_type_uuid)] || 0,
                });
            }
        }
        onSpremi(stavke);
        onClose();
    };

    return (
        <Dialog open={!!za} onClose={onClose} maxWidth="sm" fullWidth>
            <DialogTitle sx={{ fontWeight: 800 }}>
                Dodatne karte
                <Typography variant="body2" color="text.secondary">
                    {za?.route?.departure_harbor_name} – {za?.route?.arrival_harbor_name} · bez naplate
                </Typography>
            </DialogTitle>
            <DialogContent dividers>
                {!roditelji.length ? (
                    <Typography color="text.secondary">Za karte u košarici nema dodatnih karata.</Typography>
                ) : roditelji.map((r) => (
                    <Box key={r.tip} sx={{ mb: 2 }}>
                        <Typography sx={{ fontWeight: 700 }}>
                            Uz: {r.naziv} × {r.kolicina}
                        </Typography>
                        {r.dodatne.map((d) => {
                            const k = kljuc(r.tip, d.ticket_type_uuid);
                            const max = (Number(d.max_qty) || 1) * r.kolicina;
                            return (
                                <Stack key={k} direction="row" alignItems="center" justifyContent="space-between" sx={{ py: 1 }}>
                                    <Box>
                                        <Typography>{d.ticket_type_name}</Typography>
                                        <Typography variant="caption" color="text.secondary">
                                            najviše {d.max_qty} po karti — ukupno {max}
                                        </Typography>
                                    </Box>
                                    <Stack direction="row" alignItems="center" spacing={1}>
                                        <IconButton onClick={() => promijeni(r, d, -1)} disabled={!kolicine[k]}><RemoveIcon /></IconButton>
                                        <Typography sx={{ minWidth: 28, textAlign: "center", fontWeight: 800, fontSize: "1.2rem" }}>
                                            {kolicine[k] || 0}
                                        </Typography>
                                        <IconButton onClick={() => promijeni(r, d, +1)} disabled={(kolicine[k] || 0) >= max}><AddIcon /></IconButton>
                                    </Stack>
                                </Stack>
                            );
                        })}
                    </Box>
                ))}
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose}>Odustani</Button>
                <Button variant="contained" onClick={spremi} disabled={!roditelji.length}>Spremi</Button>
            </DialogActions>
        </Dialog>
    );
}
