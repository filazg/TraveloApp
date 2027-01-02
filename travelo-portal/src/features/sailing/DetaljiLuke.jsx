import { Box, Table, TableBody, TableCell, TableHead, TableRow, Typography } from "@mui/material";
import { relacijeZaLuku } from "./relacijeLuke";

// Jedan odjeljak detalja: zaglavlje kategorije nosi zbroj, a ispod njega je
// redak po luci, odnosno relaciji. Očekivano i Validirano stoje uvijek; stupci
// vezani uz druge polaske samo kad takvih karata ima.
function Odjeljak({ naslov, opis, boja, kategorije, categoryLabel }) {
    const ima = (polje) => kategorije.some((k) => k.ukupno[polje] > 0);
    const stupci = [
        { key: "ocekivano", naslov: "Očekivano" },
        { key: "validirano", naslov: "Validirano" },
        ...(ima("s_drugih") ? [{ key: "s_drugih", naslov: "S drugih polazaka" }] : []),
        ...(ima("drugdje") ? [{ key: "drugdje", naslov: "Validirano na drugom polasku" }] : []),
    ];
    return (
        <Box sx={{ minWidth: 0 }}>
            <Typography fontWeight={700} fontSize={14} color={boja}>{naslov}</Typography>
            <Box sx={{ overflowX: "auto" }}>
                <Table size="small" sx={{ "& td, & th": { px: 1, py: 0.5 } }}>
                    <TableHead>
                        <TableRow sx={{ "& th": { color: "text.secondary", verticalAlign: "bottom" } }}>
                            <TableCell>{opis}</TableCell>
                            {stupci.map((c) => <TableCell key={c.key} align="right">{c.naslov}</TableCell>)}
                        </TableRow>
                    </TableHead>
                    {kategorije.length === 0 && (
                        <TableBody>
                            <TableRow>
                                <TableCell sx={{ color: "text.disabled" }}>Nema karata</TableCell>
                                {stupci.map((c) => <TableCell key={c.key} align="right" sx={{ color: "text.disabled" }}>0</TableCell>)}
                            </TableRow>
                        </TableBody>
                    )}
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
        </Box>
    );
}

// Od kuda i do kuda putuju putnici u ovoj luci. Sva tri odjeljka stoje na svakoj
// luci na istom mjestu, i kad u nekom nema karata (polazište, odredište).
export default function DetaljiLuke({ relacije, luka, kategorije, categoryLabel }) {
    const d = relacijeZaLuku(relacije, luka, kategorije);
    return (
        <Box sx={{ mt: 1.5, display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "repeat(3, minmax(0, 1fr))" }, gap: 3 }}>
            <Odjeljak naslov="Ukrcava se" opis="Do luke" boja="success.main" kategorije={d.ukrcaj} categoryLabel={categoryLabel} />
            <Odjeljak naslov="Iskrcava se" opis="Od luke" boja="error.main" kategorije={d.iskrcaj} categoryLabel={categoryLabel} />
            <Odjeljak naslov="Ostaje na brodu" opis="Od – do" boja="primary.main" kategorije={d.ostaje} categoryLabel={categoryLabel} />
        </Box>
    );
}
