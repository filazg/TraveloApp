import { Box, Button, Checkbox, Modal, Paper, Typography } from "@mui/material";
import { useCallback, useRef, useState } from "react";

const fmt = (n) => `${(Number(n) || 0).toFixed(2)} EUR`;

const modalStyle = {
    position: "absolute", top: "50%", left: "50%", transform: "translate(-50%, -50%)",
    width: "55%", maxHeight: "90vh", overflowY: "auto", bgcolor: "background.paper",
    border: "2px solid #000", boxShadow: 24, p: 3,
};

// Odabir karata iz iste kupnje (kvačice) — zajedničko za zamjenu i storno.
// Kandidati su u obliku uKandidata (ZamjenaKarte); oni sa server_allowed=false
// prikazuju se zasivljeno s razlogom. pitaj() vraća odabrane ili null.
export function useOdabirKupnje() {
    const [odabir, setOdabir] = useState(null); // { kandidati, oznacene:Set, naslov, napomena }
    const resolverRef = useRef(null);

    const pitaj = useCallback((kandidati, polaznaUuid, { naslov = "Karte iz iste kupnje", napomena = "" } = {}) => {
        setOdabir({ kandidati, oznacene: new Set([polaznaUuid]), naslov, napomena });
        return new Promise((resolve) => { resolverRef.current = resolve; });
    }, []);

    const zatvori = (rez) => {
        setOdabir(null);
        resolverRef.current?.(rez);
        resolverRef.current = null;
    };

    const dialog = (
        <Modal open={!!odabir} onClose={() => zatvori(null)} sx={{ zIndex: (theme) => theme.zIndex.modal + 10 }}>
            <Box sx={modalStyle}>
                <Typography variant="h6" align="center" sx={{ mb: 0.5 }}>{odabir?.naslov}</Typography>
                {odabir?.napomena ? (
                    <Typography variant="body2" align="center" color="text.secondary" sx={{ mb: 2 }}>{odabir.napomena}</Typography>
                ) : null}
                {(odabir?.kandidati || []).map((k) => {
                    const onemogucena = k.server_allowed === false;
                    const oznacena = odabir.oznacene.has(k.ticket_uuid);
                    return (
                        <Paper
                            key={k.ticket_uuid}
                            variant="outlined"
                            onClick={() => {
                                if (onemogucena) return;
                                setOdabir((o) => {
                                    const n = new Set(o.oznacene);
                                    if (n.has(k.ticket_uuid)) n.delete(k.ticket_uuid); else n.add(k.ticket_uuid);
                                    return { ...o, oznacene: n };
                                });
                            }}
                            sx={{ p: 1, mb: 1, display: "flex", alignItems: "center", gap: 1, cursor: onemogucena ? "default" : "pointer", opacity: onemogucena ? 0.5 : 1 }}
                        >
                            <Checkbox checked={oznacena} disabled={onemogucena} />
                            <Box sx={{ flex: 1, minWidth: 0 }}>
                                <Typography fontWeight={700}>{k.ticket_code} · {k.tip}</Typography>
                                <Typography fontSize={12} color="text.secondary">
                                    {[k.relacija, k.polazak].filter(Boolean).join(" · ")}
                                    {onemogucena && k.reason ? ` — ${k.reason}` : ""}
                                </Typography>
                            </Box>
                            <Typography fontWeight={700} sx={{ whiteSpace: "nowrap" }}>{fmt(k.cijena)}</Typography>
                        </Paper>
                    );
                })}
                <Box sx={{ display: "flex", gap: 1, mt: 2 }}>
                    <Button fullWidth variant="outlined" sx={{ height: 52 }} onClick={() => zatvori(null)}>Odustani</Button>
                    <Button
                        fullWidth
                        variant="contained"
                        sx={{ height: 52 }}
                        disabled={!odabir?.oznacene?.size}
                        onClick={() => zatvori(odabir.kandidati.filter((k) => odabir.oznacene.has(k.ticket_uuid)))}
                    >
                        Dalje ({odabir?.oznacene?.size || 0})
                    </Button>
                </Box>
            </Box>
        </Modal>
    );

    return { pitaj, dialog };
}
