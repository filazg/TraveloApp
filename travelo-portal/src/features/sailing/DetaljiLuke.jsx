import { Box, Table, TableBody, TableCell, TableHead, TableRow, Typography } from "@mui/material";
import { relacijeZaLuku } from "./relacijeLuke";

// Jedan odjeljak detalja: zaglavlje kategorije nosi zbroj (isti kao na kartici),
// a ispod njega je redak po luci, odnosno relaciji.
function Odjeljak({ naslov, opis, boja, stupci, kategorije, categoryLabel, prazno }) {
    return (
        <Box sx={{ minWidth: 0 }}>
            <Typography fontWeight={700} fontSize={14} color={boja}>{naslov}</Typography>
            {kategorije.length === 0 ? (
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{prazno}</Typography>
            ) : (
                <Box sx={{ overflowX: "auto" }}>
                    <Table size="small" sx={{ "& td, & th": { px: 1, py: 0.5 } }}>
                        <TableHead>
                            <TableRow>
                                <TableCell sx={{ color: "text.secondary" }}>{opis}</TableCell>
                                {stupci.map((c) => (
                                    <TableCell key={c.key} align="right" sx={{ color: "text.secondary" }}>{c.naslov}</TableCell>
                                ))}
                            </TableRow>
                        </TableHead>
                        {kategorije.map((k) => (
                            <TableBody key={k.kod}>
                                <TableRow sx={{ bgcolor: "action.hover", "& td": { fontWeight: 700 } }}>
                                    <TableCell>{categoryLabel(k.kod)}</TableCell>
                                    {stupci.map((c) => <TableCell key={c.key} align="right">{k.ukupno[c.key]}</TableCell>)}
                                </TableRow>
                                {k.redci.map((r) => (
                                    <TableRow key={r.naziv}>
                                        <TableCell sx={{ pl: "20px !important" }}>{r.naziv}</TableCell>
                                        {stupci.map((c) => (
                                            <TableCell key={c.key} align="right" sx={{ color: r[c.key] ? "text.primary" : "text.disabled" }}>
                                                {r[c.key]}
                                            </TableCell>
                                        ))}
                                    </TableRow>
                                ))}
                            </TableBody>
                        ))}
                    </Table>
                </Box>
            )}
        </Box>
    );
}

// Od kuda i do kuda putuju putnici u ovoj luci.
export default function DetaljiLuke({ relacije, luka, kategorije, categoryLabel }) {
    const d = relacijeZaLuku(relacije, luka, kategorije);
    const ima = (polje) => d.ukrcaj.some((k) => k.ukupno[polje] > 0);
    return (
        <Box sx={{ mt: 1.5, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(300px, 100%), 1fr))", gap: 3 }}>
            {!luka.is_last && (
                <Odjeljak
                    naslov="Ukrcava se" opis="Do luke" boja="success.main" prazno="Nema karata za ukrcaj u ovoj luci."
                    stupci={[
                        { key: "ocekivano", naslov: "Očekivano" },
                        { key: "validirano", naslov: "Validirano" },
                        ...(ima("s_drugih") ? [{ key: "s_drugih", naslov: "S drugih polazaka" }] : []),
                        ...(ima("drugdje") ? [{ key: "drugdje", naslov: "Validirano na drugom polasku" }] : []),
                    ]}
                    kategorije={d.ukrcaj} categoryLabel={categoryLabel}
                />
            )}
            {!luka.is_first && (
                <Odjeljak
                    naslov="Iskrcava se" opis="Od luke" boja="error.main" prazno="Nema validiranih putnika za iskrcaj."
                    stupci={[{ key: "broj", naslov: "Iskrcava se" }]}
                    kategorije={d.iskrcaj} categoryLabel={categoryLabel}
                />
            )}
            {!luka.is_first && !luka.is_last && (
                <Odjeljak
                    naslov="Ostaje na brodu" opis="Od – do" boja="primary.main" prazno="Nitko ne nastavlja putovanje kroz ovu luku."
                    stupci={[{ key: "broj", naslov: "Ostaje" }]}
                    kategorije={d.ostaje} categoryLabel={categoryLabel}
                />
            )}
        </Box>
    );
}
